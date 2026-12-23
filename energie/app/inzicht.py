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

    # --- 4. Deze week en warmte (tab Inzicht) ----------------------------------------------

    def deze_week(self):
        vandaag = dt.datetime.now(TZ).date()
        maandag = vandaag - dt.timedelta(days=vandaag.weekday())
        return self._bewaard("deze_week", lambda: self._deze_week(maandag, vandaag), 600)

    def _deze_week(self, maandag, vandaag):
        w = self.week(maandag)
        # eerlijk vergelijken: vorige week tot en met dezelfde weekdag (en hetzelfde uur)
        app = self.app
        nu = dt.datetime.now(TZ)
        eind_vorig = nu - dt.timedelta(days=7)
        det = history.collect(app.store, app.tariffs, maandag - dt.timedelta(days=7), vandaag - dt.timedelta(days=6))
        vorige = sum(e.get("cost", 0.0) for ts, e in det.items() if ts < eind_vorig.timestamp())
        w["vorige"] = round(vorige, 2) if det else None
        w["dagen"] = (vandaag - maandag).days + 1
        return w

    def warmte(self):
        return self._bewaard("warmte", self._warmte, 3600)

    def _warmte(self):
        w = getattr(self.app, "warmte", None)
        if not w or getattr(w, "db", None) is None or not (w.ingesteld() or w.demo):
            return {"status": "geen"}
        import warmte as wm
        vandaag = dt.datetime.now(TZ).date()
        out = {"status": "ok"}
        # Stookjaar tot nu (SVP: 1 maart tot 1 maart), tegen vorig jaar bij hetzelfde weer
        begin = wm.stookjaar_begin(vandaag)
        nu = w._per_dag(begin, vandaag)                      # t/m gisteren: hele dagen
        vorig_begin = begin.replace(year=begin.year - 1)
        vorig_eind = vandaag.replace(year=vandaag.year - 1) if not (vandaag.month == 2 and vandaag.day == 29) else vandaag - dt.timedelta(days=366)
        vorig = w._per_dag(vorig_begin, vorig_eind)
        gj_nu = sum(v[0] for v in nu.values())
        out["stookjaar"] = {"van": begin.isoformat(), "gj": round(gj_nu, 3), "dagen": len(nu)}
        gd = lambda t: max(0.0, 18.0 - t)
        pts = [(gd(t), g) for g, t in vorig.values() if t is not None]
        nu_t = [(gd(t), g) for g, t in nu.values() if t is not None]
        verwacht_dagen = (vorig_eind - vorig_begin).days
        if len(pts) >= max(60, 0.8 * verwacht_dagen) and len(nu_t) >= 0.8 * len(nu) and len(nu) >= 30:
            # vorig jaar: warmte per dag = vast deel (warm water) + per graaddag; dat rekenen we door met het weer van nu
            n = len(pts)
            mx, my = sum(p[0] for p in pts) / n, sum(p[1] for p in pts) / n
            sxx = sum((p[0] - mx) ** 2 for p in pts)
            if sxx > 1:
                b = sum((p[0] - mx) * (p[1] - my) for p in pts) / sxx
                a = my - b * mx
                verwacht = sum(a + b * x for x, _ in nu_t)
                echt = sum(g for _, g in nu_t)
                if verwacht > 0.5:
                    out["stookjaar"]["verschil_pct"] = round((echt - verwacht) / verwacht * 100)
                    out["stookjaar"]["vorig_gj"] = round(sum(v[0] for v in vorig.values()), 3)
        # Wat de tarieven van volgend jaar kosten bij het verbruik van de afgelopen 12 maanden
        tarieven = w.cfg.get("tarieven") or []
        later = [x for x in tarieven if x["vanaf"] > vandaag.isoformat()]
        if later:
            nieuw, oud = later[0], w.tarief_op(vandaag)
            jaar = w._per_dag(vandaag - dt.timedelta(days=365), vandaag)
            gj_jaar = sum(v[0] for v in jaar.values())
            if len(jaar) >= 300 and oud.get("prijs_gj"):
                extra = gj_jaar * (nieuw["prijs_gj"] - oud["prijs_gj"]) + 365 * (nieuw["vast_dag"] - oud["vast_dag"])
                out["nieuw_tarief"] = {"vanaf": nieuw["vanaf"], "extra_jaar": round(extra), "gj_jaar": round(gj_jaar, 3),
                                       "pct_gj": round((nieuw["prijs_gj"] / oud["prijs_gj"] - 1) * 100, 1),
                                       "kosten_jaar": round(gj_jaar * nieuw["prijs_gj"] + 365 * nieuw["vast_dag"])}
        return out

    # --- 5. Records (eye candy op Overzicht) --------------------------------------------------

    def record(self):
        vandaag = dt.datetime.now(TZ).date()
        return self._bewaard("record:" + vandaag.isoformat(), lambda: self._record(vandaag), 6 * 3600)

    def _record(self, vandaag):
        app = self.app
        gisteren = vandaag - dt.timedelta(days=1)
        begin = vandaag - dt.timedelta(days=365)
        det = history.collect(app.store, app.tariffs, begin, vandaag)
        per_dag = {}
        for ts, e in det.items():
            per_dag.setdefault(dt.datetime.fromtimestamp(ts, TZ).date(), []).append(e)
        dagen = {d: history.sum_details(v) for d, v in per_dag.items()}
        dagen = {d: x for d, x in dagen.items() if x["minutes"] >= 20 * 60}  # alleen (bijna) hele dagen
        g = dagen.get(gisteren)
        if not g or len(dagen) < 30:
            return {"status": "geen"}
        eerder = {d: x for d, x in dagen.items() if d < gisteren}
        # 1. helemaal zelfvoorzienend, voor het eerst in dit kalenderjaar
        if g["import"] < 0.1 and g["load"] > 2:
            al = any(x["import"] < 0.1 and x["load"] > 2 for d, x in eerder.items() if d.year == gisteren.year)
            if not al:
                return {"status": "ok", "soort": "zelf", "datum": gisteren.isoformat(), "kwh": round(g["load"], 1)}
        # 2. meeste zon in een jaar
        if g["pv"] > 1 and g["pv"] > max((x["pv"] for x in eerder.values()), default=0):
            return {"status": "ok", "soort": "zon", "datum": gisteren.isoformat(), "kwh": round(g["pv"], 1)}
        # 3. goedkoopste dag in een jaar (met genoeg gegevens om iets te zeggen)
        if len(eerder) >= 60 and g["cost"] < min(x["cost"] for x in eerder.values()):
            return {"status": "ok", "soort": "goedkoop", "datum": gisteren.isoformat(), "euro": round(g["cost"], 2)}
        return {"status": "geen"}
