"""Terugrekenen met je eigen metingen: welk vast laadschema het goedkoopst was,
wat een contract zou kosten na het einde van de salderingsregeling (2027),
en hoe de AI-modus van Enphase het doet tegenover je eigen schema.

Alles gaat uit van wat je in de app hebt vastgelegd over de Enphase-app
(Instellingen → Enphase-instellingen), ook als je een advies niet opvolgde.
"""

import datetime as dt

from timeutil import TZ, day_bounds

K = 1 / 60000                    # wattminuut -> kWh
MAAND = 30.4
STARTS = range(0, 6)             # 00:00 .. 05:00
DUREN = range(1, 5)              # 1 .. 4 uur
LIMIETEN = range(50, 101, 10)    # 50% .. 100%
GOED_GENOEG = 1.0                # euro per maand: minder verschil dan dit = je schema is goed
MARGE = 0.02                     # euro per kWh van het net (slijtage, onzekerheid), zelfde als het advies


def maandag(dag):
    return dag - dt.timedelta(days=dag.weekday())


def reeks(adv, eerste, laatste, regels_jaar=None):
    """Uren met echte zon, echt verbruik en prijzen van eerste t/m laatste (datums).
    Met regels_jaar rekent hij teruglevering alsof het dat jaar is (bijv. 2027: geen saldering)."""
    s, _ = day_bounds(eerste)
    _, e = day_bounds(laatste)
    echt = adv.store.hourly(s, e)
    prijzen = adv.store.prices(s, e)
    tar = adv.app.tariffs
    uren, dagen = [], set()
    per_dag = {}
    for t in sorted(echt):
        v = echt[t]
        if t not in prijzen or (v.get("minutes") or 0) < 30:
            continue
        dag = dt.datetime.fromtimestamp(t, TZ).date()
        per_dag[dag] = per_dag.get(dag, 0) + 1
        epex = prijzen[t]
        regel_dag = dag
        if regels_jaar:
            try:
                regel_dag = dag.replace(year=regels_jaar)
            except ValueError:  # 29 februari
                regel_dag = dag.replace(year=regels_jaar, day=28)
        uren.append({
            "t": t, "dag": dag, "epex": epex,
            "zon": (v["pv"] or 0) * K, "verbruik": (v["load"] or 0) * K,
            "import": (v["import"] or 0) * K, "export": (v["export"] or 0) * K,
            "allin": tar.import_price(epex), "terug": tar.export_value(epex, regel_dag),
        })
    dagen = {d for d, n in per_dag.items() if n >= 20}
    uren = [u for u in uren if u["dag"] in dagen]
    return uren, sorted(dagen)


def laad_uren(uren, start, duur):
    """Tijdstippen (begin van het uur) waarop het schema van het net laadt."""
    if duur <= 0:
        return set()
    out = set()
    for dag in {u["dag"] for u in uren}:
        s, _ = day_bounds(dag)
        for h in range(start, start + duur):
            out.add(s + h * 3600)
    return out


def schema_naar(st):
    """{start, eind, limiet} -> (start, duur, limiet)."""
    if not st or not st.get("limiet"):
        return (0, 0, 0)
    a, b = int(st["start"]), int(st["eind"])
    return (a, (b - a) % 24 or 24, int(st["limiet"]))


def soc_begin(adv, uren):
    if not uren:
        return 0.0
    a, _ = adv.store.soc_edges(uren[0]["t"], uren[0]["t"] + 3600)
    return adv.app.capacity * (a if a is not None else 30) / 100


# --- 1. beste vaste laadschema -------------------------------------------------------------

