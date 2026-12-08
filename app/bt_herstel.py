"""Een PowerView-gordijn dat over Bluetooth vastzit opnieuw laten verbinden.

Wat je anders met de hand doet in Advanced SSH:
  1. BlueZ het apparaat laten vergeten (org.bluez.Adapter1.RemoveDevice), zodat de vastgelopen
     verbinding en de verouderde cache weg zijn;
  2. de integratie Hunter Douglas PowerView (BLE) herladen, zodat die het gordijn opnieuw vindt.

Hiervoor heeft de add-on toegang tot de D-Bus van het systeem nodig (host_dbus: true in config.yaml)
en het programma dbus-send (pakket dbus in de Dockerfile). Het adres van het gordijn zoekt de app
zelf op: eerst in Home Assistant (de Bluetooth-verbinding van het apparaat), anders in BlueZ aan
de naam (bijvoorbeeld DU1:BEB4 voor cover.du1_beb4_*).
"""

import logging
import re
import shutil
import subprocess
import threading
import time

log = logging.getLogger("bt_herstel")

ADAPTER = "/org/bluez/hci0"
MAC = re.compile(r"([0-9A-F]{2}(?::[0-9A-F]{2}){5})", re.I)
WACHT_NA_HERLADEN = 60      # seconden: zo lang heeft de integratie nodig om het gordijn terug te vinden
MIN_TUSSEN = 15 * 60        # hoogstens één automatisch herstel per gordijn per kwartier


class Herstel:
    def __init__(self, home):
        self.home = home
        self.lock = threading.Lock()
        self.laatst = {}   # sleutel -> {"t": tijd, "ok": bool, "reden": str, "fout": str|None, "auto": bool}
        self.bezig = set()

    # --- beschikbaar? ---------------------------------------------------------------

    @staticmethod
    def kan():
        return shutil.which("dbus-send") is not None

    def _dbus(self, *args, timeout=10):
        r = subprocess.run(["dbus-send", "--system", "--print-reply", "--dest=org.bluez", *args],
                           capture_output=True, text=True, timeout=timeout)
        return r.returncode, (r.stdout or "") + (r.stderr or "")

    # --- adres van een gordijn ------------------------------------------------------------

    def mac(self, sleutel):
        """Bluetooth-adres van gordijn `sleutel` (bijvoorbeeld 'du1_beb4')."""
        eid = f"cover.{sleutel}_bottom_rail"
        try:
            tekst = self.home._http("POST", "/template",
                                    {"template": "{{ device_attr(device_id('%s'), 'connections') }}" % eid}).decode()
            m = MAC.search(tekst)
            if m:
                return m.group(1).upper()
        except Exception as e:
            log.debug("adres via Home Assistant niet gevonden: %s", e)
        # anders in BlueZ zoeken op de naam, DU1:BEB4
        naam = sleutel.upper().replace("_", ":", 1)
        code, uit = self._dbus("/", "org.freedesktop.DBus.ObjectManager.GetManagedObjects", timeout=15)
        if code != 0:
            return None
        huidig = None
        for regel in uit.splitlines():
            m = re.search(r'object path "(/org/bluez/hci0/dev_([0-9A-F_]{17}))"', regel, re.I)
            if m:
                huidig = m.group(2).replace("_", ":").upper()
            elif huidig and naam in regel.upper() and 'string "' in regel:
                return huidig
        return None

    # --- herstellen -------------------------------------------------------------------------

    def _adapter_aan_uit(self):
        """Bluetooth van de Pi even uit en weer aan (zoals 'bluetoothctl power off/on')."""
        for stand in ("false", "true"):
            code, uit = self._dbus(ADAPTER, "org.freedesktop.DBus.Properties.Set", "string:org.bluez.Adapter1",
                                   "string:Powered", f"variant:boolean:{stand}")
            if code != 0:
                raise RuntimeError("Bluetooth kon niet uit en aan: " + (uit.strip().splitlines() or ["?"])[-1][:160])
            time.sleep(3)
        log.info("Bluetooth uit en weer aan gezet")

    def herstel(self, sleutel, reden="", auto=False):
        """Gordijn opnieuw laten verbinden. Geeft (gelukt, foutmelding).
        Met de hand, of als het binnen twee uur opnieuw misgaat, ook Bluetooth zelf even uit en aan."""
        if not re.fullmatch(r"[a-z0-9]+_[a-z0-9]+", sleutel or ""):
            return False, "onbekend gordijn"
        with self.lock:
            vorige = self.laatst.get(sleutel)
            if sleutel in self.bezig:
                return False, "al bezig"
            if auto and vorige and time.time() - vorige["t"] < MIN_TUSSEN:
                return False, "kort geleden al geprobeerd"
            self.bezig.add(sleutel)
        fout = None
        try:
            if not self.kan():
                raise RuntimeError("de add-on kan niet bij Bluetooth (dbus-send ontbreekt)")
            mac = self.mac(sleutel)
            if not mac:
                raise RuntimeError("Bluetooth-adres van het gordijn niet gevonden")
            pad = f"{ADAPTER}/dev_{mac.replace(':', '_')}"
            code, uit = self._dbus(ADAPTER, "org.bluez.Adapter1.RemoveDevice", f"objpath:{pad}")
            if code != 0 and "DoesNotExist" not in uit:
                raise RuntimeError("Bluetooth weigerde: " + uit.strip().splitlines()[-1][:160] if uit.strip() else "onbekende fout")
            log.info("gordijn %s (%s) vergeten in BlueZ%s", sleutel, mac, f" ({reden})" if reden else "")
            if not auto or (vorige and time.time() - vorige["t"] < 2 * 3600):
                self._adapter_aan_uit()
            self.home.call("homeassistant", "reload_config_entry", {"entity_id": f"cover.{sleutel}_bottom_rail"})
            log.info("integratie PowerView (BLE) herladen voor %s", sleutel)
            time.sleep(WACHT_NA_HERLADEN)
        except Exception as e:
            fout = str(e)
            log.warning("gordijn %s niet hersteld: %s", sleutel, fout)
        finally:
            with self.lock:
                self.bezig.discard(sleutel)
                self.laatst[sleutel] = {"t": time.time(), "ok": fout is None, "reden": reden, "fout": fout, "auto": auto}
        return fout is None, fout

    def herstel_los(self, sleutel, reden="", auto=False, daarna=None):
        """Op de achtergrond herstellen; daarna(gelukt) aanroepen."""
        def werk():
            ok, _ = self.herstel(sleutel, reden, auto)
            if daarna:
                try:
                    daarna(ok)
                except Exception as e:
                    log.warning("na herstel: %s", e)
        threading.Thread(target=werk, daemon=True, name="bt-herstel").start()

    def status(self, sleutel):
        with self.lock:
            s = dict(self.laatst.get(sleutel) or {})
            s["bezig"] = sleutel in self.bezig
        return s
