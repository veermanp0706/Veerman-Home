# Veerman Home

Eén app voor je huis: energie (Enphase-zonnepanelen en -batterij, met de echte all-in stroomprijs van Vattenfall FlexPrijsStroom), klimaat, licht en zonwering.

## Instellen

1. Vul bij **Configuratie** het IP-adres van je IQ Gateway en je JWT-token in.
   Het token maak je aan op entrez.enphaseenergy.com; het is een jaar geldig.
2. Controleer de tarieven. Bedragen zijn **inclusief btw**, zoals Mijn Vattenfall ze toont.
3. Start de app en open **Thuis** in de zijbalk.

## Wat de app doet

- Leest de gateway elke paar seconden lokaal uit. Hij verandert niets aan je instellingen.
  Alleen als de live-meting van de gateway uit staat, zet de app die aan, net zoals de Enphase-app doet.
- Bewaart per minuut een gemiddelde op de Pi (`/data/energie.db`).
- Haalt elk uur de EPEX-prijzen op bij EnergyZero. De prijzen van morgen zoekt hij vanaf 12:00 elke 5 minuten; het batterij-advies verschijnt zodra ze binnen zijn.
- Rekent per uur: (beursprijs × 1,21) + inkoopvergoeding + energiebelasting.
- Teruglevering: tot de saldering stopt even veel waard als afname, min de verkoopvergoeding.
  Daarna de beursprijs zonder btw, met het minimum van 50% tot 2030.

## Thuis, klimaat, licht en zonwering

- **Klimaat**: de thermostaten (Tado X via Matter), per verdieping zoals in Home Assistant onder Ruimtes en Verdiepingen. De temperatuur en wind van nu komen van de weer-entiteit van Home Assistant. De verwachting (7 dagen, per uur) komt van Open-Meteo, en de korte zin over regen van de neerslagradar van Buienradar.
- **Licht**: de Hue-kamers en -zones zoals in de Hue-app. Een zone staat onder de kamer waar zijn lampen in zitten. Scènes kies je per groep met ✦.
- **Zonwering**: de scripts `script.zonwering_*` en de PowerView-rails. De app leest de standen uit de scripts zelf en herkent zo welke scène actief is.
- **Weer**: je weer-entiteit (`weather.*`) voor nu, Open-Meteo voor de verwachting, Buienradar (neerslagradar) voor de komende 2 uur, en de zon (`sun.sun`). Het adres bovenaan stel je in bij Instellingen → Woning; leeg = de naam van je huis in Home Assistant.

## Warmte (Stadsverwarming Purmerend)

Vul bij **Instellingen → Algemeen → Stadsverwarming (SVP)** je gebruikersnaam en wachtwoord van Mijn SVP in. De app logt in zoals het portaal in je browser en haalt de warmte per uur op. Er is geen officiële koppeling: verandert SVP het portaal, dan kan het even niet werken.

- Elk uur één verzoek voor vandaag; gisteren nog een keer de volgende ochtend.
- De historie één keer, rustig: één dag per 15 seconden, hoogstens 40 dagen per uur.
- Bij een fout wacht de app steeds langer (15 minuten tot 6 uur). Klopt het wachtwoord niet, dan stopt hij tot je het aanpast.
- Je wachtwoord staat alleen in `/data/svp.json` op je Home Assistant. Inloggen via Google of Apple werkt niet.
- De buitentemperatuur komt van Open-Meteo, voor de locatie van je Home Assistant.

## Enphase-instellingen en vergelijkingen

De app kan de batterij niet zelf instellen. Leg in **Instellingen → Stroom → Enphase-instellingen** vast wat er in de Enphase-app staat: de modus (Zelfverbruik of AI-optimalisatie), het laden van het net en de reserve, met de eerste dag waarop het zo stond. Het advies, ‘Klopte het gisteren?’ en de vergelijkingen hieronder rekenen met die instellingen, ook als je een advies niet opvolgt. Als de gateway de modus doorgeeft, laat de app zien of die overeenkomt.

## Voorspelling

**Stroom → Voorspelling** vervangt Prijzen en Inzicht:

- **Advies voor vannacht**, in één zin uitgelegd, met wat de dag naar verwachting kost en wat het scheelt.
- **Uur voor uur** voor vandaag en morgen: de prijs, je verwachte verbruik en de zon, en de verwachte lading van de batterij. Voorbije uren komen uit de metingen. Tik op een uur voor de details.
- **Zo gaat de batterij**: wanneer hij laadt, levert en op reserve staat.
- **Waar de voorspelling op rust**: je verbruik per uur (gemiddelde van de laatste 4 keer dezelfde weekdag), de zon voor je dak en de prijzen.
- **Klopte het gisteren?**: verwacht tegenover echt.
- **Beste moment voor apparaten** en, onderaan, **Verder vooruit kijken**:

- **Vast laadschema**: elke maandag rekent de app de afgelopen 4 weken door met schema’s die tussen 00:00 en 05:00 starten, 1 tot 4 uur laden tot 50–100%, en met niet laden. Je ziet het goedkoopste schema tegenover je eigen schema.
- **Na 1 januari 2027**: je verbruik en zon van dit jaar met de regels zonder saldering, voor een dynamisch contract (met en zonder laden van het net) en een vast tarief dat je zelf invult. Vaste kosten zijn weggelaten.
- **AI-modus van Enphase**: per dag wat je volgens de meter betaalde met de AI-modus, tegenover een berekening van je eigen schema op dezelfde dag. De berekening wordt bijgesteld aan het verschil tussen simulatie en meter op gewone dagen.

## Problemen

- **"token geweigerd"**: het token is verlopen. Maak een nieuw token aan en vul het in.
- **Geen prijzen**: EnergyZero is tijdelijk niet bereikbaar. De app probeert het elke 5 minuten opnieuw.
- **Status bekijken**: open in de web-app het adres `api/status`.

## Historie uit Home Assistant

Staat **Historie aanvullen uit Home Assistant** aan (standaard), dan haalt de app
uurtotalen op uit het Energie-dashboard van Home Assistant: zon, afname, teruglevering
en batterij. Is het Energie-dashboard niet ingesteld, dan zoekt de app de sensoren van
de Enphase-integratie. Dit vult alleen de uren aan die de app zelf niet heeft gemeten,
en wordt elke 6 uur bijgewerkt. De kosten van die periode worden berekend met de
huidige tarieven uit de instellingen.

## Klimaat, licht en zonwering

Deze schermen lezen en bedienen alles via Home Assistant. Er is niets extra in te stellen;
de app vindt de apparaten zelf:

- **Klimaat**: alle thermostaten (`climate.*`), zoals Tado X via Matter. De naam is de ruimte
  uit Home Assistant. Vochtigheid komt van de thermostaat of van een vochtsensor in dezelfde ruimte.
- **Licht**: alle losse lampen (`light.*`), per ruimte. Hue-ruimtes en -zones worden overgeslagen,
  Hue-scènes (`scene.*`) staan bovenaan.
- **Zonwering**: zonweringen met twee rails (`cover.*_top_rail` en `cover.*_bottom_rail`) en de
  scènes uit de scripts `script.zonwering_*`. De actieve scène staat in de tekst-helper
  `input_text.zonwering_scene`. Percentages zoals in PowerView: de bovenste rail vanaf boven,
  de onderste rail vanaf onder.

Werken deze schermen niet, controleer dan of **Home Assistant API** aan staat bij de app.
