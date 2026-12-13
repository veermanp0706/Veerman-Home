"""Warmte van Stadsverwarming Purmerend (SVP), uit het klantportaal Mijn SVP.

SVP heeft geen openbare koppeling. De app doet wat het portaal in je browser ook doet:
inloggen en per dag de warmte per uur opvragen. Zuinig, zodat SVP er geen last van heeft:
  - één sessie die blijft bestaan; opnieuw inloggen alleen als die verlopen is (hoogstens 1x per uur);
  - elk uur één verzoek voor vandaag, en gisteren nog één keer de volgende ochtend;
  - de historie één keer, op een rustig tempo (één dag per 15 seconden, hoogstens 40 per uur);
  - dagen die al binnen zijn, worden nooit opnieuw opgehaald;
  - bij fouten steeds langer wachten (15 minuten tot 6 uur); bij een fout wachtwoord helemaal stoppen.
De buitentemperatuur komt van Open-Meteo.
"""

import datetime as dt
import http.cookiejar
import json
import logging
import math
import os
import random
import re
import sqlite3
import threading
import time
import urllib.parse
import urllib.request

from timeutil import TZ

log = logging.getLogger("warmte")

BASIS = os.environ.get("SVP_BASIS", "https://mijn.svpbv.nl")
AGENT = "VeermanHome/{versie} (prive, 1 huishouden)"
ANONIEM_CSRF = "T6C+9iB49TLra4jEsMeSckDMNhQ="

# Adres en apiVersion van de onderdelen van het portaal die we gebruiken. Verandert SVP het
# portaal, dan zoekt de app de nieuwe apiVersion zelf op in de scripts van het portaal.
DIENSTEN = {
    "login": ("/screenservices/CustomerPortal/Common/Login/ActionDoLogin", "h2Av296a8uiyCqJ3GG4paA",
              "CustomerPortal.Common.Login.mvc.js", "Common.Login"),
    "dag": ("/screenservices/Consumption_CW/WebBlocks/DayOverview/DataActionGetChartData", "c4Xnnb2eEFmkw7enMYqLGQ",
            "Consumption_CW.WebBlocks.DayOverview.mvc.js", "MainFlow.Consumption"),
    "standen": ("/screenservices/Consumption_CW/WebBlocks/OverviewMecomsData_DumbMeter/DataActionGetChartData", "7ADsXYPyGnXmo4JsnSpOdQ",
                "Consumption_CW.WebBlocks.OverviewMecomsData_DumbMeter.mvc.js", "MainFlow.Consumption"),
}

# Tarieven per periode: SVP past ze elk jaar per 1 januari aan. Het vastrecht is een prijs per dag.
# Standaard de tariefkaart van SVP 2026 (€ 649,39 per jaar = € 1,7792 per dag).
STANDAARD = {"gebruikersnaam": "", "wachtwoord": "",
             "tarieven": [{"vanaf": "2026-01-01", "prijs_gj": 40.97, "vast_dag": 1.7792}]}
HISTORIE_PAUZE = 15        # seconden tussen twee dagen historie
HISTORIE_PER_UUR = 40      # hoogstens zoveel dagen historie per uur
LEEG_STOP = 21             # zoveel lege dagen achter elkaar: daar begint de historie
HISTORIE_START = dt.date(2020, 1, 1)


class InlogFout(Exception):
    pass


class PortaalFout(Exception):
    pass


