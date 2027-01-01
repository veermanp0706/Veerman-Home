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
            "batt_in": (v.get("batt_in") or 0) * K, "batt_in_pv": (v.get("batt_in_pv") or 0) * K,
            "batt_out": (v.get("batt_out") or 0) * K,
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


def _laad_en_limiet(adv, dag, st):
    """Een schema of advies ({start, eind, limiet} of met vakken) als laaduren en limiet per uur."""
    laad, lim = set(), {}
    if not st or not (st.get("limiet") or st.get("vakken")):
        return laad, lim
    s, _ = day_bounds(dag)
    cap = adv.app.capacity
    for v in st.get("vakken") or [st]:
        if not v.get("limiet"):
            continue
        a, b = int(v["start"]), int(v["eind"])
        for h in range(a, b if b > a else b + 24):
            laad.add(s + h * 3600)
            lim[s + h * 3600] = cap * v["limiet"] / 100
    return laad, lim


def _spoor(adv, uren, soc0, laad, lim, reserve=None):
    """Zelfde rekenregels als Advisor._simuleer, maar met de batterijstand en net per uur."""
    from advisor import LAADVERMOGEN_STD, RENDEMENT
    cap = adv.app.capacity
    res = cap * (adv.cfg["reserve"] if reserve is None else reserve) / 100
    soc, kosten, uit = soc0, 0.0, []
    for u in uren:
        netto = u["verbruik"] - u["zon"]
        l_ = lim.get(u["t"], 0)
        imp = exp = net_laden = 0.0
        if u["t"] in laad and soc < l_:
            bij = min(LAADVERMOGEN_STD * RENDEMENT, l_ - soc)
            net_laden = bij / RENDEMENT
            soc += bij
            imp = max(netto, 0) + net_laden
            exp = max(-netto, 0)
        elif netto > 0:
            o = min(netto, max(soc - res, 0) * RENDEMENT, LAADVERMOGEN_STD)
            soc -= o / RENDEMENT
            imp = netto - o
        else:
            bij = min(-netto * RENDEMENT, cap - soc, LAADVERMOGEN_STD * RENDEMENT)
            soc += bij
            exp = -netto - bij / RENDEMENT
        kosten += imp * u["allin"] - exp * u["terug"]
        uit.append({"t": u["t"], "soc": soc, "import": imp, "export": exp, "net_laden": net_laden})
    return kosten, uit


def _correctie(adv, eerste):
    """Hoe ver zit de simulatie naast de meter op gewone dagen (laatste 28 dagen vóór de AI)."""
    kal_uren, kal_dagen = reeks(adv, eerste - dt.timedelta(days=28), eerste - dt.timedelta(days=1))
    kal_dagen = [d for d in kal_dagen if adv.instelling_op(d).get("modus") != "ai"]
    afw = []
    for dag in kal_dagen:
        u = [x for x in kal_uren if x["dag"] == dag]
        st = adv.schema_op(dag)
        laad, lim = _laad_en_limiet(adv, dag, st)
        k, _ = _spoor(adv, u, _soc0(adv, dag), laad, lim, st.get("reserve"))
        afw.append(werkelijk(u) - k)
    return (sum(afw) / len(afw) if len(afw) >= 5 else 0.0), len(afw)


def _soc0(adv, dag):
    s, _ = day_bounds(dag)
    soc_a, _ = adv.store.soc_edges(s, s + 3600)
    return adv.app.capacity * (soc_a if soc_a is not None else 30) / 100


def _advies_op(adv, dag):
    """Het dagadvies van de app voor die dag (None = niet laden). Ontbreekt het, dan het vaste schema."""
    d = adv.dagen.get(dag.isoformat()) or {}
    if "advies" in d:
        return d.get("advies"), True
    return adv.schema_op(dag), False


def _dag_rekenen(adv, dag, u, correctie):
    eigen = adv.schema_op(dag)      # het laatste eigen schema vóór de AI-modus
    soc0 = _soc0(adv, dag)
    laad, lim = _laad_en_limiet(adv, dag, eigen)
    k_vast, _ = _spoor(adv, u, soc0, laad, lim, eigen.get("reserve"))
    adv_st, heeft = _advies_op(adv, dag)
    laad, lim = _laad_en_limiet(adv, dag, adv_st)
    k_adv, spoor = _spoor(adv, u, soc0, laad, lim, eigen.get("reserve"))
    return {"ai": werkelijk(u), "advies": k_adv + correctie, "vast": k_vast + correctie,
            "heeft_advies": heeft, "advies_schema": adv_st, "spoor": spoor, "soc0": soc0}


def ai_vergelijking(adv, vandaag=None):
    vandaag = vandaag or dt.datetime.now(TZ).date()
    ai_dagen = sorted(d for d in adv.log_dagen("ai") if d < vandaag)
    basis = {"ai_sinds": None, "dagen": []}
    ai_log = [x for x in adv.log if x.get("modus") == "ai"]
    if ai_log:
        basis["ai_sinds"] = ai_log[-1]["vanaf"]
    if not ai_dagen:
        return {**basis, "status": "geen_ai"}
    correctie, n_kal = _correctie(adv, ai_dagen[0])
    uren, dagen = reeks(adv, ai_dagen[0], ai_dagen[-1])
    rij = []
    for dag in dagen:
        if dag not in ai_dagen:
            continue
        r = _dag_rekenen(adv, dag, [x for x in uren if x["dag"] == dag], correctie)
        rij.append({"dag": dag.isoformat(), "ai": round(r["ai"], 2), "advies": round(r["advies"], 2),
                    "vast": round(r["vast"], 2), "eigen": round(r["vast"], 2),
                    "verschil": round(r["advies"] - r["ai"], 2), "heeft_advies": r["heeft_advies"]})
    tot = lambda k: round(sum(r[k] for r in rij), 2)
    return {
        **basis, "status": "ok" if rij else "geen_gegevens", "dagen": rij,
        "totaal_ai": tot("ai"), "totaal_advies": tot("advies"), "totaal_vast": tot("vast"), "totaal_eigen": tot("vast"),
        "verschil": round(tot("advies") - tot("ai"), 2),          # positief: AI was goedkoper dan het advies
        "verschil_vast": round(tot("vast") - tot("ai"), 2),
        "beter": sum(1 for r in rij if r["verschil"] > 0.02), "slechter": sum(1 for r in rij if r["verschil"] < -0.02),
        "correctie": round(correctie, 2), "kalibratie_dagen": n_kal,
        "eigen_schema": adv.schema_op(ai_dagen[-1]),
    }


