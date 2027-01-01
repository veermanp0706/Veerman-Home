"""Netwerk: de Deco's en alle apparaten, uit de TP-Link Deco-integratie in Home Assistant.

De integratie maakt per Deco en per apparaat een device_tracker aan (source_type "router").
Deze module kijkt alleen mee: één keer per minuut de toestand lezen, het verkeer per apparaat
bijhouden (per 10 minuten, in /data/netwerk.db) en nieuwe of verdwenen apparaten opmerken.
Instellingen (bekende apparaten, meldingen) staan in /data/netwerk.json.
"""

import datetime as dt
import json
import logging
import math
import os
import random
import re
import sqlite3
import threading
import time

from timeutil import TZ

log = logging.getLogger("netwerk")
STAP = 60
VAK = 10            # minuten per staaf in de grafiek
OFFLINE_NA = 5      # minuten weg voordat er een melding komt
NIEUW_UREN = 24     # zo lang staat een nieuw apparaat bovenaan


def _mbit(kb):
    try:
        return float(kb or 0) * 8 / 1000
    except (TypeError, ValueError):
        return 0.0


_VERB = {"wired": "kabel", "band2_4": "2,4", "band5": "5", "band5_1": "5", "band5_2": "5", "band6": "6"}


def _verbinding(ct):
    """'kabel', '2,4', '5' of '6'; een Deco kan meerdere tegelijk hebben (lijst) -> 'kabel+5'."""
    if isinstance(ct, (list, tuple)):
        delen = []
        for c in ct:
            v = _VERB.get(c) if isinstance(c, str) else None
            if v and v not in delen:
                delen.append(v)
        delen.sort(key=lambda v: (v != "kabel", v))
        return "+".join(delen) or None
    return _VERB.get(ct) if isinstance(ct, str) else None


_OUI = None


def _fabrikanten():
    global _OUI
    if _OUI is None:
        import gzip
        _OUI = {}
        try:
            with gzip.open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "oui.txt.gz"), "rt", encoding="utf-8") as f:
                for regel in f:
                    k, _, v = regel.rstrip("\n").partition("\t")
                    _OUI[k] = v
        except OSError as e:
            log.warning("fabrikantenlijst niet geladen: %s", e)
    return _OUI


def herkomst(mac):
    """(privé-adres?, fabrikant) bij een MAC-adres. Een privé-adres (tweede teken 2, 6, A of E)
    verzint een telefoon, tablet of laptop zelf; dan is er geen fabrikant te vinden."""
    hexa = "".join(c for c in (mac or "").upper() if c in "0123456789ABCDEF")
    if len(hexa) < 6:
        return False, None
    if hexa[1] in "26AE":
        return True, None
    return False, _fabrikanten().get(hexa[:6])


def _mac(s):
    return (s or "").upper().replace("-", ":")


def uit_states(st):
    """Deco's en apparaten uit de Home Assistant-toestand."""
    decos, apparaten = [], []
    for eid, s in st.items():
        if not eid.startswith("device_tracker."):
            continue
        try:
            _lees(eid, s, decos, apparaten)
        except Exception as e:  # één vreemd apparaat mag de rest niet tegenhouden
            log.warning("netwerk: %s overgeslagen: %s", eid, e)
    # Apparaten die de Deco's kennen, niet nog eens via Nmap tonen; de Deco's zelf ook niet
    bekend = {x["mac"] for x in apparaten if not x.get("modem")} | {d["mac"] for d in decos}
    apparaten = [x for x in apparaten if not (x.get("modem") and x["mac"] in bekend)]
    decos.sort(key=lambda d: (not d["hoofd"], d["naam"].lower()))
    apparaten.sort(key=lambda x: (-(x["down"] + x["up"]), x["naam"].lower()))
    return decos, apparaten


SCHRIJF_ELKE = 15 * 60   # verkeer en instellingen zo vaak naar schijf
NMAP_MARGE = 15 * 60   # zo lang telt een Nmap-apparaat nog als online na de laatste keer dat het antwoordde


