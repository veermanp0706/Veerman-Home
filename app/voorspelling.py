"""Voorspelling: vandaag en morgen uur voor uur.

Per uur: de prijs, het verwachte verbruik en de zon, en wat de batterij doet
(volgens het advies voor de komende nacht). Uren die al voorbij zijn, komen uit
de metingen. Daarnaast: waar de verwachting op rust en of die gisteren klopte.
"""

import datetime as dt
import time

import calc
from timeutil import TZ, day_bounds, hhmm

LAADVERMOGEN = 3.84
RENDEMENT = 0.95


def _uur(ts):
    return dt.datetime.fromtimestamp(ts, TZ).hour


def _tijd(ts):
    return dt.datetime.fromtimestamp(ts, TZ).strftime("%H:%M")


def traject(uren, soc0, cap, reserve_pct, laad, limiet_kwh):
    """Zelfverbruik met laden van het net in de uren `laad` tot `limiet_kwh`.
    Vult per uur 'soc' (% aan het eind), 'actie', 'net' (kWh van het net) en 'terug' in."""
    res = cap * reserve_pct / 100
    soc = soc0
    kosten = 0.0
    for u in uren:
        netto = u["verbruik"] - u["zon"]
        van_net = terug = 0.0
        actie = "net"
        if u["t"] in laad and soc < limiet_kwh - 0.01:
            bij = min(LAADVERMOGEN * RENDEMENT, limiet_kwh - soc)
            soc += bij
            van_net = bij / RENDEMENT + max(netto, 0)
            terug = max(-netto, 0)
            actie = "laden"
        elif netto > 0:
            uit = min(netto, max(soc - res, 0) * RENDEMENT, LAADVERMOGEN)
            soc -= uit / RENDEMENT
            van_net = netto - uit
            if uit > 0.02:
                actie = "zon" if u["zon"] > 0.1 else "levert"
        else:
            bij = min(-netto * RENDEMENT, cap - soc, LAADVERMOGEN * RENDEMENT)
            soc += bij
            terug = -netto - bij / RENDEMENT
            actie = "zon"
        kosten += van_net * u["allin"] - terug * u["terug"]
        u.update({"soc": round(soc / cap * 100, 1), "actie": actie, "net": round(van_net, 3), "bron": "verwacht"})
    return kosten


def _segmenten(uren, reserve_pct):
    """Aaneengesloten stukken met dezelfde actie, voor 'Zo gaat de batterij'."""
    out = []
    for u in uren:
        a = u["actie"]
        if a == "net" and (u.get("soc") or 0) > reserve_pct + 2:
            a = "vol" if u["soc"] >= 98 else "rust"
        if out and out[-1]["actie"] == a:
            out[-1]["eind"] = _uur(u["t"]) + 1
            out[-1]["kwh"] += u.get("net", 0) if a == "laden" else 0
        else:
            out.append({"actie": a, "start": _uur(u["t"]), "eind": _uur(u["t"]) + 1,
                        "kwh": u.get("net", 0) if a == "laden" else 0})
    for s in out:
        s["kwh"] = round(s["kwh"], 1)
    return out


def _leeg_om(uren, reserve_pct, vanaf_uur=7):
    for u in uren:
        if _uur(u["t"]) >= vanaf_uur and u.get("soc") is not None and u["soc"] <= reserve_pct + 2:
            return hhmm(u["t"])
    return None


def _profiel_dagen(adv, dag):
    """De laatste vier dezelfde weekdagen vóór `dag`: verbruik per uur (kWh), alleen hele uren."""
    store = adv.store
    voorbeelden = []
    for w in range(1, 5):
        d = dag - dt.timedelta(days=7 * w)
        s, e = day_bounds(d)
        rows = store.hourly(s, e)
        per = [None] * 24
        for h, v in rows.items():
            if (v.get("minutes") or 0) >= 50:
                per[_uur(h)] = round(v["load"] / 60000, 3)
        if sum(x is not None for x in per) >= 18:
            voorbeelden.append({"dag": d.isoformat(), "uren": per})
    return voorbeelden


