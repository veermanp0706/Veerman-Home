"""Opslag in SQLite: gemiddelden per minuut en prijzen per uur."""

import datetime as dt
import sqlite3
import threading
import time

from timeutil import TZ

SCHEMA = """
CREATE TABLE IF NOT EXISTS minute (
    ts   INTEGER PRIMARY KEY,  -- begin van de minuut, epoch-seconden (UTC)
    pv   REAL,                 -- gemiddeld vermogen in watt
    load REAL,
    grid REAL,                 -- positief = afname
    batt REAL,                 -- positief = ontladen
    soc  REAL,
    n    INTEGER               -- aantal metingen in de minuut
);
CREATE TABLE IF NOT EXISTS hour_import (
    ts       INTEGER PRIMARY KEY,  -- begin van het uur (UTC), uit Home Assistant
    pv       REAL,                 -- kWh in dat uur
    load     REAL,
    import   REAL,
    export   REAL,
    batt_in  REAL,
    batt_out REAL,
    soc      REAL                  -- gemiddelde laadtoestand in procent
);
CREATE TABLE IF NOT EXISTS kwartier (
    -- metingen ouder dan BEWAAR_MINUTEN dagen, samengevat per kwartier (sommen in wattminuut)
    ts INTEGER PRIMARY KEY, n INTEGER,
    pv REAL, load REAL, imp REAL, exp REAL, b_out REAL, b_in REAL,
    pv_house REAL, batt_house REAL, batt_in_pv REAL,
    soc REAL, soc_eerst REAL, soc_laatst REAL, soc_max REAL
);
CREATE TABLE IF NOT EXISTS p1_uur (
    ts     INTEGER PRIMARY KEY,  -- begin van het uur (UTC)
    import REAL,                 -- kWh afgenomen volgens de P1-meter (slimme meter)
    export REAL                  -- kWh teruggeleverd
);
CREATE TABLE IF NOT EXISTS panel_day (
    day    TEXT,     -- datum (lokale tijd)
    serial TEXT,     -- serienummer van de omvormer
    wh     REAL,     -- opbrengst die dag in Wh
    bron   TEXT,
    PRIMARY KEY (day, serial)
);
CREATE TABLE IF NOT EXISTS meta (
    key   TEXT PRIMARY KEY,
    value TEXT
);
CREATE TABLE IF NOT EXISTS price (
    ts      INTEGER PRIMARY KEY,  -- begin van het uur, epoch-seconden (UTC)
    epex    REAL,                 -- beursprijs in euro per kWh, excl. btw
    source  TEXT,
    fetched INTEGER
);
"""


WM = 60000  # kWh naar wattminuut (de eenheid van hourly())
EIGEN_MIN = 30  # vanaf zoveel eigen meetminuten in een uur gaan de eigen metingen voor


def hour_from_kwh(pv, load, imp, exp, b_in, b_out):
    """Een uur uit Home Assistant in dezelfde vorm als een uur uit eigen metingen.
    Binnen het uur is niet te zien wat gelijktijdig liep; we nemen aan dat zon eerst
    naar het huis gaat, dan de batterij het huis aanvult, en zonoverschot de batterij laadt."""
    pv, load, imp, exp, b_in, b_out = (x or 0.0 for x in (pv, load, imp, exp, b_in, b_out))
    pv_house = min(pv, load)
    batt_house = min(b_out, max(load - pv_house, 0.0))
    batt_in_pv = min(b_in, max(pv - pv_house, 0.0))
    return {
        "load": load * WM, "pv": pv * WM, "import": imp * WM, "export": exp * WM,
        "batt_out": b_out * WM, "batt_in": b_in * WM,
        "pv_house": pv_house * WM, "batt_house": batt_house * WM, "batt_in_pv": batt_in_pv * WM,
        "minutes": 60,
    }


GAT_DREMPEL = 0.2   # kWh per dag; kleinere verschillen met Home Assistant laten we liggen
GAT_SLEUTELS = (("import", 2, 1), ("export", 3, -1), ("pv", 0, 1))  # sleutel, plek in de rij uit Home Assistant, teken voor het huisverbruik