def beste_schema(adv, vandaag=None):
    vandaag = vandaag or dt.datetime.now(TZ).date()
    ma = maandag(vandaag)
    eerste, laatste = ma - dt.timedelta(days=28), ma - dt.timedelta(days=1)
    uren, dagen = reeks(adv, eerste, laatste)
    basis = {"week": ma.isoformat(), "van": eerste.isoformat(), "tot": laatste.isoformat(), "dagen": len(dagen)}
    if len(dagen) < 7:
        return {**basis, "status": "te_weinig"}
    cap = adv.app.capacity
    nu_ins = adv.schema_op(vandaag)
    reserve = nu_ins.get("reserve", adv.cfg["reserve"])
    soc0 = soc_begin(adv, uren)
    n = len(dagen)

    def reken(start, duur, limiet):
        k, _, net, _, _ = adv._simuleer(uren, soc0, laad_uren(uren, start, duur), cap * limiet / 100, reserve)
        return {"start": start, "eind": (start + duur) % 24 if duur else start, "duur": duur, "limiet": limiet if duur else 0,
                "maand": k / n * MAAND, "net_maand": net / n * MAAND}

    kandidaten = [reken(0, 0, 0)]
    for s in STARTS:
        for d in DUREN:
            for lim in LIMIETEN:
                kandidaten.append(reken(s, d, lim))
    nu_s = schema_naar(nu_ins)
    nu = next((c for c in kandidaten if (c["start"], c["duur"], c["limiet"]) == nu_s), None) \
        or (reken(*nu_s) if nu_s[1] else kandidaten[0])
    if nu not in kandidaten:
        kandidaten.append(nu)

    def sleutel(c):
        return (round(c["maand"] + MARGE * c["net_maand"], 2), c["limiet"], c["duur"])

    kandidaten.sort(key=sleutel)
    beste = kandidaten[0]
    scheelt = nu["maand"] - beste["maand"]
    goed = scheelt < GOED_GENOEG or beste is nu
    if goed:
        beste = nu
    niets = next(c for c in kandidaten if c["duur"] == 0)
    top = []
    for c in kandidaten:
        if c is nu or c is niets or c in top:
            continue
        top.append(c)
        if len(top) == 3:
            break
    rond = lambda c, soort: {"start": c["start"], "eind": c["eind"], "limiet": c["limiet"], "laden": c["duur"] > 0,
                             "maand": round(c["maand"], 2), "soort": soort}
    lijst = [rond(c, "beste" if i == 0 and not goed else "") for i, c in enumerate(top)]
    lijst.append(rond(nu, "nu"))
    lijst.append(rond(niets, "niets") if nu is not niets else None)
    # volgorde: de beste schema's zoals de app ze rangschikt, dan je schema en niet laden
    lijst = [x for x in lijst if x]
    return {
        **basis, "status": "ok", "goed": goed,
        "beste": rond(beste, "beste"), "nu": rond(nu, "nu"),
        "scheelt": round(max(scheelt, 0), 2) if not goed else 0.0,
        "vergelijking": lijst,
        "reserve": reserve, "capaciteit": cap,
        "nu_modus": adv.instelling_op(vandaag).get("modus", "zelfverbruik"),
        "berekend": dt.datetime.now(TZ).isoformat(timespec="minutes"),
    }


# --- 2. contract na 2027 --------------------------------------------------------------------

