"""Weersverwachting voor het weerblok en de pagina 'Komende 7 dagen'.

- Verwachting: Open-Meteo, 7 dagen per uur en per dag (dichtbij het KNMI-model, verder weg ECMWF).
  Eens per half uur opgehaald, en alleen als iemand het weer bekijkt.
- De korte zin 'Regen · tot ongeveer 21:00': de neerslagradar van Buienradar (2 uur vooruit, per 5 minuten).
  Eens per 5 minuten, alleen als iemand kijkt. Lukt dat niet, dan de neerslag per kwartier van Open-Meteo.
- De temperatuur en wind van nu blijven van de weer-entiteit in Home Assistant (zie home.py).
"""
import datetime as dt
import json
import logging
import math
import threading
import time
import urllib.request

from timeutil import TZ

log = logging.getLogger("weer")

BFT = [1, 6, 12, 20, 29, 39, 50, 62, 75, 89, 103, 118]  # bovengrenzen in km/u
RICHTING = ["N", "NO", "O", "ZO", "Z", "ZW", "W", "NW"]
VERWACHTING_TTL = 1800
RADAR_TTL = 300
FOUT_WACHT = 900

# WMO-weercode (Open-Meteo) -> weertoestand zoals Home Assistant hem noemt (voor de teksten in de app)
WMO = {0: "sunny", 1: "sunny", 2: "partlycloudy", 3: "cloudy", 45: "fog", 48: "fog",
       51: "rainy", 53: "rainy", 55: "rainy", 56: "snowy-rainy", 57: "snowy-rainy",
       61: "rainy", 63: "rainy", 65: "pouring", 66: "snowy-rainy", 67: "snowy-rainy",
       71: "snowy", 73: "snowy", 75: "snowy", 77: "snowy", 80: "rainy", 81: "rainy", 82: "pouring",
       85: "snowy", 86: "snowy", 95: "lightning-rainy", 96: "lightning-rainy", 99: "lightning-rainy"}
ICOON = {"sunny": "zon", "clear-night": "nacht", "partlycloudy": "halfbewolkt", "cloudy": "bewolkt", "fog": "mist",
         "rainy": "regen", "pouring": "regen", "lightning-rainy": "onweer", "snowy": "sneeuw", "snowy-rainy": "sneeuw"}

UUR = ("temperature_2m,apparent_temperature,precipitation,precipitation_probability,weather_code,"
       "wind_speed_10m,wind_gusts_10m,wind_direction_10m,uv_index,is_day")
DAG = ("weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_min,apparent_temperature_max,"
       "precipitation_sum,precipitation_probability_max,precipitation_hours,wind_speed_10m_max,wind_gusts_10m_max,"
       "wind_direction_10m_dominant,sunshine_duration,uv_index_max,sunrise,sunset")


def bft(kmh):
    return None if kmh is None else next((i for i, g in enumerate(BFT) if kmh < g), 12)


def richting(graden):
    return None if graden is None else RICHTING[int((graden % 360) / 45 + 0.5) % 8]