def vul_gaten(out, uit_ha):
    """Energie die de app niet zag, alsnog meetellen.

    Lag de app (of heel Home Assistant) een tijd stil, dan mist de app die uren. De tellers van
    Enphase lopen gewoon door: Home Assistant zet de energie van zo'n stilstand in het eerste uur
    daarna. Op uren waar de app zelf mat, gaan de eigen metingen voor, en dan raakte die energie
    zoek. Daarom vergelijken we per dag het totaal met Home Assistant. Is er meer dan
    GAT_DREMPEL verschil én waren er uren zonder (volledige) eigen meting, dan verdelen we het
    verschil over die uren, naar rato van de gemiste minuten. Zonder gaten laten we alles staan:
    dan is een verschil geen gemiste energie."""
    if not uit_ha:
        return
    dagen = {}
    for ts in uit_ha:
        dagen.setdefault(dt.datetime.fromtimestamp(ts, TZ).date(), []).append(ts)
    for dag, ha_uren in dagen.items():
        if len(ha_uren) < 20:
            continue  # Home Assistant heeft deze dag niet volledig
        begin = int(dt.datetime.combine(dag, dt.time(), TZ).timestamp())
        eind = int(dt.datetime.combine(dag + dt.timedelta(days=1), dt.time(), TZ).timestamp())
        uren = range(begin, eind, 3600)
        if begin > time.time() - 3 * 3600 or eind > time.time():
            continue  # vandaag: Home Assistant loopt nog achter
        gaten = {}
        for ts in uren:
            e = out.get(ts)
            mist = 60 - min(60, (e or {}).get("minutes") or 0)
            if mist >= 5:
                gaten[ts] = mist
        if not gaten:
            continue
        totaal_gemist = sum(gaten.values())
        for sleutel, i, teken in GAT_SLEUTELS:
            ha = sum((uit_ha[ts][i] or 0.0) for ts in ha_uren)
            eigen = sum((out[ts][sleutel] or 0.0) / WM for ts in uren if ts in out)
            verschil = ha - eigen
            if verschil <= GAT_DREMPEL:
                continue
            for ts, mist in gaten.items():
                e = out.get(ts)
                if e is None:
                    e = out[ts] = {k: 0.0 for k in ("load", "pv", "import", "export", "batt_out", "batt_in",
                                                    "pv_house", "batt_house", "batt_in_pv")}
                    e["minutes"] = 0
                extra = verschil * mist / totaal_gemist * WM
                e[sleutel] = (e[sleutel] or 0.0) + extra
                # het huis verbruikte wat er extra binnenkwam (de batterij laten we zoals gemeten)
                e["load"] = max(0.0, (e["load"] or 0.0) + teken * extra)
                if sleutel == "pv":
                    e["pv_house"] = (e["pv_house"] or 0.0) + extra


def pas_p1_toe(out, p1):
    """Afname en teruglevering van de P1-meter (de slimme meter) gaan voor op die van Enphase.
    Zon en batterij blijven van Enphase; het huisverbruik rekenen we daarmee opnieuw uit:
    huis = zon + afname - teruglevering + uit batterij - in batterij."""
    for ts, (imp, exp) in p1.items():
        if imp is None:
            continue
        e = out.get(ts)
        if e is None:
            continue  # zonder zon en batterij van Enphase is het huisverbruik niet uit te rekenen
        e["import"] = imp * WM
        e["export"] = (exp or 0.0) * WM
        load = (e["pv"] or 0) + e["import"] - e["export"] + (e["batt_out"] or 0) - (e["batt_in"] or 0)
        e["load"] = max(0.0, load)
        e["pv_house"] = min(e["pv_house"] or 0, e["load"])
        e["batt_house"] = min(e["batt_house"] or 0, max(e["load"] - e["pv_house"], 0.0))


def p1_per_uur(per_hour, p1):
    """Zelfde, voor de vorm van calc.energy_by_hour (kWh)."""
    for ts, (imp, exp) in p1.items():
        e = per_hour.get(ts)
        if e is None or imp is None:
            continue
        e["import"], e["export"] = imp, exp or 0.0
        e["load"] = max(0.0, e["pv"] + imp - (exp or 0.0) + e["batt_out"] - e["batt_in"])


BEWAAR_MINUTEN = 90  # dagen; daarna samengevat per kwartier
SCHRIJF_ELKE = 600  # metingen per minuut eens per 10 minuten in één keer naar de SD-kaart


