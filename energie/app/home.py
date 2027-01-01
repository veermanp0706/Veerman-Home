"""De rest van het huis, via Home Assistant: klimaat (Tado X via Matter), lampen en
scènes (Hue) en de zonwering (eigen PowerView-koppeling plus de zonwering-scripts).

De app praat alleen met Home Assistant, nooit rechtstreeks met de apparaten."""

import http.client
import hashlib
import json
from urllib.parse import urlsplit
import logging
import os
import re
import threading
import time

import bt_herstel
import netwerk

log = logging.getLogger("thuis")

RAIL = re.compile(r"^cover\.(.+)_(top|bottom)_rail$")
ZONWERING_SCRIPT = re.compile(r"^script\.zonwering_(?!(?:zet|gordijn)$)\w+$")
SCENE_HELPER = "input_text.zonwering_scene"
# Volgorde van de zonwering-scènes zoals in de PowerView-app; onbekende namen komen erachter
SCENE_VOLGORDE = ["overdag 1", "overdag 2", "avond 1", "avond 2", "iemand naar binnen of buiten", "alles open", "alles dicht"]

AREA_TEMPLATE = (
    "{%- set ns = namespace(d=[]) -%}"
    "{%- for s in states.climate | list + states.light | list + states.cover | list + states.sensor | list -%}"
    "{%- set a = area_name(s.entity_id) -%}"
    "{%- if a -%}{%- set ns.d = ns.d + [[s.entity_id, a]] -%}{%- endif -%}"
    "{%- endfor -%}{{ ns.d | tojson }}"
)


FLOOR_TEMPLATE = (
    "{%- set ns = namespace(d=[]) -%}"
    "{%- for f in floors() -%}"
    "{%- set ns.d = ns.d + [[floor_name(f), floor_areas(f) | map('area_name') | list]] -%}"
    "{%- endfor -%}{{ ns.d | tojson }}"
)

# Weertoestanden van Home Assistant -> icoon in de app
WEER = {"sunny": "zon", "clear-night": "nacht", "partlycloudy": "halfbewolkt", "cloudy": "bewolkt", "fog": "mist",
        "rainy": "regen", "pouring": "regen", "lightning": "onweer", "lightning-rainy": "onweer", "hail": "regen",
        "snowy": "sneeuw", "snowy-rainy": "sneeuw", "windy": "wind", "windy-variant": "wind", "exceptional": "bewolkt"}
BFT = [1, 6, 12, 20, 29, 39, 50, 62, 75, 89, 103, 118]  # bovengrenzen in km/u
RICHTING = ["N", "NO", "O", "ZO", "Z", "ZW", "W", "NW"]
MARGE = 3  # procent: binnen deze marge telt een stand als gelijk aan een scène
STAND_VAR = re.compile(r"(links|rechts)_(product|midden)")


class HAFout(Exception):
    pass


def _stappen(seq):
    """Alle losse stappen in een script, ook binnen parallel/sequence/choose."""
    if isinstance(seq, dict):
        seq = [seq]
    for stap in seq or []:
        if not isinstance(stap, dict):
            continue
        yield stap
        for sleutel in ("parallel", "sequence", "then", "else", "default"):
            if sleutel in stap:
                yield from _stappen(stap[sleutel])
        for keuze in stap.get("choose") or []:
            yield from _stappen((keuze or {}).get("sequence"))


def _cover_stap(stap):
    if (stap.get("action") or stap.get("service")) != "cover.set_cover_position":
        return None, None
    doel = stap.get("target") or {}
    eid = doel.get("entity_id") or stap.get("entity_id") or (stap.get("data") or {}).get("entity_id")
    if isinstance(eid, list):
        eid = eid[0] if len(eid) == 1 else None
    pos = (stap.get("data") or {}).get("position")
    if isinstance(pos, str) and pos.strip().isdigit():
        pos = int(pos)
    return eid, pos