def _blokken(uren, test):
    """Aaneengesloten uren waarvoor test(u) waar is -> [(eerste, laatste)]."""
    out, huidig = [], None
    for u in uren:
        if test(u):
            huidig = [u, u] if huidig is None else [huidig[0], u]
        elif huidig:
            out.append(huidig); huidig = None
    if huidig:
        out.append(huidig)
    return out


def ai_dag(adv, dag):
    """Eén AI-dag: batterij gemeten tegenover het advies (berekend), prijzen en wat de AI anders deed."""
    if adv.instelling_op(dag).get("modus") != "ai":
        raise ValueError("geen dag met de AI-modus")
    ai_dagen = sorted(d for d in adv.log_dagen("ai"))
    correctie, _ = _correctie(adv, ai_dagen[0] if ai_dagen else dag)
    uren, dagen = reeks(adv, dag, dag)
    if dag not in dagen:
        raise ValueError("te weinig metingen op deze dag")
    r = _dag_rekenen(adv, dag, uren, correctie)
    cap = adv.app.capacity
    s, e = day_bounds(dag)
    soc_ai = {t - t % 3600: v for t, v in adv.store.soc_series(s, e, step=3600)}
    per_uur = []
    for u, sp in zip(uren, r["spoor"]):
        h = dt.datetime.fromtimestamp(u["t"], TZ).hour
        net_laden = max(0.0, u["batt_in"] - u["batt_in_pv"])
        per_uur.append({"uur": h, "prijs": round(u["allin"], 4),
                        "soc_ai": None if soc_ai.get(u["t"]) is None else round(soc_ai[u["t"]], 1),
                        "soc_advies": round(sp["soc"] / cap * 100, 1),
                        "ai_net_laden": round(net_laden, 3), "ai_ontladen": round(u["batt_out"], 3),
                        "advies_net_laden": round(sp["net_laden"], 3)})
    # wat de AI deed: laden van het net en ontladen
    laden = [{"van": b[0]["uur"], "tot": b[1]["uur"] + 1,
              "kwh": round(sum(x["ai_net_laden"] for x in per_uur if b[0]["uur"] <= x["uur"] <= b[1]["uur"]), 2),
              "prijs_min": min(x["prijs"] for x in per_uur if b[0]["uur"] <= x["uur"] <= b[1]["uur"]),
              "prijs_max": max(x["prijs"] for x in per_uur if b[0]["uur"] <= x["uur"] <= b[1]["uur"]),
              "soc_tot": max((x["soc_ai"] or 0) for x in per_uur if b[0]["uur"] <= x["uur"] <= b[1]["uur"])}
             for b in _blokken(per_uur, lambda x: x["ai_net_laden"] >= 0.15)]
    dure = sorted(per_uur, key=lambda x: -x["prijs"])[:4]
    ontl = sum(x["ai_ontladen"] for x in dure)
    ai_imp = sum(u["import"] for u in uren); ai_exp = sum(u["export"] for u in uren)
    ad_imp = sum(x["import"] for x in r["spoor"]); ad_exp = sum(x["export"] for x in r["spoor"])
    gem = lambda kosten_imp, kwh: round(kosten_imp / kwh, 4) if kwh > 0.05 else None
    return {
        "dag": dag.isoformat(), "uren": per_uur, "soc0": round(r["soc0"] / cap * 100, 1),
        "kosten": {"ai": round(r["ai"], 2), "advies": round(r["advies"], 2), "vast": round(r["vast"], 2)},
        "verschil": round(r["advies"] - r["ai"], 2), "heeft_advies": r["heeft_advies"],
        "advies_schema": r["advies_schema"],
        "ai_laden": laden,
        "ai_piek": {"kwh": round(ontl, 2), "van": min(x["uur"] for x in dure), "tot": max(x["uur"] for x in dure) + 1,
                    "prijs_min": min(x["prijs"] for x in dure), "prijs_max": max(x["prijs"] for x in dure),
                    "soc_eind_ai": next((x["soc_ai"] for x in reversed(per_uur) if x["soc_ai"] is not None), None),
                    "soc_eind_advies": per_uur[-1]["soc_advies"] if per_uur else None},
        "zon_kwh": round(sum(u["zon"] for u in uren), 2),
        "cijfers": {
            "ai": {"import": round(ai_imp, 1), "export": round(ai_exp, 1), "gem_prijs": gem(sum(u["import"] * u["allin"] for u in uren), ai_imp)},
            "advies": {"import": round(ad_imp, 1), "export": round(ad_exp, 1),
                       "gem_prijs": gem(sum(x["import"] * u["allin"] for x, u in zip(r["spoor"], uren)), ad_imp)},
        },
        "correctie": round(correctie, 2),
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
