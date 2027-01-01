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
        lim = limiet_kwh.get(u["t"], 0) if isinstance(limiet_kwh, dict) else limiet_kwh
        if u["t"] in laad and soc < lim - 0.01:
            bij = min(LAADVERMOGEN * RENDEMENT, lim - soc)
            soc += bij
            van_net = bij / RENDEMENT + max(netto, 0)
            terug = max(-netto, 0)
            actie = "laden"
        elif netto > 0:
            uit = min(netto, max(soc - res, 0) * RENDEMENT, LAADVERMOGEN)
            soc -= uit / RENDEMENT
            van_net = netto - uit
            if uit > 0.005:
                # de batterij vult aan wat de zon tekortkomt (ook als dat maar weinig is)
                actie = "zon_bat" if u["zon"] > 0.1 else "levert"
        else:
            bij = min(-netto * RENDEMENT, cap - soc, LAADVERMOGEN * RENDEMENT)
            soc += bij
            terug = -netto - bij / RENDEMENT
            actie = "zon" if bij > 0.005 else ("zon_vol" if u["zon"] > 0.1 else "net")
        kosten += van_net * (u["allin"] or 0) - terug * (u["terug"] or 0)
        u.update({"soc": round(soc / cap * 100, 1), "actie": actie, "net": round(van_net, 3), "bron": "verwacht"})
    return kosten


def _segmenten(uren, reserve_pct):
    """Aaneengesloten stukken met dezelfde actie, voor 'Zo gaat de batterij'."""
    out = []
    for u in uren:
        a = u["actie"]
        if a in ("levert", "zon_bat") and u.get("soc") is not None and u["soc"] <= reserve_pct + 2:
            a = "net"   # een batterij op reserve levert niets meer, ook al druppelt er nog wat uit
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


def _profiel_dagen(adv, prof, dag):
    """De dagen waar de verwachting voor `dag` op rust: de zwaarst tellende als voorbeeld, plus de telling."""
    kand = adv.gewichten(prof, dag)
    zwaar = sorted(kand, key=lambda k: (-k[1], (dag - k[0]).days))[:6]
    voorbeelden = [{"dag": d.isoformat(), "gewicht": w, "uren": [None if x is None else round(x, 3) for x in prof["dagen"][d]]}
                   for d, w, _, _ in zwaar]
    weging = {"dagen": len(kand),
              "weekdag": sum(1 for k in kand if k[3]),
              "recent": sum(1 for k in kand if k[2] == "recent"),
              "vorig_jaar": sum(1 for k in kand if k[2] == "vorig_jaar"),
              "seizoen": sum(1 for k in kand if k[2] == "seizoen")}
    return voorbeelden, weging


def schema_vandaag(adv, dag):
    """De laadmomenten die op `dag` echt ingesteld stonden.
    Het nachtvak komt uit het logboek van de Enphase-instellingen. Had je het advies overgenomen,
    dan komen de laadmomenten overdag uit dat (vastgezette) advies."""
    ins = adv.instelling_op(dag)
    if ins.get("modus") == "ai":
        return []
    vakken = []
    if ins.get("limiet") and ins.get("start") != ins.get("eind"):
        vakken.append({"start": ins["start"], "eind": ins["eind"], "limiet": ins["limiet"], "soort": "nacht"})
    d = adv.dagen.get(dag.isoformat()) or {}
    overgenomen = d.get("advies_ingesteld")
    if overgenomen:
        vakken += [dict(v) for v in (overgenomen.get("vakken") or []) if v.get("soort") == "dag"]
    return vakken


def _vakken_vandaag(vakken, gemeten, uren, nu):
    """De laadmomenten van vandaag, met hoe ver ze zijn: klaar, bezig of nog te gaan."""
    prijs = {int(u["uur"][:2]): u.get("allin") for u in uren if u.get("uur")}
    uit = []
    for v in vakken:
        a, b = v["start"], v["eind"] if v["eind"] > v["start"] else v["eind"] + 24
        status = "klaar" if nu.hour >= b else "bezig" if nu.hour >= a else "nog"
        geladen = [u for u in gemeten if a <= int(u["uur"][:2]) < b]
        soc_eind = next((u["soc"] for u in reversed(geladen) if u.get("soc") is not None), None)
        pr = [prijs[h % 24] for h in range(a, b) if prijs.get(h % 24) is not None]
        uit.append({"start": v["start"], "eind": v["eind"], "limiet": v["limiet"],
                    "gem_prijs": v.get("gem_prijs") or (round(sum(pr) / len(pr), 4) if pr else None),
                    "soort": v.get("soort", "nacht"), "status": status,
                    "geladen": any(u.get("laden") for u in geladen), "soc_eind": soc_eind})
    return uit


