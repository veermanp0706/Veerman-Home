"""Airco-check: wat kosten twee airco's (woonkamer en slaapkamer) aan koelen, en wat leveren ze op
als je er in voor- en najaar mee stookt in plaats van met stadsverwarming?

Alles met eigen gegevens:
  - koelen: elk uur van de laatste hele zomer (mei t/m september), met de buitentemperatuur uit het
    archief (dezelfde tabel als Warmte) en de stroom per uur uit de eigen historie;
  - per uur eerst het eigen zonne-overschot (wat anders teruggeleverd werd), dan de batterij, dan het net;
  - verwarmen: de warmte per uur van SVP, zonder warm kraanwater, naar rato van de kamers, alleen
    op uren dat het buiten warm genoeg is voor een goed rendement.

Het is een rekenhulp, geen offerte. Het model is bewust eenvoudig en de aannames staan in de instellingen.
"""

import datetime as dt
import json
import logging
import os
import threading
import time

from timeutil import TZ

log = logging.getLogger("airco")

WM = 60000                # wattminuut per kWh (eenheid van store.hourly)
KWH_PER_GJ = 277.78
GJ_PER_KWH = 1 / KWH_PER_GJ
GEMIDDELDE_PRIJS = 0.28   # als een uur geen prijs heeft
TERUG_2027 = 0.05         # als een uur geen beursprijs heeft: wat een teruggeleverde kWh na 2027 ongeveer oplevert

STANDAARD = {
    "kamers": {"woonkamer": {"aan": True, "aandeel": 45}, "slaapkamer": {"aan": True, "aandeel": 10}},
    "offerte": 5000,
    "koel_vanaf": 24,        # buitentemperatuur
    "slaap_avond": True,     # slaapkamer ook ’s avonds koelen na een warme dag
    "warm_vanaf": 2,         # daaronder blijft SVP stoken
    "seer": 6.1,
    "scop": 3.8,
    "prijs_gj": 59.31,       # ACM-maximum 2027
    "vermogen_kw": 2.5,      # koel- en verwarmvermogen per airco
}

WOON_UREN = range(10, 23)          # woonkamer koelen tussen 10:00 en 23:00
SLAAP_UREN = (21, 22, 23, 0, 1)    # slaapkamer koelen ’s avonds en het begin van de nacht


