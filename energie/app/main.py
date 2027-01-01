"""Veerman Home (voorheen Enphase energie-app): backend en webserver."""

import datetime as dt
import json
import logging
import os
import signal
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import airco
import inzicht
import vergelijk
import p1
import calc
import diagnose
import advisor
import ha_import
import notify
import kamers
import netwerk
import panels
import history
import home
import i18n
import system
import voorspelling
import warmte
import weer
from gateway import DemoGateway, Gateway
from prices import PriceService
from storage import Storage
from tariffs import Tariffs
from timeutil import TZ, hhmm, parse_day

VERSION = "1.25.0"
DATA_DIR = os.environ.get("DATA_DIR", "/data")
OPTIONS_PATH = os.environ.get("OPTIONS_PATH", os.path.join(DATA_DIR, "options.json"))
STATIC_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
PORT = int(os.environ.get("PORT", "8099"))

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
# Tijden in het logboek in Nederlandse tijd (de container draait zelf op UTC)
logging.Formatter.converter = lambda *a: dt.datetime.now(TZ).timetuple()


def supervisor_token():
    """De toegangssleutel tot Home Assistant. De startlaag (s6) van de container wist
    de omgevingsvariabelen; daarom ook kijken waar s6 ze bewaart."""
    for name in ("SUPERVISOR_TOKEN", "HASSIO_TOKEN"):
        if os.environ.get(name):
            return os.environ[name].strip()
        try:
            with open(f"/run/s6/container_environment/{name}", encoding="utf-8") as f:
                v = f.read().strip()
            if v:
                return v
        except OSError:
            pass
    return None
log = logging.getLogger("app")

STATIC = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/index.html": ("index.html", "text/html; charset=utf-8"),
    "/diagnose.html": ("diagnose.html", "text/html; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/i18n.js": ("i18n.js", "text/javascript; charset=utf-8"),
    "/thuis.js": ("thuis.js", "text/javascript; charset=utf-8"),
    "/netwerk.js": ("netwerk.js", "text/javascript; charset=utf-8"),
    "/voorspelling.js": ("voorspelling.js", "text/javascript; charset=utf-8"),
    "/warmte.js": ("warmte.js", "text/javascript; charset=utf-8"),
    "/stromen.js": ("stromen.js", "text/javascript; charset=utf-8"),
    "/airco.js": ("airco.js", "text/javascript; charset=utf-8"),
    "/inzicht.js": ("inzicht.js", "text/javascript; charset=utf-8"),
    "/styles.css": ("styles.css", "text/css; charset=utf-8"),
    "/manifest.json": ("manifest.json", "application/manifest+json"),
    "/icon.svg": ("icon.svg", "image/svg+xml"),
    "/apple-touch-icon.png": ("apple-touch-icon.png", "image/png"),
    "/icon-512.png": ("icon-512.png", "image/png"),
}