class Portaal:
    """Mijn SVP, zoals de browser het gebruikt."""

    def __init__(self, gebruikersnaam, wachtwoord, versie, teller=None):
        self.gebruikersnaam, self.wachtwoord = gebruikersnaam, wachtwoord
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))
        self.agent = AGENT.format(versie=versie)
        self.module = None
        self.api = {k: v[1] for k, v in DIENSTEN.items()}
        self.ingelogd = False
        self.laatste_login = 0
        self.teller = teller  # telt verzoeken (voor de status en voor tests)

    def _verzoek(self, pad, data=None, csrf=None):
        if self.teller is not None:
            self.teller.append(time.time())
        kop = {"User-Agent": self.agent, "Accept": "application/json"}
        body = None
        if data is not None:
            body = json.dumps(data).encode()
            kop["Content-Type"] = "application/json; charset=UTF-8"
            kop["X-CSRFToken"] = csrf or ANONIEM_CSRF
        req = urllib.request.Request(BASIS + pad, data=body, headers=kop, method="POST" if body else "GET")
        with self.opener.open(req, timeout=30) as r:
            tekst = r.read().decode("utf-8", "replace")
        return tekst

    def _csrf(self):
        for c in self.jar:
            if c.name == "nr2Users":
                m = re.search(r"crf=([^;]+)", urllib.parse.unquote(c.value))
                if m:
                    return m.group(1)
        return ANONIEM_CSRF

    def _moduleversie(self, opnieuw=False):
        if self.module and not opnieuw:
            return self.module
        self.module = json.loads(self._verzoek("/moduleservices/moduleversioninfo"))["versionToken"]
        return self.module

    def _zoek_api(self, sleutel):
        """De apiVersion van een onderdeel opnieuw opzoeken (na een update van het portaal)."""
        pad, _, script, _ = DIENSTEN[sleutel]
        info = json.loads(self._verzoek("/moduleservices/moduleinfo"))
        urls = [u for u in info.get("manifest", {}).get("urlVersions", {}) if u.endswith(script)]
        if not urls:
            raise PortaalFout("het portaal van SVP is veranderd: onderdeel niet gevonden")
        js = self._verzoek(urls[0])
        m = re.search(re.escape(pad.lstrip("/")) + r'", "([\w-]+)"', js)
        if not m:
            raise PortaalFout("het portaal van SVP is veranderd: versie niet gevonden")
        self.api[sleutel] = m.group(1)
        log.info("SVP: nieuwe versie van %s gevonden", sleutel)

    def _roep(self, sleutel, extra, csrf=None, poging=0):
        pad, _, _, view = DIENSTEN[sleutel]
        body = {"versionInfo": {"moduleVersion": self._moduleversie(), "apiVersion": self.api[sleutel]}, "viewName": view}
        body.update(extra)
        js = json.loads(self._verzoek(pad, body, csrf))
        vi = js.get("versionInfo") or {}
        if poging == 0 and (vi.get("hasModuleVersionChanged") or vi.get("hasApiVersionChanged")):
            if vi.get("hasModuleVersionChanged"):
                self._moduleversie(opnieuw=True)
            if vi.get("hasApiVersionChanged"):
                self._zoek_api(sleutel)
            return self._roep(sleutel, extra, csrf, 1)
        return js

    def login(self):
        if time.time() - self.laatste_login < 3600 and self.laatste_login:
            raise PortaalFout("sessie verlopen; opnieuw inloggen kan pas over een uur")
        self.laatste_login = time.time()
        self.jar.clear()
        js = self._roep("login", {"inputParameters": {"Username": self.gebruikersnaam, "Password": self.wachtwoord, "RememberLogin": True}})
        fout = js.get("exception")
        if fout:
            if "Login" in str(fout.get("name")) or "password" in str(fout.get("message", "")).lower():
                raise InlogFout("gebruikersnaam of wachtwoord klopt niet")
            raise PortaalFout(str(fout.get("message") or fout.get("name")))
        self.ingelogd = True

    def _data(self, sleutel, variabelen):
        if not self.ingelogd:
            self.login()
        for poging in range(2):
            js = self._roep(sleutel, {"screenData": {"variables": variabelen}}, self._csrf())
            fout = js.get("exception")
            if not fout and "data" in js:
                return js["data"]
            if poging == 0 and fout and re.search(r"NotRegistered|Unauthori|Session|Security|Login", str(fout.get("name")), re.I):
                self.ingelogd = False
                self.login()
                continue
            raise PortaalFout(str((fout or {}).get("message") or "onverwacht antwoord van Mijn SVP"))
        raise PortaalFout("onverwacht antwoord van Mijn SVP")

    def dag(self, datum):
        """De warmte per uur (24 waarden in GJ) op een dag."""
        d = self._data("dag", {"Date": datum.isoformat(), "IsInitialized": True, "TotalConsumption": "0", "IsMobile": False,
                               "_isMobileInDataFetchStatus": 1, "IsScroll": False, "_isScrollInDataFetchStatus": 1,
                               "ChangeBoolean": False, "_changeBooleanInDataFetchStatus": 1})
        uren = [0.0] * 24
        for item in (d.get("ChartData") or {}).get("List") or []:
            try:
                h = int(str(item.get("Label", ""))[:2])
                uren[h] = float(item.get("Value") or 0)
            except (ValueError, IndexError):
                continue
        return uren

    def standen(self):
        d = self._data("standen", {})
        out = []
        for x in (d.get("MeterData") or {}).get("List") or []:
            if x.get("IsForecast"):
                continue
            out.append({"van": str(x["StartDateTime"])[:10], "tot": str(x["EndDateTime"])[:10], "gj": float(x["Value"])})
        return sorted(out, key=lambda x: x["van"])