def bouw(adv):
    app = adv.app
    store = adv.store
    cap = app.capacity
    nu = dt.datetime.now(TZ)
    vandaag = nu.date()
    morgen = vandaag + dt.timedelta(days=1)
    nu_uur = int(time.time()) - int(time.time()) % 3600
    ins = adv.instelling_op(vandaag)
    reserve = ins.get("reserve", adv.cfg.get("reserve", 5)) or 5

    plan = adv.plan or {}
    advies = plan.get("advies") if plan.get("status") == "ok" else None
    per_wd, per_uur = adv._profiel()

    prijzen = {}
    for d in (vandaag, morgen):
        if app.prices.complete(d) or d == vandaag:
            for h in calc.price_day(store, app.tariffs, d):
                prijzen[h["t"]] = h
    morgen_bekend = app.prices.complete(morgen)

    # Laadblok uit het advies (in de nacht van plan['dag'])
    laad, limiet = set(), cap
    if advies:
        pd = dt.date.fromisoformat(plan["dag"])
        s0, _ = day_bounds(pd)
        a, b = advies["start"], advies["eind"]
        laad = {s0 + h * 3600 for h in range(a, b if b > a else b + 24)}
        limiet = cap * advies["limiet"] / 100

    # Vandaag: voorbije uren uit de metingen
    s_vandaag, e_vandaag = day_bounds(vandaag)
    echt = store.hourly(s_vandaag, nu_uur)
    soc_reeks = store.soc_series(s_vandaag, nu_uur + 3600)
    soc_per_uur = {}
    for ts, v in soc_reeks:
        soc_per_uur[ts - ts % 3600] = v  # laatste waarde in dat uur

    def leeg_uur(t):
        p = prijzen.get(t)
        return {"t": t, "uur": hhmm(t), "allin": p["allin"] if p else None, "terug": p["terug"] if p else 0.0,
                "niveau": p["level"] if p else None}

    gemeten = []
    for t in range(s_vandaag, nu_uur, 3600):
        u = leeg_uur(t)
        e = echt.get(t)
        if e:
            u.update({"verbruik": round(e["load"] / 60000, 3), "zon": round(e["pv"] / 60000, 3),
                      "net": round(e["import"] / 60000, 3), "bron": "gemeten",
                      "laden": (e["batt_in"] or 0) / 60000 > 0.3 and (e["import"] or 0) / 60000 > 0.3})
        else:
            u.update({"verbruik": None, "zon": None, "net": None, "bron": "gemeten", "laden": False})
        s = soc_per_uur.get(t)
        u["soc"] = round(s, 1) if s is not None else None
        bi = (e["batt_in"] or 0) / 60000 if e else 0
        bo = (e["batt_out"] or 0) / 60000 if e else 0
        u["actie"] = "laden" if u["laden"] else ("levert" if bo > 0.05 else ("zon" if bi > 0.05 else "net"))
        gemeten.append(u)

    # Vanaf nu: verwachting
    eind = day_bounds(morgen)[1] if morgen_bekend else e_vandaag
    toekomst = []
    for t in range(nu_uur, eind, 3600):
        u = leeg_uur(t)
        if u["allin"] is None:
            continue
        z = adv.zon_kwh(t)
        u.update({"verbruik": round(adv._verwacht(per_wd, per_uur, t), 3), "zon": round(z or 0.0, 3),
                  "laden": t in laad})
        toekomst.append(u)
    latest = app.collector.latest if app.collector else None
    soc_nu = latest.get("soc") if latest else None
    if soc_nu is None:
        soc_nu = next((u["soc"] for u in reversed(gemeten) if u["soc"] is not None), 30)
    traject(toekomst, cap * soc_nu / 100, cap, reserve, laad, limiet)
    for u in toekomst:
        u["laden"] = u["actie"] == "laden"

    def dag_uit(d, uren, alle_bekend):
        if not uren:
            return None
        verw = [u for u in uren if u["bron"] == "verwacht"]
        kosten = sum((u["net"] or 0) * u["allin"] for u in verw if u["allin"] is not None)
        laaduren = [u for u in uren if u["laden"]]
        return {
            "datum": d.isoformat(),
            "bekend": alle_bekend,
            "uren": [{k: u.get(k) for k in ("uur", "allin", "niveau", "verbruik", "zon", "soc", "actie", "net", "laden", "bron")}
                     for u in uren],
            "verbruik_kwh": round(sum(u["verbruik"] or 0 for u in uren), 2),
            "zon_kwh": round(sum(u["zon"] or 0 for u in uren), 2),
            "kosten_rest": round(kosten, 2),
            "leeg_om": _leeg_om(verw, reserve),
            "laadblok": ({"start": laaduren[0]["uur"], "eind": hhmm(day_bounds(d)[0] + (int(laaduren[-1]["uur"][:2]) + 1) * 3600)}
                         if laaduren else None),
            "segmenten": _segmenten(uren, reserve) if verw else [],
        }

    s_morgen = day_bounds(morgen)[0]
    vandaag_uren = gemeten + [u for u in toekomst if u["t"] < s_morgen]
    morgen_uren = [u for u in toekomst if u["t"] >= s_morgen]
    soc_middernacht = next((u["soc"] for u in reversed(vandaag_uren) if u.get("soc") is not None), None)

    # Waar de voorspelling op rust: de dag van het advies (morgen als die bekend is)
    basis_dag = morgen if morgen_uren else vandaag
    basis_uren = morgen_uren or vandaag_uren
    voorbeelden = _profiel_dagen(adv, basis_dag)
    gem = [round(adv._verwacht(per_wd, per_uur, day_bounds(basis_dag)[0] + h * 3600), 3) for h in range(24)]
    basis = {
        "dag": basis_dag.isoformat(),
        "verbruik_kwh": round(sum(gem), 1),
        "profiel": gem,
        "voorbeelden": voorbeelden,
        "zon_kwh": round(sum(u["zon"] or 0 for u in basis_uren), 1),
        "zon_factor": round(adv.factor, 2),
        "prijzen_sinds": plan.get("prijzen_sinds"),
        "prijzen_bekend": morgen_bekend if basis_dag == morgen else True,
        "prijzen_dag": "morgen" if basis_dag == morgen else "vandaag",
        "soc_middernacht": round(soc_middernacht) if soc_middernacht is not None and morgen_uren else None,
        "kwp": adv.cfg.get("kwp"), "azimut": adv.cfg.get("azimut"), "helling": adv.cfg.get("helling"),
    }

    # Wat we nu verwachten bewaren, om er morgen op terug te kijken
    if morgen_uren:
        with adv.lock:
            d = adv.dagen.setdefault(morgen.isoformat(), {})
            d.update({"verbruik_verwacht": round(sum(u["verbruik"] for u in morgen_uren), 2),
                      "zon_verwacht": round(sum(u["zon"] for u in morgen_uren), 2),
                      "leeg_om_verwacht": _leeg_om(morgen_uren, reserve)})
            adv._bewaar()

    return {
        "nu": hhmm(nu_uur),
        "reserve": reserve,
        "advies": {k: plan.get(k) for k in ("dag", "status", "advies", "gelijk_aan_schema", "schema", "besparing_vs_schema",
                                           "besparing_vs_niets", "soc_begin_nacht", "prijzen_sinds", "ingesteld")},
        "vandaag": dag_uit(vandaag, vandaag_uren, True),
        "morgen": dag_uit(morgen, morgen_uren, True) if morgen_uren else None,
        "basis": basis,
        "gisteren": gisteren(adv, vandaag - dt.timedelta(days=1), reserve),
    }