def contract_2027(adv, vandaag=None):
    vandaag = vandaag or dt.datetime.now(TZ).date()
    eerste = dt.date(vandaag.year, 1, 1)
    laatste = vandaag - dt.timedelta(days=1)
    tarief, terug = adv.cfg.get("vast_tarief"), adv.cfg.get("vast_terug")
    uren, dagen = reeks(adv, eerste, laatste, regels_jaar=2027)
    basis = {"van": dagen[0].isoformat() if dagen else None, "tot": dagen[-1].isoformat() if dagen else None, "dagen": len(dagen),
             "aannames": {"tarief": tarief, "terug": terug}}
    if len(dagen) < 14:
        return {**basis, "status": "te_weinig"}
    cap = adv.app.capacity
    soc0 = soc_begin(adv, uren)
    reserve = adv.cfg["reserve"]

    # je eigen schema per dag, zoals vastgelegd
    laad = set()
    limiet_per_uur = {}
    for dag in dagen:
        st = adv.schema_op(dag)
        a, duur, lim = schema_naar(st)
        s, _ = day_bounds(dag)
        for h in range(a, a + duur):
            laad.add(s + h * 3600)
            limiet_per_uur[s + h * 3600] = cap * lim / 100

    def sim(uren_, laad_):
        if not laad_:
            return adv._simuleer(uren_, soc0, set(), 0, reserve)
        # verschillende limieten per periode: per dag doorrekenen zou de lading breken,
        # dus de hoogste limiet van het uur gebruiken via een eigen lus
        return adv._simuleer(uren_, soc0, laad_, limiet_per_uur, reserve)

    dyn = sim(uren, laad)
    dyn_zonder = sim(uren, set())
    vast = None
    if tarief is not None:
        vast_uren = [{**u, "allin": tarief, "terug": terug or 0.0} for u in uren]
        vast = sim(vast_uren, set())
    # ter vergelijking: hetzelfde jaar met de regels van nu (saldering)
    nu_uren, _ = reeks(adv, eerste, laatste)
    nu_uren = [u for u in nu_uren if u["dag"] in set(dagen)]
    met_sal = sim(nu_uren, laad)
    n = len(dagen)
    imp = sum(u["import"] for u in uren)
    exp = sum(u["export"] for u in uren)
    pm = lambda k: round(k / n * MAAND, 2)
    opties = [
        {"id": "dynamisch", "totaal": round(dyn[0], 2), "maand": pm(dyn[0])},
        {"id": "dynamisch_zonder", "totaal": round(dyn_zonder[0], 2), "maand": pm(dyn_zonder[0])},
    ] + ([{"id": "vast", "totaal": round(vast[0], 2), "maand": pm(vast[0])}] if vast else [])
    beste = min(opties, key=lambda o: o["totaal"])
    return {
        **basis, "status": "ok", "opties": opties, "beste": beste["id"],
        # positief: dynamisch (met of zonder nachtladen, wat het goedkoopst was) is goedkoper dan vast
        "verschil_maand": round(pm(vast[0]) - min(pm(dyn[0]), pm(dyn_zonder[0])), 2) if vast else None,
        "met_saldering": {"totaal": round(met_sal[0], 2), "maand": pm(met_sal[0])},
        "import_kwh": round(imp), "export_kwh": round(exp),
        "zon_kwh": round(sum(u["zon"] for u in uren)), "verbruik_kwh": round(sum(u["verbruik"] for u in uren)),
    }


# --- 3. AI-modus tegenover je eigen schema ----------------------------------------------------

def werkelijk(uren):
    """Wat je echt betaalde volgens de meter (stroomprijs per kWh, zonder vaste kosten)."""
    return sum(u["import"] * u["allin"] - u["export"] * u["terug"] for u in uren)


def ai_vergelijking(adv, vandaag=None):
    vandaag = vandaag or dt.datetime.now(TZ).date()
    ai_dagen = sorted(d for d in adv.log_dagen("ai") if d < vandaag)
    basis = {"ai_sinds": None, "dagen": []}
    ai_log = [x for x in adv.log if x.get("modus") == "ai"]
    if ai_log:
        basis["ai_sinds"] = ai_log[-1]["vanaf"]
    if not ai_dagen:
        return {**basis, "status": "geen_ai"}
    eerste, laatste = ai_dagen[0], ai_dagen[-1]
    # modelcorrectie: hoe ver zit de simulatie naast de meter op gewone dagen (laatste 28 dagen vóór de AI)
    kal_van = eerste - dt.timedelta(days=28)
    kal_uren, kal_dagen = reeks(adv, kal_van, eerste - dt.timedelta(days=1))
    kal_dagen = [d for d in kal_dagen if adv.instelling_op(d).get("modus") != "ai"]
    cap = adv.app.capacity
    afw = []
    for dag in kal_dagen:
        u = [x for x in kal_uren if x["dag"] == dag]
        st = adv.schema_op(dag)
        a, duur, lim = schema_naar(st)
        s, _ = day_bounds(dag)
        soc_a, _ = adv.store.soc_edges(s, s + 3600)
        soc0 = cap * (soc_a if soc_a is not None else 30) / 100
        k = adv._simuleer(u, soc0, {s + h * 3600 for h in range(a, a + duur)}, cap * lim / 100, st.get("reserve"))[0]
        afw.append(werkelijk(u) - k)
    correctie = sum(afw) / len(afw) if len(afw) >= 5 else 0.0

    uren, dagen = reeks(adv, eerste, laatste)
    rij = []
    for dag in dagen:
        if dag not in ai_dagen:
            continue
        u = [x for x in uren if x["dag"] == dag]
        eigen = adv.schema_op(dag)  # het laatste eigen schema vóór de AI-modus
        a, duur, lim = schema_naar(eigen)
        s, _ = day_bounds(dag)
        soc_a, _ = adv.store.soc_edges(s, s + 3600)
        soc0 = cap * (soc_a if soc_a is not None else 30) / 100
        k_eigen = adv._simuleer(u, soc0, {s + h * 3600 for h in range(a, a + duur)}, cap * lim / 100, eigen.get("reserve"))[0]
        k_ai = werkelijk(u)
        k_eigen_gecorr = k_eigen + correctie
        rij.append({"dag": dag.isoformat(), "ai": round(k_ai, 2), "eigen": round(k_eigen_gecorr, 2),
                    "verschil": round(k_eigen_gecorr - k_ai, 2)})
    tot_ai = sum(r["ai"] for r in rij)
    tot_eigen = sum(r["eigen"] for r in rij)
    return {
        **basis, "status": "ok" if rij else "geen_gegevens", "dagen": rij,
        "totaal_ai": round(tot_ai, 2), "totaal_eigen": round(tot_eigen, 2),
        "verschil": round(tot_eigen - tot_ai, 2),   # positief: AI was goedkoper
        "correctie": round(correctie, 2), "kalibratie_dagen": len(afw),
        "eigen_schema": adv.schema_op(ai_dagen[-1]),
    }