def load_options():
    try:
        with open(OPTIONS_PATH, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        log.warning("geen instellingen gevonden op %s", OPTIONS_PATH)
        return {}


class Collector(threading.Thread):
    """Leest de gateway elke paar seconden en bewaart gemiddelden per minuut."""

    def __init__(self, gateway, store, interval):
        super().__init__(daemon=True, name="collector")
        self.gw = gateway
        self.store = store
        self.interval = max(2, int(interval))
        self.latest = None
        self.last_ok = 0.0
        self.last_error = None
        self._acc = None
        self._lock = threading.Lock()

    def run(self):
        while True:
            t0 = time.time()
            try:
                v = self.gw.read()
                v["ts"] = t0
                with self._lock:
                    self.latest = v
                    self.last_ok = t0
                    self.last_error = None
                    self._accumulate(v)
            except Exception as e:
                self.last_error = str(e)
                log.warning("gateway uitlezen mislukt: %s", e)
            time.sleep(max(0.5, self.interval - (time.time() - t0)))

    def _accumulate(self, v):
        minute = int(v["ts"] - v["ts"] % 60)
        if self._acc and self._acc["ts"] != minute:
            self._flush()
        if self._acc is None:
            self._acc = {"ts": minute, "n": 0, "pv": 0.0, "load": 0.0, "grid": 0.0, "batt": 0.0, "soc": None}
        a = self._acc
        a["n"] += 1
        for k in ("pv", "load", "grid", "batt"):
            a[k] += float(v.get(k) or 0)
        if v.get("soc") is not None:
            a["soc"] = v["soc"]

    def _flush(self):
        a, self._acc = self._acc, None
        n = a["n"]
        try:
            self.store.write_minute(a["ts"], a["pv"] / n, a["load"] / n, a["grid"] / n, a["batt"] / n, a["soc"], n)
        except Exception as e:
            log.error("minuut niet opgeslagen: %s", e)

    def partial(self):
        """De lopende minuut, als die nog niet is opgeslagen."""
        with self._lock:
            a = self._acc
            if not a or not a["n"]:
                return []
            n = a["n"]
            return [{"ts": a["ts"], "pv": a["pv"] / n, "load": a["load"] / n, "grid": a["grid"] / n, "batt": a["batt"] / n, "soc": a["soc"]}]


def demo_historie(store, cap):
    """Demo: een jaar aan uurgegevens en prijzen, zodat de vergelijkingen iets te tonen hebben."""
    import datetime as dt
    import math
    import random
    from timeutil import TZ
    if store.import_range()[2]:
        return
    rnd = random.Random(7)
    begin = dt.datetime(2026, 1, 1, tzinfo=TZ)
    eind = dt.datetime.now(TZ).replace(minute=0, second=0, microsecond=0) - dt.timedelta(hours=1)
    rows, prijzen, soc = [], [], cap * 0.3
    t = begin
    dagzon = 1.0
    while t < eind:
        if t.hour == 0:
            dagzon = rnd.uniform(0.25, 1.0)
        doy = t.timetuple().tm_yday
        seizoen = 0.5 - 0.5 * math.cos((doy - 10) / 365 * 2 * math.pi)       # 0 winter .. 1 zomer
        lengte = 8 + 8.5 * seizoen
        u = t.hour + 0.5
        zon = max(0.0, math.sin((u - (13.5 - lengte / 2)) / lengte * math.pi)) if abs(u - 13.5) < lengte / 2 else 0.0
        pv = zon * 3.33 * (0.18 + 0.62 * seizoen) * dagzon
        load = 0.22 + (0.35 if 7 <= t.hour < 9 else 0) + (0.7 if 17 <= t.hour < 22 else 0) + rnd.uniform(0, 0.15)
        epex = (0.085 + 0.06 * (1 if 17 <= t.hour < 21 else 0) + 0.025 * (1 if 7 <= t.hour < 9 else 0)
                - 0.05 * (1 if 2 <= t.hour < 5 else 0) * (1.2 - seizoen) - 0.09 * zon * seizoen
                + rnd.uniform(-0.015, 0.015) - 0.02 * seizoen)
        laden = 2 <= t.hour < 4
        b_in = b_out = imp = exp = 0.0
        netto = load - pv
        if laden and soc < cap:
            b_in = min(3.84, cap - soc)
            soc += b_in * 0.95
            imp = max(netto, 0) + b_in
            exp = max(-netto, 0)
        elif netto > 0:
            b_out = min(netto, max(soc - cap * 0.05, 0), 3.84)
            soc -= b_out
            imp = netto - b_out
        else:
            b_in = min(-netto, cap - soc)
            soc += b_in * 0.95
            exp = -netto - b_in
        ts = int(t.timestamp())
        rows.append((ts, round(pv, 4), round(load, 4), round(imp, 4), round(exp, 4), round(b_in, 4), round(b_out, 4),
                     round(soc / cap * 100, 1)))
        prijzen.append((ts, round(epex, 5)))
        t += dt.timedelta(hours=1)
    store.write_import(rows)
    store.set_prices(prijzen, "demo", int(time.time()))


class App:
    def __init__(self):
        self.opts = load_options()
        self.demo = os.environ.get("DEMO") == "1" or bool(self.opts.get("demo"))
        self.tariffs = Tariffs(self.opts)
        self.capacity = float(self.opts.get("accu_kwh", 5.0)) or 5.0
        self.store_path = os.path.join(DATA_DIR, "energie.db")
        self.store = Storage(self.store_path)
        self.tariffs.vast_mee = self.store.meta("vaste_kosten_mee") == "1"
        self.version = VERSION
        host = (self.opts.get("gateway_host") or "").strip()
        token = (self.opts.get("gateway_token") or "").strip()
        if self.demo:
            gw = DemoGateway()
            log.info("demomodus: geen echte gateway")
        elif host and token:
            gw = Gateway(host, token)
        else:
            gw = None
            log.error("vul gateway_host en gateway_token in bij de instellingen van de add-on")
        self.gateway = gw
        self.token = token
        self.collector = Collector(gw, self.store, self.opts.get("poll_interval", 5)) if gw else None
        self.prices = PriceService(self.store, demo=self.demo)
        if self.demo:
            demo_historie(self.store, self.capacity)
        self.system = system.SystemStatus(self)
        ha_token = supervisor_token()
        self.ha_token = ha_token
        self._zon = (0, None)
        self.importer = None
        self.importer_uit = None
        if self.demo:
            self.importer_uit = "demo"
        elif not self.opts.get("historie_uit_ha", True):
            self.importer_uit = "uitgezet"
        elif not ha_token:
            self.importer_uit = "geen_toegang"
        else:
            self.importer = ha_import.Importer(self.store, self.prices, ha_token, self.capacity)
        log.info("historie uit Home Assistant: %s", "aan" if self.importer else "uit (" + self.importer_uit + ")")
        # HomeWizard P1-meter via Home Assistant: afname en teruglevering zoals de slimme meter ze telt
        self.p1 = p1.P1(self.store, ha_token) if (ha_token and not self.demo) else None
        self.panels = panels.PanelService(self) if gw else None
        self.notifier = notify.Notifier(self, None if self.demo else ha_token, DATA_DIR)
        self.advisor = advisor.Advisor(self, None if self.demo else ha_token, DATA_DIR) if gw else None
        if self.importer and self.advisor:
            self.importer.instelling = self.advisor.instelling_op
        # Klimaat, licht en zonwering: via Home Assistant
        self.home = home.DemoHome() if self.demo else (home.Home(ha_token, DATA_DIR) if ha_token else None)
        # Warmte van Stadsverwarming Purmerend (alleen als je inloggegevens invult)
        self.warmte = warmte.Warmte(self, DATA_DIR, VERSION, demo=self.demo)
        self.airco = airco.Airco(self, DATA_DIR)
        self.inzicht = inzicht.Inzicht(self)
        # Stooktijd per kamer (voor de verdeling van de warmte over de kamers)
        self.stooktijd = kamers.Stooktijd(self, DATA_DIR, demo=self.demo) if self.home else None
        # Netwerk: Deco's en apparaten uit de TP-Link Deco-integratie
        self.netwerk = netwerk.Netwerk(self, DATA_DIR, demo=self.demo) if self.home else None
        # Weersverwachting: Open-Meteo (7 dagen per uur) en de neerslagradar van Buienradar
        self.weer = weer.Weer(self, demo=self.demo)

    def start(self):
        if self.collector:
            self.collector.start()
        self.prices.start()
        if self.importer:
            self.importer.start()
        if self.p1:
            self.p1.start()
        threading.Thread(target=self._samenvatten, daemon=True, name="samenvatten").start()
        if self.stooktijd:
            self.stooktijd.start()
        if self.netwerk:
            self.netwerk.start()
        if self.panels:
            self.panels.start()
        if self.notifier.token:
            self.notifier.start()
        if self.advisor:
            self.advisor.start()
        self.warmte.start()

    # --- API ---------------------------------------------------------------

    def _samenvatten(self):
        """Elke nacht om 03:40 de metingen per minuut ouder dan 90 dagen samenvatten per kwartier."""
        time.sleep(300)
        while True:
            try:
                n = self.store.samenvatten()
                if n:
                    log.info("opslag: %d metingen per minuut samengevat per kwartier", n)
            except Exception as e:
                log.warning("samenvatten mislukt: %s", e)
            nu = dt.datetime.now(TZ)
            volgende = (nu + dt.timedelta(days=1)).replace(hour=3, minute=40, second=0, microsecond=0)
            if nu.hour < 3 or (nu.hour == 3 and nu.minute < 40):
                volgende = nu.replace(hour=3, minute=40, second=0, microsecond=0)
            time.sleep(max(60, (volgende - nu).total_seconds()))

    def api_stroomkosten(self):
        o, t = self.opts, self.tariffs
        return {
            "mee": t.vast_mee,
            "per_dag": round(t.fixed_day, 4),
            "levering": round(float(o.get("vaste_leveringskosten_dag", 0.196915)), 4),
            "netbeheer": round(float(o.get("netbeheer_dag", 1.309704)), 4),
            "vermindering": round(float(o.get("vermindering_eb_dag", 1.723173)), 4),
        }

    def api_now(self):
        now = time.time()
        today = dt.datetime.now(TZ).date()
        hours = calc.price_day(self.store, self.tariffs, today)
        cur = calc.current_hour(now)
        price = next((h for h in hours if h["t"] == cur), None)
        tomorrow = calc.price_day(self.store, self.tariffs, today + dt.timedelta(days=1))
        nxt = calc.next_moment(price, [h for h in hours if h["t"] > cur], tomorrow)
        latest = self.collector.latest if self.collector else None
        last_ok = self.collector.last_ok if self.collector else 0
        partial = self.collector.partial() if self.collector else []
        return {
            "ok": latest is not None and now - last_ok < 60,
            "tijd": hhmm(last_ok) if last_ok else None,
            "fout": self.collector.last_error if self.collector else "gateway niet ingesteld",
            "vermogen": None if latest is None else {
                "zon": round(latest["pv"]), "huis": round(latest["load"]), "net": round(latest["grid"]),
                "batterij": round(latest["batt"]), "laadtoestand": latest.get("soc"), "bron": latest.get("source"),
            },
            "prijs": price,
            "volgende": nxt,
            "vandaag": calc.day_totals(self.store, self.tariffs, today, partial),
            "saldering": self.tariffs.saldering_actief(today),
            "interval": self.collector.interval if self.collector else 5,
        }

    def api_prices(self, day_value):
        day = parse_day(day_value)
        today = dt.datetime.now(TZ).date()
        hours = calc.price_day(self.store, self.tariffs, day)
        cur = calc.current_hour()
        now_hour = next((h for h in hours if h["t"] == cur), None)
        return {
            "dag": day.isoformat(),
            "is_vandaag": day == today,
            "uren": hours,
            "samenvatting": calc.summary(hours),
            "blokken": calc.blocks(hours, start_ts=cur if day == today else None),
            "nu": None if not now_hour else {
                "uur": now_hour["uur"], "tot": hhmm(now_hour["t"] + 3600),
                "opbouw": self.tariffs.breakdown(now_hour["epex"]), "terug": now_hour["terug"],
            },
            "saldering": self.tariffs.saldering_actief(day),
            "verwacht_rond": "13:00" if not hours and day > today else None,
        }

    def api_history(self, periode, day_value):
        return history.period(self.store, self.tariffs, periode or "dag", parse_day(day_value), self.capacity)

    def api_battery(self, day_value):
        return history.battery(self.store, self.tariffs, parse_day(day_value), self.capacity)

    def api_systeem(self):
        status = self.system.get()
        inv = status["omvormers"]["lijst"]
        today = dt.datetime.now(TZ).date()
        bat = history.battery(self.store, self.tariffs, today, self.capacity)
        latest = self.collector.latest if self.collector else None
        return {
            "panelen": self.panels.vandaag(inv) if self.panels else None,
            "records": self.panels.records(inv) if self.panels else None,
            "slapen": status["omvormers"].get("slapen"),
            "zon_nu": round(latest["pv"]) if latest else None,
            "batterij": {
                "laadtoestand": latest.get("soc") if latest else None,
                "vermogen": round(latest["batt"]) if latest else None,
                "vandaag": bat["vandaag"],
                "curve": bat["curve"],
                "nachtladen": bat["nachtladen"],
                "netladen": bat["netladen"],
            },
        }

    def api_thuis(self):
        if not self.home:
            return {"ok": False, "fout": "geen_toegang"}
        try:
            d = self.home.overzicht()
        except Exception as e:
            log.warning("Home Assistant niet uitgelezen: %s", e)
            return {"ok": False, "fout": str(e)}
        try:
            v = self.weer.api()
        except Exception as e:
            log.warning("weersverwachting mislukt: %s", e)
            v = {}
        w = d.get("weer")
        if w is None and v.get("uren"):
            # geen weer-entiteit in Home Assistant: dan het uur van nu uit de verwachting
            nu = time.time()
            u = next((x for x in v["uren"] if x["t"] <= nu < x["t"] + 3600), v["uren"][0])
            w = d["weer"] = {"id": None, "toestand": u["toestand"], "icoon": u["icoon"], "temp": u["temp"],
                             "wind_bft": u["wind_bft"], "wind_kmh": u["wind_kmh"], "wind_graden": u["wind_graden"], "wind_richting": u["wind_richting"]}
        if w is not None:
            if v.get("dagen"):
                w["verwachting"] = v["dagen"]   # anders blijft de verwachting van de weer-entiteit staan
                w["verwachting_bron"] = "open-meteo"
            w["uren"] = v.get("uren") or []
            w["regenzin"] = v.get("regenzin")
        return d

    def api_zon(self):
        """Zon op en onder (sun.sun), voor de band die meekleurt en het thema 'Met de zon'."""
        t, z = self._zon
        if time.time() - t < 600 and z:
            return z
        if self.demo:
            nu = dt.datetime.now(TZ)
            op = nu.replace(hour=8, minute=24, second=0, microsecond=0)
            onder = nu.replace(hour=16, minute=37, second=0, microsecond=0)
            if nu >= op:
                op += dt.timedelta(days=1)
            if nu >= onder:
                onder += dt.timedelta(days=1)
            z = {"op": op.isoformat(), "onder": onder.isoformat(), "boven": onder < op}
        elif self.ha_token:
            try:
                st = notify.ha_request(self.ha_token, "GET", "/states/sun.sun") or {}
                a = st.get("attributes") or {}
                z = {"op": a.get("next_rising"), "onder": a.get("next_setting"), "boven": st.get("state") == "above_horizon"}
            except Exception as e:
                log.debug("sun.sun niet gelezen: %s", e)
                z = None
        self._zon = (time.time(), z)
        return z or {"op": None, "onder": None, "boven": None}

    def api_status(self):
        return {
            "versie": VERSION,
            "demo": self.demo,
            "gateway_ingesteld": self.collector is not None,
            "laatste_meting": self.collector.last_ok if self.collector else None,
            "gateway_fout": self.collector.last_error if self.collector else None,
            "prijzen_fout": self.prices.last_error,
        }


def make_handler(app):
    class Handler(BaseHTTPRequestHandler):
        server_version = "VeermanHome/" + VERSION

        def log_message(self, fmt, *args):
            pass

        def _send(self, status, body, ctype, cache="no-store"):
            self.send_response(status)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", cache)
            self.end_headers()
            self.wfile.write(body)

        def _json(self, data, status=200):
            self._send(status, json.dumps(data, ensure_ascii=False).encode(), "application/json; charset=utf-8")

        def do_GET(self):
            url = urlparse(self.path)
            path = url.path
            q = parse_qs(url.query)
            taal = (q.get("taal") or ["nl"])[0]
            try:
                if path == "/api/now":
                    return self._json(app.api_now())
                if path == "/api/prices":
                    return self._json(app.api_prices((q.get("dag") or [None])[0]))
                if path == "/api/diagnose":
                    datum = (q.get("dag") or [dt.datetime.now(TZ).date().isoformat()])[0]
                    return self._json(diagnose.dag(app, datum))
                if path == "/api/history":
                    return self._json(i18n.translate(app.api_history((q.get("periode") or ["dag"])[0], (q.get("datum") or [None])[0]), taal))
                if path == "/api/battery":
                    return self._json(i18n.translate(app.api_battery((q.get("datum") or [None])[0]), taal))
                if path == "/api/system":
                    return self._json(i18n.translate(app.system.get(force=(q.get("vernieuw") or ["0"])[0] == "1"), taal))
                if path == "/api/systeem":
                    return self._json(app.api_systeem())
                if path == "/api/meldingen":
                    return self._json(app.notifier.instellingen())
                if path == "/api/advies":
                    if not app.advisor:
                        return self._json({"plan": None, "fout": "gateway niet ingesteld"})
                    if (q.get("vernieuw") or ["0"])[0] == "1" or not app.advisor.plan:
                        try:
                            app.advisor.ververs()
                        except Exception as e:
                            app.advisor.fout = str(e)
                    return self._json(app.advisor.api())
                if path == "/api/warmte":
                    return self._json(app.warmte.api((q.get("periode") or ["dag"])[0], (q.get("datum") or [None])[0]))
                if path == "/api/stroomkosten":
                    return self._json(app.api_stroomkosten())
                if path == "/api/inzicht/batterij":
                    return self._json(app.inzicht.batterij())
                if path == "/api/inzicht/sluip":
                    return self._json(app.inzicht.sluip())
                if path == "/api/inzicht/record":
                    return self._json(app.inzicht.record())
                if path == "/api/inzicht/week":
                    return self._json(app.inzicht.deze_week())
                if path == "/api/inzicht/huis":
                    return self._json(app.inzicht.huis((q.get("periode") or ["maand"])[0], (q.get("datum") or [None])[0]))
                if path == "/api/inzicht/warmte":
                    return self._json(app.inzicht.warmte())
                if path == "/api/rekenhulp/batterij":
                    if not app.advisor:
                        return self._json({"status": "geen_gateway"})
                    return self._json(app.inzicht._bewaard("extra_bat", lambda: vergelijk.extra_batterij(app.advisor), 6 * 3600))
                if path == "/api/airco":
                    return self._json(app.airco.api())
                if path == "/api/warmte/samenvatting":
                    return self._json(app.warmte.samenvatting())
                if path == "/api/warmte/instellingen":
                    return self._json(app.warmte.instellingen())
                if path == "/api/voorspelling":
                    if not app.advisor:
                        return self._json({"fout": "gateway niet ingesteld"})
                    if not app.advisor.plan:
                        try:
                            app.advisor.ververs()
                        except Exception as e:
                            app.advisor.fout = str(e)
                    try:
                        return self._json(voorspelling.bouw(app.advisor))
                    except Exception as e:
                        log.exception("voorspelling")
                        return self._json({"fout": str(e)})
                if path == "/api/advies/ai_dag":
                    if not app.advisor:
                        return self._json({"fout": "gateway niet ingesteld"})
                    return self._json(vergelijk.ai_dag(app.advisor, dt.date.fromisoformat(q.get("dag", [""])[0])))
                if path == "/api/advies/vergelijk":
                    if not app.advisor:
                        return self._json({"fout": "gateway niet ingesteld"})
                    return self._json(app.advisor.vergelijkingen())
                if path == "/api/system/raw":
                    return self._json(app.system.raw())
                if path == "/api/status":
                    return self._json(app.api_status())
                if path == "/api/zon":
                    return self._json(app.api_zon())
                if path == "/api/thuis":
                    return self._json(app.api_thuis())
                if path == "/api/netwerk":
                    return self._json(app.netwerk.overzicht() if app.netwerk else {"ok": False, "gevonden": False})
                if path == "/api/netwerk/apparaat" and app.netwerk:
                    return self._json(app.netwerk.apparaat(q.get("mac", [""])[0]))
                if path == "/api/thuis/film_beeld":
                    b = app.home.film_beeld() if app.home else None
                    if not b:
                        return self._send(404, b"", "text/plain")
                    return self._send(200, b[0], b[1], "private, max-age=3600")
            except ValueError as e:
                return self._json({"fout": str(e)}, 400)
            except Exception as e:
                log.exception("fout bij %s", path)
                return self._json({"fout": str(e)}, 500)
            if path in STATIC:
                name, ctype = STATIC[path]
                with open(os.path.join(STATIC_DIR, name), "rb") as f:
                    return self._send(200, f.read(), ctype, cache="no-cache")
            self._json({"fout": "niet gevonden"}, 404)

        def do_POST(self):
            path = urlparse(self.path).path
            try:
                n = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(n) or b"{}") if n else {}
                if path == "/api/meldingen":
                    return self._json(app.notifier.bewaar(body))
                if path == "/api/advies/instellingen" and app.advisor:
                    return self._json(app.advisor.bewaar_instellingen(body))
                if path == "/api/advies/ingesteld" and app.advisor:
                    return self._json(app.advisor.ingesteld(str(body.get("dag")), bool(body.get("gedaan"))))
                if path == "/api/advies/enphase" and app.advisor:
                    if body.get("verwijder"):
                        return self._json(app.advisor.log_verwijder(str(body["verwijder"])))
                    return self._json(app.advisor.log_toevoegen(body))
                if path == "/api/warmte/instellingen":
                    app.inzicht.wis()
                    return self._json(app.warmte.bewaar(body))
                if path == "/api/stroomkosten":
                    app.tariffs.vast_mee = bool((body or {}).get("mee"))
                    app.store.meta("vaste_kosten_mee", "1" if app.tariffs.vast_mee else "0")
                    app.inzicht.wis()
                    return self._json(app.api_stroomkosten())
                if path == "/api/airco/instellingen":
                    return self._json(app.airco.bewaar(body))
                if path == "/api/warmte/test":
                    return self._json(app.warmte.test())
                if path == "/api/netwerk/inschakelen" and app.netwerk:
                    return self._json(app.netwerk.inschakelen())
                if path == "/api/netwerk/instellingen" and app.netwerk:
                    return self._json(app.netwerk.bewaar(body))
                if path == "/api/thuis/instellingen" and app.home:
                    return self._json(app.home.bewaar(body))
                if path == "/api/thuis/actie":
                    if not app.home:
                        return self._json({"fout": "geen toegang tot Home Assistant"}, 503)
                    try:
                        return self._json(app.home.actie(body))
                    except home.HAFout as e:
                        return self._json({"fout": str(e)}, 502)
                if path == "/api/meldingen/test":
                    return self._json({"ok": app.notifier.test()})
            except ValueError as e:
                return self._json({"fout": str(e)}, 400)
            except Exception as e:
                log.exception("fout bij %s", path)
                return self._json({"fout": str(e)}, 500)
            self._json({"fout": "niet gevonden"}, 404)

    return Handler


def main():
    os.makedirs(DATA_DIR, exist_ok=True)
    app = App()
    app.start()
    server = ThreadingHTTPServer(("0.0.0.0", PORT), make_handler(app))

    def stop(*_):
        # Home Assistant stopt de app met SIGTERM: eerst de laatste metingen wegschrijven
        log.info("Afsluiten: laatste metingen opslaan")
        try:
            app.store.schrijf_weg()
        except Exception as e:
            log.warning("opslaan bij afsluiten mislukt: %s", e)
        if getattr(app, "netwerk", None):
            app.netwerk.afsluiten()
        if getattr(app, "stooktijd", None):
            app.stooktijd.afsluiten()
        os._exit(0)

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    log.info("Veerman Home %s luistert op poort %d", VERSION, PORT)
    server.serve_forever()


if __name__ == "__main__":
    main()