def _recent(iso):
    """Antwoordde het apparaat de afgelopen NMAP_MARGE nog? Nmap mist apparaten die even slapen."""
    try:
        t = dt.datetime.fromisoformat(str(iso))
        if t.tzinfo is None:
            t = t.replace(tzinfo=TZ)
        return (dt.datetime.now(TZ) - t).total_seconds() < NMAP_MARGE
    except (TypeError, ValueError):
        return False


_AUTO_NAAM = re.compile(r".* [0-9A-Fa-f]{2}:[0-9A-Fa-f]{2}:[0-9A-Fa-f]{2}$")


def _lees(eid, s, decos, apparaten):
        a = s.get("attributes") or {}
        soort = a.get("device_type")
        if soort is None and a.get("source_type") == "router" and ("last_time_reachable" in a or a.get("reason")):
            # Nmap Tracker: een apparaat dat niet via een Deco gaat (bijvoorbeeld aan de modem)
            naam = str(a.get("friendly_name") or eid)
            apparaten.append({
                "id": eid, "naam": "Unknown" if _AUTO_NAAM.match(naam) else naam, "host": None, "ha_naam": naam,
                "mac": _mac(a.get("mac")), "ip": a.get("ip"), "verbinding": None, "gast": False,
                "deco": None, "modem": True, "online": s.get("state") == "home" or _recent(a.get("last_time_reachable")), "down": 0, "up": 0,
                "sinds": s.get("last_changed"), "gezien": a.get("last_time_reachable"),
            })
            apparaten[-1]["prive"], apparaten[-1]["fabrikant"] = herkomst(apparaten[-1]["mac"])
            return
        if soort not in ("deco", "client") or a.get("source_type") != "router":
            return
        thuis = s.get("state") == "home"
        if soort == "deco":
            naam = str(a.get("friendly_name") or eid)
            if naam.lower().endswith(" deco"):
                naam = naam[:-5]
            decos.append({
                "id": eid, "naam": naam, "mac": _mac(a.get("mac")), "ip": a.get("ip") or a.get("ip_address"),
                "model": a.get("device_model"), "hoofd": bool(a.get("master")), "aan": thuis,
                "internet": a.get("internet_online"), "via": a.get("deco_device") if isinstance(a.get("deco_device"), str) else None,
                "verbinding": _verbinding(a.get("connection_type")), "versie": a.get("sw_version"),
            })
        else:
            down, up = _mbit(a.get("down_kilobytes_per_s")), _mbit(a.get("up_kilobytes_per_s"))
            apparaten.append({
                "id": eid, "naam": str(a.get("ui_device_name") or a.get("host_name") or a.get("friendly_name") or eid),
                "host": a.get("host_name"), "mac": _mac(a.get("mac")), "ip": a.get("ip") or a.get("ip_address"),
                "verbinding": _verbinding(a.get("connection_type")), "gast": a.get("interface") == "guest",
                "deco": a.get("deco_device") if isinstance(a.get("deco_device"), str) else None, "modem": False, "online": thuis,
                "down": round(down, 3) if thuis else 0, "up": round(up, 3) if thuis else 0,
                "sinds": s.get("last_changed"),
            })
            apparaten[-1]["prive"], apparaten[-1]["fabrikant"] = herkomst(apparaten[-1]["mac"])