# --- 4. Rekenhulp: een extra batterij ----------------------------------------------------------

def extra_batterij(adv, vandaag=None):
    """Wat had een tweede, even grote batterij het afgelopen jaar opgeleverd?
    Beide situaties worden gesimuleerd met je echte verbruik, zon, prijzen en je eigen laadschema
    (de laadlimiet in procent van de grotere batterij), met de regels van nu én die van 2027."""
    vandaag = vandaag or dt.datetime.now(TZ).date()
    eerste = vandaag - dt.timedelta(days=365)
    laatste = vandaag - dt.timedelta(days=1)
    uren_nu, dagen = reeks(adv, eerste, laatste)
    if len(dagen) < 14:
        return {"status": "te_weinig", "dagen": len(dagen)}
    uren_27, _ = reeks(adv, eerste, laatste, regels_jaar=2027)
    keep = set(dagen)
    uren_27 = [u for u in uren_27 if u["dag"] in keep]
    cap = adv.app.capacity
    reserve = adv.cfg["reserve"]
    prijs = float(adv.cfg.get("batterij_prijs") or 5000)

    def laad_en_limiet(factor):
        laad, lim = set(), {}
        for dag in dagen:
            a, duur, pct = schema_naar(adv.schema_op(dag))
            s, _ = day_bounds(dag)
            for h in range(a, a + duur):
                laad.add(s + h * 3600)
                lim[s + h * 3600] = cap * factor * pct / 100
        return laad, lim

    def sim(uren, factor):
        laad, lim = laad_en_limiet(factor)
        soc0 = cap * factor * 0.3
        return adv._simuleer(uren, soc0, laad, lim, reserve, cap=cap * factor, vermogen=3.84 * factor)

    n = len(dagen)
    per_jaar = lambda k: k / n * 365
    een_nu, twee_nu = sim(uren_nu, 1), sim(uren_nu, 2)
    een_27, twee_27 = sim(uren_27, 1), sim(uren_27, 2)
    winst_nu = per_jaar(een_nu[0] - twee_nu[0])
    winst_27 = per_jaar(een_27[0] - twee_27[0])
    extra_cycli = per_jaar(twee_nu[3] - een_nu[3]) / cap if cap else None
    return {
        "status": "ok", "dagen": n, "van": dagen[0].isoformat(), "tot": dagen[-1].isoformat(),
        "capaciteit": cap, "prijs": prijs,
        "nu": {"een": round(per_jaar(een_nu[0]), 2), "twee": round(per_jaar(twee_nu[0]), 2), "winst": round(winst_nu, 2)},
        "na_2027": {"een": round(per_jaar(een_27[0]), 2), "twee": round(per_jaar(twee_27[0]), 2), "winst": round(winst_27, 2)},
        "terug_jaren": round(prijs / winst_27, 1) if winst_27 > 1 else None,
        "extra_ontladen_kwh": round(per_jaar(twee_nu[3] - een_nu[3])),
        "extra_cycli": round(extra_cycli) if extra_cycli is not None else None,
    }
