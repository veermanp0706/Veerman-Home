"""Stooktijd per kamer: hoe lang elke Tado-kamer per dag aan het verwarmen is.

SVP meet alleen de warmte van het hele huis. Door per minuut bij te houden welke kamers stoken,
kan de app de warmte naar rato over de kamers verdelen (een verdeling van de stooktijd, geen meting).
Eén keer per minuut de toestand uit Home Assistant lezen; de gegevens staan in /data/stooktijd.db.
"""

import datetime as dt
import logging
import os
import random
import sqlite3
import threading
import time

from timeutil import TZ

log = logging.getLogger("kamers")
STAP = 60


class Stooktijd(threading.Thread):
    def __init__(self, app, data_dir, demo=False):
        super().__init__(daemon=True, name="stooktijd")
        self.app, self.demo = app, demo
        self.lock = threading.Lock()
        self.db = sqlite3.connect(os.path.join(data_dir, "stooktijd.db"), check_same_thread=False)
        with self.lock:
            self.db.execute("CREATE TABLE IF NOT EXISTS stook (datum TEXT, kamer TEXT, sec INTEGER, PRIMARY KEY (datum, kamer))")
            self.db.execute("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)")
            self.db.commit()
        if demo:
            self._demo_vullen()

    def _meta(self, k, v=None):
        with self.lock:
            if v is None:
                r = self.db.execute("SELECT v FROM meta WHERE k = ?", (k,)).fetchone()
                return r[0] if r else None
            self.db.execute("INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)", (k, v))
            self.db.commit()

    def run(self):
        while True:
            try:
                self._meet()
            except Exception as e:  # Home Assistant even niet bereikbaar: volgende minuut weer
                log.debug("stooktijd niet gemeten: %s", e)
            time.sleep(STAP)

    def _meet(self):
        home = self.app.home
        if not home or self.demo:
            return
        st = home.states()
        kamers = home._klimaat(st, home.areas())
        if not kamers:
            return
        if not self._meta("sinds"):
            self._meta("sinds", dt.datetime.now(TZ).date().isoformat())
        datum = dt.datetime.now(TZ).date().isoformat()
        warm = [k["naam"] for k in kamers if k.get("bereikbaar") and k.get("modus") != "off" and k.get("actie") == "heating"]
        with self.lock:
            for naam in warm:
                self.db.execute("INSERT INTO stook (datum, kamer, sec) VALUES (?, ?, ?) "
                                "ON CONFLICT(datum, kamer) DO UPDATE SET sec = sec + excluded.sec", (datum, naam, STAP))
            # kamers die niet stoken ook vastleggen (met 0), zodat ze in de lijst staan
            for k in kamers:
                self.db.execute("INSERT OR IGNORE INTO stook (datum, kamer, sec) VALUES (?, ?, 0)", (datum, k["naam"]))
            # Schijf sparen: eens per 15 minuten vastleggen (dezelfde verbinding ziet de nog open wijzigingen al)
            if time.time() - getattr(self, "_vastgelegd", 0) >= 900:
                self.db.commit()
                self._vastgelegd = time.time()

    def afsluiten(self):
        with self.lock:
            try:
                self.db.commit()
            except Exception as e:
                log.warning("stooktijd niet weggeschreven: %s", e)

    def periode(self, van, tot):
        """{kamer: seconden} voor dagen in [van, tot), en vanaf wanneer er gemeten wordt."""
        with self.lock:
            rijen = self.db.execute("SELECT kamer, SUM(sec) FROM stook WHERE datum >= ? AND datum < ? GROUP BY kamer",
                                    (van.isoformat(), tot.isoformat())).fetchall()
        return {k: s or 0 for k, s in rijen}, self._meta("sinds")

    def _demo_vullen(self):
        if self._meta("sinds"):
            return
        vandaag = dt.datetime.now(TZ).date()
        begin = vandaag - dt.timedelta(days=40)
        gewicht = {"Woonkamer": 31, "Badkamer": 19, "Slaapkamer Peter & Monique": 12, "Slaapkamer Lotte": 11,
                   "Slaapkamer Sander": 10, "Logeerkamer": 7, "Waskamer": 6, "Berging": 4}
        with self.lock:
            d = begin
            while d <= vandaag:
                for k, g in gewicht.items():
                    self.db.execute("INSERT OR REPLACE INTO stook VALUES (?, ?, ?)", (d.isoformat(), k, int(g * 600 * random.uniform(.7, 1.3))))
                d += dt.timedelta(days=1)
            self.db.commit()
        self._meta("sinds", begin.isoformat())
