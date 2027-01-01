"""Adviseur voor het nachtladen van de batterij.

De app stuurt niets aan. Elke middag, zodra de prijzen van morgen bekend zijn,
rekent hij uit hoe je de batterij die nacht het beste laadt:
  - zonverwachting per uur (Open-Meteo, bijgesteld aan je werkelijke opbrengst)
  - verwacht verbruik per uur (je eigen metingen van de afgelopen weken)
  - een simulatie van de batterij in zelfverbruik, voor elke mogelijke laadlimiet
Het advies is de laagste laadlimiet die (vrijwel) het meeste oplevert: niet voller
laden dan nodig, want elke kWh door de batterij kost slijtage en laadverlies.
"""

import datetime as dt
import json
import logging
import math
import os
import threading
import time
import urllib.request

import calc
import notify
import vergelijk
from timeutil import TZ, day_bounds, hhmm

log = logging.getLogger("advies")

LAADVERMOGEN = 3.84      # kW, IQ Battery 5P
LAADVERMOGEN_STD = LAADVERMOGEN
RENDEMENT = 0.95         # per richting (laden en ontladen), samen ongeveer 90%
PR = 0.85                # verhouding opbrengst / instraling x vermogen, voor bijstellen
MARGE = 0.02             # euro per kWh: zoveel moet laden van het net minstens opleveren
NACHT = (0, 7)           # laadschema valt tussen 00:00 en 07:00

STANDAARD = {
    "schema_start": 2, "schema_eind": 4, "schema_limiet": 100,
    "azimut": 205, "helling": 30, "kwp": 3.33, "reserve": 5,
    "vast_tarief": None, "vast_terug": None,   # vast contract om mee te vergelijken (euro per kWh), zelf in te vullen
    # Wanneer loont een extra laadmoment? Slijtage = aanschafprijs / (capaciteit × cycli) per kWh door de batterij.
    "batterij_prijs": 5000, "batterij_cycli": 6000, "extra_drempel": 0.25,
}
MAX_EXTRA = 2            # naast het nachtladen hooguit 2 extra laadmomenten per dag
MODI = ("zelfverbruik", "ai")   # zoals in de Enphase-app: Zelfconsumptie of AI-optimalisatie