class Airco:
    def __init__(self, app, data_dir):
        self.app = app
        self.pad = os.path.join(data_dir, "airco.json")
        self.lock = threading.Lock()
        self.cfg = json.loads(json.dumps(STANDAARD))
        try:
            with open(self.pad) as f:
                self._meng(json.load(f))
        except FileNotFoundError:
            pass
        except Exception as e:
            log.warning("airco.json niet gelezen: %s", e)
        self._cache = None

    # --- instellingen ------------------------------------------------------------------------------

    def _meng(self, nieuw):
        c = self.cfg
        for k in ("offerte", "koel_vanaf", "warm_vanaf", "seer", "scop", "prijs_gj", "vermogen_kw"):
            if k in nieuw:
                try:
                    c[k] = float(nieuw[k])
                except (TypeError, ValueError):
                    pass
        if "slaap_avond" in nieuw:
            c["slaap_avond"] = bool(nieuw["slaap_avond"])
        for kamer, w in (nieuw.get("kamers") or {}).items():
            if kamer in c["kamers"] and isinstance(w, dict):
                if "aan" in w:
                    c["kamers"][kamer]["aan"] = bool(w["aan"])
                if "aandeel" in w:
                    try:
                        c["kamers"][kamer]["aandeel"] = max(0.0, min(100.0, float(w["aandeel"])))
                    except (TypeError, ValueError):
                        pass
        # grenzen, zodat de som niet ontspoort
        c["seer"] = max(2.0, min(10.0, c["seer"]))
        c["scop"] = max(1.5, min(7.0, c["scop"]))
        c["vermogen_kw"] = max(1.0, min(7.0, c["vermogen_kw"]))
        c["offerte"] = max(0.0, c["offerte"])

    def bewaar(self, nieuw):
        with self.lock:
            self._meng(nieuw or {})
            tmp = self.pad + ".tmp"
            with open(tmp, "w") as f:
                json.dump(self.cfg, f)
            os.replace(tmp, self.pad)
            self._cache = None
        return self.api()

    # --- gegevens ------------------------------------------------------------------------------------

    def _temperaturen(self, start, eind):
        w = getattr(self.app, "warmte", None)
        if not w:
            return {}
        with w.lock:
            return dict(w.db.execute("SELECT ts, c FROM temp WHERE ts >= ? AND ts < ?", (start, eind)).fetchall())

    def _warmte(self, start, eind):
        w = getattr(self.app, "warmte", None)
        if not w:
            return {}
        with w.lock:
            return dict(w.db.execute("SELECT ts, gj FROM uur WHERE ts >= ? AND ts < ?", (start, eind)).fetchall())

    def _prijzen(self, start, eind):
        try:
            return dict(self.app.store.prices(start, eind))
        except Exception:
            return {}

    def _stroom(self, start, eind):
        try:
            return self.app.store.hourly(start, eind)
        except Exception:
            return {}

    # --- de berekening -------------------------------------------------------------------------------

    def _laatste_zomer(self, vandaag):
        j = vandaag.year if vandaag >= dt.date(vandaag.year, 10, 1) else vandaag.year - 1
        return j

    def _koelen(self, jaar):
        c = self.cfg
        tar = self.app.tariffs
        start = int(dt.datetime(jaar, 5, 1, tzinfo=TZ).timestamp())
        eind = int(dt.datetime(jaar, 10, 1, tzinfo=TZ).timestamp())
        temps = self._temperaturen(start, eind)
        if len(temps) < 24 * 60:
            return None
        stroom = self._stroom(start, eind)
        prijzen = self._prijzen(start, eind)
        na_2027 = dt.date(2027, 6, 1)  # zo rekenen we alsof de saldering al voorbij is

        # dagmaxima, voor ’s avonds koelen van de slaapkamer
        dagmax = {}
        for ts, t in temps.items():
            d = (dt.datetime.fromtimestamp(ts, TZ) - dt.timedelta(hours=3)).date()  # nacht hoort bij de dag ervoor
            dagmax[d] = max(dagmax.get(d, -99), t)

        woon = c["kamers"]["woonkamer"]["aan"]
        slaap = c["kamers"]["slaapkamer"]["aan"]
        cap, eer, vanaf = c["vermogen_kw"], c["seer"], c["koel_vanaf"]
        maanden = {m: {"zon": 0.0, "bat": 0.0, "net": 0.0} for m in range(5, 10)}
        per_uur = {"woon": [0.0] * 24, "slaap": [0.0] * 24, "over": [0.0] * 24}
        kamer = {"woon": {"uren": 0, "kwh": 0.0}, "slaap": {"uren": 0, "kwh": 0.0}}
        bron = {"zon": [0.0, 0.0], "bat": [0.0, 0.0], "net": [0.0, 0.0]}  # kWh, euro
        geschat = 0
        nacht_prijs = {}
        for ts, ep in prijzen.items():
            u = dt.datetime.fromtimestamp(ts, TZ)
            if u.hour < 7:
                nacht_prijs.setdefault(u.date(), []).append(tar.import_price(ep))

        for ts in sorted(temps):
            t = temps[ts]
            u = dt.datetime.fromtimestamp(ts, TZ)
            h = u.hour
            e = stroom.get(ts - ts % 3600) or stroom.get(ts)
            export = (e["export"] / WM) if e else 0.0
            per_uur["over"][h] += export
            vraag = {}
            if woon and h in WOON_UREN and t >= vanaf:
                q = min(cap, 0.8 + 0.35 * (t - vanaf))   # ook de zon die door de ramen binnenkomt
                vraag["woon"] = q / eer
            dag = (u - dt.timedelta(hours=3)).date()
            if slaap and h in SLAAP_UREN:
                warme_dag = c["slaap_avond"] and dagmax.get(dag, -99) >= vanaf + 1
                if warme_dag or t >= vanaf:
                    q = min(cap, 0.9 + 0.2 * max(0.0, dagmax.get(dag, t) - vanaf))   # bovenverdieping houdt de warmte vast
                    vraag["slaap"] = q / eer
            if not vraag:
                continue
            totaal = sum(vraag.values())
            for k, v in vraag.items():
                kamer[k]["uren"] += 1
                kamer[k]["kwh"] += v
                per_uur[k][h] += v
            ep = prijzen.get(ts - ts % 3600)
            imp_prijs = tar.import_price(ep) if ep is not None else GEMIDDELDE_PRIJS
            terug = tar.export_value(ep, na_2027) if ep is not None else TERUG_2027
            if not e:
                geschat += 1
            # 1. eigen zon (wat anders teruggeleverd werd)
            van_zon = min(totaal, export)
            rest = totaal - van_zon
            # 2. batterij: als die op dit uur het huis bediende (weinig afname), kost een kWh wat je
            #    er later in de nacht voor van het net haalt
            van_bat = 0.0
            if rest > 0 and e and e["batt_out"] / WM > 0.05 and e["import"] / WM < 0.1:
                van_bat = rest
                rest = 0.0
            bat_prijs = sum(nacht_prijs.get(u.date() + dt.timedelta(days=1 if h >= 12 else 0), [])) / max(
                len(nacht_prijs.get(u.date() + dt.timedelta(days=1 if h >= 12 else 0), [])), 1) or imp_prijs
            for b, kwh, p in (("zon", van_zon, terug), ("bat", van_bat, bat_prijs), ("net", rest, imp_prijs)):
                bron[b][0] += kwh
                bron[b][1] += kwh * p
                maanden[u.month][b] += kwh
        kosten = sum(v[1] for v in bron.values())
        return {
            "jaar": jaar,
            "maanden": [{"maand": m, **{k: round(v, 1) for k, v in maanden[m].items()}} for m in range(5, 10)],
            "per_uur": {k: [round(x, 1) for x in v] for k, v in per_uur.items()},
            "kamers": {k: {"uren": v["uren"], "kwh": round(v["kwh"], 1)} for k, v in kamer.items()},
            "bron": {k: {"kwh": round(v[0], 1), "euro": round(v[1], 2), "per_kwh": round(v[1] / v[0], 3) if v[0] else None}
                     for k, v in bron.items()},
            "kwh": round(sum(v[0] for v in bron.values()), 1),
            "kosten": round(kosten, 2),
            "zonder_meting": geschat,
        }

    def _verwarmen(self, vandaag):
        c = self.cfg
        tar = self.app.tariffs
        aandeel = sum(k["aandeel"] for k in c["kamers"].values() if k["aan"]) / 100
        units = sum(1 for k in c["kamers"].values() if k["aan"])
        if aandeel <= 0:
            return None
        warmte = self._warmte(0, int(time.time()))
        if not warmte:
            return None
        start = min(warmte)
        temps = self._temperaturen(start, int(time.time()))
        prijzen = self._prijzen(start, int(time.time()))
        stroom = self._stroom(start, int(time.time()))

        # warm kraanwater: per jaar het gemiddelde per uur van de dag in juni t/m augustus
        zomer = {}
        for ts, gj in warmte.items():
            u = dt.datetime.fromtimestamp(ts, TZ)
            if u.month in (6, 7, 8) and gj is not None:
                zomer.setdefault((u.year, u.hour), []).append(gj)
        tap = {k: sum(v) / len(v) for k, v in zomer.items() if len(v) >= 20}
        tap_alle = {}
        for (j, h), v in tap.items():
            tap_alle.setdefault(h, []).append(v)
        tap_alle = {h: sum(v) / len(v) for h, v in tap_alle.items()}

        max_gj_uur = units * c["vermogen_kw"] * 1.25 * GJ_PER_KWH   # verwarmen kan iets meer dan koelen
        jaren = {}
        grens = time.time() - 365 * 86400
        leeg = lambda: {"gj": 0.0, "airco_gj": 0.0, "kwh": 0.0, "stroom": 0.0, "uren": 0}
        laatst = leeg()   # de afgelopen 12 maanden, voor als er nog geen heel jaar is
        for ts, gj in warmte.items():
            if gj is None:
                continue
            u = dt.datetime.fromtimestamp(ts, TZ)
            js = [jaren.setdefault(u.year, leeg())] + ([laatst] if ts >= grens else [])
            for j in js:
                j["gj"] += gj
            t = temps.get(ts)
            if t is None or t < c["warm_vanaf"]:
                continue
            base = tap.get((u.year, u.hour), tap_alle.get(u.hour, 0.0))
            ruimte = max(0.0, gj - base)
            over = min(ruimte * aandeel, max_gj_uur)
            if over <= 0:
                continue
            # rendement zakt als het kouder is
            cop = max(2.0, min(5.5, c["scop"] * (1 + 0.025 * (t - 7))))
            kwh = over * KWH_PER_GJ / cop
            ep = prijzen.get(ts - ts % 3600)
            imp_prijs = tar.import_price(ep) if ep is not None else GEMIDDELDE_PRIJS
            e = stroom.get(ts - ts % 3600)
            export = (e["export"] / WM) if e else 0.0
            van_zon = min(kwh, export)
            terug = tar.export_value(ep, dt.date(2027, 6, 1)) if ep is not None else TERUG_2027
            for j in js:
                j["airco_gj"] += over
                j["kwh"] += kwh
                j["stroom"] += van_zon * terug + (kwh - van_zon) * imp_prijs
                j["uren"] += 1
        lijst = []
        for jaar in sorted(jaren):
            j = jaren[jaar]
            if j["gj"] < 1:
                continue
            besparing = j["airco_gj"] * c["prijs_gj"] - j["stroom"]
            lijst.append({"jaar": jaar, "gj": round(j["gj"], 2), "airco_gj": round(j["airco_gj"], 2), "kwh": round(j["kwh"]),
                          "stroom": round(j["stroom"], 2), "warmte": round(j["airco_gj"] * c["prijs_gj"], 2),
                          "besparing": round(besparing, 2), "lopend": jaar == vandaag.year,
                          "volledig": jaar < vandaag.year and dt.datetime.fromtimestamp(start, TZ).date() <= dt.date(jaar, 1, 7)})
        hele = [x for x in lijst if x["volledig"]]
        if not hele:
            if dt.datetime.fromtimestamp(start, TZ) > dt.datetime.now(TZ) - dt.timedelta(days=360):
                return {"jaren": lijst, "gemiddeld": None}
            j = laatst
            w = j["airco_gj"] * c["prijs_gj"]
            return {"jaren": lijst, "gemiddeld": {"gj": round(j["gj"], 2), "airco_gj": round(j["airco_gj"], 2), "kwh": round(j["kwh"]),
                                                  "stroom": round(j["stroom"], 2), "warmte": round(w, 2),
                                                  "besparing": round(w - j["stroom"], 2), "jaren": 0}}
        n = len(hele)
        gem = {k: round(sum(x[k] for x in hele) / n, 2) for k in ("gj", "airco_gj", "kwh", "stroom", "warmte", "besparing")}
        gem["jaren"] = n
        return {"jaren": lijst, "gemiddeld": gem}

    def api(self):
        with self.lock:
            sleutel = (json.dumps(self.cfg, sort_keys=True), int(time.time() // 3600))
            if self._cache and self._cache[0] == sleutel:
                return self._cache[1]
        vandaag = dt.datetime.now(TZ).date()
        uit = {"instellingen": self.cfg}
        try:
            zomer = self._laatste_zomer(vandaag)
            koel = self._koelen(zomer)
            if koel is None:
                koel = self._koelen(zomer - 1)
            uit["koelen"] = koel
            uit["verwarmen"] = self._verwarmen(vandaag)
        except Exception as e:
            log.exception("airco-check")
            uit["fout"] = str(e)
        k = (uit.get("koelen") or {}).get("kosten")
        v = ((uit.get("verwarmen") or {}).get("gemiddeld") or {}).get("besparing")
        if k is not None or v is not None:
            netto = (v or 0) - (k or 0)
            uit["netto"] = round(netto, 2)
            uit["terug_jaren"] = round(self.cfg["offerte"] / netto, 1) if netto > 1 and self.cfg["offerte"] else None
        with self.lock:
            self._cache = (sleutel, uit)
        return uit