class Warmte(threading.Thread):
    def __init__(self, app, data_dir, versie, demo=False):
        super().__init__(daemon=True, name="warmte")
        self.app = app
        self.demo = demo
        self.versie = versie
        self.pad_cfg = os.path.join(data_dir, "svp.json")
        self.cfg = dict(STANDAARD)
        try:
            with open(self.pad_cfg, encoding="utf-8") as f:
                self.cfg.update(json.load(f))
        except (OSError, ValueError):
            pass
        if "prijs_gj" in self.cfg or "vast_jaar" in self.cfg:  # instellingen van 1.7.0 omzetten
            oud = {"vanaf": "2026-01-01", "prijs_gj": float(self.cfg.pop("prijs_gj", 40.97) or 0),
                   "vast_dag": round(float(self.cfg.pop("vast_jaar", 649.39) or 0) / 365, 4)}
            if not self.cfg.get("tarieven") or self.cfg["tarieven"] == STANDAARD["tarieven"]:
                self.cfg["tarieven"] = [oud]
        self.cfg["tarieven"] = sorted(self.cfg.get("tarieven") or STANDAARD["tarieven"], key=lambda x: x["vanaf"])
        self.db = sqlite3.connect(os.path.join(data_dir, "warmte.db"), check_same_thread=False)
        self.db.executescript("""
            CREATE TABLE IF NOT EXISTS uur (ts INTEGER PRIMARY KEY, gj REAL);
            CREATE TABLE IF NOT EXISTS dag (datum TEXT PRIMARY KEY, opgehaald INTEGER, definitief INTEGER);
            CREATE TABLE IF NOT EXISTS temp (ts INTEGER PRIMARY KEY, c REAL);
            CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
        """)
        self.lock = threading.Lock()
        self.wakker = threading.Event()
        self.status, self.fout = "uit", None
        self.laatst = None
        self.verzoeken = []      # tijdstippen van verzoeken aan SVP (laatste 24 uur)
        self.portaal = None
        self.wacht_tot = 0
        self.backoff = 0
        if demo:
            self._demo_vullen()

    # --- instellingen -------------------------------------------------------------------

    def ingesteld(self):
        return bool(self.cfg.get("gebruikersnaam") and self.cfg.get("wachtwoord"))

    def instellingen(self):
        c = {k: v for k, v in self.cfg.items() if k != "wachtwoord"}
        c["wachtwoord_gezet"] = bool(self.cfg.get("wachtwoord"))
        return c

    def bewaar(self, nieuw):
        oud_login = (self.cfg.get("gebruikersnaam"), self.cfg.get("wachtwoord"))
        for k in ("gebruikersnaam", "wachtwoord"):
            if k in nieuw and nieuw[k] is not None:
                v = str(nieuw[k]).strip() if k == "gebruikersnaam" else str(nieuw[k])
                if k == "wachtwoord" and v == "":
                    continue  # leeg veld: wachtwoord niet wijzigen
                self.cfg[k] = v
        if nieuw.get("wis"):
            self.cfg["gebruikersnaam"] = self.cfg["wachtwoord"] = ""
        if isinstance(nieuw.get("tarieven"), list):
            tarieven = {}
            for x in nieuw["tarieven"]:
                try:
                    vanaf = dt.date.fromisoformat(str(x.get("vanaf"))).isoformat()
                    tarieven[vanaf] = {"vanaf": vanaf, "prijs_gj": max(0.0, _getal(x.get("prijs_gj"))),
                                       "vast_dag": max(0.0, _getal(x.get("vast_dag")))}
                except (ValueError, TypeError):
                    continue
            if tarieven:
                self.cfg["tarieven"] = sorted(tarieven.values(), key=lambda x: x["vanaf"])
        with open(self.pad_cfg, "w", encoding="utf-8") as f:
            json.dump(self.cfg, f)
        try:
            os.chmod(self.pad_cfg, 0o600)
        except OSError:
            pass
        if (self.cfg.get("gebruikersnaam"), self.cfg.get("wachtwoord")) != oud_login:
            self.portaal = None
            self.status, self.fout = ("wachten", None) if self.ingesteld() else ("uit", None)
            self.wacht_tot = self.backoff = 0
            self.wakker.set()
        return self.instellingen()

    def test(self):
        """Eén keer inloggen en vandaag ophalen (de knop 'Verbinding testen')."""
        if self.demo:
            return {"ok": True}
        if not self.ingesteld():
            return {"ok": False, "fout": "vul eerst je gebruikersnaam en wachtwoord in"}
        if self.verzoeken and time.time() - self.verzoeken[-1] < 30:
            return {"ok": self.status == "klaar", "fout": "even wachten: de app sprak SVP net nog"}
        try:
            p = self._portaal()
            p.laatste_login = 0
            p.ingelogd = False
            uren = p.dag(dt.datetime.now(TZ).date())
            self._bewaar_dag(dt.datetime.now(TZ).date(), uren, definitief=False)
            self.status, self.fout = "klaar", None
            self.wakker.set()
            return {"ok": True}
        except InlogFout as e:
            self.status, self.fout = "inlog_fout", str(e)
            return {"ok": False, "fout": str(e)}
        except Exception as e:
            return {"ok": False, "fout": str(e)}

    def _portaal(self):
        if not self.portaal:
            self.portaal = Portaal(self.cfg["gebruikersnaam"], self.cfg["wachtwoord"], self.versie, self.verzoeken)
        return self.portaal

    # --- opslag ---------------------------------------------------------------------------

    def _bewaar_dag(self, datum, uren, definitief):
        s = int(dt.datetime.combine(datum, dt.time(0), TZ).timestamp())
        rijen = []
        for h, v in enumerate(uren):
            ts = int(dt.datetime.combine(datum, dt.time(h), TZ).timestamp())
            rijen.append((ts, v))
        with self.lock:
            self.db.executemany("INSERT OR REPLACE INTO uur (ts, gj) VALUES (?, ?)", rijen)
            self.db.execute("INSERT OR REPLACE INTO dag (datum, opgehaald, definitief) VALUES (?, ?, ?)",
                            (datum.isoformat(), int(time.time()), 1 if definitief else 0))
            self.db.commit()
        return s

    def _meta(self, k, v=None):
        with self.lock:
            if v is not None:
                self.db.execute("INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)", (k, json.dumps(v)))
                self.db.commit()
                return v
            r = self.db.execute("SELECT v FROM meta WHERE k = ?", (k,)).fetchone()
            return json.loads(r[0]) if r else None

    def _dag_status(self, datum):
        with self.lock:
            r = self.db.execute("SELECT opgehaald, definitief FROM dag WHERE datum = ?", (datum.isoformat(),)).fetchone()
        return r

    # --- ophalen --------------------------------------------------------------------------

    def run(self):
        time.sleep(25)
        while True:
            if self.demo:
                self.status = "klaar"
                self.wakker.wait(3600)
                self.wakker.clear()
                continue
            try:
                self._temperatuur()
            except Exception as e:
                log.debug("buitentemperatuur niet opgehaald: %s", e)
            if self.ingesteld() and self.status != "inlog_fout" and time.time() >= self.wacht_tot:
                try:
                    self.status = "bezig"
                    self._ronde()
                    self.status, self.fout = "klaar", None
                    self.laatst = time.time()
                    self.backoff = 0
                except InlogFout as e:
                    self.status, self.fout = "inlog_fout", str(e)
                    log.warning("SVP: %s; de app probeert het niet opnieuw tot je de gegevens aanpast", e)
                except Exception as e:
                    self.backoff = min(6 * 3600, max(900, self.backoff * 2))
                    self.wacht_tot = time.time() + self.backoff
                    self.status, self.fout = "fout", str(e)
                    log.warning("SVP: warmte niet opgehaald (%s); opnieuw over %d minuten", e, self.backoff // 60)
            self.verzoeken[:] = [t for t in self.verzoeken if t > time.time() - 86400]
            # wakker worden een paar minuten na het hele uur (met wat spreiding)
            nu = time.time()
            volgende = nu - nu % 3600 + 3600 + 300 + random.randint(0, 600)
            self.wakker.wait(max(60, volgende - nu))
            self.wakker.clear()

    def _ronde(self):
        p = self._portaal()
        nu = dt.datetime.now(TZ)
        vandaag = nu.date()
        # 1. vandaag
        self._bewaar_dag(vandaag, p.dag(vandaag), definitief=False)
        # 2. gisteren en eergisteren tot ze definitief zijn (SVP vult soms later aan)
        for terug in (1, 2):
            d = vandaag - dt.timedelta(days=terug)
            st = self._dag_status(d)
            if st and st[1]:
                continue
            if st and st[0] and time.time() - st[0] < 6 * 3600:
                continue
            time.sleep(HISTORIE_PAUZE)
            self._bewaar_dag(d, p.dag(d), definitief=(terug == 2 or nu.hour >= 12))
        # 3. meterstanden per jaar: één keer per dag
        if self._meta("standen_dag") != vandaag.isoformat():
            time.sleep(HISTORIE_PAUZE)
            self._meta("standen", p.standen())
            self._meta("standen_dag", vandaag.isoformat())
        # 4. historie, rustig
        self._historie(p, vandaag)

    def _historie(self, p, vandaag):
        if self._meta("historie_klaar"):
            return
        d = vandaag - dt.timedelta(days=3)
        leeg = self._meta("historie_leeg") or 0
        gedaan = 0
        while d >= HISTORIE_START and gedaan < HISTORIE_PER_UUR:
            st = self._dag_status(d)
            if st and st[1]:
                d -= dt.timedelta(days=1)
                continue
            time.sleep(HISTORIE_PAUZE)
            uren = p.dag(d)
            self._bewaar_dag(d, uren, definitief=True)
            gedaan += 1
            leeg = leeg + 1 if sum(uren) <= 0 else 0
            self._meta("historie_leeg", leeg)
            if leeg >= LEEG_STOP:
                break
            d -= dt.timedelta(days=1)
        if leeg >= LEEG_STOP or d < HISTORIE_START:
            self._meta("historie_klaar", True)
            log.info("SVP: historie compleet")

    # --- buitentemperatuur ------------------------------------------------------------------

    def _locatie(self):
        adv = getattr(self.app, "advisor", None)
        if adv:
            try:
                return adv._haal_locatie()
            except Exception:
                return None
        return None

    def _temperatuur(self):
        """Elk uur de laatste dagen; daarnaast één keer per maand terug de historie (archief)."""
        if time.time() - (self._meta("temp_t") or 0) < 3000:
            return
        loc = self._locatie()
        if not loc:
            return
        lat, lon = loc
        url = (f"https://api.open-meteo.com/v1/forecast?latitude={lat:.3f}&longitude={lon:.3f}&hourly=temperature_2m"
               f"&timezone=UTC&timeformat=unixtime&past_days=7&forecast_days=1")
        self._temp_bewaar(_get_json(url))
        self._meta("temp_t", time.time())
        # archief: steeds één maand verder terug, tot de oudste dag met warmte
        with self.lock:
            oudste = self.db.execute("SELECT MIN(ts) FROM uur WHERE gj > 0").fetchone()[0]
        tot = self._meta("temp_archief_tot") or (dt.datetime.now(TZ).date() - dt.timedelta(days=6)).isoformat()
        tot_d = dt.date.fromisoformat(tot)
        if oudste and tot_d > dt.datetime.fromtimestamp(oudste, TZ).date():
            van_d = tot_d - dt.timedelta(days=31)
            url = (f"https://archive-api.open-meteo.com/v1/archive?latitude={lat:.3f}&longitude={lon:.3f}&hourly=temperature_2m"
                   f"&timezone=UTC&timeformat=unixtime&start_date={van_d.isoformat()}&end_date={tot_d.isoformat()}")
            self._temp_bewaar(_get_json(url))
            self._meta("temp_archief_tot", van_d.isoformat())

    def _temp_bewaar(self, d):
        h = d.get("hourly") or {}
        rijen = [(int(t), float(c)) for t, c in zip(h.get("time", []), h.get("temperature_2m", [])) if c is not None]
        with self.lock:
            self.db.executemany("INSERT OR REPLACE INTO temp (ts, c) VALUES (?, ?)", rijen)
            self.db.commit()

    # --- opvragen voor de app -------------------------------------------------------------------

    def _uren(self, start, eind):
        with self.lock:
            w = dict(self.db.execute("SELECT ts, gj FROM uur WHERE ts >= ? AND ts < ?", (start, eind)).fetchall())
            t = dict(self.db.execute("SELECT ts, c FROM temp WHERE ts >= ? AND ts < ?", (start, eind)).fetchall())
        return w, t

    def _per_dag(self, van, tot):
        """{datum: (gj, gemiddelde temperatuur)} voor dagen in [van, tot)."""
        s = int(dt.datetime.combine(van, dt.time(0), TZ).timestamp())
        e = int(dt.datetime.combine(tot, dt.time(0), TZ).timestamp())
        w, t = self._uren(s, e)
        out = {}
        for ts, v in w.items():
            d = dt.datetime.fromtimestamp(ts, TZ).date()
            g = out.setdefault(d, [0.0, [], 0])
            g[0] += v or 0
            g[2] += 1
        for ts, c in t.items():
            d = dt.datetime.fromtimestamp(ts, TZ).date()
            if d in out:
                out[d][1].append(c)
        return {d: (round(g[0], 3), round(sum(g[1]) / len(g[1]), 1) if g[1] else None) for d, g in out.items()}

    def _regressie(self, periode, d, staven, vandaag):
        """Warmte tegen de buitentemperatuur, voor dezelfde periode als de grafiek erboven:
        dag = per uur van die dag, maand = per dag van die maand, jaar = per dag van het stookjaar.
        Vandaag telt alleen mee bij 'dag' (een halve dag zou de lijn scheeftrekken)."""
        if periode == "dag":
            pts = [(x["temp"], x["gj"]) for x in staven if x.get("temp") is not None and x.get("gj") is not None]
            eenheid, minimaal = "uur", 8
        else:
            if periode == "maand":
                van = d.replace(day=1)
                tot = (van + dt.timedelta(days=32)).replace(day=1)
            else:
                van = stookjaar_begin(d)
                tot = dt.date(van.year + 1, 3, 1)
            dagen = self._per_dag(van, min(tot, vandaag))
            pts = [(tmp, gj) for gj, tmp in dagen.values() if tmp is not None]
            eenheid, minimaal = "dag", 7
        if len(pts) < minimaal:
            return {"te_weinig": True, "eenheid": eenheid, "periode": periode}
        n = len(pts)
        mx, my = sum(p[0] for p in pts) / n, sum(p[1] for p in pts) / n
        sxx = sum((p[0] - mx) ** 2 for p in pts)
        if sxx < 0.5:
            return {"te_weinig": True, "eenheid": eenheid, "periode": periode, "vlak": True}
        b = sum((p[0] - mx) * (p[1] - my) for p in pts) / sxx
        a = my - b * mx
        return {"punten": [{"temp": x, "gj": y} for x, y in pts], "per_graad": round(-b, 4), "bij_nul": round(max(a, 0), 3),
                "a": round(a, 4), "b": round(b, 5), "eenheid": eenheid, "periode": periode, "n": n}

    def tarief_op(self, d):
        t = self.cfg["tarieven"]
        geldig = [x for x in t if x["vanaf"] <= d.isoformat()]
        return geldig[-1] if geldig else t[0]

    def _kosten(self, per_dag, tot_vandaag):
        """Warmte- en vaste kosten over dagen {datum: gj}; vastrecht alleen voor dagen tot en met vandaag."""
        warmte = sum((gj or 0) * self.tarief_op(d)["prijs_gj"] for d, gj in per_dag.items())
        vast = sum(self.tarief_op(d)["vast_dag"] for d in per_dag if d <= tot_vandaag)
        return round(warmte, 2), round(vast, 2)

    def api(self, periode="dag", datum=None):
        vandaag = dt.datetime.now(TZ).date()
        try:
            d = dt.date.fromisoformat(datum) if datum else vandaag
        except ValueError:
            d = vandaag
        tarief = self.tarief_op(d)
        uit = {"status": self.status, "fout": self.fout, "ingesteld": self.ingesteld() or self.demo,
               "prijs_gj": tarief["prijs_gj"], "vast_dag": tarief["vast_dag"], "periode": periode, "datum": d.isoformat(),
               "bijgewerkt": self._bijgewerkt(), "verzoeken_24u": len([t for t in self.verzoeken if t > time.time() - 86400])}
        if periode == "maand":
            van = d.replace(day=1)
            tot = (van + dt.timedelta(days=32)).replace(day=1)
            dagen = self._per_dag(van, tot)
            uit["staven"] = [{"label": str(x.day), "datum": x.isoformat(), "gj": dagen.get(x, (None, None))[0],
                              "temp": dagen.get(x, (None, None))[1]} for x in _dagen(van, tot)]
            per_dag = {x: dagen[x][0] for x in dagen}
            # vergelijken met dezelfde dagen vorig jaar (een lopende maand alleen tot en met vandaag)
            vorig_van = van.replace(year=van.year - 1)
            vorig_tot = (vorig_van + dt.timedelta(days=32)).replace(day=1)
            lopend = van <= vandaag < tot
            if lopend:
                vorig_tot = min(vorig_tot, vorig_van + dt.timedelta(days=vandaag.day))
            vorig = self._per_dag(vorig_van, vorig_tot)
            nodig = vandaag.day if lopend else 20
            uit["vorig_jaar"] = round(sum(v[0] for v in vorig.values()), 3) if len(vorig) >= min(nodig, 20) and (not lopend or vandaag.day >= 3) else None
            uit["vorig_jaar_tot_dag"] = vandaag.day if lopend else None
        elif periode == "jaar":
            # stookjaar van SVP: 1 maart tot 1 maart
            van = stookjaar_begin(d)
            tot = dt.date(van.year + 1, 3, 1)
            dagen = self._per_dag(van, tot)
            maanden = []
            for i in range(12):
                m = (2 + i) % 12 + 1
                jaar = van.year if m >= 3 else van.year + 1
                sel = [v for k, v in dagen.items() if k.month == m and k.year == jaar]
                temps = [v[1] for v in sel if v[1] is not None]
                maanden.append({"label": str(m), "maand": m, "jaar": jaar, "gj": round(sum(v[0] for v in sel), 3) if sel else None,
                                "temp": round(sum(temps) / len(temps), 1) if temps else None})
            uit["staven"] = maanden
            uit["stookjaar"] = {"van": van.isoformat(), "tot": tot.isoformat()}
            per_dag = {x: dagen[x][0] for x in dagen}
        else:
            s = int(dt.datetime.combine(d, dt.time(0), TZ).timestamp())
            w, t = self._uren(s, s + 25 * 3600)
            uren = []
            for h in range(24):
                ts = int(dt.datetime.combine(d, dt.time(h), TZ).timestamp())
                uren.append({"label": f"{h:02d}", "uur": h, "gj": w.get(ts), "temp": t.get(ts)})
            if d == vandaag:
                # Vandaag: uren die nog moeten komen hebben nog geen meting (SVP geeft daar 0).
                # De laatste uren met 0 zijn vaak nog niet doorgegeven: die tellen ook nog niet mee.
                nu_uur = dt.datetime.now(TZ).hour
                laatste = max((x["uur"] for x in uren if x["uur"] < nu_uur and (x["gj"] or 0) > 0), default=-1)
                for x in uren:
                    if x["uur"] >= nu_uur or x["uur"] > laatste:
                        x["gj"] = None
            uit["staven"] = uren
            per_dag = {d: sum((x["gj"] or 0) for x in uren)} if any(x["gj"] is not None for x in uren) else {}
            gist = self._per_dag(d - dt.timedelta(days=1), d).get(d - dt.timedelta(days=1))
            uit["gisteren"] = gist[0] if gist else None
            if d == vandaag:
                nu_uur = dt.datetime.now(TZ).hour
                uit["gisteren_tot_nu"] = (round(sum((w2 or 0) for w2 in self._uren(s - 86400, s - 86400 + nu_uur * 3600)[0].values()), 3)
                                          if gist else None)
        geldig = [x["gj"] for x in uit["staven"] if x["gj"] is not None]
        temps = [x["temp"] for x in uit["staven"] if x.get("temp") is not None]
        uit["totaal"] = round(sum(geldig), 3) if geldig else None
        for x in uit["staven"]:
            if x["gj"] is None:
                x["kosten"] = None
            elif periode == "jaar":
                x["kosten"] = None  # per maand: hieronder
            else:
                x["kosten"] = round(x["gj"] * self.tarief_op(dt.date.fromisoformat(x["datum"]) if "datum" in x else d)["prijs_gj"], 3)
        if periode == "jaar":
            for x in uit["staven"]:
                sel = {k: v for k, v in per_dag.items() if k.month == x["maand"] and k.year == x["jaar"]}
                x["kosten"] = self._kosten(sel, vandaag)[0] if sel else None
        warmte_k, vast_k = self._kosten(per_dag, vandaag)
        uit["kosten"] = warmte_k if uit["totaal"] is not None else None
        uit["vast"] = vast_k if per_dag else None
        uit["temp_gem"] = round(sum(temps) / len(temps), 1) if temps else None
        uit["regressie"] = self._regressie(periode, d, uit["staven"], vandaag)
        uit["jaren"] = self._jaren(vandaag)
        uit["tarieven"] = self.cfg["tarieven"]
        return uit

    def _bijgewerkt(self):
        with self.lock:
            r = self.db.execute("SELECT MAX(opgehaald) FROM dag").fetchone()
        return dt.datetime.fromtimestamp(r[0], TZ).strftime("%H:%M") if r and r[0] else None

    def _jaren(self, vandaag):
        standen = self._meta("standen") or []
        # Perioden van meterstand tot meterstand samenvoegen per meetjaar (maart tot maart). Een tussentijdse
        # meterstand (bijvoorbeeld bij een nieuwe meter) knipt een jaar anders in twee stukken.
        per_jaar = {}
        for s in standen:
            if s["gj"] <= 0:
                continue
            van, tot = dt.date.fromisoformat(s["van"]), dt.date.fromisoformat(s["tot"])
            jaar = stookjaar_begin(van + (tot - van) / 2).year
            g = per_jaar.setdefault(jaar, {"van": s["van"], "tot": s["tot"], "gj": 0.0, "delen": 0})
            g["van"], g["tot"] = min(g["van"], s["van"]), max(g["tot"], s["tot"])
            g["gj"] += s["gj"]
            g["delen"] += 1
        jaren = [{"van": g["van"], "tot": g["tot"], "gj": round(g["gj"], 3), "jaar": j, "delen": g["delen"]}
                 for j, g in sorted(per_jaar.items())]
        # het lopende stookjaar: vanaf de laatste meterstand (meestal 1 maart)
        begin = stookjaar_begin(vandaag)
        if standen and dt.date.fromisoformat(standen[-1]["tot"]) <= vandaag:
            begin = max(begin, dt.date.fromisoformat(standen[-1]["tot"])) if dt.date.fromisoformat(standen[-1]["tot"]) > begin - dt.timedelta(days=60) else begin
        dagen = self._per_dag(begin, vandaag + dt.timedelta(days=1))
        per_dag = {d: v[0] for d, v in dagen.items()}
        # vastrecht telt elke dag, ook dagen zonder gegevens
        for d in _dagen(begin, vandaag + dt.timedelta(days=1)):
            per_dag.setdefault(d, 0.0)
        warmte_k, vast_k = self._kosten(per_dag, vandaag)
        lopend = round(sum(v[0] for v in dagen.values()), 3) if dagen else None
        return {"standen": jaren[-6:], "lopend": {"van": begin.isoformat(), "gj": lopend, "warmte": warmte_k, "vast": vast_k,
                "kosten": round(warmte_k + vast_k, 2) if lopend is not None else None}}

    def samenvatting(self):
        """Voor het blok op Klimaat."""
        if not (self.ingesteld() or self.demo):
            return {"ingesteld": False}
        a = self.api("dag")
        return {"ingesteld": True, "status": self.status, "fout": self.fout, "vandaag": a["totaal"], "kosten": a["kosten"],
                "gisteren": a.get("gisteren"), "gisteren_tot_nu": a.get("gisteren_tot_nu"),
                "uren": [x["gj"] for x in a["staven"]], "bijgewerkt": a["bijgewerkt"], "temp_gem": a["temp_gem"]}

    def info(self):
        return {"status": self.status, "fout": self.fout, "bijgewerkt": self._bijgewerkt(),
                "verzoeken_24u": len([t for t in self.verzoeken if t > time.time() - 86400]),
                "historie_klaar": bool(self._meta("historie_klaar"))}

    # --- demo -----------------------------------------------------------------------------

    def _demo_vullen(self):
        nu = dt.datetime.now(TZ)
        rnd = random.Random(7)
        for terug in range(0, 430):
            d = nu.date() - dt.timedelta(days=terug)
            dag_temp = 10 - 8 * math.cos((d.timetuple().tm_yday - 20) / 365 * 2 * math.pi) + rnd.uniform(-3, 3)
            if d.month in (6, 7, 8) and rnd.random() < 0.25:
                dag_temp += rnd.uniform(4, 8)   # warme dagen
            uren, temps = [], []
            for h in range(24):
                ts = int(dt.datetime.combine(d, dt.time(h), TZ).timestamp())
                t = dag_temp + 4 * math.sin((h - 9) / 24 * 2 * math.pi)
                temps.append((ts, round(t, 1)))
                if terug == 0 and h > nu.hour:
                    uren.append(0.0)
                    continue
                basis = max(0.0, (15 - t) * 0.00045)
                piek = 0.004 if h in (7, 8, 18, 19) else 0.0
                douche = 0.004 if h in (7, 21) else 0.0
                uren.append(round(0 if h < 5 else basis + piek + douche + rnd.uniform(0, 0.0015), 3))
            self._bewaar_dag(d, uren, definitief=terug > 1)
            with self.lock:
                self.db.executemany("INSERT OR REPLACE INTO temp (ts, c) VALUES (?, ?)", temps)
        self._meta("standen", [{"van": f"{j}-03-01", "tot": f"{j + 1}-03-01", "gj": g}
                               for j, g in ((2020, 30.514), (2021, 23.576), (2022, 20.84), (2023, 21.09), (2024, 20.92), (2025, 17.508))])
        self.db.commit()


def _getal(v):
    return float(str(v).replace(",", ".").strip())


def stookjaar_begin(d):
    """SVP rekent van 1 maart tot 1 maart."""
    return dt.date(d.year if d.month >= 3 else d.year - 1, 3, 1)


def _dagen(van, tot):
    d = van
    while d < tot:
        yield d
        d += dt.timedelta(days=1)


def _get_json(url, timeout=20):
    req = urllib.request.Request(url, headers={"User-Agent": "VeermanHome"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode())