def _get(url, timeout=12):
    req = urllib.request.Request(url, headers={"User-Agent": "Veerman-home (Home Assistant add-on)"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def _iso(epoch):
    return dt.datetime.fromtimestamp(epoch, TZ).isoformat(timespec="minutes")


def _r(v, n=1):
    return None if v is None else round(float(v), n)


def toestand(code, dag=True):
    t = WMO.get(int(code), "cloudy") if code is not None else "cloudy"
    if not dag and t == "sunny":
        t = "clear-night"
    return t


def icoon(ts, dag=True):
    """Icoon bij een toestand; 's nachts een maan in plaats van de zon."""
    if not dag and ts in ("sunny", "clear-night", "partlycloudy"):
        return "nacht"
    return ICOON.get(ts, "bewolkt")


class Weer:
    def __init__(self, app, demo=False):
        self.app = app
        self.demo = demo
        self.lock = threading.Lock()
        self._verw = None
        self._verw_t = 0.0
        self._verw_fout_t = 0.0
        self._radar = None
        self._radar_t = 0.0
        self._radar_fout_t = 0.0
        self._loc = None

    # --- locatie ---------------------------------------------------------------

    def locatie(self):
        if self._loc:
            return self._loc
        o = self.app.opts or {}
        if o.get("latitude") and o.get("longitude"):
            self._loc = (float(o["latitude"]), float(o["longitude"]))
        elif self.app.advisor:
            self._loc = self.app.advisor._haal_locatie()
        elif self.app.home and not self.demo:
            c = json.loads(self.app.home._http("GET", "/config") or b"{}")
            if c.get("latitude") is not None:
                self._loc = (float(c["latitude"]), float(c["longitude"]))
        return self._loc

    # --- wat de app opvraagt ----------------------------------------------------

    def api(self):
        """{dagen, uren, regenzin}; None-velden als het (nog) niet lukte."""
        if self.demo:
            v = demo_verwachting()
            return {**v, "regenzin": demo_regenzin(), "bron": "demo"}
        with self.lock:
            v = self._verwachting()
            rz = self._regenzin(v)
        return {"dagen": v["dagen"] if v else None, "uren": v["uren"] if v else None, "regenzin": rz, "bron": "open-meteo"}

    # --- Open-Meteo ---------------------------------------------------------------

    def _verwachting(self):
        nu = time.time()
        if self._verw and nu - self._verw_t < VERWACHTING_TTL:
            return self._verw
        if nu - self._verw_fout_t < FOUT_WACHT:
            return self._verw
        try:
            lat, lon = self.locatie() or (None, None)
            if lat is None:
                raise RuntimeError("geen locatie")
            url = (f"https://api.open-meteo.com/v1/forecast?latitude={lat:.3f}&longitude={lon:.3f}"
                   f"&hourly={UUR}&daily={DAG}&minutely_15=precipitation&forecast_minutely_15=12"
                   f"&timezone=Europe%2FAmsterdam&timeformat=unixtime&forecast_days=7&wind_speed_unit=kmh")
            self._verw = verwerk(json.loads(_get(url)))
            self._verw_t = nu
        except Exception as e:
            log.warning("weersverwachting (Open-Meteo) niet opgehaald: %s", e)
            self._verw_fout_t = nu
        return self._verw

    # --- Buienradar ---------------------------------------------------------------

    def _regenzin(self, verw):
        nu = time.time()
        if not (self._radar and nu - self._radar_t < RADAR_TTL) and nu - self._radar_fout_t >= FOUT_WACHT:
            try:
                lat, lon = self.locatie() or (None, None)
                if lat is None:
                    raise RuntimeError("geen locatie")
                tekst = _get(f"https://gpsgadget.buienradar.nl/data/raintext?lat={lat:.2f}&lon={lon:.2f}", 8).decode("ascii", "replace")
                punten = lees_raintext(tekst)
                if not punten:
                    raise RuntimeError("lege radar")
                self._radar = punten
                self._radar_t = nu
            except Exception as e:
                log.info("neerslagradar (Buienradar) niet opgehaald: %s", e)
                self._radar_fout_t = nu
        if self._radar and nu - self._radar_t < 900:
            return {**regenzin(self._radar), "bron": "buienradar"}
        # terugval: neerslag per kwartier van Open-Meteo
        kw = (verw or {}).get("kwartier") or []
        kw = [(t, mm * 4) for t, mm in kw if t >= nu - 900]   # mm per kwartier -> mm/u
        if kw:
            return {**regenzin([(dt.datetime.fromtimestamp(t, TZ).strftime("%H:%M"), v) for t, v in kw]), "bron": "open-meteo"}
        return None


def lees_raintext(tekst):
    """Buienradar: regels 'waarde|HH:MM', waarde 0..255; mm/u = 10^((waarde-109)/32)."""
    uit = []
    for regel in tekst.strip().splitlines():
        try:
            w, tijd = regel.strip().split("|")
            w = int(w)
        except ValueError:
            continue
        uit.append((tijd.strip(), 0.0 if w <= 0 else round(10 ** ((w - 109) / 32), 2)))
    return uit


def regenzin(punten, drempel=0.1):
    """Uit [(HH:MM, mm/u)]: regent het nu, tot wanneer, of vanaf wanneer."""
    nat = [mm >= drempel for _, mm in punten]
    if not nat:
        return None
    eind = punten[-1][0]
    if any(nat[:2]):
        stap = 3 if len(punten) > 12 else 1   # 15 minuten droog telt als 'gestopt'
        for i in range(1, len(nat)):
            if not any(nat[i:i + stap]) and i + stap <= len(nat):
                return {"nu": True, "tot": punten[i][0], "vanaf": None, "eind": eind}
        return {"nu": True, "tot": None, "vanaf": None, "eind": eind}
    i = next((i for i, n in enumerate(nat) if n), None)
    return {"nu": False, "tot": None, "vanaf": None if i is None else punten[i][0], "eind": eind}


def verwerk(d):
    """Open-Meteo-antwoord -> dagen en uren voor de app."""
    h = d.get("hourly") or {}
    uren = []
    for i, t in enumerate(h.get("time") or []):
        g = lambda k: (h.get(k) or [None] * (i + 1))[i]
        kmh, graden = g("wind_speed_10m"), g("wind_direction_10m")
        dag = bool(g("is_day"))
        ts = toestand(g("weather_code"), dag)
        uren.append({
            "tijd": _iso(t), "t": int(t), "toestand": ts, "icoon": icoon(ts, dag),
            "temp": _r(g("temperature_2m")), "voelt": _r(g("apparent_temperature")),
            "regen": _r(g("precipitation"), 2), "regenkans": g("precipitation_probability"),
            "wind_kmh": None if kmh is None else round(kmh), "wind_bft": bft(kmh), "stoten_kmh": None if g("wind_gusts_10m") is None else round(g("wind_gusts_10m")),
            "wind_graden": graden, "wind_richting": richting(graden), "uv": _r(g("uv_index")),
        })
    a = d.get("daily") or {}
    dagen = []
    for i, t in enumerate(a.get("time") or []):
        g = lambda k: (a.get(k) or [None] * (i + 1))[i]
        kmh, graden = g("wind_speed_10m_max"), g("wind_direction_10m_dominant")
        ts = toestand(g("weather_code"))
        dagen.append({
            "datum": dt.datetime.fromtimestamp(t, TZ).date().isoformat(), "toestand": ts, "icoon": ICOON.get(ts, "bewolkt"),
            "max": _r(g("temperature_2m_max")), "min": _r(g("temperature_2m_min")),
            "voelt_min": _r(g("apparent_temperature_min")), "voelt_max": _r(g("apparent_temperature_max")),
            "regen": _r(g("precipitation_sum")), "regenkans": g("precipitation_probability_max"), "regenuren": g("precipitation_hours"),
            "wind_kmh": None if kmh is None else round(kmh), "wind_bft": bft(kmh),
            "stoten_kmh": None if g("wind_gusts_10m_max") is None else round(g("wind_gusts_10m_max")),
            "wind_graden": graden, "wind_richting": richting(graden),
            "zonuren": None if g("sunshine_duration") is None else round(g("sunshine_duration") / 3600, 1),
            "uv": _r(g("uv_index_max")),
            "op": _iso(g("sunrise")) if g("sunrise") else None, "onder": _iso(g("sunset")) if g("sunset") else None,
        })
    m = d.get("minutely_15") or {}
    kwartier = [(int(t), float(v)) for t, v in zip(m.get("time") or [], m.get("precipitation") or []) if v is not None]
    return {"dagen": dagen, "uren": uren, "kwartier": kwartier}


# --- demo ------------------------------------------------------------------------

DEMO_DAGEN = [  # code, min, max, regen, kans, bft-wind km/u, stoten, richting°, zonuren
    (61, 4, 9, 6.2, 85, 22, 48, 225, 0.8), (80, 5, 8, 4.1, 70, 31, 62, 260, 1.5), (3, 3, 7, 0.6, 25, 16, 34, 315, 0.5),
    (0, 0, 6, 0.0, 5, 9, 20, 0, 5.8), (2, 1, 7, 0.0, 10, 14, 30, 90, 3.9), (63, 4, 9, 8.8, 90, 29, 58, 220, 0.2),
    (95, 6, 11, 12.4, 80, 38, 75, 230, 1.1)]


def demo_verwachting():
    vandaag = dt.datetime.now(TZ).date()
    dagen, uren = [], []
    for n, (code, mn, mx, mm, kans, kmh, stoot, graden, zon) in enumerate(DEMO_DAGEN):
        dag = vandaag + dt.timedelta(days=n)
        op = dt.datetime.combine(dag, dt.time(8, 24), TZ)
        onder = dt.datetime.combine(dag, dt.time(16, 37), TZ)
        ts = toestand(code)
        dagen.append({"datum": dag.isoformat(), "toestand": ts, "icoon": ICOON.get(ts, "bewolkt"), "max": mx, "min": mn,
                      "voelt_min": mn - 2, "voelt_max": mx - 1, "regen": mm, "regenkans": kans, "regenuren": round(mm / 1.2),
                      "wind_kmh": kmh, "wind_bft": bft(kmh), "stoten_kmh": stoot, "wind_graden": graden, "wind_richting": richting(graden),
                      "zonuren": zon, "uv": 1 if zon > 2 else 0, "op": op.isoformat(timespec="minutes"), "onder": onder.isoformat(timespec="minutes")})
        for u in range(24):
            t = dt.datetime.combine(dag, dt.time(u), TZ)
            temp = mn + (mx - mn) * (0.5 - 0.5 * math.cos((u - 4) / 24 * 2 * math.pi)) if 4 <= u <= 28 else mn
            golf = max(0.0, math.sin((u + n * 5) / 3.1))
            r = round(mm / 8 * golf * 1.6, 1) if mm > 0 and golf > 0.35 else 0.0
            dag_licht = 8 <= u < 17
            c = code if r > 0 else (2 if code >= 51 else code)
            hts = toestand(c, dag_licht)
            uren.append({"tijd": t.isoformat(timespec="minutes"), "t": int(t.timestamp()), "toestand": hts, "icoon": icoon(hts, dag_licht),
                         "temp": round(temp, 1), "voelt": round(temp - 2.2, 1), "regen": r, "regenkans": min(95, int(kans * (0.5 + golf / 2))),
                         "wind_kmh": round(kmh * (0.7 + 0.3 * golf)), "wind_bft": bft(kmh * (0.7 + 0.3 * golf)), "stoten_kmh": round(stoot * (0.7 + 0.3 * golf)),
                         "wind_graden": graden, "wind_richting": richting(graden), "uv": 1 if dag_licht and zon > 2 else 0})
    return {"dagen": dagen, "uren": uren}


def demo_regenzin():
    nu = dt.datetime.now(TZ)
    tot = (nu + dt.timedelta(minutes=95)).replace(second=0, microsecond=0)
    tot = tot - dt.timedelta(minutes=tot.minute % 5)
    return {"nu": True, "tot": tot.strftime("%H:%M"), "vanaf": None, "eind": (nu + dt.timedelta(hours=2)).strftime("%H:%M"), "bron": "demo"}