def _get_json(url, timeout=20):
    req = urllib.request.Request(url, headers={"User-Agent": "Veerman-home"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read())


class Advisor(threading.Thread):
    def __init__(self, app, token, data_dir):
        super().__init__(daemon=True, name="advies")
        self.app = app
        self.store = app.store
        self.token = token
        self.path = os.path.join(data_dir, "advies.json")
        self.lock = threading.Lock()
        self.cfg, self.dagen, self.log, self.vast = self._laad()
        if not self.log:
            # wat de app tot nu toe aannam; geldt voor alles vóór je eerste eigen regel
            self.log = [{"vanaf": "2000-01-01", "modus": "zelfverbruik", "start": self.cfg["schema_start"],
                         "eind": self.cfg["schema_eind"], "limiet": self.cfg["schema_limiet"],
                         "reserve": self.cfg["reserve"], "bron": "begin"}]
        self._sync_cfg()
        self._cache = {}
        self.locatie = None
        self.zon = {}            # uur (epoch) -> instraling op het paneel (W/m2)
        self.zon_t = 0
        self.factor = 1.0        # bijstelling aan werkelijke opbrengst
        self.plan = None
        self.plan_t = 0
        self.fout = None

    # --- opslag -----------------------------------------------------------------

    def _laad(self):
        try:
            with open(self.path, encoding="utf-8") as f:
                d = json.load(f)
            return ({**STANDAARD, **(d.get("instellingen") or {})}, d.get("dagen") or {},
                    d.get("enphase") or [], d.get("vast"))
        except (OSError, ValueError):
            return dict(STANDAARD), {}, [], None

    def _bewaar(self):
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump({"instellingen": self.cfg, "dagen": self.dagen, "enphase": self.log, "vast": self.vast}, f, ensure_ascii=False)
        os.replace(tmp, self.path)

    def bewaar_instellingen(self, nieuw):
        with self.lock:
            for k, v in nieuw.items():
                # het laadschema en de reserve komen uit het logboek van Enphase-instellingen
                if k in ("vast_tarief", "vast_terug"):
                    if v is None or v == "":
                        self.cfg[k] = None
                    elif isinstance(v, (int, float)) and not isinstance(v, bool):
                        self.cfg[k] = max(0.0, min(2.0, float(v))) if k == "vast_tarief" else max(-1.0, min(2.0, float(v)))
                    continue
                if k in ("batterij_prijs", "batterij_cycli", "extra_drempel"):
                    if isinstance(v, (int, float)) and not isinstance(v, bool):
                        grens = {"batterij_prijs": (0, 50000), "batterij_cycli": (500, 20000), "extra_drempel": (0, 5)}[k]
                        self.cfg[k] = max(grens[0], min(grens[1], v))
                    continue
                if k in STANDAARD and not k.startswith("schema_") and k != "reserve" and isinstance(v, (int, float)) \
                        and not isinstance(v, bool):
                    self.cfg[k] = v
            self._cache.pop("contract", None)
            self._bewaar()
        self.zon_t = 0  # dak gewijzigd: verwachting opnieuw ophalen
        self.ververs()
        return self.api()

    def ingesteld(self, dag, gedaan):
        """De gebruiker heeft het advies overgenomen (of niet)."""
        with self.lock:
            p = self.plan
            d = self.dagen.setdefault(dag, {})
            d["ingesteld"] = bool(gedaan)
            # het advies zoals de gebruiker het overnam vastzetten: latere herberekeningen veranderen het niet meer
            if gedaan and p and p["dag"] == dag and p["advies"]:
                d["advies_ingesteld"] = dict(p["advies"])
            elif not gedaan:
                d.pop("advies_ingesteld", None)
            self._bewaar()
        if gedaan and p and p["dag"] == dag and p["advies"]:
            a = p["advies"]
            self.log_toevoegen({"vanaf": dag, "modus": "zelfverbruik", "start": a["start"], "eind": a["eind"],
                                "limiet": a["limiet"], "reserve": self.cfg["reserve"], "bron": "advies"})
        self.ververs()
        return self.api()

    # --- logboek: wat staat er in de Enphase-app --------------------------------------------

    def _sync_cfg(self):
        """Het laatst vastgelegde zelfverbruik-schema is 'je schema' voor het advies."""
        self.log.sort(key=lambda x: x["vanaf"])
        eigen = [x for x in self.log if x.get("modus") != "ai"] or self.log
        x = eigen[-1]
        self.cfg.update({"schema_start": x["start"], "schema_eind": x["eind"], "schema_limiet": x["limiet"],
                         "reserve": self.log[-1].get("reserve", x.get("reserve", 5))})

    def instelling_op(self, dag):
        """De vastgelegde Enphase-instelling die op deze dag gold."""
        d = dag.isoformat() if hasattr(dag, "isoformat") else str(dag)
        geldig = [x for x in self.log if x["vanaf"] <= d]
        return dict(geldig[-1] if geldig else self.log[0])

    def schema_op(self, dag):
        """Het eigen laadschema op die dag; in de AI-modus het laatste eigen schema daarvóór."""
        d = dag.isoformat() if hasattr(dag, "isoformat") else str(dag)
        geldig = [x for x in self.log if x["vanaf"] <= d and x.get("modus") != "ai"]
        if not geldig:
            geldig = [x for x in self.log if x.get("modus") != "ai"] or self.log
            return dict(geldig[0])
        return dict(geldig[-1])

    def log_dagen(self, modus):
        """Alle dagen (tot vandaag) waarop de gegeven modus vastgelegd stond."""
        vandaag = dt.datetime.now(TZ).date()
        out = []
        for i, x in enumerate(self.log):
            if x.get("modus") != modus:
                continue
            a = dt.date.fromisoformat(x["vanaf"])
            b = dt.date.fromisoformat(self.log[i + 1]["vanaf"]) if i + 1 < len(self.log) else vandaag + dt.timedelta(days=1)
            d = a
            while d < b and d <= vandaag:
                out.append(d)
                d += dt.timedelta(days=1)
        return out

    def log_toevoegen(self, x):
        try:
            vanaf = dt.date.fromisoformat(str(x.get("vanaf"))).isoformat()
        except ValueError:
            raise ValueError("ongeldige datum")
        modus = x.get("modus") if x.get("modus") in MODI else "zelfverbruik"
        vorige = self.instelling_op(vanaf)
        regel = {
            "vanaf": vanaf, "modus": modus,
            "start": int(x.get("start", vorige["start"])) % 24,
            "eind": int(x.get("eind", vorige["eind"])) % 24,
            "limiet": max(0, min(100, int(x.get("limiet", vorige["limiet"])))),
            "reserve": max(0, min(100, int(x.get("reserve", vorige.get("reserve", 5))))),
            "bron": x.get("bron") if x.get("bron") in ("hand", "advies", "vast", "begin") else "hand",
            "vastgelegd": dt.datetime.now(TZ).isoformat(timespec="minutes"),
        }
        with self.lock:
            self.log = [y for y in self.log if y["vanaf"] != vanaf] + [regel]
            self._na_wijziging(vanaf)
        return self.api()

    def log_verwijder(self, vanaf):
        with self.lock:
            if len(self.log) <= 1:
                raise ValueError("de laatste instelling kan niet weg")
            self.log = [y for y in self.log if y["vanaf"] != vanaf]
            self._na_wijziging(vanaf)
        return self.api()

    def _na_wijziging(self, vanaf):
        """Na een wijziging in het logboek: alles vanaf die dag opnieuw doorrekenen."""
        self._sync_cfg()
        for k, d in self.dagen.items():
            if k >= vanaf:
                d.pop("achteraf", None)
        self.vast = None
        self._cache = {}
        self._bewaar()

    # --- achtergrond --------------------------------------------------------------

    def run(self):
        time.sleep(30)
        while True:
            try:
                self.ververs()
                self._evalueer()
                self.vast_schema()
                # geen pushmelding meer voor het advies: het staat in de app zodra de prijzen binnen zijn
            except Exception as e:
                self.fout = str(e)
                log.warning("advies niet berekend: %s", e)
            # zolang de prijzen voor vannacht nog niet binnen zijn vaker kijken; en vlak na middernacht
            # opnieuw rekenen met de nieuwste weersverwachting
            time.sleep(self._wacht())

    def _wacht(self):
        if (self.plan or {}).get("status") == "wacht_op_prijzen":
            return 300
        nu = dt.datetime.now(TZ)
        tot_middernacht = (24 * 60 - (nu.hour * 60 + nu.minute)) * 60 - nu.second + 60
        return max(60, min(900, tot_middernacht))

    def ververs(self):
        nu = dt.datetime.now(TZ)
        if time.time() - self.zon_t > 3600 or (nu.hour == 0 and nu.minute < 15 and time.time() - self.zon_t > 600):
            self._haal_zon()
        self.plan = self.bereken()
        self.plan_t = time.time()
        self.fout = None

    # --- zonverwachting -------------------------------------------------------------

    def _haal_locatie(self):
        if self.locatie:
            return self.locatie
        o = self.app.opts
        if o.get("latitude") and o.get("longitude"):
            self.locatie = (float(o["latitude"]), float(o["longitude"]))
        elif self.token:
            c = notify.ha_request(self.token, "GET", "/config")
            self.locatie = (float(c["latitude"]), float(c["longitude"]))
        return self.locatie

    def _haal_zon(self):
        if self.app.demo:
            self.zon = demo_instraling()
        else:
            lat, lon = self._haal_locatie() or (None, None)
            if lat is None:
                raise RuntimeError("geen locatie: de app weet niet waar je woont")
            # Open-Meteo: azimut 0 = zuid, -90 = oost, 90 = west
            az = ((self.cfg["azimut"] - 180 + 180) % 360) - 180
            url = (f"https://api.open-meteo.com/v1/forecast?latitude={lat:.3f}&longitude={lon:.3f}"
                   f"&hourly=global_tilted_irradiance&tilt={self.cfg['helling']}&azimuth={az}"
                   f"&timezone=UTC&timeformat=unixtime&past_days=14&forecast_days=3")
            d = _get_json(url)
            uren, waarden = d["hourly"]["time"], d["hourly"]["global_tilted_irradiance"]
            # Open-Meteo geeft het gemiddelde over het uur ervóór; wij gebruiken het begin van het uur
            self.zon = {int(t) - 3600: float(v) for t, v in zip(uren, waarden) if v is not None}
        self.zon_t = time.time()
        self._stel_bij()

    def _stel_bij(self):
        """Vergelijkt de verwachting van de afgelopen 14 dagen met wat de panelen echt opwekten."""
        nu = int(time.time())
        start = nu - nu % 86400 - 14 * 86400
        echt = self.store.hourly(start, nu - nu % 3600)
        som_echt = som_model = 0.0
        for h, v in echt.items():
            if h in self.zon and v["minutes"] >= 50:
                som_echt += v["pv"] / 60000
                som_model += self.zon[h] / 1000 * self.cfg["kwp"] * PR
        if som_model > 5:  # pas bijstellen met genoeg zon in de vergelijking
            self.factor = max(0.4, min(1.3, som_echt / som_model))

    def zon_kwh(self, h):
        g = self.zon.get(h)
        return None if g is None else g / 1000 * self.cfg["kwp"] * PR * self.factor

    # --- verbruiksprofiel -----------------------------------------------------------

    def _profiel(self):
        """Verbruik per uur van elke dag met een (bijna) volledige meting, uit alle historie.
        Eens per uur opnieuw opgebouwd."""
        c = self._cache.get("profiel")
        if c and time.time() - c[0] < 3600:
            return c[1]
        nu = int(time.time())
        vandaag = dt.datetime.now(TZ).date()
        rows = self.store.hourly(nu - 800 * 86400, nu - nu % 3600)
        dagen = {}
        for h, v in rows.items():
            if (v.get("minutes") or 0) < 50:
                continue
            t = dt.datetime.fromtimestamp(h, TZ)
            if t.date() >= vandaag:
                continue
            dagen.setdefault(t.date(), [None] * 24)[t.hour] = v["load"] / 60000
        dagen = {d: u for d, u in dagen.items() if sum(x is not None for x in u) >= 20}
        prof = {"dagen": dagen, "tot": {d: sum(x for x in u if x is not None) * 24 / sum(x is not None for x in u) for d, u in dagen.items()},
                "gew": {}}
        self._cache["profiel"] = (time.time(), prof)
        return prof

    @staticmethod
    def _seizoen_afstand(a, b):
        x = abs(a.timetuple().tm_yday - b.timetuple().tm_yday)
        return min(x, 365 - x)

    def gewichten(self, prof, dag):
        """Welke dagen tellen mee voor `dag`, en hoe zwaar:
        dezelfde weekdag × 3; de laatste 4 weken × 2, dezelfde weken van vorig jaar (± 3 weken) × 1,
        verder binnen 8 weken van het seizoen × 0,25. Dagen die eruit springen tellen niet mee."""
        if dag in prof["gew"]:
            return prof["gew"][dag]
        kand = []
        for d in prof["dagen"]:
            if d >= dag:
                continue
            afstand, seizoen = (dag - d).days, self._seizoen_afstand(dag, d)
            if afstand <= 28:
                w, soort = 2.0, "recent"
            elif afstand > 300 and seizoen <= 21:
                w, soort = 1.0, "vorig_jaar"
            elif seizoen <= 56:
                w, soort = 0.25, "seizoen"
            else:
                continue
            weekdag = d.weekday() == dag.weekday()
            if weekdag:
                w *= 3
            kand.append((d, w, soort, weekdag))
        if len(kand) >= 6:
            tot = sorted(prof["tot"][d] for d, *_ in kand)
            med = tot[len(tot) // 2]
            mad = sorted(abs(x - med) for x in tot)[len(tot) // 2]
            ruimte = max(3 * 1.4826 * mad, 0.35 * med)
            kand = [k for k in kand if abs(prof["tot"][k[0]] - med) <= ruimte]
        prof["gew"][dag] = kand
        return kand

    def _verwacht(self, prof, ts):
        t = dt.datetime.fromtimestamp(ts, TZ)
        som = wsom = 0.0
        for d, w, _, _ in self.gewichten(prof, t.date()):
            v = prof["dagen"][d][t.hour]
            if v is not None:
                som += w * v
                wsom += w
        if wsom >= 0.5:
            return som / wsom
        alle = [u[t.hour] for u in prof["dagen"].values() if u[t.hour] is not None]
        return sum(alle) / len(alle) if alle else 0.35

    # --- simulatie ---------------------------------------------------------------------

    def _simuleer(self, uren, soc0, laad_uren, limiet_kwh, reserve=None, cap=None, vermogen=None):
        """Zelfverbruik met (optioneel) laden van het net in laad_uren tot limiet_kwh.
        Geeft de kosten in euro, de eindlading en de energie uit het net voor de batterij.
        cap en vermogen: voor de rekenhulp ‘Extra batterij’ (standaard: de eigen batterij)."""
        cap = cap or self.app.capacity
        LAADVERMOGEN = vermogen or LAADVERMOGEN_STD
        res = cap * (self.cfg["reserve"] if reserve is None else reserve) / 100
        per_uur = isinstance(limiet_kwh, dict)
        soc, kosten, net_laden, ontladen_waarde, ontladen = soc0, 0.0, 0.0, 0.0, 0.0
        for u in uren:
            netto = u["verbruik"] - u["zon"]
            lim = limiet_kwh.get(u["t"], 0) if per_uur else limiet_kwh
            if u["t"] in laad_uren and soc < lim:
                bij = min(LAADVERMOGEN * RENDEMENT, lim - soc)
                van_net = bij / RENDEMENT
                soc += bij
                net_laden += van_net
                kosten += (max(netto, 0) + van_net) * u["allin"] - max(-netto, 0) * u["terug"]
                continue
            if netto > 0:
                uit = min(netto, max(soc - res, 0) * RENDEMENT, LAADVERMOGEN)
                soc -= uit / RENDEMENT
                ontladen += uit
                ontladen_waarde += uit * u["allin"]
                kosten += (netto - uit) * u["allin"]
            else:
                bij = min(-netto * RENDEMENT, cap - soc, LAADVERMOGEN * RENDEMENT)
                soc += bij
                kosten -= (-netto - bij / RENDEMENT) * u["terug"]
        return kosten, soc, net_laden, ontladen, ontladen_waarde

    def bereken(self):
        nu = dt.datetime.now(TZ)
        # de komende nacht: vóór 07:00 is dat de lopende nacht, anders de nacht van morgen
        dag = nu.date() if nu.hour < NACHT[1] else nu.date() + dt.timedelta(days=1)
        if not self.app.prices.complete(dag):
            return {"dag": dag.isoformat(), "advies": None, "status": "wacht_op_prijzen"}

        prijzen = {h["t"]: h for h in calc.price_day(self.store, self.app.tariffs, nu.date())}
        prijzen.update({h["t"]: h for h in calc.price_day(self.store, self.app.tariffs, dag)})
        prof = self._profiel()
        start_uur = int(time.time()) - int(time.time()) % 3600
        _, eind = day_bounds(dag)
        uren = []
        for t in range(start_uur, eind, 3600):
            if t not in prijzen:
                continue
            z = self.zon_kwh(t)
            uren.append({"t": t, "zon": z or 0.0, "verbruik": self._verwacht(prof, t),
                         "allin": prijzen[t]["allin"], "terug": prijzen[t]["terug"], "zon_bekend": z is not None})
        if not uren:
            return {"dag": dag.isoformat(), "advies": None, "status": "geen_gegevens"}

        cap = self.app.capacity
        latest = self.app.collector.latest if self.app.collector else None
        soc_nu = (latest.get("soc") if latest else None)
        soc0 = cap * (soc_nu if soc_nu is not None else 30) / 100

        nacht_start, _ = day_bounds(dag)
        nacht = [u for u in uren if nacht_start + NACHT[0] * 3600 <= u["t"] < nacht_start + NACHT[1] * 3600]

        def blok(n):
            """Goedkoopste aaneengesloten n uur in de nacht."""
            beste = None
            for i in range(len(nacht) - n + 1):
                b = nacht[i:i + n]
                if b[-1]["t"] - b[0]["t"] != (n - 1) * 3600:
                    continue
                gem = sum(u["allin"] for u in b) / n
                if beste is None or gem < beste[1]:
                    beste = (b, gem)
            return beste

        # 1. niet laden van het net
        k_niets, _, _, _, _ = self._simuleer(uren, soc0, set(), 0)
        # 2. je huidige schema
        s, e = self.cfg["schema_start"], self.cfg["schema_eind"]
        schema_uren = {nacht_start + h * 3600 for h in range(s, e if e > s else e + 24)}
        k_schema, _, net_schema, _, _ = self._simuleer(uren, soc0, schema_uren, cap * self.cfg["schema_limiet"] / 100)

        # 3. elke laadlimiet in stappen van 5%, steeds in het goedkoopste blok dat lang genoeg is
        opties = []
        # lading bij het begin van de nacht (zelfverbruik tot dan)
        _, soc_nacht, _, _, _ = self._simuleer([u for u in uren if u["t"] < nacht_start], soc0, set(), 0)
        for limiet in range(0, 101, 5):
            lk = cap * limiet / 100
            nodig = max(lk - soc_nacht, 0) / RENDEMENT
            if nodig < 0.05:
                k, _, net, ontl, w = self._simuleer(uren, soc0, set(), 0)
                opties.append({"limiet": limiet, "kosten": k, "net": 0.0, "uren": [], "gem": None})
                continue
            n = max(1, math.ceil(nodig / LAADVERMOGEN))
            b = blok(min(n, len(nacht)))
            if not b:
                continue
            laad = {u["t"] for u in b[0]}
            k, _, net, ontl, w = self._simuleer(uren, soc0, laad, lk)
            opties.append({"limiet": limiet, "kosten": k, "net": net, "uren": sorted(laad), "gem": b[1]})

        # Kies de limiet met de laagste kosten, waarbij elke kWh van het net minstens
        # MARGE moet opleveren (slijtage, onzekerheid in de verwachting). Gelijk: de laagste.
        keuze = min(opties, key=lambda o: (round(o["kosten"] + MARGE * o["net"], 3), o["limiet"]))

        dag_uren = [u for u in uren if u["t"] >= nacht_start]

        # 4. Extra laadmomenten overdag. Een moment telt alleen als het, ná laad- en ontlaadverlies
        #    (zit in de simulatie) en ná slijtage, minstens 'extra_drempel' oplevert.
        slijt = self.slijtage_kwh()
        drempel = float(self.cfg.get("extra_drempel") or 0.25)

        def sim_vakken(vk):
            laad = {t for v in vk for t in v["uren"]}
            lim = {t: v["lim"] for v in vk for t in v["uren"]}
            k, _, net, _, _ = self._simuleer(uren, soc0, laad, lim)
            return k, net

        kand = [u for u in uren if nacht_start + NACHT[1] * 3600 <= u["t"] < nacht_start + 22 * 3600]
        blokken = []
        for i in range(len(kand)):
            for n in (1, 2, 3):
                b = kand[i:i + n]
                if len(b) == n and b[-1]["t"] - b[0]["t"] == (n - 1) * 3600:
                    blokken.append(([u["t"] for u in b], sum(u["allin"] for u in b) / n))

        def met_extra(nacht_optie):
            """Begin met dit nachtladen en voeg zolang het loont een moment overdag toe."""
            vk = []
            if nacht_optie["uren"]:
                vk.append({"uren": nacht_optie["uren"], "lim": cap * nacht_optie["limiet"] / 100, "limiet": nacht_optie["limiet"],
                           "gem": nacht_optie["gem"], "soort": "nacht", "winst": None})
            k0, net0 = sim_vakken(vk)
            afgew = None
            for _ in range(MAX_EXTRA):
                bezet = {t for v in vk for t in v["uren"]}
                beste = None
                for ts, gem in blokken:
                    if any(t in bezet or t - 3600 in bezet or t + 3600 in bezet for t in ts):
                        continue
                    for lim in range(30, 101, 10):
                        k, net = sim_vakken(vk + [{"uren": ts, "lim": cap * lim / 100}])
                        extra = net - net0
                        if extra < 0.2:
                            continue
                        winst = (k0 - k) - slijt * RENDEMENT * extra
                        if beste is None or winst > beste["winst"] + 0.005:
                            beste = {"uren": ts, "lim": cap * lim / 100, "limiet": lim, "winst": winst, "k": k, "net": net,
                                     "gem": gem, "soort": "dag"}
                if not beste or beste["winst"] < drempel:
                    if beste and beste["winst"] > 0.01:
                        afgew = round(beste["winst"], 2)
                    break
                vk.append(beste)
                k0, net0 = beste["k"], beste["net"]
            nacht_net = nacht_optie["net"] if nacht_optie["uren"] else 0.0
            score = k0 + MARGE * nacht_net + slijt * RENDEMENT * max(net0 - nacht_net, 0)
            return score, vk, k0, net0, afgew

        # De nacht en de dag samen: probeer elke nachtlimiet met de beste momenten overdag erbij.
        # Alleen als er een moment overdag bij komt, kan een andere nachtlimiet winnen.
        beste_combi = met_extra(keuze)
        for o in opties:
            if o is keuze:
                continue
            c = met_extra(o)
            if any(v["soort"] == "dag" for v in c[1]) and c[0] < beste_combi[0] - 0.01:
                beste_combi = c
        _, vakken, basis_k, basis_net, afgewezen = beste_combi
        vakken.sort(key=lambda v: v["uren"][0])

        def vak_uit(v):
            return {"start": dt.datetime.fromtimestamp(v["uren"][0], TZ).hour,
                    "eind": (dt.datetime.fromtimestamp(v["uren"][-1], TZ).hour + 1) % 24,
                    "limiet": v["limiet"], "gem_prijs": round(v["gem"], 4) if v["gem"] is not None else None,
                    "soort": v["soort"], "winst": None if v["winst"] is None else round(v["winst"], 2)}

        advies = None
        if vakken:
            eerste = vakken[0]
            advies = {**vak_uit(eerste), "laden_kwh": round(basis_net, 2), "vakken": [vak_uit(v) for v in vakken]}
        laad_alle = {t for v in vakken for t in v["uren"]}
        k_keuze = basis_k
        gelijk = (advies is not None and advies["start"] == s and advies["eind"] == e
                  and abs(advies["limiet"] - self.cfg["schema_limiet"]) <= 5) or \
                 (advies is None and self.cfg["schema_limiet"] == 0)
        dure = [u for u in dag_uren if u["verbruik"] > u["zon"] and u["t"] >= nacht_start + NACHT[1] * 3600]
        gebruik_prijs = (sum(u["allin"] * (u["verbruik"] - u["zon"]) for u in dure) /
                         max(sum(u["verbruik"] - u["zon"] for u in dure), 0.001)) if dure else None
        plan = {
            "dag": dag.isoformat(),
            "status": "ok",
            "advies": advies,
            "laden": advies is not None,
            "gelijk_aan_schema": gelijk,
            "schema": {"start": s, "eind": e, "limiet": self.cfg["schema_limiet"]},
            "besparing_vs_schema": round(k_schema - k_keuze, 2),
            "besparing_vs_niets": round(k_niets - k_keuze, 2),
            "extra_winst": round(sum(v["winst"] or 0 for v in vakken), 2),
            "extra_afgewezen": afgewezen,
            "slijtage_kwh": round(slijt, 3),
            "capaciteit": cap,
            "drempel": drempel,
            "soc_begin_nacht": round(soc_nacht / cap * 100),
            "zon_kwh": round(sum(u["zon"] for u in dag_uren), 2),
            "zon_bekend": all(u["zon_bekend"] for u in dag_uren),
            "verbruik_kwh": round(sum(u["verbruik"] for u in dag_uren), 2),
            "gebruik_prijs": round(gebruik_prijs, 4) if gebruik_prijs else None,
            "factor": round(self.factor, 2),
            "uren": [{"uur": hhmm(u["t"]), "zon": round(u["zon"], 3), "verbruik": round(u["verbruik"], 3),
                      "allin": u["allin"], "laden": u["t"] in laad_alle} for u in dag_uren],
            "ingesteld": self.dagen.get(dag.isoformat(), {}).get("ingesteld"),
            "prijzen_sinds": self._sinds(dag),
        }
        with self.lock:
            d = self.dagen.setdefault(dag.isoformat(), {})
            if d.get("advies_ingesteld"):
                # al overgenomen: het nieuwste advies apart bewaren, het overgenomen advies blijft staan
                d["advies_laatst"] = advies
            else:
                d.update({"advies": advies, "schema": plan["schema"], "zon_verwacht": plan["zon_kwh"],
                          "verwacht_vs_schema": plan["besparing_vs_schema"]})
            grens = (nu.date() - dt.timedelta(days=60)).isoformat()
            self.dagen = {k: v for k, v in self.dagen.items() if k >= grens}
            self._bewaar()
        return plan

    def slijtage_kwh(self):
        """Slijtage in euro per kWh die door de batterij gaat."""
        cap = self.app.capacity or 5.0
        try:
            return float(self.cfg.get("batterij_prijs") or 0) / (cap * float(self.cfg.get("batterij_cycli") or 6000))
        except (TypeError, ValueError, ZeroDivisionError):
            return 0.0

    def _sinds(self, dag):
        p = self.app.prices
        t = p.binnen_om(dag) if hasattr(p, "binnen_om") else getattr(p, "binnen", {}).get(dag.isoformat())
        return dt.datetime.fromtimestamp(t, TZ).strftime("%H:%M") if t else None

    # --- achteraf ------------------------------------------------------------------------

    def _evalueer(self):
        """Rekent afgelopen dagen opnieuw door met wat er echt gebeurde (verbruik, zon, prijzen)."""
        vandaag = dt.datetime.now(TZ).date()
        gewijzigd = False
        for dag_s, d in list(self.dagen.items()):
            dag = dt.date.fromisoformat(dag_s)
            if dag >= vandaag or "achteraf" in d or "schema" not in d:
                continue
            ins = self.instelling_op(dag)
            d["modus"] = ins.get("modus", "zelfverbruik")
            d["schema"] = {"start": ins["start"], "eind": ins["eind"], "limiet": ins["limiet"]}
            if d["modus"] == "ai":
                # de AI-modus besliste zelf; die dagen staan in de AI-vergelijking
                d["achteraf"] = None
                gewijzigd = True
                continue
            s, e = day_bounds(dag)
            echt = self.store.hourly(s, e)
            prijzen = {h["t"]: h for h in calc.price_day(self.store, self.app.tariffs, dag)}
            if len(echt) < 20 or len(prijzen) < 20:
                d["achteraf"] = None
                gewijzigd = True
                continue
            uren = [{"t": t, "zon": echt[t]["pv"] / 60000, "verbruik": echt[t]["load"] / 60000,
                     "allin": prijzen[t]["allin"], "terug": prijzen[t]["terug"]} for t in sorted(echt) if t in prijzen]
            soc_a, _ = self.store.soc_edges(s, s + 3600)
            soc0 = self.app.capacity * (soc_a if soc_a is not None else 30) / 100
            cap = self.app.capacity

            def kosten(st):
                if not st or not st.get("limiet"):
                    return self._simuleer(uren, soc0, set(), 0, ins.get("reserve"))[0]
                laad, lim = set(), {}
                for v in st.get("vakken") or [st]:
                    a, b = v["start"], v["eind"]
                    for h in range(a, b if b > a else b + 24):
                        laad.add(s + h * 3600)
                        lim[s + h * 3600] = cap * v["limiet"] / 100
                return self._simuleer(uren, soc0, laad, lim, ins.get("reserve"))[0]

            d["achteraf"] = round(kosten(d["schema"]) - kosten(d.get("advies")), 2)
            d["schema_vs_niets"] = round(kosten(None) - kosten(d["schema"]), 2)
            d["advies_vs_niets"] = round(kosten(None) - kosten(d.get("advies")), 2)
            d["zon_echt"] = round(sum(u["zon"] for u in uren), 2)
            gewijzigd = True
        if gewijzigd:
            with self.lock:
                self._bewaar()

    def evaluatie(self):
        maand = dt.datetime.now(TZ).date().replace(day=1).isoformat()
        dagen = [d for k, d in self.dagen.items() if k >= maand and d.get("achteraf") is not None]
        afw = [abs(d["zon_verwacht"] - d["zon_echt"]) / d["zon_echt"]
               for d in self.dagen.values() if d.get("zon_echt") and d["zon_echt"] > 0.5 and d.get("zon_verwacht") is not None]
        return {
            "besparing_maand": round(sum(d["achteraf"] for d in dagen), 2) if dagen else None,
            "dagen": len(dagen),
            "zon_afwijking": round(sum(afw) / len(afw) * 100) if afw else None,
        }

    # --- melding ------------------------------------------------------------------------

    def _melding(self):
        n = getattr(self.app, "notifier", None)
        p = self.plan
        nu = dt.datetime.now(TZ)
        if not (n and p and p.get("status") == "ok" and 12 <= nu.hour < 23):
            return
        if p["gelijk_aan_schema"]:
            return
        if self.instelling_op(dt.date.fromisoformat(p["dag"])).get("modus") == "ai":
            return  # de AI-modus beslist zelf: niets in te stellen
        n.advies(p)

    # --- terugrekenen ---------------------------------------------------------------------

    def vast_schema(self):
        """Beste vaste schema van de afgelopen 4 weken; elke maandag opnieuw (of na een wijziging)."""
        week = vergelijk.maandag(dt.datetime.now(TZ).date()).isoformat()
        if not self.vast or self.vast.get("week") != week:
            v = vergelijk.beste_schema(self)
            with self.lock:
                self.vast = v
                self._bewaar()
        return self.vast

    def _gecached(self, naam, fn, max_leeftijd=3600):
        c = self._cache.get(naam)
        vandaag = dt.datetime.now(TZ).date().isoformat()
        if not c or c[0] != vandaag or time.time() - c[1] > max_leeftijd:
            c = (vandaag, time.time(), fn(self))
            self._cache[naam] = c
        return c[2]

    def vergelijkingen(self):
        out = {"vast": None, "contract": None, "ai": None}
        for naam, fn in (("vast", lambda a: a.vast_schema()), ("contract", vergelijk.contract_2027),
                         ("ai", vergelijk.ai_vergelijking)):
            try:
                out[naam] = fn(self) if naam == "vast" else self._gecached(naam, fn)
            except Exception as e:
                log.warning("vergelijking %s niet gelukt: %s", naam, e)
                out[naam] = {"status": "fout", "fout": str(e)}
        return out

    GW_MODI = {"self-consumption": "zelfverbruik", "economy": "ai", "savings-mode": "ai", "ai": "ai",
               "backup": "backup", "full-backup": "backup"}

    def gateway_instelling(self):
        """Alleen lezen: welke modus de gateway zelf doorgeeft (als de firmware dat nog toestaat)."""
        c = self._cache.get("gateway")
        if c and time.time() - c[0] < 1800:
            return c[1]
        uit = None
        if self.app.demo:
            uit = {"modus": "zelfverbruik", "reserve": 5}
        elif getattr(self.app, "gateway", None) is not None:
            try:
                js = self.app.gateway.get_json("/admin/lib/tariff") or {}
                st = (js.get("tariff") or js).get("storage_settings") or {}
                ruw = str(st.get("mode") or "").lower()
                if ruw:
                    uit = {"modus": self.GW_MODI.get(ruw, ruw), "ruw": ruw,
                           "reserve": st.get("reserved_soc")}
            except Exception as e:
                log.debug("modus niet uit de gateway te lezen: %s", e)
        self._cache["gateway"] = (time.time(), uit)
        return uit

    def api(self):
        vandaag = dt.datetime.now(TZ).date()
        return {
            "plan": self.plan,
            "evaluatie": self.evaluatie(),
            "instellingen": dict(self.cfg),
            "enphase": {"log": list(reversed(self.log)), "nu": self.instelling_op(vandaag),
                        "gateway": self.gateway_instelling()},
            "vast": self.vast,
            "fout": self.fout,
        }


def demo_instraling():
    """Een bewolkte novemberdag als voorbeeld."""
    out = {}
    nu = int(time.time())
    start = nu - nu % 86400 - 14 * 86400
    for t in range(start, start + 18 * 86400, 3600):
        u = dt.datetime.fromtimestamp(t, TZ).hour + 0.5
        out[t] = max(0.0, math.sin((u - 8.5) / 8 * math.pi)) * 260 if 8.5 < u < 16.5 else 0.0
    return out