class Home:
    RAIL_WACHT = 25  # seconden tot de controle na een rail-opdracht
    def __init__(self, token, data_dir=None):
        self.token = token
        self._pad = os.path.join(data_dir, "thuis.json") if data_dir else None
        self.cfg = {"adres": ""}
        try:
            with open(self._pad) as f:
                self.cfg.update(json.load(f))
        except Exception:
            pass
        self._locatie = None
        self._standen = {}
        self._standen_t = 0.0
        self._rail_doel = {}
        self._states = None
        self._states_t = 0.0
        self._areas = {}
        self._areas_t = 0.0
        self._floors = []
        self._lock = threading.Lock()
        self.herstel = bt_herstel.Herstel(self)

    # --- Home Assistant ----------------------------------------------------------

    def _http(self, method, path, body=None):
        c = http.client.HTTPConnection(os.environ.get("HA_API_HOST", "supervisor"), timeout=15)
        try:
            c.request(method, "/core/api" + path, body=json.dumps(body) if body is not None else None,
                      headers={"Authorization": "Bearer " + self.token, "Content-Type": "application/json"})
            r = c.getresponse()
            data = r.read()
            if r.status >= 300:
                raise HAFout(f"Home Assistant gaf {r.status}: {data[:200].decode('utf-8', 'replace')}")
            return data
        finally:
            c.close()

    def states(self):
        with self._lock:
            if self._states is not None and time.time() - self._states_t < 1.5:
                return self._states
        data = json.loads(self._http("GET", "/states") or b"[]")
        with self._lock:
            self._states = {s["entity_id"]: s for s in data}
            self._states_t = time.time()
            return self._states

    def areas(self):
        if time.time() - self._areas_t < 600:
            return self._areas
        try:
            tekst = self._http("POST", "/template", {"template": AREA_TEMPLATE}).decode("utf-8")
            self._areas = dict(json.loads(tekst or "[]"))
        except Exception as e:
            log.warning("ruimtes niet opgehaald: %s", e)
        try:
            tekst = self._http("POST", "/template", {"template": FLOOR_TEMPLATE}).decode("utf-8")
            self._floors = [{"naam": f, "ruimtes": [r for r in rs if r]} for f, rs in json.loads(tekst or "[]")]
        except Exception as e:
            log.warning("verdiepingen niet opgehaald: %s", e)
        self._areas_t = time.time()
        return self._areas

    def floors(self):
        self.areas()
        return self._floors

    def _volgorde(self):
        """Ruimtenaam -> (verdieping-index, ruimte-index, verdiepingnaam), zoals ingericht in Home Assistant."""
        uit = {}
        for fi, f in enumerate(self.floors()):
            for ri, r in enumerate(f["ruimtes"]):
                uit[r] = (fi, ri, f["naam"])
        return uit

    def call(self, domain, service, data):
        log.info("%s.%s %s", domain, service, data)
        self._http("POST", f"/services/{domain}/{service}", data)
        with self._lock:
            self._states_t = 0  # volgende keer vers ophalen

    # --- instellingen --------------------------------------------------------------

    def bewaar(self, nieuw):
        if "adres" in nieuw:
            self.cfg["adres"] = str(nieuw.get("adres") or "").strip()[:80]
        if "weer" in nieuw:
            w = str(nieuw.get("weer") or "")
            self.cfg["weer"] = w if w.startswith("weather.") else ""
            self._verw_t = 0
        if self._pad:
            with open(self._pad, "w") as f:
                json.dump(self.cfg, f)
        return {"adres": self.cfg["adres"], "locatie": self._locatienaam()}

    def _locatienaam(self):
        """Naam van het huis uit Home Assistant, als er geen adres is ingevuld."""
        if self._locatie is None:
            try:
                self._locatie = json.loads(self._http("GET", "/config")).get("location_name") or ""
            except Exception:
                self._locatie = ""
        return self._locatie

    # --- overzicht ---------------------------------------------------------------

    def overzicht(self):
        st = self.states()
        ar = self.areas()
        return {
            "ok": True,
            "adres": self.cfg.get("adres") or self._locatienaam(),
            "adres_eigen": self.cfg.get("adres", ""),
            "zon": self._zon(st),
            "buiten": self._buiten(st),
            "weer": self._weer(st),
            "weerbronnen": self._weerbronnen(st),
            "weer_keus": self.cfg.get("weer") or "",
            "klimaat": self._klimaat(st, ar),
            "licht": self._licht(st, ar),
            "zonwering": self._zonwering(st),
            "film": self._film(st),
        }

    @staticmethod
    def _weerbronnen(st):
        return [{"id": eid, "naam": (s.get("attributes") or {}).get("friendly_name") or eid}
                for eid, s in sorted(st.items()) if eid.startswith("weather.") and s.get("state") not in ("unavailable", "unknown")]

    def _weer_id(self, st):
        """De gekozen weerbron; anders Buienradar als die er is (KNMI-metingen dichtbij), anders de eerste."""
        bronnen = [b["id"] for b in self._weerbronnen(st)]
        keus = self.cfg.get("weer")
        if keus in bronnen:
            return keus
        return next((b for b in bronnen if "buienradar" in b), bronnen[0] if bronnen else None)

    def _weer(self, st):
        gekozen = self._weer_id(st)
        for eid, s in sorted(st.items()):
            if eid != gekozen:
                continue
            a = s.get("attributes") or {}
            wind = self._getal(a.get("wind_speed"))
            eenheid = (a.get("wind_speed_unit") or "km/h").lower()
            if wind is not None and eenheid in ("m/s", "ms"):
                wind *= 3.6
            elif wind is not None and eenheid in ("mph",):
                wind *= 1.609
            elif wind is not None and eenheid in ("kn", "knots"):
                wind *= 1.852
            bft = None if wind is None else next((i for i, g in enumerate(BFT) if wind < g), 12)
            graden = self._getal(a.get("wind_bearing"))
            return {
                "id": eid,
                "verwachting": self._verwachting(eid, eenheid),
                "toestand": s.get("state"),
                "icoon": WEER.get(s.get("state"), "bewolkt"),
                "temp": self._getal(a.get("temperature")),
                "vocht": self._getal(a.get("humidity")),
                "wind_bft": bft,
                "wind_kmh": None if wind is None else round(wind),
                "wind_graden": graden,
                "wind_richting": None if graden is None else RICHTING[int((graden % 360) / 45 + 0.5) % 8],
            }
        return None

    def _verwachting(self, eid, eenheid):
        """Weersverwachting per dag (komende 7 dagen) via weather.get_forecasts. Eens per half uur."""
        if eid == getattr(self, "_verw_id", None) and time.time() - getattr(self, "_verw_t", 0) < 1800:
            return self._verw
        self._verw_id, self._verw_t = eid, time.time()
        try:
            antwoord = json.loads(self._http("POST", "/services/weather/get_forecasts?return_response",
                                             {"entity_id": eid, "type": "daily"}) or b"{}")
            dagen = ((antwoord.get("service_response") or antwoord).get(eid) or {}).get("forecast") or []
        except Exception as e:
            log.info("weersverwachting niet beschikbaar: %s", e)
            dagen = []
        factor = {"m/s": 3.6, "ms": 3.6, "mph": 1.609, "kn": 1.852, "knots": 1.852}.get(eenheid, 1)
        uit = []
        for d in dagen[:7]:
            wind = self._getal(d.get("wind_speed"))
            wind = None if wind is None else wind * factor
            graden = self._getal(d.get("wind_bearing"))
            uit.append({
                "datum": d.get("datetime"),
                "icoon": WEER.get(d.get("condition"), "bewolkt"),
                "toestand": d.get("condition"),
                "max": self._getal(d.get("temperature")),
                "min": self._getal(d.get("templow")),
                "regen": self._getal(d.get("precipitation")),
                "regenkans": self._getal(d.get("precipitation_probability")),
                "wind_bft": None if wind is None else next((i for i, g in enumerate(BFT) if wind < g), 12),
                "wind_richting": None if graden is None else RICHTING[int((graden % 360) / 45 + 0.5) % 8],
            })
        self._verw = uit
        return uit

    @staticmethod
    def _zon(st):
        """Zon op en zon onder uit sun.sun (tijdstippen in UTC, de app zet ze om naar de eigen tijd)."""
        a = (st.get("sun.sun") or {}).get("attributes") or {}
        return {"op": a.get("next_rising"), "onder": a.get("next_setting")} if a.get("next_rising") else None

    @staticmethod
    def _getal(v):
        try:
            return None if v in (None, "unknown", "unavailable") else float(v)
        except (TypeError, ValueError):
            return None

    def _buiten(self, st):
        eid = self._weer_id(st)
        return self._getal(((st.get(eid) or {}).get("attributes") or {}).get("temperature")) if eid else None

    def _klimaat(self, st, ar):
        vocht_per_ruimte = {}
        for eid, s in st.items():
            a = s.get("attributes") or {}
            if eid.startswith("sensor.") and a.get("device_class") == "humidity" and ar.get(eid):
                v = self._getal(s.get("state"))
                if v is not None:
                    vocht_per_ruimte.setdefault(ar[eid], v)
        out = []
        for eid, s in st.items():
            if not eid.startswith("climate."):
                continue
            a = s.get("attributes") or {}
            ruimte = ar.get(eid)
            vocht = self._getal(a.get("current_humidity"))
            if vocht is None and ruimte:
                vocht = vocht_per_ruimte.get(ruimte)
            out.append({
                "id": eid,
                "naam": ruimte or a.get("friendly_name") or eid,
                "ruimte": ruimte,
                "temp": self._getal(a.get("current_temperature")),
                "doel": self._getal(a.get("temperature")),
                "min": self._getal(a.get("min_temp")) or 5.0,
                "max": self._getal(a.get("max_temp")) or 25.0,
                "stap": self._getal(a.get("target_temp_step")) or 0.5,
                "modus": s.get("state"),
                "actie": a.get("hvac_action"),
                "vocht": vocht,
                "bereikbaar": s.get("state") not in ("unavailable", "unknown"),
            })
        volg = self._volgorde()
        for k in out:
            v = volg.get(k["ruimte"])
            k["verdieping"] = v[2] if v else None
            k["_v"] = (v[0], v[1]) if v else (99, 0)
        out.sort(key=lambda k: (k["_v"], (k["naam"] or "").lower()))
        for k in out:
            del k["_v"]
        return out

    @staticmethod
    def _film(st):
        """Wat er op de Apple TV (of een andere tv-speler) speelt: alleen video, geen muziek of radio."""
        beste = None
        for eid, s in st.items():
            if not eid.startswith("media_player.") or s.get("state") not in ("playing", "paused"):
                continue
            a = s.get("attributes") or {}
            soort = str(a.get("media_content_type") or "").lower()
            if soort in ("music", "podcast", "audiobook", "radio", "channel") or not (a.get("media_title") or a.get("media_series_title")):
                continue
            duur = a.get("media_duration")
            app = a.get("app_name") or a.get("source") or ""
            if not (soort in ("video", "movie", "tvshow", "episode") or (isinstance(duur, (int, float)) and duur >= 600) or "infuse" in app.lower()):
                continue
            titel = a.get("media_title") or ""
            serie = a.get("media_series_title")
            if serie and a.get("media_season") is not None and a.get("media_episode") is not None:
                sub = f"S{a.get('media_season')} · A{a.get('media_episode')}"
            else:
                sub = None
            f = {"id": eid, "apparaat": a.get("friendly_name") or eid, "staat": s.get("state"),
                 "titel": serie or titel, "aflevering": titel if serie else None, "seizoen": sub, "app": app or None,
                 "duur": duur if isinstance(duur, (int, float)) else None,
                 "positie": a.get("media_position") if isinstance(a.get("media_position"), (int, float)) else None,
                 "positie_tijd": a.get("media_position_updated_at"),
                 "beeld": hashlib.sha1(str(a.get("entity_picture")).encode()).hexdigest()[:10] if a.get("entity_picture") else None}
            if beste is None or (f["staat"] == "playing" and beste["staat"] != "playing"):
                beste = f
        if beste is None:
            beste = Home._film_app(st)
        return beste

    VIDEO_APPS = ("netflix", "prime video", "videoland", "npo start", "npo", "youtube", "ziggo go", "disney", "tv",
                  "apple tv", "hbo", "max", "skyshowtime", "viaplay", "pathé thuis", "kijk", "rtl", "plex", "vlc")

    @staticmethod
    def _film_app(st):
        """Apps als Netflix delen niet wat er speelt (geen titel, status blijft 'idle').
        Staat zo'n video-app open op de Apple TV of tv, dan tonen we een eenvoudige bioscoopkaart."""
        for eid, s in st.items():
            if not eid.startswith("media_player.") or s.get("state") in ("off", "standby", "unavailable", "unknown", None):
                continue
            a = s.get("attributes") or {}
            app = str(a.get("app_name") or "").strip()
            if not app or app.lower() not in Home.VIDEO_APPS:
                continue
            return {"id": eid, "apparaat": a.get("friendly_name") or eid, "staat": "paused" if s.get("state") == "paused" else "playing",
                    "titel": app, "aflevering": None, "seizoen": None, "app": None, "alleen_app": True,
                    "duur": None, "positie": None, "positie_tijd": None, "beeld": None}
        return None

    def film_beeld(self):
        """De hoes of poster van wat er nu speelt (via de beeldproxy van Home Assistant), even bewaard."""
        f = self._film(self.states())
        if not f or not f.get("beeld"):
            return None
        oud = getattr(self, "_beeld", None)
        if oud and oud[0] == f["beeld"]:
            return oud[1], oud[2]
        mis = getattr(self, "_beeld_mis", None)
        if mis and mis[0] == f["beeld"] and time.time() - mis[1] < 60:
            return None
        pad = (self.states()[f["id"]].get("attributes") or {}).get("entity_picture") or ""
        if pad.startswith("http"):
            u = urlsplit(pad)
            routes = [(u.scheme, u.netloc, (u.path or "/") + ("?" + u.query if u.query else ""), False)]
        elif pad.startswith("/api/"):
            # eerst via de Supervisor, anders rechtstreeks bij Home Assistant (de link bevat zelf een toegangscode)
            routes = [("http", os.environ.get("HA_API_HOST", "supervisor"), "/core" + pad, True),
                      ("http", "homeassistant:8123", pad, False), ("http", "homeassistant:80", pad, False)]
        else:
            log.info("poster: onbekende link %r", pad[:60])
            return None
        data = soort = None
        for schema, host, pad2, met_token in routes:
            c = (http.client.HTTPSConnection if schema == "https" else http.client.HTTPConnection)(host, timeout=10)
            try:
                c.request("GET", pad2, headers={"Authorization": "Bearer " + self.token} if met_token else {})
                r = c.getresponse()
                body = r.read()
                ct = r.getheader("Content-Type") or ""
                if r.status < 300 and 0 < len(body) < 4_000_000:
                    # de Supervisor geeft soms application/octet-stream terug: dan het soort beeld uit de eerste bytes halen
                    if not ct.startswith("image/"):
                        ct = ("image/jpeg" if body[:3] == b"\xff\xd8\xff" else "image/png" if body[:8] == b"\x89PNG\r\n\x1a\n"
                              else "image/gif" if body[:4] == b"GIF8" else "image/webp" if body[:4] == b"RIFF" and body[8:12] == b"WEBP" else "")
                    if ct:
                        data, soort = body, ct
                        break
                log.info("poster via %s: %s %s", host, r.status, ct)
            except Exception as e:
                log.info("poster via %s mislukt: %s", host, e)
            finally:
                c.close()
        if data is None:
            log.warning("poster van %s niet op te halen (zie de regels hierboven)", f["id"])
            self._beeld_mis = (f["beeld"], time.time())
            return None
        log.info("poster van %s opgehaald (%d kB)", f["id"], len(data) // 1024)
        self._beeld = (f["beeld"], data, soort)
        return data, soort

    def _licht(self, st, ar):
        lampen = []
        for eid, s in st.items():
            if not eid.startswith("light."):
                continue
            a = s.get("attributes") or {}
            if a.get("is_hue_group") or isinstance(a.get("entity_id"), list):
                continue  # Hue-ruimtes en -zones zijn groepen; we tonen de losse lampen
            ruimte = ar.get(eid)
            naam = a.get("friendly_name") or eid
            if ruimte and naam.lower().startswith(ruimte.lower() + " ") and len(naam) > len(ruimte) + 1:
                naam = naam[len(ruimte) + 1:]
                naam = naam[:1].upper() + naam[1:]
            aan = s.get("state") == "on"
            bri = a.get("brightness")
            modi = a.get("supported_color_modes") or []
            lampen.append({
                "id": eid, "naam": naam, "ruimte": ruimte, "aan": aan,
                "helderheid": round(bri / 255 * 100) if aan and isinstance(bri, (int, float)) else None,
                "dimbaar": bool(modi) and modi != ["onoff"],
                "bereikbaar": s.get("state") not in ("unavailable", "unknown"),
            })
        lampen.sort(key=lambda l: ((l["ruimte"] or "~").lower(), l["naam"].lower()))
        scenes = []
        for eid, s in st.items():
            if not eid.startswith("scene."):
                continue
            a = s.get("attributes") or {}
            scenes.append({
                "id": eid,
                "naam": a.get("name") or a.get("friendly_name") or eid,
                "groep": a.get("group_name"),
                "laatst": s.get("state") if s.get("state") not in ("unknown", "unavailable") else None,
            })
        # Per groep de laatst gekozen scène markeren
        nieuwste = {}
        for sc in scenes:
            if sc["laatst"] and (sc["groep"] not in nieuwste or sc["laatst"] > nieuwste[sc["groep"]]["laatst"]):
                nieuwste[sc["groep"]] = sc
        for sc in scenes:
            sc["actief"] = nieuwste.get(sc["groep"]) is sc
        scenes.sort(key=lambda x: ((x["groep"] or "~").lower(), x["naam"].lower()))
        groepen = self._groepen(st, lampen, scenes)
        return {"lampen": lampen, "scenes": scenes, "groepen": groepen,
                "aan": sum(1 for l in lampen if l["aan"]), "totaal": len(lampen),
                "groepen_aan": sum(1 for g in groepen if g["aan"])}

    def _groepen(self, st, lampen, scenes):
        """Hue-ruimtes en -zones als groepen; een zone binnen één ruimte komt eronder te staan."""
        naam_aan = {}
        per_naam = {}   # volledige naam van een lamp → de lamp (voor de lijst per groep)
        lamp_op_id = {l["id"]: l for l in lampen}
        for eid, s in st.items():
            if eid.startswith("light."):
                a = s.get("attributes") or {}
                if not a.get("is_hue_group"):
                    naam_aan[a.get("friendly_name") or eid] = s.get("state") == "on"
                    if eid in lamp_op_id:
                        per_naam[a.get("friendly_name") or eid] = lamp_op_id[eid]
        groepen = []
        for eid, s in st.items():
            a = s.get("attributes") or {}
            if not (eid.startswith("light.") and a.get("is_hue_group")):
                continue
            naam = a.get("friendly_name") or eid
            leden = [l for l in (a.get("lights") or []) if isinstance(l, str)]
            aan = s.get("state") == "on"
            bri = a.get("brightness")
            modi = a.get("supported_color_modes") or []
            groepen.append({
                "id": eid, "naam": naam, "soort": a.get("hue_type") or "room", "leden": leden,
                "lampen": len(leden), "lampen_aan": sum(1 for l in leden if naam_aan.get(l)),
                "aan": aan, "helderheid": round(bri / 255 * 100) if aan and isinstance(bri, (int, float)) else None,
                "dimbaar": bool(modi) and modi != ["onoff"],
                "bereikbaar": s.get("state") not in ("unavailable", "unknown"),
                "scenes": [{"id": sc["id"], "naam": sc["naam"], "actief": sc["actief"]} for sc in scenes if sc["groep"] == naam],
                "lampen_lijst": sorted(
                    [{k: per_naam[l][k] for k in ("id", "naam", "aan", "helderheid", "dimbaar", "bereikbaar")} for l in leden if l in per_naam],
                    key=lambda x: x["naam"].lower()),
                "ouder": None,
            })
        kamers = [g for g in groepen if g["soort"] == "room"]
        for z in groepen:
            if z["soort"] == "zone" and z["leden"]:
                for k in kamers:
                    if set(z["leden"]) <= set(k["leden"]):
                        z["ouder"] = k["id"]
                        break
        volg = self._volgorde()
        sleutel = lambda g: (volg.get(g["naam"], (99, 0))[:2], g["naam"].lower())
        uit = []
        for g in sorted([g for g in groepen if not g["ouder"]], key=sleutel):
            uit.append(g)
            uit.extend(sorted([z for z in groepen if z["ouder"] == g["id"]], key=lambda z: z["naam"].lower()))
        for g in uit:
            del g["leden"]
        return uit

    def _zonwering(self, st):
        scenes = []
        for eid, s in st.items():
            if ZONWERING_SCRIPT.match(eid):
                naam = (s.get("attributes") or {}).get("friendly_name") or eid
                naam = re.sub(r"^Zonwering\s*[–-]\s*", "", naam)
                scenes.append({"id": eid, "naam": naam, "bezig": s.get("state") == "on"})
        def volgorde(sc):
            n = sc["naam"].lower()
            return (SCENE_VOLGORDE.index(n) if n in SCENE_VOLGORDE else len(SCENE_VOLGORDE), n)
        scenes.sort(key=volgorde)
        helper = st.get(SCENE_HELPER)
        actief = helper.get("state") if helper and helper.get("state") not in ("unknown", "unavailable", "") else None
        herkend = False
        bezig = next((sc for sc in scenes if sc["bezig"]), None)
        standen = self._scene_standen([sc["id"] for sc in scenes])
        if bezig:
            actief = bezig["naam"]
        elif standen:
            # welke scène past bij de stand van de gordijnen nu? (iemand kan ze met de hand of de PowerView-app hebben verzet)
            pos = {eid: self._getal((s.get("attributes") or {}).get("current_position")) for eid, s in st.items() if RAIL.match(eid)}
            # Alle scènes die binnen de marge passen; liggen twee scènes dicht bij elkaar (Overdag 1 en 2),
            # dan wint de laatst gekozen scène als die past, anders de scène met de kleinste afwijking.
            passend = []
            for sc in scenes:
                doel = standen.get(sc["id"])
                if not doel:
                    continue
                if all(pos.get(eid) is not None and abs(pos[eid] - p) <= MARGE for eid, p in doel.items()):
                    afwijking = sum(abs(pos[eid] - p) for eid, p in doel.items()) / len(doel)
                    passend.append((-len(doel), afwijking, sc))
            gekozen = next((x[2] for x in passend if actief and x[2]["naam"].lower() == str(actief).lower()), None)
            beste = gekozen or (min(passend, key=lambda x: (x[0], x[1]))[2] if passend else None)
            actief = beste["naam"] if beste else None
            herkend = beste is not None

        paren = {}
        for eid, s in st.items():
            m = RAIL.match(eid)
            if m:
                paren.setdefault(m.group(1), {})[m.group(2)] = s
        gordijnen = []
        for sleutel, p in sorted(paren.items()):
            onder, boven = p.get("bottom"), p.get("top")
            naam_bron = onder or boven
            naam = (naam_bron.get("attributes") or {}).get("friendly_name") or sleutel
            naam = re.sub(r"\s*(bottom|top)\s*rail$", "", naam, flags=re.I).strip() or sleutel
            pos = lambda s: self._getal((s.get("attributes") or {}).get("current_position")) if s else None
            p_onder, p_boven = pos(onder), pos(boven)
            gordijnen.append({
                "sleutel": sleutel,
                "naam": naam,
                "onder_id": onder["entity_id"] if onder else None,
                "boven_id": boven["entity_id"] if boven else None,
                # Zoals in de PowerView-app: product (onderste rail) vanaf onder, middelste rail vanaf boven
                "product": None if p_onder is None else round(p_onder),
                "rail": None if p_boven is None else round(100 - p_boven),
                "bereikbaar": all(s and s.get("state") not in ("unavailable", "unknown") for s in (onder, boven)),
                "herstel": self.herstel.status(sleutel),
            })
        return {"scenes": scenes, "actief": actief, "herkend": herkend, "kan_herkennen": bool(standen),
                "kan_herstellen": self.herstel.kan(),
                "gordijnen": gordijnen, "helper": helper is not None}

    def _zet_rail(self, eid, ha_pos, poging=1):
        """Rail zetten; na 25 s kijken of hij er is, anders opnieuw (tot 3 keer). Bluetooth hapert soms."""
        try:
            self.call("cover", "set_cover_position", {"entity_id": eid, "position": ha_pos})
        except Exception as e:
            log.info("rail %s poging %d mislukt: %s", eid, poging, e)
            if poging == 1:
                raise
        with self._lock:
            self._rail_doel[eid] = (ha_pos, poging)

        def controleer():
            with self._lock:
                if self._rail_doel.get(eid) != (ha_pos, poging):
                    return  # er is inmiddels een nieuwere opdracht
                self._states_t = 0
            try:
                pos = self._getal((self.states().get(eid) or {}).get("attributes", {}).get("current_position"))
            except Exception:
                pos = None
            if pos is not None and abs(pos - ha_pos) <= MARGE:
                return
            if poging < 3:
                log.info("rail %s staat op %s i.p.v. %s, poging %d", eid, pos, ha_pos, poging + 1)
                try:
                    self._zet_rail(eid, ha_pos, poging + 1)
                except Exception:
                    pass
            elif poging == 3 and RAIL.match(eid):
                # Bluetooth zit vast: het gordijn opnieuw laten verbinden en dan nog één keer proberen
                log.warning("rail %s kwam na 3 pogingen niet op %s (staat op %s); opnieuw verbinden", eid, ha_pos, pos)
                self._na_herstel(RAIL.match(eid).group(1), [(eid, ha_pos)], f"{eid} reageerde niet")
            else:
                self._meld_niet(eid, ha_pos, pos)
        t = threading.Timer(self.RAIL_WACHT, controleer)
        t.daemon = True
        t.start()

    def _meld_niet(self, eid, ha_pos, pos):
        log.warning("rail %s kwam niet op %s (staat op %s), ook niet na opnieuw verbinden", eid, ha_pos, pos)
        try:
            self.call("persistent_notification", "create", {"title": "Zonwering reageert niet",
                      "message": f"{eid} kwam niet op de gevraagde stand, ook niet nadat de app het gordijn opnieuw liet verbinden."})
        except Exception:
            pass

    def _na_herstel(self, sleutel, rails, reden):
        """Gordijn opnieuw laten verbinden en daarna de rails nog één keer zetten (poging 4)."""
        def daarna(ok):
            for eid, ha_pos in rails:
                try:
                    self._zet_rail(eid, ha_pos, 4)
                except Exception:
                    self._meld_niet(eid, ha_pos, None)

        st = self.herstel.status(sleutel)
        if st.get("bezig"):
            # de andere rail van hetzelfde gordijn is al aan het herstellen: daarna gewoon opnieuw proberen
            t = threading.Timer(bt_herstel.WACHT_NA_HERLADEN + 15, daarna, args=(True,))
            t.daemon = True
            t.start()
            return
        if st.get("t") and time.time() - st["t"] < bt_herstel.MIN_TUSSEN:
            daarna(True)  # net al hersteld: niet nog eens, wel nog één poging
            return
        self.herstel.herstel_los(sleutel, reden, auto=True, daarna=daarna)

    def _bewaak_scene(self, sid):
        """Na een scène uit de app: staan de gordijnen goed? Zo niet, dan opnieuw verbinden en bijzetten."""
        def werk():
            time.sleep(5)
            for _ in range(36):  # hoogstens 3 minuten wachten tot het script klaar is
                with self._lock:
                    self._states_t = 0
                try:
                    if (self.states().get(sid) or {}).get("state") != "on":
                        break
                except Exception:
                    pass
                time.sleep(5)
            time.sleep(10)
            doel = (self._scene_standen([sid]) or {}).get(sid) or {}
            if not doel:
                return
            with self._lock:
                self._states_t = 0
            st = self.states()
            mis = {}
            for eid, p in doel.items():
                pos = self._getal((st.get(eid) or {}).get("attributes", {}).get("current_position"))
                m = RAIL.match(eid)
                if m and (pos is None or abs(pos - p) > MARGE):
                    mis.setdefault(m.group(1), []).append((eid, p))
            for sleutel, rails in mis.items():
                log.warning("scène %s: gordijn %s staat niet goed; opnieuw verbinden", sid, sleutel)
                self._na_herstel(sleutel, rails, f"scène {sid}")
        threading.Thread(target=werk, daemon=True, name="scene-bewaking").start()

    def _script_config(self, obj):
        return json.loads(self._http("GET", f"/config/script/config/{obj}") or b"{}")

    def _scene_standen(self, ids):
        """Per zonwering-script de stand die het instelt: {script: {cover-entiteit: positie in Home Assistant}}.
        Gelezen uit de scripts zelf, zodat een gewijzigde scène vanzelf meekomt. Eens per 10 minuten."""
        if time.time() - self._standen_t < 600:
            return self._standen
        self._standen_t = time.time()
        try:
            zet = self._script_config("zonwering_zet")
        except Exception as e:
            log.info("scènes niet herkenbaar (script-config niet leesbaar): %s", e)
            self._standen = {}
            return self._standen
        var = {}  # links_product -> cover.x_bottom_rail
        for stap in _stappen(zet.get("sequence")):
            eid, pos = _cover_stap(stap)
            if eid and isinstance(pos, str):
                m = STAND_VAR.search(pos)
                if m:
                    var[m.group(0)] = eid
            # versie 2: script.zonwering_gordijn met gordijn: du1_xxxx, product: "{{ links_product }}"
            if (stap.get("action") or stap.get("service")) == "script.zonwering_gordijn":
                d = stap.get("data") or {}
                code = d.get("gordijn")
                for veld, rail in (("product", "bottom"), ("midden", "top")):
                    m = STAND_VAR.search(str(d.get(veld, "")))
                    if code and m:
                        var[m.group(0)] = f"cover.{code}_{rail}_rail"
        uit = {}
        for sid in ids:
            try:
                cfg = self._script_config(sid.split(".", 1)[1])
            except Exception:
                continue
            doel = {}
            for stap in _stappen(cfg.get("sequence")):
                actie = stap.get("action") or stap.get("service")
                if actie == "script.zonwering_zet":
                    for k, v in (stap.get("data") or {}).items():
                        if k in var and isinstance(v, (int, float)):
                            # product telt vanaf onder (zoals HA); de middelste rail telt PowerView vanaf boven
                            doel[var[k]] = v if k.endswith("product") else 100 - v
                eid, pos = _cover_stap(stap)
                if eid and isinstance(pos, (int, float)):
                    doel[eid] = pos
                if actie == "script.zonwering_gordijn":
                    d = stap.get("data") or {}
                    if d.get("gordijn") and isinstance(d.get("product"), (int, float)):
                        doel[f"cover.{d['gordijn']}_bottom_rail"] = d["product"]
                    if d.get("gordijn") and isinstance(d.get("midden"), (int, float)):
                        doel[f"cover.{d['gordijn']}_top_rail"] = 100 - d["midden"]
            if doel:
                uit[sid] = doel
        self._standen = uit
        return uit

    # --- acties ------------------------------------------------------------------

    def actie(self, body):
        soort = body.get("soort")
        eid = str(body.get("id") or "")
        st = self.states()

        def moet(prefix):
            if not eid.startswith(prefix) or eid not in st:
                raise ValueError("onbekend apparaat: " + eid)

        if soort == "temperatuur":
            moet("climate.")
            a = st[eid].get("attributes") or {}
            lo, hi = self._getal(a.get("min_temp")) or 5.0, self._getal(a.get("max_temp")) or 25.0
            temp = min(max(float(body["waarde"]), lo), hi)
            self.call("climate", "set_temperature", {"entity_id": eid, "temperature": temp})
        elif soort == "licht":
            moet("light.")
            self.call("light", "turn_on" if body.get("aan") else "turn_off", {"entity_id": eid})
        elif soort == "helderheid":
            moet("light.")
            pct = int(min(max(float(body["waarde"]), 1), 100))
            self.call("light", "turn_on", {"entity_id": eid, "brightness_pct": pct})
        elif soort == "filmlicht":
            # één of meer lampgroepen op een lage, warme stand (of halfvol bij een pauze)
            ids = [i for i in (body.get("ids") or []) if isinstance(i, str) and i.startswith("light.") and i in st]
            if not ids:
                raise ValueError("geen lampen")
            pct = int(min(max(float(body.get("waarde", 15)), 1), 100))
            for i in ids:
                a = st[i].get("attributes") or {}
                data = {"entity_id": i, "brightness_pct": pct}
                if pct <= 30 and any(m in (a.get("supported_color_modes") or []) for m in ("color_temp", "xy", "hs", "rgb")):
                    data["color_temp_kelvin"] = 2200
                self.call("light", "turn_on", data)
        elif soort == "groep":
            moet("light.")
            self.call("light", "turn_on" if body.get("aan") else "turn_off", {"entity_id": eid})
        elif soort == "alles_uit":
            aan = [l["id"] for l in self._licht(st, self.areas())["lampen"] if l["aan"]]
            if aan:
                self.call("light", "turn_off", {"entity_id": aan})
        elif soort == "scene":
            moet("scene.")
            self.call("scene", "turn_on", {"entity_id": eid})
        elif soort == "zonwering_scene":
            if not ZONWERING_SCRIPT.match(eid) or eid not in st:
                raise ValueError("onbekende scène: " + eid)
            self.call("script", "turn_on", {"entity_id": eid})
            if SCENE_HELPER in st:
                # onthouden welke scène gekozen is: bij twee scènes die dicht bij elkaar liggen wint die
                naam = (st[eid].get("attributes") or {}).get("friendly_name") or eid
                naam = re.sub(r"^Zonwering\s*[–-]\s*", "", naam)
                try:
                    self.call("input_text", "set_value", {"entity_id": SCENE_HELPER, "value": naam})
                except Exception as e:
                    log.info("scène niet onthouden: %s", e)
            self._bewaak_scene(eid)
        elif soort == "herstel_gordijn":
            sleutel = str(body.get("id") or "")
            if not any(RAIL.match(e) and RAIL.match(e).group(1) == sleutel for e in st):
                raise ValueError("onbekend gordijn: " + sleutel)
            self.herstel.herstel_los(sleutel, "met de hand")
            return {"ok": True, "bezig": True}
        elif soort == "ha_herstart":
            # alleen met de hand, na bevestiging in de app; herstart Home Assistant zelf (de add-ons blijven draaien)
            log.warning("Home Assistant herstarten op verzoek vanuit de app")
            self.call("homeassistant", "restart", {})
            return {"ok": True}
        elif soort == "rail":
            m = RAIL.match(eid)
            if not m or eid not in st:
                raise ValueError("onbekende rail: " + eid)
            pct = int(min(max(float(body["waarde"]), 0), 100))
            ha_pos = pct if m.group(2) == "bottom" else 100 - pct
            self._zet_rail(eid, ha_pos)
        else:
            raise ValueError("onbekende actie: " + str(soort))
        return {"ok": True}


class DemoHerstel(bt_herstel.Herstel):
    @staticmethod
    def kan():
        return True

    def herstel(self, sleutel, reden="", auto=False):
        with self.lock:
            self.bezig.add(sleutel)
        time.sleep(4)
        with self.lock:
            self.bezig.discard(sleutel)
            self.laatst[sleutel] = {"t": time.time(), "ok": True, "reden": reden, "fout": None, "auto": auto}
        return True, None


class DemoHome(Home):
    """Een nep-huis om de app zonder Home Assistant te kunnen bekijken."""

    def __init__(self):
        super().__init__(token=None)
        self.herstel = DemoHerstel(self)
        self._locatie = "Thuis"
        self._areas = {}
        self._areas_t = time.time() + 10 ** 9
        st = {}

        def zet(eid, state, area=None, **attrs):
            st[eid] = {"entity_id": eid, "state": state, "attributes": attrs}
            if area:
                self._areas[eid] = area

        zet("sun.sun", "above_horizon", next_rising="2026-11-27T07:24:00+00:00", next_setting="2026-11-26T15:37:00+00:00")
        zet("weather.forecast_home", "partlycloudy", temperature=7.8, humidity=86, wind_speed=24.1, wind_speed_unit="km/h", wind_bearing=225,
            friendly_name="Forecast Thuis")
        zet("weather.buienradar", "rainy", temperature=6.4, humidity=93, wind_speed=5.2, wind_speed_unit="m/s", wind_bearing=230,
            friendly_name="Buienradar")
        self._floors = [
            {"naam": "Begane grond", "ruimtes": ["Schuur", "Meterkast", "Keuken", "Eettafel", "Woonkamer", "Achtertuin"]},
            {"naam": "Eerste verdieping", "ruimtes": ["Badkamer", "Slaapkamer Lotte", "Slaapkamer Sander", "Logeerkamer"]},
            {"naam": "Tweede verdieping", "ruimtes": ["Waskamer", "Berging", "Slaapkamer Peter & Monique"]},
            {"naam": "Derde verdieping", "ruimtes": ["Dak"]},
        ]
        for i, (kamer, temp, doel, vocht, actie) in enumerate([
                ("Woonkamer", 21.0, 21.5, 49, "heating"), ("Badkamer", 22.6, 22.0, 63, "idle"),
                ("Slaapkamer Lotte", 18.2, 18.0, 51, "idle"), ("Slaapkamer Sander", 17.4, 18.0, 52, "heating"),
                ("Logeerkamer", 14.6, 15.0, 55, "heating"), ("Waskamer", 19.9, 19.0, 58, "idle"),
                ("Berging", 12.4, 12.0, 61, "idle"), ("Slaapkamer Peter & Monique", 17.8, 18.0, 50, "idle")]):
            zet(f"climate.thermostaat_{i}", "heat", kamer, friendly_name=f"{kamer} thermostaat", current_temperature=temp,
                temperature=doel, min_temp=5, max_temp=25, target_temp_step=0.5, hvac_action=actie)
            zet(f"sensor.vocht_{i}", str(vocht), kamer, device_class="humidity", unit_of_measurement="%")
        lampen = {"Keuken": [("Spot 1", True, 70), ("Spot 2", True, 70), ("Spot 3", True, 70), ("Keukenraam links", True, 55), ("Keukenraam rechts", True, 55)],
                  "Eettafel": [("Hanglamp 1", True, 45), ("Hanglamp 2", True, 45), ("Hanglamp 3", True, 45)],
                  "Woonkamer": [("Plafond", True, 60), ("Leeslamp", True, 60), ("Kast", True, 60), ("Staande lamp", False, 0)],
                  "Achtertuin": [("Tuinlamp 1", False, 0), ("Tuinlamp 2", False, 0)]}
        for kamer, ls in lampen.items():
            namen = []
            for naam, aan, pct in ls:
                eid = f"light.{kamer.lower()}_{naam.lower().replace(' ', '_')}"
                volledig = f"{kamer} {naam}"
                namen.append(volledig)
                kleur = ["onoff"] if kamer == "Achtertuin" else ["color_temp", "xy"]
                zet(eid, "on" if aan else "off", kamer, friendly_name=volledig, brightness=round(pct * 2.55) if aan else None, supported_color_modes=kleur)
            groep_aan = any(a for _, a, _ in ls)
            pct = max(p for _, _, p in ls)
            zet(f"light.{kamer.lower()}", "on" if groep_aan else "off", kamer, friendly_name=kamer, is_hue_group=True, hue_type="room",
                lights=namen, brightness=round(pct * 2.55) if groep_aan else None,
                supported_color_modes=["onoff"] if kamer == "Achtertuin" else ["color_temp", "xy"])
        zet("light.keukenraam", "on", "Keuken", friendly_name="Keukenraam", is_hue_group=True, hue_type="zone",
            lights=["Keuken Keukenraam links", "Keuken Keukenraam rechts"], brightness=round(55 * 2.55), supported_color_modes=["color_temp", "xy"])
        for groep, namen in [("Woonkamer", ["Ontspannen", "Helder", "Avond", "Film", "Gedimd", "Concentreren"]),
                             ("Keuken", ["Koken", "Helder", "Gedimd"]), ("Eettafel", ["Diner", "Gezellig", "Helder"]),
                             ("Keukenraam", ["Sfeer", "Helder"])]:
            for i, naam in enumerate(namen):
                actief = (groep, naam) in (("Woonkamer", "Ontspannen"), ("Eettafel", "Diner"))
                zet(f"scene.{groep.lower()}_{naam.lower()}", "2026-11-24T18:0%d:00+00:00" % i if actief else "unknown",
                    friendly_name=f"{groep} {naam}", name=naam, group_name=groep)
        for sleutel, naam in [("overdag_1", "Overdag 1"), ("overdag_2", "Overdag 2"), ("avond_1", "Avond 1"), ("avond_2", "Avond 2"),
                              ("iemand_binnen_buiten", "Iemand naar binnen of buiten"), ("alles_open", "Alles open"), ("alles_dicht", "Alles dicht")]:
            zet(f"script.zonwering_{sleutel}", "off", friendly_name=f"Zonwering – {naam}")
        zet("script.zonwering_zet", "off", friendly_name="Zonwering – stand zetten (hulpscript)")
        import datetime as _dtm
        zet("media_player.woonkamer_apple_tv", "playing", "Woonkamer", friendly_name="Woonkamer Apple TV", app_name="Infuse",
            media_title="The Grand Budapest Hotel", media_content_type="movie", media_duration=6005, media_position=2292,
            entity_picture="/api/media_player_proxy/demo",
            media_position_updated_at=_dtm.datetime.now(_dtm.timezone.utc).isoformat())
        zet(SCENE_HELPER, "Overdag 1", friendly_name="Zonwering scène")
        netwerk.demo_states(zet)
        for s_ in st.values():
            lc = (s_["attributes"] or {}).pop("_last_changed", None)
            if lc:
                s_["last_changed"] = lc
        for code, naam, product, rail in [("du1_b95e", "Links", 40, 50), ("du1_beb4", "Rechts", 37, 53)]:
            zet(f"cover.{code}_bottom_rail", "open", "Woonkamer", friendly_name=f"{naam} Bottom rail", current_position=product)
            zet(f"cover.{code}_top_rail", "open", "Woonkamer", friendly_name=f"{naam} Top rail", current_position=100 - rail)
        self._demo = st
        self._scenes = {
            "overdag_1": (40, 50, 37, 53), "overdag_2": (37, 53, 40, 50), "avond_1": (15, 47, 10, 50), "avond_2": (15, 15, 10, 10),
            "alles_open": (100, 0, 100, 0), "alles_dicht": (0, 0, 0, 0), "iemand_binnen_buiten": (80, 15, None, None),
        }

    def states(self):
        return self._demo

    def film_beeld(self):
        svg = (b'<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">'
               b'<stop offset="0" stop-color="#F3A6B8"/><stop offset="1" stop-color="#8E4A6B"/></linearGradient></defs>'
               b'<rect width="400" height="400" fill="url(#g)"/><rect x="110" y="120" width="180" height="200" fill="#F6E3C8"/>'
               b'<rect x="150" y="80" width="100" height="50" fill="#E28AA0"/><text x="200" y="370" font-size="30" text-anchor="middle" fill="#fff" font-family="serif">GRAND</text></svg>')
        return svg, "image/svg+xml"

    def _verwachting(self, eid, eenheid):
        import datetime as _dt
        vandaag = _dt.date.today()
        rij = [("partlycloudy", 9, 4, 0, "ZW", 4), ("rainy", 8, 5, 6, "W", 5), ("cloudy", 7, 3, 1, "NW", 3), ("sunny", 6, 0, 0, "N", 2),
               ("partlycloudy", 7, 1, 0, "O", 3), ("rainy", 9, 4, 9, "ZW", 5), ("lightning-rainy", 11, 6, 12, "ZW", 6)]
        return [{"datum": (vandaag + _dt.timedelta(days=i)).isoformat() + "T12:00:00+00:00", "icoon": WEER[c], "toestand": c, "max": mx, "min": mn,
                 "regen": r, "regenkans": None, "wind_bft": b, "wind_richting": w} for i, (c, mx, mn, r, w, b) in enumerate(rij)]

    def _meld_niet(self, eid, ha_pos, pos):
        log.warning("rail %s kwam niet op %s (staat op %s), ook niet na opnieuw verbinden", eid, ha_pos, pos)
        try:
            self.call("persistent_notification", "create", {"title": "Zonwering reageert niet",
                      "message": f"{eid} kwam niet op de gevraagde stand, ook niet nadat de app het gordijn opnieuw liet verbinden."})
        except Exception:
            pass

    def _na_herstel(self, sleutel, rails, reden):
        """Gordijn opnieuw laten verbinden en daarna de rails nog één keer zetten (poging 4)."""
        def daarna(ok):
            for eid, ha_pos in rails:
                try:
                    self._zet_rail(eid, ha_pos, 4)
                except Exception:
                    self._meld_niet(eid, ha_pos, None)

        st = self.herstel.status(sleutel)
        if st.get("bezig"):
            # de andere rail van hetzelfde gordijn is al aan het herstellen: daarna gewoon opnieuw proberen
            t = threading.Timer(bt_herstel.WACHT_NA_HERLADEN + 15, daarna, args=(True,))
            t.daemon = True
            t.start()
            return
        if st.get("t") and time.time() - st["t"] < bt_herstel.MIN_TUSSEN:
            daarna(True)  # net al hersteld: niet nog eens, wel nog één poging
            return
        self.herstel.herstel_los(sleutel, reden, auto=True, daarna=daarna)

    def _bewaak_scene(self, sid):
        """Na een scène uit de app: staan de gordijnen goed? Zo niet, dan opnieuw verbinden en bijzetten."""
        def werk():
            time.sleep(5)
            for _ in range(36):  # hoogstens 3 minuten wachten tot het script klaar is
                with self._lock:
                    self._states_t = 0
                try:
                    if (self.states().get(sid) or {}).get("state") != "on":
                        break
                except Exception:
                    pass
                time.sleep(5)
            time.sleep(10)
            doel = (self._scene_standen([sid]) or {}).get(sid) or {}
            if not doel:
                return
            with self._lock:
                self._states_t = 0
            st = self.states()
            mis = {}
            for eid, p in doel.items():
                pos = self._getal((st.get(eid) or {}).get("attributes", {}).get("current_position"))
                m = RAIL.match(eid)
                if m and (pos is None or abs(pos - p) > MARGE):
                    mis.setdefault(m.group(1), []).append((eid, p))
            for sleutel, rails in mis.items():
                log.warning("scène %s: gordijn %s staat niet goed; opnieuw verbinden", sid, sleutel)
                self._na_herstel(sleutel, rails, f"scène {sid}")
        threading.Thread(target=werk, daemon=True, name="scene-bewaking").start()

    def _script_config(self, obj):
        if obj == "zonwering_zet":
            return {"sequence": [{"parallel": [
                {"action": "cover.set_cover_position", "target": {"entity_id": f"cover.{code}_{rail}_rail"},
                 "data": {"position": ("{{ %s_product }}" if rail == "bottom" else "{{ 100 - (%s_midden | int) }}") % kant}}
                for rail in ("bottom", "top")]} for code, kant in (("du1_b95e", "links"), ("du1_beb4", "rechts"))]}
        lp, lr, rp, rr = self._scenes[obj[len("zonwering_"):]]
        if rp is None:
            return {"sequence": [{"parallel": [{"action": "cover.set_cover_position", "target": {"entity_id": "cover.du1_b95e_top_rail"}, "data": {"position": 100 - lr}},
                                               {"action": "cover.set_cover_position", "target": {"entity_id": "cover.du1_b95e_bottom_rail"}, "data": {"position": lp}}]}]}
        return {"sequence": [{"action": "script.zonwering_zet", "data": {"links_product": lp, "links_midden": lr, "rechts_product": rp, "rechts_midden": rr}}]}

    def floors(self):
        return self._floors

    def call(self, domain, service, data):
        st = self._demo
        if domain in ("homeassistant", "persistent_notification"):
            log.info("demo: %s.%s", domain, service)
            return
        ids = data.get("entity_id")
        ids = ids if isinstance(ids, list) else [ids]
        for eid in ids:
            s = st[eid]
            a = s["attributes"]
            if domain == "climate":
                a["temperature"] = data["temperature"]
            elif domain == "light":
                s["state"] = "on" if service == "turn_on" else "off"
                if service == "turn_on":
                    a["brightness"] = round(data.get("brightness_pct", round((a.get("brightness") or 200) / 2.55)) * 2.55)
                if a.get("is_hue_group"):  # de lampen van de groep gaan mee
                    for leid, ls in st.items():
                        if leid.startswith("light.") and ls["attributes"].get("friendly_name") in (a.get("lights") or []):
                            ls["state"] = s["state"]
                            ls["attributes"]["brightness"] = a.get("brightness")
            elif domain == "scene":
                s["state"] = time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime())
            elif domain == "cover":
                a["current_position"] = data["position"]
            elif domain == "script":
                sleutel = eid[len("script.zonwering_"):]
                lp, lr, rp, rr = self._scenes.get(sleutel, (None,) * 4)
                for code, p, r in [("du1_b95e", lp, lr), ("du1_beb4", rp, rr)]:
                    if p is not None:
                        st[f"cover.{code}_bottom_rail"]["attributes"]["current_position"] = p
                        st[f"cover.{code}_top_rail"]["attributes"]["current_position"] = 100 - r
                st[SCENE_HELPER]["state"] = s["attributes"]["friendly_name"].replace("Zonwering – ", "")
