"""Diagnose van de historie: per uur wat de app zelf mat, wat Home Assistant gaf en wat er getoond wordt."""

import datetime as dt

import ha_import
from storage import EIGEN_MIN
from timeutil import TZ, day_bounds

K = 1 / 60000  # wattminuut -> kWh


def _r(x, n=3):
    return None if x is None else round(x, n)


def dag(app, datum):
    store = app.store
    d = dt.date.fromisoformat(datum)
    s, e = day_bounds(d)
    # ruim eromheen kijken, zodat gaten die over middernacht lopen ook zichtbaar zijn
    s2, e2 = s - 6 * 3600, e + 6 * 3600
    with store._lock:
        eigen = store._db.execute(
            """SELECT ts - (ts % 3600) AS h, COUNT(*),
                      SUM(MAX(pv, 0)), SUM(MAX(load, 0)), SUM(MAX(grid, 0)), SUM(MAX(-grid, 0)),
                      SUM(MAX(-batt, 0)), SUM(MAX(batt, 0)),
                      MIN(CASE WHEN soc IS NOT NULL THEN ts END), MAX(CASE WHEN soc IS NOT NULL THEN ts END),
                      COUNT(soc)
               FROM minute WHERE ts >= ? AND ts < ? GROUP BY h""", (s2, e2)).fetchall()
        eerste_soc = {}
        for row in eigen:
            for ts in (row[8], row[9]):
                if ts is not None:
                    r = store._db.execute("SELECT soc FROM minute WHERE ts = ?", (ts,)).fetchone()
                    eerste_soc[ts] = r[0] if r else None
    eigen_per = {}
    for h, n, pv, load, imp, exp, b_in, b_uit, t1, t2, nsoc in eigen:
        eigen_per[h] = {"minuten": n, "zon": _r((pv or 0) * K), "huis": _r((load or 0) * K), "net": _r((imp or 0) * K),
                        "terug": _r((exp or 0) * K), "bat_in": _r((b_in or 0) * K), "bat_uit": _r((b_uit or 0) * K),
                        "soc_begin": _r(eerste_soc.get(t1), 1), "soc_eind": _r(eerste_soc.get(t2), 1), "soc_metingen": nsoc}
    ha_per = {r[0]: {"zon": _r(r[1]), "huis": _r(r[2]), "net": _r(r[3]), "terug": _r(r[4]), "bat_in": _r(r[5]),
                     "bat_uit": _r(r[6]), "soc": _r(r[7], 1)} for r in store.import_rows(s2, e2)}
    getoond = store.hourly(s2, e2)
    uren = []
    h = s2
    while h < e2:
        t = dt.datetime.fromtimestamp(h, TZ)
        ei, ha = eigen_per.get(h), ha_per.get(h)
        g = getoond.get(h)
        bron = "geen" if not (ei or ha) else ("eigen" if ei and ei["minuten"] >= EIGEN_MIN else ("ha" if ha else "eigen (weinig)"))
        uren.append({
            "uur": t.strftime("%d-%m %H:00"), "binnen_dag": s <= h < e, "bron": bron, "eigen": ei, "ha": ha,
            "getoond": None if not g else {k: _r(g[k] * K) for k in ("pv", "load", "import", "export", "batt_in", "batt_out")},
        })
        h += 3600
    # wat de reparatie met de eigen laadtoestand zou zien (zonder iets op te slaan)
    gaten = [u for u in uren if u["bron"] in ("ha", "geen", "eigen (weinig)")]
    stukken, huidig, vorige = [], [], None
    for i, u in enumerate(uren):
        if u in gaten:
            if huidig and vorige != i - 1:
                stukken.append(huidig)
                huidig = []
            huidig.append((i, u))
            vorige = i
    if huidig:
        stukken.append(huidig)
    gat_info = []
    for stuk in stukken:
        i0, i1 = stuk[0][0], stuk[-1][0]
        t0, t1 = s2 + i0 * 3600, s2 + (i1 + 1) * 3600
        voor, na = store.own_soc_near(t0, before=True), store.own_soc_near(t1, before=False)
        gat_info.append({
            "van": uren[i0]["uur"], "tot": dt.datetime.fromtimestamp(t1, TZ).strftime("%d-%m %H:00"),
            "uren": len(stuk), "uren_met_ha": sum(1 for _, u in stuk if u["ha"]),
            "eigen_soc_ervoor": _r(voor, 1), "eigen_soc_erna": _r(na, 1),
            "batterij_volgens_soc_kwh": None if voor is None or na is None else _r((na - voor) / 100 * app.capacity, 2),
        })
    imp = getattr(app, "importer", None)
    return {
        "dag": datum, "capaciteit_kwh": app.capacity, "eigen_min_grens": EIGEN_MIN,
        "import": {"versie_opgeslagen": store.meta("import_versie"), "versie_code": ha_import.IMPORT_VERSIE,
                   "info": imp.info() if imp else None},
        "gaten": gat_info, "uren": uren,
    }