class Netwerk(threading.Thread):
    def __init__(self, app, data_dir, demo=False):
        super().__init__(daemon=True, name="netwerk")
        self.app, self.demo = app, demo
        self.lock = threading.Lock()
        self.pad = os.path.join(data_dir, "netwerk.json")
        self.cfg = {"bekend": {}, "offline_melding": [], "nieuw_melding": True, "gezien": {}, "begonnen": None, "namen": {}}
        try:
            with open(self.pad, encoding="utf-8") as f:
                self.cfg.update(json.load(f))
        except (OSError, ValueError):
            pass
        self.db = sqlite3.connect(os.path.join(data_dir, "netwerk.db"), check_same_thread=False)
        with self.lock:
            self.db.execute("CREATE TABLE IF NOT EXISTS verkeer (datum TEXT, mac TEXT, vak INTEGER, som REAL, n INTEGER, "
                            "PRIMARY KEY (datum, mac, vak))")
            self.db.commit()
        self._weg = {}        # mac -> sinds wanneer offline (tijd.time())
        self._gemeld = set()  # macs waarvoor de offline-melding al is verstuurd
        self._vorig = None
        self._uit, self._uit_t = [], 0
        self._buf = {}            # (datum, mac, vak) -> [som, n], nog niet weggeschreven
        self._vuil, self._geschreven = False, time.time()
        self._demo_uit = ["device_tracker.a", "device_tracker.b", "device_tracker.c"] if demo else []
        if demo:
            self._demo_vullen()

    # --- opslag --------------------------------------------------------------

    def _bewaar(self):
        tmp = self.pad + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(self.cfg, f, ensure_ascii=False)
        os.replace(tmp, self.pad)

    def bewaar(self, body):
        mac = _mac(body.get("mac"))
        with self.lock:
            if mac and "bekend" in body:
                if body["bekend"]:
                    self.cfg["bekend"][mac] = True
                else:
                    self.cfg["bekend"].pop(mac, None)
                    g = self.cfg["gezien"].setdefault(mac, {})
                    g["oud"] = False
                    g["eerst"] = g.get("eerst") or time.time()
            if mac and "offline_melding" in body:
                lijst = set(self.cfg["offline_melding"])
                (lijst.add if body["offline_melding"] else lijst.discard)(mac)
                self.cfg["offline_melding"] = sorted(lijst)
            if mac and "naam" in body:
                naam = str(body.get("naam") or "").strip()[:60]
                namen = self.cfg.setdefault("namen", {})
                if naam:
                    namen[mac] = naam
                else:
                    namen.pop(mac, None)
            if "nieuw_melding" in body:
                self.cfg["nieuw_melding"] = bool(body["nieuw_melding"])
            self._bewaar()
        return {"ok": True}

    # --- meten ---------------------------------------------------------------

    def run(self):
        time.sleep(20)
        while True:
            try:
                self._meet()
            except Exception as e:  # Home Assistant even niet bereikbaar: volgende minuut weer
                log.debug("netwerk niet gemeten: %s", e)
            time.sleep(STAP)

    def _states(self):
        home = self.app.home
        return home.states() if home else {}

    def _meet(self):
        if self.demo:
            return
        decos, apparaten = self._lijst()
        if not decos and not apparaten:
            return
        self._namen(apparaten)
        nu = dt.datetime.now(TZ)
        datum, vak = nu.date().isoformat(), (nu.hour * 60 + nu.minute) // VAK
        nieuw = []
        with self.lock:
            eerste_keer = not self.cfg.get("begonnen")
            if eerste_keer:
                self.cfg["begonnen"] = time.time()
            eerste_modem = not self.cfg.get("begonnen_modem") and any(x.get("modem") for x in apparaten)
            if eerste_modem:
                self.cfg["begonnen_modem"] = time.time()
            for x in apparaten:
                if not x["mac"]:
                    continue
                if x["online"] and not x.get("modem"):
                    b = self._buf.setdefault((datum, x["mac"], vak), [0.0, 0])
                    b[0] += x["down"] + x["up"]
                    b[1] += 1
                g = self.cfg["gezien"].get(x["mac"])
                if g is None:
                    oud = eerste_keer or (eerste_modem and x.get("modem"))
                    self.cfg["gezien"][x["mac"]] = {"eerst": time.time(), "oud": oud, "naam": x["naam"]}
                    if not oud:
                        nieuw.append(x)
                    self._vuil = True
                elif x["online"] and g.get("naam") != x["naam"]:
                    g["naam"] = x["naam"]
                    self._vuil = True
            # Schijf sparen: verkeer en instellingen eens per 15 minuten wegschrijven (of meteen bij iets nieuws)
            if self._vuil or time.time() - self._geschreven >= SCHRIJF_ELKE:
                self._schrijf(nu)
        self._meldingen(apparaten, nieuw)

    def _schrijf(self, nu=None):
        """Verkeer uit het geheugen naar de database en de instellingen naar schijf (onder self.lock)."""
        nu = nu or dt.datetime.now(TZ)
        for (datum, mac, vak), (som, n) in self._buf.items():
            self.db.execute("INSERT INTO verkeer VALUES (?, ?, ?, ?, ?) ON CONFLICT(datum, mac, vak) "
                            "DO UPDATE SET som = som + excluded.som, n = n + excluded.n", (datum, mac, vak, som, n))
        self._buf.clear()
        self.db.execute("DELETE FROM verkeer WHERE datum < ?", ((nu.date() - dt.timedelta(days=7)).isoformat(),))
        self.db.commit()
        self._bewaar()
        self._vuil, self._geschreven = False, time.time()

    def afsluiten(self):
        with self.lock:
            try:
                self._schrijf()
            except Exception as e:
                log.warning("netwerk niet weggeschreven: %s", e)

    def _meldingen(self, apparaten, nieuw):
        notifier = getattr(self.app, "notifier", None)
        if not notifier:
            return
        if self.cfg.get("nieuw_melding"):
            for x in nieuw:
                notifier.stuur("Nieuw apparaat op je netwerk",
                               f"{x['naam']} · {x['deco'] or ''} · {x['ip'] or ''}".strip(" ·"))
        volgen = set(self.cfg.get("offline_melding") or [])
        nu = time.time()
        for x in apparaten:
            if x["mac"] not in volgen:
                continue
            if x["online"]:
                if x["mac"] in self._gemeld:
                    notifier.stuur(f"{x['naam']} is weer online", f"Via {x['deco'] or 'je netwerk'}")
                self._weg.pop(x["mac"], None)
                self._gemeld.discard(x["mac"])
            else:
                sinds = self._weg.setdefault(x["mac"], nu)
                if nu - sinds >= OFFLINE_NA * 60 and x["mac"] not in self._gemeld:
                    self._gemeld.add(x["mac"])
                    notifier.stuur(f"{x['naam']} is offline", f"Al {OFFLINE_NA} minuten niet meer op je netwerk")

    # --- uitgeschakelde trackers (entity registry) -----------------------------

    PLATFORMS = ("tplink_deco", "nmap_tracker")

    def _ws(self):
        import ha_import
        token = getattr(self.app, "ha_token", None)
        if not token:
            raise RuntimeError("geen toegang tot Home Assistant")
        return ha_import.HomeAssistant(token)

    def uitgeschakeld(self, vers=False):
        """Trackers van de Deco- en Nmap-integratie die Home Assistant zelf heeft uitgezet."""
        if self.demo:
            return list(self._demo_uit)
        if not vers and time.time() - self._uit_t < 120:
            return self._uit
        try:
            ha = self._ws()
            try:
                lijst = ha.call({"type": "config/entity_registry/list"}) or []
            finally:
                ha.close()
            self._uit = [e["entity_id"] for e in lijst if e.get("platform") in self.PLATFORMS
                         and e.get("entity_id", "").startswith("device_tracker.") and e.get("disabled_by") == "integration"]
        except Exception as e:
            log.info("uitgeschakelde trackers niet opgehaald: %s", e)
            self._uit = []
        self._uit_t = time.time()
        return self._uit

    def inschakelen(self):
        ids = self.uitgeschakeld(vers=True)
        if self.demo:
            n = len(self._demo_uit)
            self._demo_uit = []
            return {"ok": True, "aantal": n}
        if not ids:
            return {"ok": True, "aantal": 0}
        ha = self._ws()
        try:
            for eid in ids:
                ha.call({"type": "config/entity_registry/update", "entity_id": eid, "disabled_by": None})
        finally:
            ha.close()
        log.info("netwerk: %d trackers ingeschakeld", len(ids))
        self._uit, self._uit_t = [], time.time()
        return {"ok": True, "aantal": len(ids)}

    # --- voor de app -----------------------------------------------------------

    def _lijst(self):
        """Deco's en apparaten, aangevuld met wat de app van Nmap-apparaten onthoudt.

        Ziet Nmap een apparaat even niet, of herlaadt de integratie, dan geeft Home Assistant
        geen IP, MAC en 'laatst gezien' meer mee. Dan gebruiken we wat we eerder zagen."""
        st = self._states()
        decos, apparaten = uit_states(st)
        nu = dt.datetime.now(TZ)
        with self.lock:
            cache = self.cfg.setdefault("nmap", {})
            gezien = set()
            for x in apparaten:
                if not x.get("modem"):
                    continue
                gezien.add(x["id"])
                vorig = cache.get(x["id"]) or {}
                laatst = x.get("gezien") or (nu.isoformat() if x["online"] else vorig.get("laatst"))
                cache[x["id"]] = {"mac": x["mac"], "ip": x["ip"], "ha_naam": x.get("ha_naam"), "laatst": laatst}
            deco_macs = {x["mac"] for x in apparaten if not x.get("modem")} | {d["mac"] for d in decos}
            for eid, c in list(cache.items()):
                s_ = st.get(eid)
                if eid in gezien or s_ is None or not c.get("mac") or c["mac"] in deco_macs:
                    continue
                naam = str((s_.get("attributes") or {}).get("friendly_name") or c.get("ha_naam") or eid)
                x = {"id": eid, "naam": "Unknown" if _AUTO_NAAM.match(naam) else naam, "host": None, "ha_naam": naam,
                     "mac": c["mac"], "ip": c.get("ip"), "verbinding": None, "gast": False, "deco": None, "modem": True,
                     "online": s_.get("state") == "home" or _recent(c.get("laatst")), "down": 0, "up": 0,
                     "sinds": s_.get("last_changed"), "gezien": c.get("laatst")}
                x["prive"], x["fabrikant"] = herkomst(x["mac"])
                apparaten.append(x)
        apparaten.sort(key=lambda x: (-(x["down"] + x["up"]), x["naam"].lower()))
        return decos, apparaten

    def _namen(self, apparaten):
        """Eigen namen uit de app gaan voor op de naam uit de Deco-app of Home Assistant."""
        namen = self.cfg.get("namen") or {}
        for x in apparaten:
            eigen = namen.get(x["mac"])
            x["naam_bron"] = x.get("ha_naam") or x["naam"]
            x["eigen_naam"] = bool(eigen)
            if eigen:
                x["naam"] = eigen
        return apparaten

    def _extra(self, x):
        mac = x["mac"]
        g = self.cfg["gezien"].get(mac) or {}
        x["bekend"] = bool(self.cfg["bekend"].get(mac)) or bool(g.get("oud"))
        x["nieuw"] = (not x["bekend"]) and bool(g.get("eerst")) and time.time() - g["eerst"] < NIEUW_UREN * 3600
        x["eerst"] = g.get("eerst")
        x["melding"] = mac in (self.cfg.get("offline_melding") or [])
        return x

    def overzicht(self):
        decos, apparaten = self._lijst()
        self._namen(apparaten)
        if not decos and not apparaten:
            return {"ok": True, "gevonden": False}
        with self.lock:
            apparaten = [self._extra(x) for x in apparaten]
        nieuw = sorted((x for x in apparaten if x["nieuw"]), key=lambda x: -(x["eerst"] or 0))
        online = [x for x in apparaten if x["online"]]
        for d in decos:
            hier = [x for x in online if x["deco"] == d["naam"]]
            d["down"] = round(sum(x["down"] for x in hier), 3)
            d["up"] = round(sum(x["up"] for x in hier), 3)
            d["aantal"] = len(hier)
            d["mbit"] = round(sum(x["down"] + x["up"] for x in hier), 2)
        return {
            "ok": True, "gevonden": True, "decos": decos, "apparaten": apparaten,
            "nieuw": [{"mac": x["mac"], "naam": x["naam"], "deco": x["deco"], "verbinding": x["verbinding"],
                       "eerst": dt.datetime.fromtimestamp(x["eerst"], TZ).isoformat()} for x in nieuw],
            "online": len(online), "mbit": round(sum(x["down"] + x["up"] for x in online), 2),
            "down": round(sum(x["down"] for x in online), 3), "up": round(sum(x["up"] for x in online), 3),
            "nieuw_melding": bool(self.cfg.get("nieuw_melding")),
            "uit": len(self.uitgeschakeld()),
            "modem": sum(1 for x in online if x.get("modem")),
            "melden_kan": bool(getattr(getattr(self.app, "notifier", None), "cfg", {}).get("doel")),
        }

    def apparaat(self, mac):
        mac = _mac(mac)
        _, apparaten = self._lijst()
        self._namen(apparaten)
        x = next((a for a in apparaten if a["mac"] == mac), None)
        if not x:
            raise ValueError("apparaat niet gevonden")
        with self.lock:
            self._extra(x)
            datum = dt.datetime.now(TZ).date().isoformat()
            rijen = self.db.execute("SELECT vak, som, n FROM verkeer WHERE datum = ? AND mac = ?", (datum, mac)).fetchall()
            per = {v: [som, n] for v, som, n in rijen}
            for (d_, m_, v), (som, n) in self._buf.items():
                if d_ == datum and m_ == mac:
                    p_ = per.setdefault(v, [0.0, 0]); p_[0] += som; p_[1] += n
            rijen = [(v, som, n) for v, (som, n) in per.items()]
        staven = [None] * (24 * 60 // VAK)
        for vak, som, n in rijen:
            if 0 <= vak < len(staven):
                staven[vak] = round(som / max(1, n), 2)
        x["vandaag"] = staven
        x["vak_min"] = VAK
        x["eerst"] = dt.datetime.fromtimestamp(x["eerst"], TZ).isoformat() if x.get("eerst") else None
        return x

    # --- demo ------------------------------------------------------------------

    def _demo_vullen(self):
        nu = dt.datetime.now(TZ)
        datum, tot = nu.date().isoformat(), (nu.hour * 60 + nu.minute) // VAK
        _, apparaten = uit_states(self._states())
        with self.lock:
            for x in apparaten:
                if not x["online"]:
                    continue
                basis = 0.2 + (x["down"] + x["up"]) / 3
                for v in range(tot + 1):
                    uur = v * VAK / 60
                    golf = max(0.0, math.sin((uur - 6) / 16 * math.pi))
                    self.db.execute("INSERT OR REPLACE INTO verkeer VALUES (?, ?, ?, ?, 1)",
                                    (datum, x["mac"], v, round(basis * golf * random.uniform(.2, 1.6), 2)))
                self.cfg["gezien"].setdefault(x["mac"], {"eerst": time.time() - 86400 * 30, "oud": True, "naam": x["naam"]})
            g = self.cfg["gezien"].get("DE:MO:00:00:00:99")
            if g:
                g["eerst"], g["oud"] = time.time() - 3 * 3600, False
            self.cfg["begonnen"] = self.cfg.get("begonnen") or time.time()
            self.db.commit()


def demo_states(zet):
    """Nep-Deco's en -apparaten voor DemoHome."""
    import datetime as _d
    sinds = (_d.datetime.now(_d.timezone.utc) - _d.timedelta(hours=1, minutes=20)).isoformat()
    decos = [("meterkast", "Meterkast", True, None, "10:27:F5:53:A5:00", "192.168.178.116"),
             ("slaapkamer_peter_monique", "Slaapkamer Peter & Monique", False, ["band5", "wired"], "10:27:F5:53:A6:00", "192.168.178.117"),
             ("slaapkamer_sander", "Slaapkamer Sander", False, "band5", "10:27:F5:53:A7:00", "192.168.178.118")]
    for sl, naam, hoofd, ct, mac, ip in decos:
        zet(f"device_tracker.{sl}_deco", "home", friendly_name=f"{naam} Deco", source_type="router", device_type="deco", mac=mac.replace(":", "-"),
            ip=ip, device_model="M4R", master=hoofd, internet_online=True, connection_type=ct, sw_version="1.6.1 Build 20231228",
            deco_device=None if hoofd else "Meterkast")
    apparaten = [
        ("Meterkast", "Apple TV", "wired", 16.2, 0.4, "192.168.178.31", True),
        ("Meterkast", "Google Nest Hub", "band5", 0.2, 0, "192.168.178.62", True),
        ("Meterkast", "Apple Watch van Monique", "band2_4", 0, 0, "192.168.178.36", True),
        ("Meterkast", "Bosch kookplaat", "band5", 0, 0, "192.168.178.82", True),
        ("Meterkast", "LG OLED65G1", "band5", 0, 0, "192.168.178.40", True),
        ("Slaapkamer Sander", "iPhone van Sander", "band5", 1.8, 0.2, "192.168.178.88", True),
        ("Slaapkamer Sander", "Tado Bridge X", "band2_4", 0, 0, "192.168.178.41", True),
        ("Slaapkamer Sander", "HomeWizard P1", "band2_4", 0, 0, "192.168.178.45", True),
        ("Slaapkamer Sander", "PlayStation 5", "band5", 0, 0, "192.168.178.91", False),
        ("Slaapkamer Peter & Monique", "MacBook Pro", "band5", 0.5, 0.1, "192.168.178.54", True),
        ("Slaapkamer Peter & Monique", "iPhone 16 Pro Max van Peter", "band5", 0.2, 0, "192.168.178.77", True),
        ("Slaapkamer Peter & Monique", "iPad", "band5", 0, 0, "192.168.178.78", True),
        ("Slaapkamer Peter & Monique", "Galaxy-A54", "band5", 0.4, 0.1, "192.168.178.99", True),
        ("Slaapkamer Sander", "Unknown", "band5", 0.3, 0, "192.168.178.93", True),
        ("Meterkast", "Unknown", "band5", 0, 0, "192.168.178.94", True),
    ]
    for naam, mac, ip, aan in (("Philips Lighting BV 1C:35:BB", "ec:b5:fa:1c:35:bb", "192.168.178.21", True),
                               ("Raspberry Pi Trading 3A:12:8F", "dc:a6:32:3a:12:8f", "192.168.178.157", True),
                               ("NAS", "6c:1f:f7:11:22:33", "192.168.178.124", True),
                               ("Enphase Energy 44:55:66", "00:1d:c0:44:55:66", "192.168.178.50", True),
                               ("Apple TV", "DE:MO:00:00:00:00", "192.168.178.31", True)):
        zet(f"device_tracker.nmap_{ip.replace('.', '_')}", "home" if aan else "not_home", friendly_name=naam, source_type="router",
            ip=ip, mac=mac, last_time_reachable="2027-01-01T16:22:27+01:00", reason="arp-response")
    for i, (deco, naam, ct, down, up, ip, aan) in enumerate(apparaten):
        mac = {"Galaxy-A54": "DE-MO-00-00-00-99"}.get(naam, f"DE-MO-00-00-00-{i:02d}")
        if naam == "Unknown":
            mac = "70-F0-88-12-34-56" if deco == "Slaapkamer Sander" else "7E-FD-FC-46-50-F3"
        sl = deco.lower().replace(" & ", "_").replace(" ", "_")
        zet(f"device_tracker.{sl}_deco_{naam.lower().replace(' ', '_')}_{i}", "home" if aan else "not_home", friendly_name=f"{deco} Deco {naam}",
            source_type="router", device_type="client", mac=mac, ip=ip, host_name=naam, ui_device_name=naam, connection_type=ct,
            interface="main", down_kilobytes_per_s=down * 125, up_kilobytes_per_s=up * 125, deco_device=deco,
            _last_changed=sinds)