def gisteren(adv, dag, reserve):
    d = adv.dagen.get(dag.isoformat()) or {}
    s, e = day_bounds(dag)
    echt = adv.store.hourly(s, e)
    if len(echt) < 20:
        return None
    verbruik = sum(v["load"] for v in echt.values()) / 60000
    zon = sum(v["pv"] for v in echt.values()) / 60000
    leeg = None
    for ts, v in adv.store.soc_series(s + 7 * 3600, e):
        if v is not None and v <= reserve + 2:
            leeg = _tijd(ts)
            break
    rijen = []
    if d.get("verbruik_verwacht") is not None:
        rijen.append({"wat": "verbruik", "verwacht": d["verbruik_verwacht"], "echt": round(verbruik, 1),
                      "klopte": abs(verbruik - d["verbruik_verwacht"]) <= max(1.0, 0.15 * verbruik)})
    if d.get("zon_verwacht") is not None:
        rijen.append({"wat": "zon", "verwacht": d["zon_verwacht"], "echt": round(zon, 1),
                      "klopte": abs(zon - d["zon_verwacht"]) <= max(0.5, 0.3 * zon)})
    if "leeg_om_verwacht" in d:
        a, b = d["leeg_om_verwacht"], leeg
        if a and b:
            mins = lambda x: int(x[:2]) * 60 + int(x[3:5])
            ok = abs(mins(a) - mins(b)) <= 60
        else:
            ok = a == b
        rijen.append({"wat": "leeg", "verwacht": a, "echt": b, "klopte": ok})
    return {"dag": dag.isoformat(), "rijen": rijen, "achteraf": d.get("achteraf"),
            "verbruik": round(verbruik, 1), "zon": round(zon, 1)}
