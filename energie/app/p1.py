"""HomeWizard P1-meter via Home Assistant: afname en teruglevering per uur, precies zoals de
slimme meter ze telt (en Vattenfall ze factureert).

De app meet zon, batterij en huis met de Enphase-gateway. Afname en teruglevering meet Enphase met
stroomtangen; die zitten een paar procent naast de slimme meter. Daarom haalt deze module elk uur de
uurtotalen van de P1-meter op uit de lange-termijnstatistieken van Home Assistant. In de historie en
de kosten gaan die voor; het lopende uur en het live beeld blijven van Enphase.
"""

import datetime as dt
import logging
import re
import threading
import time

import ha_import
from timeutil import TZ

log = logging.getLogger("p1")

SLEUTELS = {"import": "total_energy_import_kwh", "export": "total_energy_export_kwh"}
PATROON = {
    "import": re.compile(r"(energy_import|energieafname|energie_afname)"),
    "export": re.compile(r"(energy_export|energieteruglevering|energie_teruglevering)"),
}
NIET = re.compile(r"(_t[1-4]\b|_t[1-4]_|tarief|tariff)")
MAX_PER_UUR = 20.0  # kWh; meer kan niet door de meter en is een fout in de statistiek


def zoek_sensoren(ha):
    """De totaaltellers van de P1-meter: eerst via het apparatenregister (HomeWizard), anders op naam."""
    gevonden = {"import": None, "export": None}
    try:
        reg = ha.call({"type": "config/entity_registry/list"}) or []
        for e in reg:
            if e.get("platform") != "homewizard" or e.get("disabled_by"):
                continue
            for k, tk in SLEUTELS.items():
                if e.get("translation_key") == tk and not gevonden[k]:
                    gevonden[k] = e.get("entity_id")
    except Exception as e:
        log.info("apparatenregister niet gelezen: %s", e)
    if gevonden["import"] and gevonden["export"]:
        return gevonden
    ids = ha.call({"type": "recorder/list_statistic_ids", "statistic_type": "sum"}) or []
    for x in ids:
        sid = x.get("statistic_id", "")
        if "p1" not in sid or NIET.search(sid):
            continue
        for k, pat in PATROON.items():
            if not gevonden[k] and pat.search(sid):
                gevonden[k] = sid
    return gevonden


class P1(threading.Thread):
    def __init__(self, store, token):
        super().__init__(daemon=True, name="p1")
        self.store = store
        self.token = token
        self.status = "wachten"
        self.fout = None
        self.sensoren = None
        self.laatst = None

    def info(self):
        eerste, laatste, n = self.store.p1_bereik()
        return {
            "status": self.status,
            "fout": self.fout,
            "sensoren": self.sensoren,
            "sinds": dt.datetime.fromtimestamp(eerste, TZ).strftime("%d-%m-%Y") if eerste else None,
            "tot": dt.datetime.fromtimestamp(laatste + 3600, TZ).strftime("%d-%m-%Y %H:%M") if laatste else None,
            "uren": n,
        }

    def run(self):
        time.sleep(40)
        while True:
            try:
                self.status = "bezig"
                self.once()
                self.status = "klaar" if self.sensoren and self.sensoren.get("import") else "niet_gevonden"
                self.fout = None
            except Exception as e:
                self.status = "fout"
                self.fout = str(e)
                log.warning("P1-meter niet gelezen: %s", e)
            self.laatst = time.time()
            # elk uur, net na het hele uur (dan heeft Home Assistant de statistiek van het vorige uur klaar)
            nu = time.time()
            time.sleep(max(300, 3600 - nu % 3600 + 15 * 60))

    def once(self):
        ha = ha_import.HomeAssistant(self.token)
        try:
            self.sensoren = zoek_sensoren(ha)
            ids = [s for s in self.sensoren.values() if s]
            if not ids:
                return
            nu = int(time.time())
            eind = nu - nu % 3600
            _, laatste, _ = self.store.p1_bereik()
            start = (laatste - 2 * 86400) if laatste else self._eerste_maand(ha, ids[0])
            if start is None:
                return
            t, totaal = start, 0
            while t < eind:
                t2 = min(t + 14 * 86400, eind)
                r = ha.call({"type": "recorder/statistics_during_period", "start_time": ha_import._iso(t),
                             "end_time": ha_import._iso(t2), "statistic_ids": ids, "period": "hour",
                             "types": ["change"], "units": {"energy": "kWh"}}) or {}
                per = {}
                for k, sid in self.sensoren.items():
                    for p in (r.get(sid) or []) if sid else []:
                        c = p.get("change")
                        if c is None or c < -0.001 or c > MAX_PER_UUR:
                            continue
                        h = ha_import._start_epoch(p["start"])
                        per.setdefault(h, {"import": None, "export": None})[k] = max(0.0, float(c))
                rijen = [(h, v["import"], v["export"]) for h, v in per.items() if v["import"] is not None]
                if rijen:
                    self.store.write_p1(rijen)
                    totaal += len(rijen)
                t = t2
            if totaal:
                log.info("P1-meter: %d uren opgeslagen", totaal)
        finally:
            ha.close()

    def _eerste_maand(self, ha, sid):
        r = ha.call({"type": "recorder/statistics_during_period", "start_time": ha_import._iso(946684800),
                     "statistic_ids": [sid], "period": "month", "types": ["change"]}) or {}
        punten = r.get(sid) or []
        return ha_import._start_epoch(punten[0]["start"]) if punten else None
