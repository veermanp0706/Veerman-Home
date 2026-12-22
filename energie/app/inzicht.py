"""Inzichten op Stroom → Overzicht: wat de batterij opleverde, het sluipverbruik en het weekbericht."""

import datetime as dt
import statistics
import threading
import time

import history
from timeutil import TZ, day_bounds

CACHE = 3600


class Inzicht:
    def __init__(self, app):
        self.app = app
        self.lock = threading.Lock()
        self._cache = {}

    def _bewaard(self, naam, fn, duur=CACHE):
        with self.lock:
            c = self._cache.get(naam)
            if c and time.time() - c[0] < duur:
                return c[1]
        uit = fn()
        with self.lock:
            self._cache[naam] = (time.time(), uit)
        return uit

    def wis(self):
        with self.lock:
            self._cache.clear()

    # --- 1. Wat de batterij opleverde --------------------------------------------------------

    def batterij(self):
        return self._bewaard("batterij", self._batterij)

    def _batterij(self):
        app = self.app
        first = app.store.first_ts()
        if not first:
            return {"status": "geen_data"}
        prijs = float((app.advisor.cfg.get("batterij_prijs") if app.advisor else None) or 5000)
        cycli_max = float((app.advisor.cfg.get("batterij_cycli") if app.advisor else None) or 6000)
        cap = app.capacity
        vandaag = dt.datetime.now(TZ).date()
        maand = dt.datetime.fromtimestamp(first, TZ).date().replace(day=1)
        maanden, totaal = [], {"waarde": 0.0, "laden_net": 0.0, "laden_zon": 0.0, "opbrengst": 0.0, "uit": 0.0, "huis": 0.0}
        sinds, eerste_dag = None, None
        while maand <= vandaag:
            volgende = (maand.replace(day=28) + dt.timedelta(days=4)).replace(day=1)
            eind = min(volgende, vandaag + dt.timedelta(days=1))
            det = history.collect(app.store, app.tariffs, maand, eind)
            per_dag = {}
            for ts, e in det.items():
                per_dag.setdefault(dt.datetime.fromtimestamp(ts, TZ).date(), []).append(e)
            opbr, actief = 0.0, False
            for dag in sorted(per_dag):
                tot = history.sum_details(per_dag[dag])
                if tot["batt_out"] <= 0.05 and tot["batt_in"] <= 0.05:
                    continue
                actief = True
                eerste_dag = eerste_dag or dag
                # per dag rekenen: een meetfout op één dag (onmogelijk veel laden) blijft dan bij die dag
                delta = history.stored_delta(app.store, dag, dag + dt.timedelta(days=1), cap)
                nums = history.battery_numbers(tot, cap, delta)
                o = nums["opbrengst"] or 0.0
                laadprijs = nums["laadprijs"] or 0.0
                kosten_laden = tot["batt_value_out"] - o if nums["opbrengst"] is not None else 0.0
                aandeel_net = tot["batt_in_grid"] / tot["batt_in"] if tot["batt_in"] > 0.05 else 0.0
                opbr += o
                totaal["waarde"] += tot["batt_value_out"]
                totaal["laden_net"] += kosten_laden * aandeel_net
                totaal["laden_zon"] += kosten_laden * (1 - aandeel_net)
                totaal["opbrengst"] += o
                totaal["uit"] += tot["batt_out"]
                totaal["huis"] += tot["batt_house"]
            if actief:
                sinds = sinds or maand
                maanden.append({"maand": maand.isoformat(), "opbrengst": round(opbr, 2), "lopend": volgende > vandaag})
            maand = volgende
        if not maanden:
            return {"status": "geen_data"}
        # tempo: de laatste 12 maanden, of naar rato als er minder is
        laatste = maanden[-12:]
        dagen = (vandaag - max(dt.date.fromisoformat(laatste[0]["maand"]), eerste_dag)).days + 1
        per_jaar = sum(m["opbrengst"] for m in laatste) / max(dagen, 30) * 365
        rest = max(prijs - totaal["opbrengst"], 0.0)
        return {
            "status": "ok",
            "sinds": sinds.isoformat(),
            "eerste_dag": eerste_dag.isoformat(),
            "opbrengst": round(totaal["opbrengst"], 2),
            "deze_maand": maanden[-1]["opbrengst"],
            "per_jaar": round(per_jaar, 2),
            "prijs": prijs,
            "procent": round(min(totaal["opbrengst"] / prijs * 100, 100), 1) if prijs else None,
            "terug_jaren": round(rest / per_jaar, 1) if per_jaar > 1 else None,
            "cycli": round(totaal["uit"] / cap) if cap else None,
            "cycli_max": cycli_max,
            "opbouw": {
                "waarde": round(totaal["waarde"], 2),
                "laden_net": round(totaal["laden_net"], 2),
                "laden_zon": round(totaal["laden_zon"], 2),
                "huis_kwh": round(totaal["huis"]),
            },
            "maanden": maanden,
        }

    # --- 2. Sluipverbruik ----------------------------------------------------------------------

    def sluip(self):
        return self._bewaard("sluip", self._sluip, 900)

    def _sluip(self, nachten=60):
        app = self.app
        vandaag = dt.datetime.now(TZ).date()
        lijst, ha_nachten = [], []
        for i in range(nachten - 1, -1, -1):
            d = vandaag - dt.timedelta(days=i)
            s, _ = day_bounds(d)
            e = s + 5 * 3600
            if e > time.time():
                continue
            kw = app.store.quarterly(s, e)
            eigen = [q["huis"] * 4000 for q in kw.values() if not q.get("uur") and q["huis"] > 0]
            uit_ha = [q["huis"] * 4000 for q in kw.values() if q["huis"] > 0]
            if len(eigen) >= 12:
                lijst.append({"datum": d.isoformat(), "w": round(min(eigen))})
            elif len(uit_ha) >= 12:
                # alleen uurgemiddelden (uit Home Assistant): minder precies, alleen als er te weinig eigen nachten zijn
                ha_nachten.append({"datum": d.isoformat(), "w": round(min(uit_ha))})
        if len(lijst) < 14:
            lijst = sorted(lijst + ha_nachten, key=lambda n: n["datum"])
        if len(lijst) < 5:
            return {"status": "te_weinig", "nachten": lijst}
        nu = statistics.median([n["w"] for n in lijst[-7:]])
        ervoor = [n["w"] for n in lijst[-37:-7]]
        basis = statistics.median(ervoor) if len(ervoor) >= 7 else None
        trend = round(nu - basis) if basis is not None else None
        sinds = None
        if trend is not None and abs(trend) >= 15:
            # vanaf wanneer ligt het anders? terug zolang de nachten aan de nieuwe kant van het midden liggen
            midden = basis + trend / 2
            for n in reversed(lijst):
                if (n["w"] > midden) == (trend > 0):
                    sinds = n["datum"]
                else:
                    break
        # gemiddelde stroomprijs van de afgelopen 30 dagen
        s30 = day_bounds(vandaag - dt.timedelta(days=30))[0]
        prijzen = app.store.prices(s30, int(time.time()))
        gem = (sum(app.tariffs.import_price(p) for p in prijzen.values()) / len(prijzen)) if prijzen else 0.28
        hours = app.store.hourly(s30, day_bounds(vandaag)[0])
        verbruik_30 = sum((h["load"] or 0) for h in hours.values()) / 60000
        dagen_30 = len({dt.datetime.fromtimestamp(t, TZ).date() for t in hours}) or 1
        w = lijst[-1]["w"]
        return {
            "status": "ok",
            "w": w,
            "w_typisch": round(nu),
            "basis": round(basis) if basis is not None else None,
            "trend": trend,
            "sinds": sinds,
            "kwh_dag": round(w * 24 / 1000, 2),
            "kwh_jaar": round(w * 8.76),
            "prijs": round(gem, 3),
            "euro_dag": round(w * 24 / 1000 * gem, 2),
            "euro_jaar": round(w * 8.76 * gem),
            "euro_trend_jaar": round(trend * 8.76 * gem) if trend else None,
            "aandeel": round(w * 24 / 1000 * dagen_30 / verbruik_30 * 100) if verbruik_30 > 1 else None,
            "nachten": lijst,
        }

    # --- 3. Weekbericht --------------------------------------------------------------------------

    def week(self, maandag):
        """Samenvatting van de week die op maandag begint (t/m zondag)."""
        app = self.app
        zondag = maandag + dt.timedelta(days=6)
        eind = zondag + dt.timedelta(days=1)
        det = history.collect(app.store, app.tariffs, maandag, eind)
        tot = history.sum_details(det.values())
        vorige = history.sum_details(history.collect(app.store, app.tariffs, maandag - dt.timedelta(days=7), maandag).values())
        delta = history.stored_delta(app.store, maandag, eind, app.capacity)
        bat = history.battery_numbers(tot, app.capacity, delta)
        per_dag = {}
        for ts, e in det.items():
            d = dt.datetime.fromtimestamp(ts, TZ).date()
            per_dag[d] = per_dag.get(d, 0.0) + e.get("cost", 0.0)
        duurste = max(per_dag.items(), key=lambda x: x[1])[0] if per_dag else None
        warmte = None
        w = getattr(app, "warmte", None)
        if w and getattr(w, "db", None) is not None:
            s, _ = day_bounds(maandag)
            e, _ = day_bounds(eind)
            with w.lock:
                rijen = w.db.execute("SELECT ts, gj FROM uur WHERE ts >= ? AND ts < ?", (s, e)).fetchall()
            if rijen:
                gj = sum(g or 0 for _, g in rijen)
                euro = sum((g or 0) * w.tarief_op(dt.datetime.fromtimestamp(t, TZ).date())["prijs_gj"] for t, g in rijen)
                warmte = {"gj": round(gj, 2), "euro": round(euro, 2)}
        sl = self.sluip()
        return {
            "van": maandag.isoformat(), "tot": zondag.isoformat(), "heeft_data": tot["minutes"] > 0,
            "kosten": round(tot["cost"], 2), "vorige": round(vorige["cost"], 2) if vorige["minutes"] else None,
            "batterij": bat["opbrengst"], "zon_kwh": round(tot["pv"], 1),
            "duurste": duurste.isoformat() if duurste else None,
            "warmte": warmte,
            "sluip_trend": sl.get("trend") if sl.get("status") == "ok" and sl.get("trend") and abs(sl["trend"]) >= 25 else None,
        }