class Storage:
    """SQLite op de SD-kaart. Om die te sparen gaan de metingen per minuut eerst naar een tabel
    in het geheugen (temp.minute_nieuw) en eens per 10 minuten in één keer naar de kaart.
    De tijdelijke view 'minute' toont beide, zodat alle zoekopdrachten gewoon blijven werken."""

    def __init__(self, path):
        self._lock = threading.Lock()
        self._db = sqlite3.connect(path, check_same_thread=False)
        self._db.execute("PRAGMA journal_mode=WAL")
        self._db.execute("PRAGMA synchronous=NORMAL")
        self._db.execute("PRAGMA temp_store=MEMORY")
        self._db.executescript(SCHEMA)
        self._db.executescript("""
            CREATE TEMP TABLE IF NOT EXISTS minute_nieuw (
                ts INTEGER PRIMARY KEY, pv REAL, load REAL, grid REAL, batt REAL, soc REAL, n INTEGER);
            CREATE TEMP VIEW IF NOT EXISTS minute AS
                SELECT ts, pv, load, grid, batt, soc, n FROM main.minute
                 WHERE ts NOT IN (SELECT ts FROM temp.minute_nieuw)
                UNION ALL
                SELECT ts, pv, load, grid, batt, soc, n FROM temp.minute_nieuw;
            -- Alle eigen metingen in één vorm: per minuut (recent) en per kwartier (ouder).
            -- Bedragen in wattminuut, n = aantal minuten.
            CREATE TEMP VIEW IF NOT EXISTS meting AS
                SELECT ts, 1 AS n, pv, load, MAX(grid, 0) AS imp, MAX(-grid, 0) AS exp,
                       MAX(batt, 0) AS b_out, MAX(-batt, 0) AS b_in,
                       MIN(pv, load) AS pv_house,
                       MIN(MAX(batt, 0), MAX(load - MIN(pv, load), 0)) AS batt_house,
                       MIN(MAX(-batt, 0), MAX(pv - load, 0)) AS batt_in_pv,
                       soc, soc AS soc_eerst, soc AS soc_laatst, soc AS soc_max
                  FROM minute
                UNION ALL
                SELECT ts, n, pv, load, imp, exp, b_out, b_in, pv_house, batt_house, batt_in_pv,
                       soc, soc_eerst, soc_laatst, soc_max
                  FROM main.kwartier;
        """)
        self._db.commit()
        self._geschreven = time.time()

    def write_minute(self, ts, pv, load, grid, batt, soc, n):
        with self._lock:
            self._db.execute(
                "INSERT OR REPLACE INTO temp.minute_nieuw (ts, pv, load, grid, batt, soc, n) VALUES (?,?,?,?,?,?,?)",
                (ts, pv, load, grid, batt, soc, n),
            )
            if time.time() - self._geschreven >= SCHRIJF_ELKE:
                self._schrijf_weg()

    def _schrijf_weg(self):
        self._db.execute("INSERT OR REPLACE INTO main.minute SELECT ts, pv, load, grid, batt, soc, n FROM temp.minute_nieuw")
        self._db.execute("DELETE FROM temp.minute_nieuw")
        self._db.commit()
        self._geschreven = time.time()

    def schrijf_weg(self):
        """Alles wat nog in het geheugen staat naar de kaart (bij afsluiten)."""
        with self._lock:
            self._schrijf_weg()

    def minutes(self, start, end):
        with self._lock:
            cur = self._db.execute(
                "SELECT ts, pv, load, grid, batt, soc FROM minute WHERE ts >= ? AND ts < ? ORDER BY ts",
                (start, end),
            )
            return [
                {"ts": r[0], "pv": r[1], "load": r[2], "grid": r[3], "batt": r[4], "soc": r[5]}
                for r in cur.fetchall()
            ]

    def set_prices(self, items, source, fetched):
        with self._lock:
            self._db.executemany(
                "INSERT OR REPLACE INTO price (ts, epex, source, fetched) VALUES (?,?,?,?)",
                [(ts, epex, source, fetched) for ts, epex in items],
            )
            self._db.commit()

    def prices(self, start, end):
        with self._lock:
            cur = self._db.execute("SELECT ts, epex FROM price WHERE ts >= ? AND ts < ? ORDER BY ts", (start, end))
            return {r[0]: r[1] for r in cur.fetchall()}

    def hourly(self, start, end):
        """Energie per uur in wattminuut, uitgesplitst naar herkomst en bestemming."""
        sql = """
            SELECT ts - (ts % 3600) AS h,
                   SUM(load), SUM(pv), SUM(imp), SUM(exp), SUM(b_out), SUM(b_in),
                   SUM(pv_house), SUM(batt_house), SUM(batt_in_pv), SUM(n)
            FROM meting WHERE ts >= ? AND ts < ?
            GROUP BY h ORDER BY h
        """
        keys = ("load", "pv", "import", "export", "batt_out", "batt_in", "pv_house", "batt_house", "batt_in_pv", "minutes")
        with self._lock:
            rows = self._db.execute(sql, (start, end)).fetchall()
            imp = self._db.execute(
                "SELECT ts, pv, load, import, export, batt_in, batt_out FROM hour_import WHERE ts >= ? AND ts < ?",
                (start, end),
            ).fetchall()
        out = {r[0]: dict(zip(keys, r[1:])) for r in rows}
        # Eigen metingen gaan voor. Mist er een stukje van het uur (herstart, haperende gateway),
        # dan schalen we de eigen metingen op naar een heel uur. Alleen waar de app minder dan
        # een half uur mat, gebruiken we het uurtotaal uit Home Assistant.
        uit_ha = {ts: (pv, load, imp_, exp, b_in, b_out) for ts, pv, load, imp_, exp, b_in, b_out in imp}
        for ts, e in out.items():
            n = e["minutes"] or 0
            if EIGEN_MIN <= n < 60:
                f = 60 / n
                for k in keys[:-1]:
                    e[k] = (e[k] or 0) * f
        for ts, waarden in uit_ha.items():
            eigen = out.get(ts)
            if eigen and (eigen["minutes"] or 0) >= EIGEN_MIN:
                continue
            out[ts] = hour_from_kwh(*waarden)
        vul_gaten(out, uit_ha)
        pas_p1_toe(out, self.p1_uren(start, end))
        return dict(sorted(out.items()))

    def quarterly(self, start, end):
        """Energie per kwartier in kWh: wat binnenkwam (zon, batterij, net) en waar het heen ging.
        Uren waarvoor alleen Home Assistant-gegevens zijn, worden gelijk over vier kwartieren verdeeld."""
        sql = """
            SELECT ts - (ts % 900) AS q,
                   SUM(pv), SUM(load), SUM(imp), SUM(exp), SUM(b_out), SUM(b_in), SUM(n)
            FROM meting WHERE ts >= ? AND ts < ?
            GROUP BY q ORDER BY q
        """
        with self._lock:
            rows = self._db.execute(sql, (start, end)).fetchall()
            imp = self._db.execute(
                "SELECT ts, pv, load, import, export, batt_in, batt_out FROM hour_import WHERE ts >= ? AND ts < ?",
                (start, end),
            ).fetchall()
        out, per_uur = {}, {}
        for q, pv, load, imp_, exp, b_out, b_in, n in rows:
            out[q] = {"zon": (pv or 0) / WM, "huis": (load or 0) / WM, "net": (imp_ or 0) / WM, "terug": (exp or 0) / WM,
                      "bat_uit": (b_out or 0) / WM, "bat_in": (b_in or 0) / WM, "uur": False}
            per_uur[q - q % 3600] = per_uur.get(q - q % 3600, 0) + n
        for h, n in per_uur.items():
            if EIGEN_MIN <= n < 60:  # eigen metingen opschalen, zoals bij hourly()
                f = 60 / n
                for q in range(h, h + 3600, 900):
                    if q in out:
                        for k in ("zon", "huis", "net", "terug", "bat_uit", "bat_in"):
                            out[q][k] *= f
        for ts, pv, load, imp_, exp, b_in, b_out in imp:
            if per_uur.get(ts, 0) >= EIGEN_MIN:
                continue
            for i in range(4):
                out[ts + i * 900] = {"zon": (pv or 0) / 4, "huis": (load or 0) / 4, "net": (imp_ or 0) / 4, "terug": (exp or 0) / 4,
                                     "bat_uit": (b_out or 0) / 4, "bat_in": (b_in or 0) / 4, "uur": True}
        return out

    def write_panel_days(self, rows):
        with self._lock:
            self._db.executemany("INSERT OR REPLACE INTO panel_day (day, serial, wh, bron) VALUES (?,?,?,?)", rows)
            self._db.commit()

    def panel_day(self, day):
        with self._lock:
            return self._db.execute("SELECT serial, wh FROM panel_day WHERE day = ?", (day,)).fetchall()

    def panel_totals(self):
        with self._lock:
            return self._db.execute("SELECT serial, SUM(wh) FROM panel_day GROUP BY serial").fetchall()

    def write_import(self, rows):
        with self._lock:
            self._db.executemany(
                "INSERT OR REPLACE INTO hour_import (ts, pv, load, import, export, batt_in, batt_out, soc) VALUES (?,?,?,?,?,?,?,?)",
                rows,
            )
            self._db.commit()

    def meta(self, key, value=None):
        with self._lock:
            if value is not None:
                r = self._db.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
                if not r or r[0] != str(value):   # alleen schrijven als het verandert
                    self._db.execute("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", (key, str(value)))
                    self._db.commit()
                return str(value)
            r = self._db.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
            return r[0] if r else None

    def clear_import(self):
        with self._lock:
            self._db.execute("DELETE FROM hour_import")
            self._db.commit()

    def samenvatten(self, dagen=None):
        """Metingen per minuut ouder dan BEWAAR_MINUTEN dagen samenvatten per kwartier.
        Eén keer per nacht, per dag in één schrijfactie. Na de eerste keer wordt het bestand één
        keer verkleind (VACUUM); daarna hergebruikt SQLite de vrijgekomen ruimte."""
        dagen = BEWAAR_MINUTEN if dagen is None else dagen
        grens = int(time.time()) - dagen * 86400
        grens -= grens % 900
        totaal = 0
        while True:
            with self._lock:
                r = self._db.execute("SELECT MIN(ts) FROM main.minute WHERE ts < ?", (grens,)).fetchone()
            if not r or r[0] is None:
                break
            begin = r[0] - r[0] % 900
            eind = min(begin + 86400, grens)
            with self._lock:
                rijen = self._db.execute(
                    "SELECT ts, pv, load, grid, batt, soc FROM main.minute WHERE ts >= ? AND ts < ? ORDER BY ts",
                    (begin, eind)).fetchall()
                per = {}
                for ts, pv, load, grid, batt, soc in rijen:
                    pv, load, grid, batt = pv or 0.0, load or 0.0, grid or 0.0, batt or 0.0
                    q = ts - ts % 900
                    k = per.setdefault(q, [0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, [], None, None, None])
                    ph = min(pv, load)
                    k[0] += 1
                    k[1] += pv; k[2] += load; k[3] += max(grid, 0); k[4] += max(-grid, 0)
                    k[5] += max(batt, 0); k[6] += max(-batt, 0)
                    k[7] += ph; k[8] += min(max(batt, 0), max(load - ph, 0)); k[9] += min(max(-batt, 0), max(pv - load, 0))
                    if soc is not None:
                        k[10].append(soc)
                        if k[11] is None:
                            k[11] = soc
                        k[12] = soc
                        k[13] = soc if k[13] is None else max(k[13], soc)
                uit = [(q, k[0], *k[1:10], (sum(k[10]) / len(k[10])) if k[10] else None, k[11], k[12], k[13]) for q, k in per.items()]
                self._db.executemany("INSERT OR REPLACE INTO kwartier VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", uit)
                self._db.execute("DELETE FROM main.minute WHERE ts >= ? AND ts < ?", (begin, eind))
                self._db.commit()
            totaal += len(rijen)
        if totaal and self.meta("verkleind") != "1":
            with self._lock:
                self._db.execute("VACUUM")
            self.meta("verkleind", "1")
        return totaal

    def write_p1(self, rows):
        with self._lock:
            self._db.executemany("INSERT OR REPLACE INTO p1_uur (ts, import, export) VALUES (?,?,?)", rows)
            self._db.commit()

    def p1_bereik(self):
        with self._lock:
            r = self._db.execute("SELECT MIN(ts), MAX(ts), COUNT(*) FROM p1_uur").fetchone()
        return (r[0], r[1], r[2] or 0) if r else (None, None, 0)

    def p1_uren(self, start, end):
        with self._lock:
            rows = self._db.execute("SELECT ts, import, export FROM p1_uur WHERE ts >= ? AND ts < ?", (start, end)).fetchall()
        return {ts: (imp, exp) for ts, imp, exp in rows}

    def import_range(self):
        with self._lock:
            r = self._db.execute("SELECT MIN(ts), MAX(ts), COUNT(*) FROM hour_import").fetchone()
        return (r[0], r[1], r[2] or 0) if r else (None, None, 0)

    def soc_series(self, start, end, step=600):
        with self._lock:
            cur = self._db.execute(
                "SELECT ts - (ts % ?) AS t, AVG(soc) FROM meting WHERE ts >= ? AND ts < ? AND soc IS NOT NULL GROUP BY t ORDER BY t",
                (step, start, end),
            )
            eigen = [(r[0], r[1]) for r in cur.fetchall()]
            uren = self._db.execute(
                "SELECT ts, soc FROM hour_import WHERE ts >= ? AND ts < ? AND soc IS NOT NULL ORDER BY ts", (start, end)
            ).fetchall()
        gemeten = {t - t % 3600 for t, _ in eigen}
        extra = [(ts + 1800, v) for ts, v in uren if ts not in gemeten]  # midden van het uur
        return sorted(eigen + extra)

    def first_soc_at_least(self, start, end, level):
        with self._lock:
            r = self._db.execute(
                "SELECT MIN(ts) FROM meting WHERE ts >= ? AND ts < ? AND soc_max >= ?", (start, end, level)
            ).fetchone()
            m = self._db.execute("SELECT MAX(soc_max) FROM meting WHERE ts >= ? AND ts < ?", (start, end)).fetchone()
        return (r[0] if r else None), (m[0] if m else None)

    def import_rows(self, start, end):
        with self._lock:
            return self._db.execute(
                "SELECT ts, pv, load, import, export, batt_in, batt_out, soc FROM hour_import WHERE ts >= ? AND ts < ? ORDER BY ts",
                (start, end)).fetchall()

    def minutes_per_hour(self, start, end):
        with self._lock:
            return dict(self._db.execute(
                "SELECT ts - (ts % 3600), SUM(n) FROM meting WHERE ts >= ? AND ts < ? GROUP BY ts - (ts % 3600)",
                (start, end)).fetchall())

    def own_load_hours(self, min_minutes=50):
        """Huisverbruik per heel uur (kWh) uit de eigen metingen, alleen uren die (bijna) helemaal gemeten zijn."""
        with self._lock:
            return self._db.execute(
                "SELECT ts - (ts % 3600) AS h, SUM(load) / SUM(n), SUM(n) FROM meting GROUP BY h HAVING SUM(n) >= ?",
                (min_minutes,)).fetchall()

    def own_soc_near(self, ts, before, window=7200):
        """De eigen gemeten laadtoestand vlak vóór (of vlak na) een moment."""
        with self._lock:
            if before:
                r = self._db.execute("SELECT soc_laatst FROM meting WHERE ts < ? AND ts >= ? AND soc_laatst IS NOT NULL ORDER BY ts DESC LIMIT 1",
                                     (ts, ts - window)).fetchone()
            else:
                r = self._db.execute("SELECT soc_eerst FROM meting WHERE ts >= ? AND ts < ? AND soc_eerst IS NOT NULL ORDER BY ts LIMIT 1",
                                     (ts, ts + window)).fetchone()
        return r[0] if r else None

    def soc_edges(self, start, end):
        with self._lock:
            a = self._db.execute(
                "SELECT soc_eerst FROM meting WHERE ts >= ? AND ts < ? AND soc_eerst IS NOT NULL ORDER BY ts LIMIT 1", (start, end)
            ).fetchone()
            b = self._db.execute(
                "SELECT soc_laatst FROM meting WHERE ts >= ? AND ts < ? AND soc_laatst IS NOT NULL ORDER BY ts DESC LIMIT 1", (start, end)
            ).fetchone()
            if a is None:
                a = self._db.execute(
                    "SELECT soc FROM hour_import WHERE ts >= ? AND ts < ? AND soc IS NOT NULL ORDER BY ts LIMIT 1", (start, end)
                ).fetchone()
                b = self._db.execute(
                    "SELECT soc FROM hour_import WHERE ts >= ? AND ts < ? AND soc IS NOT NULL ORDER BY ts DESC LIMIT 1", (start, end)
                ).fetchone()
        return (a[0] if a else None), (b[0] if b else None)

    def first_ts(self):
        with self._lock:
            r = self._db.execute("SELECT MIN(ts) FROM meting").fetchone()
            h = self._db.execute("SELECT MIN(ts) FROM hour_import").fetchone()
        firsts = [x[0] for x in (r, h) if x and x[0] is not None]
        return min(firsts) if firsts else None