def _tot_nu(uren):
    """Hoe ver zaten verbruik en zon er tot nu toe naast (alleen voor vandaag)."""
    g = [u for u in uren if u["bron"] == "gemeten" and u.get("verbruik") is not None and u.get("verbruik_v") is not None]
    if len(g) < 3:
        return None
    ve, vv = sum(u["verbruik"] for u in g), sum(u["verbruik_v"] for u in g)
    gz = [u for u in g if u.get("zon_v") is not None]
    ze, zv = sum(u["zon"] or 0 for u in gz), sum(u["zon_v"] for u in gz)
    return {"verbruik_pct": round((ve - vv) / vv * 100) if vv > 0.2 else None,
            "zon_pct": round((ze - zv) / zv * 100) if zv > 0.3 else None}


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
    prof = adv._profiel()

    prijzen = {}
    for d in (vandaag, morgen):
        if app.prices.complete(d) or d == vandaag:
            for h in calc.price_day(store, app.tariffs, d):
                prijzen[h["t"]] = h
    morgen_bekend = app.prices.complete(morgen)

    # Laadmomenten: het advies van plan['dag'], het advies dat voor vandaag gold,
    # en zolang er voor morgen nog geen advies is: je eigen schema
    laad, limiet = set(), {}

    def voeg_toe(dag, vakken):
        s0, _ = day_bounds(dag)
        for vak in vakken:
            if not vak or not vak.get("limiet"):
                continue
            a, b = vak["start"], vak["eind"]
            for h in range(a, b if b > a else b + 24):
                laad.add(s0 + h * 3600)
                limiet[s0 + h * 3600] = cap * vak["limiet"] / 100

    # Vandaag telt wat er echt in de Enphase-app staat, niet het nieuwste advies: dat kan na middernacht
    # nog bijgesteld zijn, terwijl jij het advies van gisteravond al had ingesteld.
    vakken_vandaag = schema_vandaag(adv, vandaag)
    voeg_toe(vandaag, vakken_vandaag)
    # Staat morgen de AI-modus aan, dan beslist Enphase zelf; we rekenen dan zonder laden van het net.
    # (schema_op geeft altijd het laatste eigen schema, dus de modus moet uit instelling_op komen.)
    ai_morgen = adv.instelling_op(morgen).get("modus") == "ai"
    ai_vandaag = adv.instelling_op(vandaag).get("modus") == "ai"
    if ai_morgen:
        pass
    elif advies and plan.get("dag") == morgen.isoformat():
        voeg_toe(morgen, advies.get("vakken") or [advies])
    else:
        voeg_toe(morgen, [adv.schema_op(morgen)])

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
        zv = adv.zon_kwh(t)
        u["verbruik_v"] = round(adv._verwacht(prof, t), 3)
        u["zon_v"] = round(zv, 3) if zv is not None else None
        s = soc_per_uur.get(t)
        u["soc"] = round(s, 1) if s is not None else None
        bi = (e["batt_in"] or 0) / 60000 if e else 0
        bo = (e["batt_out"] or 0) / 60000 if e else 0
        # Pas 'levert' als de batterij echt een deel van het huis dekt; op reserve druppelt er vaak nog wat uit
        huis = (e["load"] or 0) / 60000 if e else 0
        imp = (e["import"] or 0) / 60000 if e else 0
        zon = u.get("zon") or 0
        # 'levert' als de batterij een echt deel van het huis dekt, of als hij aanvult wat de zon tekortkomt
        # zodat er (bijna) niets van het net komt. Op reserve druppelt er vaak nog wat uit: dat telt niet.
        levert = (bo >= 0.15 and bo >= 0.25 * huis) or (bo >= 0.02 and imp < 0.05 and huis > 0)
        if u["laden"]:
            u["actie"] = "laden"
        elif levert:
            u["actie"] = "zon_bat" if zon > 0.1 else "levert"
        elif bi > 0.05:
            u["actie"] = "zon"
        elif zon > 0.1 and zon >= huis and imp < 0.05:
            u["actie"] = "zon_vol"
        else:
            u["actie"] = "net"
        gemeten.append(u)

    # Vanaf nu: verwachting
    eind = day_bounds(morgen)[1]
    toekomst = []
    for t in range(nu_uur, eind, 3600):
        u = leeg_uur(t)
        if u["allin"] is None and t < e_vandaag:
            continue
        z = adv.zon_kwh(t)
        u.update({"verbruik": round(adv._verwacht(prof, t), 3), "zon": round(z or 0.0, 3),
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
        vast = app.tariffs.vast_uur()
        kosten = sum((u["net"] or 0) * u["allin"] + vast for u in verw if u["allin"] is not None)
        betaald = sum((u["net"] or 0) * u["allin"] + vast for u in uren if u["bron"] == "gemeten" and u["allin"] is not None)
        laaduren = [u for u in uren if u["laden"]]
        return {
            "datum": d.isoformat(),
            "bekend": alle_bekend,
            "uren": [{k: u.get(k) for k in ("uur", "allin", "niveau", "verbruik", "zon", "verbruik_v", "zon_v", "soc", "actie", "net", "laden", "bron")}
                     for u in uren],
            "verbruik_kwh": round(sum(u["verbruik"] or 0 for u in uren), 2),
            "zon_kwh": round(sum(u["zon"] or 0 for u in uren), 2),
            "kosten_rest": round(kosten, 2),
            "kosten_tot_nu": round(betaald, 2),
            "leeg_om": _leeg_om(verw, reserve, max(7, (int(laaduren[-1]["uur"][:2]) + 1) if laaduren else 7)),
            "laadblok": ({"start": laaduren[0]["uur"], "eind": hhmm(day_bounds(d)[0] + (int(laaduren[-1]["uur"][:2]) + 1) * 3600)}
                         if laaduren else None),
            "segmenten": _segmenten(uren, reserve) if verw else [],
            "tot_nu": _tot_nu(uren),
        }

    s_morgen = day_bounds(morgen)[0]
    vandaag_uren = gemeten + [u for u in toekomst if u["t"] < s_morgen]
    morgen_uren = [u for u in toekomst if u["t"] >= s_morgen]
    soc_middernacht = next((u["soc"] for u in reversed(vandaag_uren) if u.get("soc") is not None), None)

    # Waar de voorspelling op rust: morgen
    basis_dag = morgen if morgen_uren else vandaag
    basis_uren = morgen_uren or vandaag_uren
    voorbeelden, weging = _profiel_dagen(adv, prof, basis_dag)
    gem = [round(adv._verwacht(prof, day_bounds(basis_dag)[0] + h * 3600), 3) for h in range(24)]
    basis = {
        "dag": basis_dag.isoformat(),
        "verbruik_kwh": round(sum(gem), 1),
        "profiel": gem,
        "voorbeelden": voorbeelden,
        "weging": weging,
        "zon": [round(u["zon"] or 0, 3) for u in basis_uren] if len(basis_uren) == 24 else None,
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
        nieuw = {"verbruik_verwacht": round(sum(u["verbruik"] for u in morgen_uren), 1),
                 "zon_verwacht": round(sum(u["zon"] for u in morgen_uren), 1),
                 "leeg_om_verwacht": _leeg_om(morgen_uren, reserve, max([7] + [_uur(u["t"]) + 1 for u in morgen_uren if u.get("laden")]))}
        with adv.lock:
            d = adv.dagen.setdefault(morgen.isoformat(), {})
            if any(d.get(k) != w for k, w in nieuw.items()):   # alleen schrijven als het verandert
                d.update(nieuw)
                adv._bewaar()

    return {
        "nu": hhmm(nu_uur),
        "reserve": reserve,
        "advies": {k: plan.get(k) for k in ("dag", "status", "advies", "gelijk_aan_schema", "schema", "besparing_vs_schema",
                                           "besparing_vs_niets", "soc_begin_nacht", "prijzen_sinds", "ingesteld", "extra_winst",
                                           "extra_afgewezen", "slijtage_kwh", "drempel", "verbruik_kwh", "zon_kwh")},
        "vandaag": {**dag_uit(vandaag, vandaag_uren, True), "soc_nu": round(soc_nu) if soc_nu is not None else None,
                    "vakken": _vakken_vandaag(vakken_vandaag, gemeten, vandaag_uren, nu)},
        "morgen": dag_uit(morgen, morgen_uren, morgen_bekend) if morgen_uren else None,
        "ai": {"vandaag": ai_vandaag, "morgen": ai_morgen},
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
            "schema_vs_niets": d.get("schema_vs_niets"), "advies_vs_niets": d.get("advies_vs_niets"),
            "ingesteld": d.get("ingesteld"), "modus": d.get("modus"),
            "verbruik": round(verbruik, 1), "zon": round(zon, 1), "trend": _trend(adv, dag)}


def _trend(adv, tot):
    """De laatste 7 dagen tot en met `tot`: gemiddeld hoe ver verbruik en zon ernaast zaten, en wat het schema opleverde."""
    v_af, z_af, bespaard, n = [], [], 0.0, 0
    for i in range(7):
        dag = tot - dt.timedelta(days=i)
        d = adv.dagen.get(dag.isoformat()) or {}
        s, e = day_bounds(dag)
        echt = adv.store.hourly(s, e)
        if len(echt) < 20:
            continue
        verbruik = sum(v["load"] for v in echt.values()) / 60000
        zon = sum(v["pv"] for v in echt.values()) / 60000
        if d.get("verbruik_verwacht") and verbruik > 0.5:
            v_af.append(abs(verbruik - d["verbruik_verwacht"]) / verbruik * 100)
        if d.get("zon_verwacht") is not None and zon > 0.5:
            z_af.append(abs(zon - d["zon_verwacht"]) / zon * 100)
        if d.get("schema_vs_niets") is not None:
            bespaard += d["schema_vs_niets"]
            n += 1
    if not v_af and not z_af and not n:
        return None
    return {"verbruik_pct": round(sum(v_af) / len(v_af)) if v_af else None,
            "zon_pct": round(sum(z_af) / len(z_af)) if z_af else None,
            "bespaard": round(bespaard, 2) if n else None, "dagen": max(len(v_af), n)}
