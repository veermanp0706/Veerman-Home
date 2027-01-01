# Wijzigingen

## 1.25.1

- **Morgen met de AI-modus:** staat de AI-modus voor morgen vastgelegd, dan zegt de pagina Morgen dat de AI zelf het laden regelt. Het advies van de app staat er alleen nog ter vergelijking, en de verwachting rekent zonder laden van het net (eerder rekende hij per ongeluk met het advies).
- Geen avondmelding meer om een laadschema in te stellen als de AI-modus aan staat.

## 1.25.0

- **AI-modus tegenover het advies van de app** (ontwerp 26), onder Verder vooruit kijken → AI-modus:
  - Totaal: hoeveel goedkoper of duurder de AI-modus was dan het dagadvies van de app, met het aantal betere en slechtere dagen, en ter vergelijking je vaste schema.
  - Verschil per dag in een staafgrafiek (euro's op de as) en een lijst met alle dagen.
  - Per dag: de batterijstand met de AI (gemeten) naast het advies (berekend), met de stroomprijs en wanneer de AI van het net laadde; in gewone taal wat de AI anders deed; en de cijfers van die dag naast elkaar.
- De vergelijking gebruikt het laadplan dat de app die dag adviseerde (valt terug op je vaste schema als er geen advies bewaard is) en rekent met de regels van 2027.

## 1.24.6

- **Stiller voor de NAS:** de app schrijft het netwerkverkeer, de netwerkinstellingen en de stooktijd nog maar eens per 15 minuten naar schijf in plaats van elke minuut (en bij afsluiten altijd). Een nieuw apparaat of een eigen naam wordt wel meteen bewaard.

## 1.24.5

- **Bioscoop met Netflix en andere streamingapps:** Netflix (en o.a. Prime Video, Videoland, NPO Start, YouTube, Ziggo GO) delen op de Apple TV niet wat er speelt. Staat zo'n app open, dan toont de app nu toch de bioscoopkaart met de suggesties voor licht en zonwering, zonder titel en tijd.

## 1.24.4

- **Modem-apparaten verdwijnen niet meer allemaal tegelijk:** als Nmap een apparaat even mist of de integratie herlaadt, stuurt Home Assistant geen IP, MAC en "laatst gezien" meer mee. De app onthoudt die gegevens nu zelf en houdt het apparaat in beeld (online tot 15 minuten na het laatste antwoord).

## 1.24.3

- **Netwerklijst rustiger:** apparaten van de modem (Nmap) verdwijnen niet meer even als ze één scan missen; ze tellen als online tot 15 minuten na hun laatste antwoord.
- **Drukste springt minder:** alleen apparaten met echt verkeer (vanaf 50 kbit/s) staan bovenaan op snelheid; stille apparaten staan daaronder vast op naam.

## 1.24.2

- **IP-adres bij alle apparaten** in de lijsten, niet alleen bij die van de modem. Download en upload staan er alleen nog als er verkeer is; dat maakt de lijst rustiger.
- **Sorteren op IP-adres**, naast Drukste en A–Z.
- **Actuele fabrikantenlijst** (ruim 40.000 fabrikanten, bijgewerkt tot 2026): nieuwere apparaten, zoals die met een Espressif-chip (veel slimme apparaten, ook van tado) of een recent Apple-apparaat, worden nu ook herkend.
- De Modem-pagina legt beter uit welke apparaten daar staan: alles wat Nmap vindt en niet via een Deco binnenkomt.

## 1.24.1

- **Naam geven in de app:** op de pagina van een apparaat staat nu een kaart Naam. Geef een onbekend apparaat (of elk ander) een eigen naam; die geldt alleen in deze app en gaat voor op de naam uit de Deco-app of Home Assistant. Met "Oorspronkelijke naam" zet je hem terug.
- Tips bij onbekende apparaten aan de modem: open het IP-adres in je browser of kijk in de modem.

## 1.24.0

- **Netwerk in een nieuw jasje** (ontwerp 25, naar het voorbeeld van de Deco-app): bovenaan de status ("Alles werkt naar behoren", of welke Deco offline is), de totale download en upload, en een plaatje van je netwerk met internet, modem en je Deco's als torentjes met het aantal apparaten.
- **Eén lijst met alle online apparaten**, met download en upload, de Deco waar ze aan hangen en kabel of wifi. Sorteren op Drukste of A–Z; filteren op Alle, Kabel, Wifi of Modem.
- **Pagina per Deco:** tik op een Deco voor zijn status, verbinding, verkeer en al zijn apparaten.
- **Apparaten aan de modem:** met de integratie Nmap Tracker in Home Assistant ziet de app ook apparaten die niet via een Deco gaan (zoals de NAS en de Hue Bridge). Apparaten die de Deco's al kennen, staan er maar één keer in.
- **Uitgeschakelde apparaten aanzetten:** staan er Deco- of Nmap-apparaten uit in Home Assistant, dan meldt de app dat, met één knop om ze in te schakelen.
- Kleine snelheden staan in kbit/s, net als in de Deco-app.

## 1.23.3

- **Onbekende apparaten herkennen:** de app zoekt bij het MAC-adres de fabrikant op (bijvoorbeeld "Onbekend · Nintendo") en het icoon past zich daarop aan. Gebruikt een apparaat een privé-adres (telefoon, tablet, horloge of laptop), dan staat dat erbij. Op de detailpagina van een onbekend apparaat staan tips om uit te zoeken wat het is.
- De fabrikantenlijst zit in de app zelf; er wordt niets op internet opgezocht.

## 1.23.2

- **Netwerk sneller bij:** de pagina haalt elke 10 seconden nieuwe gegevens op (was 30). Zet de polling van de TP-Link Deco-integratie ook op 10 seconden, dan zie je veranderingen binnen ongeveer 10 tot 20 seconden.

## 1.23.1

- **Netwerk werkt met echte Deco's:** een Deco die via kabel én wifi met de rest verbonden is, gaf een fout (500). Nu staat er bijvoorbeeld "Kabel + 5 GHz". Een apparaat met vreemde gegevens wordt voortaan overgeslagen in plaats van dat de hele pagina vastloopt.

## 1.23.0

- Nieuw onder Huis: **Netwerk**. Al je apparaten per Deco, met IP-adres, kabel of wifi (2,4 / 5 GHz) en het verkeer van dat moment. Filter op Per Deco, Alles, Kabel of Wifi.
- Per apparaat: IP, MAC, Deco, verbinding, sinds wanneer online en een grafiek van het verkeer vandaag.
- Nieuwe apparaten staan bovenaan; optioneel een melding op je telefoon, en per apparaat een melding als hij offline gaat.
- Gegevens uit de TP-Link Deco-integratie in Home Assistant. De app kijkt alleen mee en verandert niets aan je netwerk.

## 1.22.5

- **Poster werkt:** Home Assistant stuurde de poster goed mee, maar zonder te zeggen dat het een afbeelding was, waardoor de app hem weggooide. De app herkent het soort afbeelding nu zelf. Lukt het ophalen toch een keer niet, dan probeert hij het pas na een minuut opnieuw.

## 1.22.4

- **Bioscoopkaart rustiger:** de kaart werd elke paar seconden opnieuw opgebouwd, waardoor het leek alsof de pagina ververste. Nu worden alleen de tijd en de balk bijgewerkt; de kaart zelf verandert pas als er echt iets anders is (een andere titel, pauze, of een suggestie die klaar is).

## 1.22.3

- **Poster:** als de poster niet via de Supervisor op te halen is, probeert de app het rechtstreeks bij Home Assistant. In het logboek staat nu of het lukte en zo niet, waarom.

## 1.22.2

- **Poster op de bioscoopkaart:** de hoes of poster van wat er speelt staat nu naast de titel, en kleurt de kaart zacht mee. Het beeld komt van je Apple TV via Home Assistant. De tijd en de balk lopen mee zonder dat de kaart steeds opnieuw wordt opgebouwd.

## 1.22.1

- **Bioscoop:** bovenaan de kaart staat nu alleen “Bioscoop” (of “Gepauzeerd”), zonder de naam van het apparaat uit Home Assistant. De app waarin je kijkt, zoals Videoland of Infuse, staat er nog wel onder.

## 1.22.0

- **Bioscoop:** speelt de Apple TV een film of serie af (Infuse, Netflix en andere), dan staat bovenaan Huis een kaart met de titel, de resterende tijd en hoe laat hij klaar is.
- **Suggesties, niets automatisch:** de kaart stelt voor om de woonkamer en eettafel naar een warme filmstand (15%) te dimmen, de Duettes dicht te doen en het licht in de keuken uit te doen. Wat al goed staat krijgt een vinkje. Pas als je op een knop tikt, gebeurt er iets.
- **Pauze:** bij een pauze stelt de kaart voor om de woonkamer en keuken even op 50% te zetten; druk je weer op play, dan komt de suggestie om te dimmen terug.
- Muziek en radio (zoals Sky Radio op de Nest Hub) tellen niet mee.

## 1.21.0

- **Wat kost je huis:** bovenaan Inzicht staat nu wat je huis deze maand tot nu kostte: stroom, warmte en het vastrecht van SVP bij elkaar, met een balk die laat zien hoe het verdeeld is. Tik erop voor de hele pagina.
- **Maand en jaar:** op de pagina blader je per maand of per jaar, met een verwachting voor de hele periode en een vergelijking met dezelfde periode vorig jaar (als er van toen genoeg gegevens zijn).
- **Per dag of per maand:** gestapelde staven in euro’s met de buitentemperatuur als lijn (as rechts in °C). Tik op een staaf voor de bedragen van die dag.
- **Waar zit het in:** altijd aan (je laagste nachtverbruik in euro’s per maand), een graad warmer stoken (schatting: ±6% meer warmte), een graad kouder buiten (uit je eigen SVP-metingen) en wat zon en batterij bespaarden.
- **Verwarming per kamer:** de app houdt nu elke minuut bij welke Tado-kamers stoken en verdeelt de warmte naar rato van die stooktijd. Dat begint vanaf deze versie, dus de eerste dag is dit deel nog leeg.

## 1.20.2

- **Batterijlijn begint op de x-as:** in “Energie per kwartier” ligt een lege batterij (0%) nu op de x-as en een volle (100%) bovenaan. De as rechts loopt van 0 tot 100% langs de bovenste helft. Zo lijkt de batterij niet meer leeg op 50%.

## 1.20.1

- **Koordjes in de schuifpui:** elke Duette hangt nu aan drie koordjes, zoals in het echt. Je ziet ze tussen de kast en de bovenste rail; ze bewegen mee als je de rail verschuift. Op Verwarming, Zonwering en de detailpagina.

## 1.20.0

- **Batterij in de kwartiergrafiek:** de lading van de batterij loopt nu als groene lijn door “Energie per kwartier”, met een eigen as rechts (0–100%). Links blijft de as in kWh. Bij vandaag eindigt de lijn bij “nu” met een bolletje en het percentage. Werkt ook als je terugbladert naar een eerdere dag.
- **Batterij nu in de kop:** rechts naast de titel zie je de lading en of de batterij laadt of ontlaadt, met een klein batterij-icoon dat meevult.
- **Laden van het net zichtbaar:** de kwartieren waarin de batterij van het net laadde krijgen een lichtblauwe achtergrond, met de tijden eronder.
- **Details per kwartier:** tik je een kwartier aan, dan zie je ook hoe de lading in dat kwartier veranderde (bijvoorbeeld 84% → 82%).
- De losse kaart “Batterij vandaag” op het overzicht is weg.

## 1.19.4

- **Schuifpui zonder gras:** in de ruiten van de schuifpui zie je nu alleen lucht, zonder het groene stuk tuin onderin. Dat geldt op Verwarming, op Zonwering en op de detailpagina, overdag en ’s avonds.

## 1.19.3

- **Woonkamer op de stenen:** de woonkamer heeft geen eigen raam meer. De naam, temperatuur, luchtvochtigheid en het doel staan nu als tekst op het muurdeel links van de schuifpui. Tik erop om de woonkamer te openen.

## 1.19.2

- **Woonkamer als raam in de muur:** de temperatuur, luchtvochtigheid en het doel van de woonkamer staan niet meer over de schuifpui heen, maar in een eigen raam in het muurdeel links ervan, in dezelfde stijl als de andere kamers. De schuifpui staat rechts ernaast.

## 1.19.1

- **Schuifpui op brede schermen:** op de Zonwering-pagina werd de schuifpui vanaf tabletbreedte een smal streepje. Hij is nu weer op volle breedte te zien (maximaal 520 pixels, gecentreerd).

## 1.19.0

- **Je huis als gevel met ramen:** op Verwarming is elke kamer nu een raam in een bakstenen gevel, met de temperatuur groot en daaronder de luchtvochtigheid en het doel. Een vlammetje betekent dat de kamer opwarmt; vanaf 65% luchtvochtigheid kleurt de druppel geel. De badkamer heeft matglas. ’s Avonds is de gevel donker en branden de ramen.
- **Kamers in de echte volgorde:** boven Waskamer, Berging, Peter & Monique; daaronder Badkamer, Lotte, Logeer, Sander.
- **De woonkamer is je schuifpui:** op de begane grond staat de schuifpui, rechts uitgelijnd met links een stuk muur, met de twee Duettes in hun echte stand. Je kijkt van buiten, dus het schuifdeel zit rechts. Tik op de schuifpui voor de zonwering, of op het label voor de woonkamer.
- **Zonwering in je schuifpui:** de zonwering hangt nu in een tekening van de schuifpui, van binnen gezien: links het schuifdeel met de greep. Tik op een ruit om die Duette te zetten; op de detailpagina beweegt de stof live mee terwijl je schuift.

## 1.18.2

- **Overgangen beter zichtbaar:** het hele scherm schuift nu in beeld bij elk tabblad (ook tussen Vandaag en Morgen), en pagina's komen duidelijker omhoog. Eerst bewoog alleen het onderste deel, en maar een paar pixels.
- **Wolken drijven echt over:** ze komen rechts binnen en gaan links weer weg, in ongeveer een minuut. Eerst schoven ze maar een klein stukje heen en weer, te traag om op te vallen.
- **De lucht volgt het dagdeel:** ook een regen- of wolkenlucht wordt ’s nachts donker, kleurt paars en oranje bij zonsondergang en zacht oranje bij zonsopkomst.
- **Je huis op Verwarming:** de kamers staan nu per verdieping in een doorsnede van het huis, met de zolder boven en de begane grond onder. Op het platte dak liggen de zonnepanelen; ze glinsteren als ze stroom geven en zijn donker als ze rusten. Tik op het dak om naar Stroom te gaan. Elke kamer heeft een raampje dat warm oplicht als de kamer verwarmt.

## 1.18.1

Ontwerp 18 nu zoals bedoeld.

- **Getallen tellen echt op** in ruim een seconde: van 0 bij openen, en van het oude naar het nieuwe getal bij een verandering. Op Overzicht (stroomkosten, batterij) en op de Inzicht-tegels.
- **Bronnen ademen duidelijk:** een gloed die aanzwelt en een ring die naar buiten golft rond elke actieve bron.
- **Prijsgrafiek in kleur:** elk uur kleurt van koel blauw (goedkoopste uur van de dag) via geel naar oranje en roze (duurste), met een glans. Het stipje op nu is groter.
- **Wolken drijven zichtbaar** heen en weer in het weerblok.
- **Zonwering als echte Duette:** crèmekleurige plissé-stof in een houten raam met een glazen lucht, groter op de tegels.
- **Overgangen:** pagina's en tabbladen schuiven zacht in beeld, ook in de Home Assistant-app op oudere iOS-versies.

## 1.18.0

Ontwerp 18: eye candy.

- **Getallen rollen in beeld:** de stroomkosten, het batterijpercentage en de getallen op de Inzicht-tegels.
- **Energiestromen:** de vertrouwde vierhoek is weer de standaardweergave, met deeltjes die sneller gaan bij meer vermogen en een gloed rond actieve bronnen. De andere twee weergaven kun je nog kiezen.
- **Batterij als vloeistof** op Batterij vandaag: het niveau golft, en bij laden stijgen er belletjes op.
- **Kloppend stipje op nu** in de prijsgrafiek van Vandaag.
- **Record met confetti** bovenaan Overzicht, de dag na een record: voor het eerst dit jaar 100% zelfvoorzienend, de meeste zon van het afgelopen jaar, of de goedkoopste dag van het afgelopen jaar. Met ✕ wegklikken.
- **De lucht kleurt mee** met ochtend en avond, en de wolken drijven langzaam.
- **Lampen gloeien** sterker naarmate ze feller staan.
- **Zonwering schuift zichtbaar** naar de nieuwe stand.
- **Verwarming als plattegrond:** de kamers per verdieping (bovenste verdieping bovenaan), met korte namen ("Slaapkamer Lotte" wordt "Lotte"). Kamers die opwarmen, krijgen een zachte warmtegolf.
- **Laden met glans** in plaats van een lege kaart.
- **Vloeiende overgang** bij het openen en sluiten van pagina's.
- Animaties pauzeren als de app in de achtergrond staat, en staan uit bij de iPhone-instelling Verminder beweging.

## 1.17.0

Ontwerp 17: Stroom opgeruimd, nieuwe tab Inzicht.

- **Stroom → Overzicht in een logische volgorde:** stroomkosten vandaag, Energiestromen, Dag/Week/Maand/Jaar en Batterij vandaag. De grafiek staat nu in dezelfde kaart als het periode-overzicht, direct eronder.
- **Nieuwe tab Inzicht** in het menu (Stroom · Huis · Inzicht · Instellingen), met:
  - **Deze week:** stroomkosten (tegen vorige week tot hetzelfde moment), batterij, zon, warmte en de duurste dag;
  - **Stroom:** de tegels Batterij leverde op en Sluipverbruik, met dezelfde detailpagina's als voorheen;
  - **Warmte:** het stookjaar tot nu, vergeleken met vorig jaar bij hetzelfde weer (tik voor het jaaroverzicht), en wat het nieuwe SVP-tarief je per jaar extra kost. Die tegel verschijnt zodra er bij Instellingen een tarief met een latere ingangsdatum staat;
  - **Rekenhulpen:** Airco-check, Extra batterij en Contract vergelijken, direct te openen.

## 1.16.2

- **Wat de batterij opleverde: een negatief bedrag werd zonder minteken getoond.** Bovenaan stond € 10 terwijl het − € 10 was. Negatieve bedragen hebben nu een minteken en een uitleg.
- **Meetfouten tellen niet meer mee.** Op een paar dagen begin november mat de app veel meer laden dan de batterij kan bevatten (tot 14 kWh op één dag). De opbrengst wordt nu per dag berekend, en meer dan 20% verlies op één dag telt als meetfout. Dit geldt ook voor de batterijcijfers op Vandaag en in de periodeoverzichten.
- **Bedrag bij elke staaf** in de grafiek per maand, en een nullijn.
- Het tempo per jaar rekent vanaf de eerste dag met gegevens, niet vanaf het begin van die maand.

## 1.16.1

- **Grafiek sluipverbruik duidelijker.** De kaart op Overzicht toont nu staafjes in plaats van een lijn. Elk staafje is één nacht. De x-as heeft een datum bij elke maandag en eindigt bij ‘vannacht’. Boven de grafiek staat in één zin wat je ziet, en eronder een legenda met de lijn voor ‘normaal’. Op de pagina Sluipverbruik staan de datums nu ook per week.

## 1.16.0

Ontwerp 16: dingen die elke week iets nieuws laten zien.

- **Wat de batterij opleverde.** Een nieuwe kaart op Stroom → Overzicht: de opbrengst sinds de eerste gegevens, met een balk naar de aanschafprijs en de terugverdientijd op het tempo van de laatste 12 maanden. Daaronder deze maand, de afgelopen 12 maanden en het aantal cycli. Tik voor de opbrengst per maand en hoe het bedrag is opgebouwd.
- **Sluipverbruik.** Een nieuwe kaart op Overzicht: het laagste huisverbruik per nacht (00:00–05:00), wat dat per jaar kost en de trend over 30 nachten. Alleen nachten die de app zelf per kwartier mat tellen mee (uurgemiddelden uit Home Assistant alleen als er nog te weinig eigen nachten zijn). Ligt het duidelijk hoger of lager dan normaal, dan zie je sinds wanneer. Tik voor alle nachten, de kosten en een tip om te zoeken wat het is.
- **Weekbericht.** Op zondag om 19:00 een pushmelding met je stroomkosten, het verschil met vorige week, de batterij, de zon, de warmte, de duurste dag en het sluipverbruik.
- **Melding ‘Sluipverbruik hoger’.** Komt als je basisverbruik een week lang 25 W of meer boven normaal ligt. Beide meldingen staan bij Instellingen → Algemeen → Meldingen.
- **Rekenhulpen.** Onderaan Overzicht, met:
  - de **Airco-check** (verhuisd van de Warmte-pagina);
  - **Extra batterij** (nieuw): wat een tweede, even grote batterij het afgelopen jaar had opgeleverd, met de regels van nu en die van 2027, plus de terugverdientijd;
  - **Contract vergelijken**: dezelfde som als ‘Na 1 januari 2027’ op Morgen.

## 1.15.1

- **Database groeit niet meer hard.** Metingen per minuut bewaart de app nu 90 dagen. Daarna vat hij ze elke nacht om 03:40 samen per kwartier: 96 regels per dag in plaats van 1.440.
  - Kosten, historie, grafieken per kwartier, batterijcijfers en het verbruiksprofiel blijven precies zo werken.
  - De eerste keer dat er iets samengevat wordt, maakt de app het bestand ook echt kleiner (eenmalig).

## 1.15.0

- **HomeWizard P1-meter.** De app haalt elk uur de afname en teruglevering van je P1-meter op uit Home Assistant. Dat zijn de kWh van je slimme meter, dezelfde waarop Vattenfall factureert.
  - In de historie, de kosten en de verwachting gaan die voor op de stroomtangen van Enphase. Zon en batterij blijven van Enphase; het huisverbruik wordt daarmee opnieuw uitgerekend.
  - Het lopende uur en het live beeld komen nog van Enphase: de P1-meter levert in Home Assistant pas na het hele uur een uurtotaal.
  - De sensoren worden vanzelf gevonden via het apparatenregister van Home Assistant (HomeWizard). Vind je de status onder Instellingen → Systeem.
- **Licht: losse lampen.** Tik op de naam van een ruimte of zone, dan klapt de kaart open met de lampen erin, elk met een eigen schakelaar.
- **Zonwering: scène beter herkend.** Passen twee scènes binnen de marge (zoals Overdag 1 en 2), dan wint de laatst gekozen scène, en anders de scène met de kleinste afwijking. Een scène die je in de app kiest, wordt onthouden.
- **Enphase-logboek korter.** In ‘Eerder vastgelegd’ staan nu alleen wat nog komt, wat vandaag geldt en de twee regels daarvoor. De rest zit achter ‘Ouder’.

## 1.14.0

- **Gemiste energie aangevuld.** Lag de app of heel Home Assistant een tijd stil (bijvoorbeeld bij een lange herstart), dan miste de app die kWh. De Enphase-tellers lopen gewoon door, en Home Assistant zet de energie van zo’n stilstand in het eerste uur daarna.
  - De app vergelijkt nu per dag zijn afname, teruglevering en opwek met Home Assistant.
  - Is er meer dan 0,2 kWh verschil én waren er uren zonder (volledige) meting, dan telt hij het verschil alsnog mee, verdeeld over die uren.
  - Dagen zonder gaten blijven ongemoeid.
- **Nieuwe instelling (Instellingen → Stroom → Stroomkosten): ‘Vaste kosten meetellen’.** Telt de vaste leveringskosten, netbeheer en de vermindering energiebelasting per dag mee in alle bedragen (Overzicht, Historie, Vandaag en Morgen), zodat ze gelijk lopen met Mijn Vattenfall. Standaard uit.

## 1.13.1

- Instellingen → Algemeen, SVP-tarieven: de velden staan nu netjes op één lijn. Datum, prijs per GJ en vastrecht zijn even hoog en blijven binnen hun kolom; op de iPhone schoof het datumveld eerst over het volgende veld heen.

## 1.13.0

- Nieuw: Airco-check op Verwarming → Warmte (ontwerp 15). Wat kosten twee airco’s (woonkamer en slaapkamer) aan koelen, en wat leveren ze op als je er in voor- en najaar mee stookt?
  - **Koelen:** elk uur van de laatste hele zomer, met de buitentemperatuur uit het archief en je eigen stroom per uur. Per uur eerst je zonne-overschot (gewaardeerd tegen de terugleververgoeding vanaf 2027), dan de batterij, dan het net tegen de prijs van dat uur.
  - **Verwarmen:** je warmte per uur van SVP, zonder warm kraanwater, naar rato van de kamers. Alleen uren met 2 °C of meer buiten tellen mee, met een rendement dat zakt als het kouder is. Gerekend tegen het warmtetarief van 2027.
  - **Samen:** het saldo per jaar en de terugverdientijd met jouw offerte.
  - Onder ‘Aanpassen’: aan/uit en het aandeel van de warmte per kamer, offerte, koelen vanaf, slaapkamer ’s avonds, verwarmen vanaf, SEER, SCOP, warmteprijs en vermogen.
  - Het is een rekenhulp, geen offerte. Het koelen is een schatting op basis van de buitentemperatuur.

## 1.12.6

- Morgen, tegel ‘Je schema’: duidelijkere tekst. De tegel vergelijkt het advies met het laatste schema in je logboek.
  - Is het advies hetzelfde als je schema, dan staat er ‘Zo laten’.
  - Scheelt het minder dan 5 cent (ook als het advies een fractie duurder uitkomt), dan staat er ‘≈ gelijk’ en ‘… is even goed: zo laten’. Eerst stond hier een verwarrend ‘− € 0,01 t.o.v. je schema’.
  - Is het advies echt goedkoper, dan staat er het bedrag met ‘goedkoper dan je schema …’.
- Het menu ‘Klimaat’ heet nu ‘Verwarming’.

## 1.12.5

- Weerblok, zonneboog: als de zon onder is, wordt de boog een maanboog (ontwerp 14, B).
  - De boog loopt van zonsondergang (links) tot zonsopkomst (rechts). Een halve oranje zon op de horizon markeert beide.
  - De maan loopt over de boog mee met de nacht, in de echte schijngestalte van vandaag. Erachter twinkelen sterren.
  - ’s Avonds staat eronder ‘zon op morgen om …’, na middernacht ‘zon op over …’.
  - Met ‘Minder beweging’ aan twinkelen de sterren niet.

## 1.12.4

- Licht: staat een groep uit, dan staat het schuifje voor de helderheid nu helemaal links in plaats van rechts.
- Systeem, Batterij: de melding ‘instelling uit de Enphase-app wordt nog doorgezet (prop.not.done)’ kwam elke avond terug. Dat is gewoon: de gateway zet dan een instelling door naar de batterij, bijvoorbeeld als het laadschema op een vast tijdstip omspringt.
  - Bij de batterij staat nu rustig ‘verwerkt een instelling uit de Enphase-app’, zonder ‘Let op’ en zonder melding.
  - Blijft het langer dan 2 uur hangen, dan komt er wel een melding: ‘een instelling uit de Enphase-app komt al … uur niet aan bij de batterij’.

## 1.12.3

- Instellingen → Stroom, Enphase-instellingen: duidelijkere teksten.
  - Bovenaan staat nu ‘Vandaag wordt gerekend met’ in plaats van ‘Nu ingesteld in de Enphase-app’. Als je voor morgen al iets anders hebt vastgelegd, klopte die tekst niet.
  - ‘De gateway meldt ook’ is ‘De gateway meldt’ geworden.
  - In de lijst staat ‘vanaf’ in plaats van ‘sinds’.
  - ‘Geldt vandaag’ staat nu bij de regel die echt vandaag geldt, niet bij de nieuwste. Een regel voor een latere dag krijgt ‘gaat nog in’.

## 1.12.2

- Vandaag toonde een ander laadmoment dan je had ingesteld. Het advies werd na middernacht nog opnieuw berekend met de nieuwste weersverwachting, en die nieuwe versie verscheen op Vandaag, ook al had je het advies van de avond ervoor al in de Enphase-app gezet.
  - Vandaag toont nu het laadschema uit je logboek (Instellingen → Stroom): wat er echt in de Enphase-app staat. Daarop rekent ook de rest van de dag.
  - Heb je een advies overgenomen, dan wordt het vastgezet. Een latere herberekening verandert het niet meer, en ‘Klopte het gisteren?’ rekent met het advies dat je overnam.
- Staat de batterij al op reserve, dan staat er nu ‘op reserve’ in plaats van ‘leeg rond …’.

## 1.12.1

- ‘Zo gaat de batterij’ klopte niet altijd. Als de zon bijna genoeg leverde en de batterij alleen het kleine tekort aanvulde, stond er ‘staat stil: het huis neemt van het net’, terwijl er niets van het net kwam. Daarna ‘levert’ de batterij ineens weer, wat niet kan.
  - Nu telt elk uur waarin de batterij iets aanvult, ook als het weinig is. Zo’n uur heet ‘de zon en de batterij dekken samen het huis’.
  - Nieuw is ook ‘vol; de zon dekt het huis, de rest gaat terug’, voor uren waarin de batterij vol is en de zon meer levert dan het huis nodig heeft.
  - ‘De zon dekt het huis en laadt de batterij’ staat er alleen nog als de batterij echt bijlaadt.
  - Voor gemeten uren (Vandaag) geldt hetzelfde: komt er (bijna) niets van het net en levert de batterij iets, dan staat er ‘levert’.

## 1.12.0

- Stroom → Overzicht: de energiestromen hebben nu drie weergaven. Je wisselt met de kleine schakelaar rechtsboven in de kaart.
  - Gloed: de vertrouwde indeling. De stromen zijn gloeiende buizen die van de kleur van de bron overlopen in de kleur van het doel. Dikte en snelheid volgen het vermogen. Rond de batterij staat een ring met de laadtoestand.
  - Huis in het midden: het huis staat groot onderaan, met zon, batterij en net erboven. De stromen zijn gebogen banen met kometen. De lucht kleurt mee: warm bij zon, ’s avonds en ’s nachts met twinkelende sterren. Ook de stroom van de batterij naar het net (teruglevering) is te zien.
  - Rivier: links waar de stroom vandaan komt, rechts waar hij heen gaat. De breedte van elke stroom is het vermogen.
- De app onthoudt je keuze per apparaat, dus je iPhone en iPad kunnen elk een eigen weergave hebben. Wisselen gaat met een zachte overgang.
- Alle drie werken in het lichte en het donkere thema. Met ‘Minder beweging’ aan staan de stromen stil, maar ze blijven zichtbaar.

## 1.11.2

- Vandaag, ‘Zo gaat de batterij’: de app toonde ‘levert aan het huis’ terwijl de batterij al op reserve stond. Een batterij op reserve laat vaak nog een beetje stroom door (enkele tientallen watts), en dat telde al mee. Nu telt ‘levert’ pas als de batterij echt een deel van het huis dekt: minstens 0,15 kWh in een uur én minstens een kwart van het verbruik. Bij een batterij op reserve staat er ‘het huis neemt van het net’.

## 1.11.1

- Minder schrijven naar de SD-kaart.
  - De metingen per minuut gaan eerst naar het geheugen en worden eens per 10 minuten in één keer weggeschreven, in plaats van elke minuut. In de app zie je ze nog steeds meteen.
  - Bij het stoppen of herstarten van de app worden de laatste metingen eerst opgeslagen. Alleen bij plotseling stroomverlies kun je hooguit 10 minuten aan metingen kwijtraken. Voor die minuten vult de app de geschiedenis later aan uit Home Assistant.
  - De verwachting voor morgen wordt alleen opgeslagen als hij verandert, niet meer bij elke keer dat je de pagina opent.
  - Kleine instellingen, zoals wanneer de prijzen binnenkwamen, worden alleen opgeslagen als ze veranderen.

## 1.11.0

- Stroom heeft nu drie delen: Overzicht · Vandaag · Morgen. Voorspelling is opgesplitst, zodat elke pagina alleen laat zien wat bij die dag hoort. Overzicht is niet veranderd.
- Vandaag:
  - Een band met de batterij nu en wanneer hij leeg is.
  - De laadmomenten van vandaag, elk met ‘klaar’, ‘bezig’ of ‘nog te gaan’, en of de batterij toen echt laadde.
  - Wat je tot nu betaalde, wat er nog komt en de prijs van nu.
  - Daaronder ‘Uur voor uur’ van vandaag, ‘Zo gaat de batterij de rest van vandaag’ (met een streep bij nu) en ‘Klopte het gisteren?’.
- Morgen:
  - Het advies voor morgen met de datum.
  - ‘Uur voor uur’ en ‘Zo gaat de batterij’ voor morgen, ‘Waar de voorspelling op rust’ en ‘Verder vooruit kijken’.
  - Vóór 13:00 zie je ‘Nog even wachten’, met het verwachte verbruik, de zon en de batterij om middernacht. De batterij volgt dan je huidige schema.
- De schakelaar Vandaag/Morgen in ‘Uur voor uur’ is weg. De nummers bij de laadmomenten in de grafiek zijn dezelfde als in de band.
- Een laadmoment overdag uit het advies van vandaag rekent de app nu ook mee als er al een nieuw advies voor morgen is.

## 1.10.0

- Voorspelling van je verbruik: de app gebruikt nu alle dagen met een volledige meting, niet alleen de laatste 4 weken. Dagen die meer op de dag van de voorspelling lijken, tellen zwaarder mee.
  - Dezelfde weekdag telt × 3, voor het ritme van werken, thuiswerken en school.
  - De laatste 4 weken tellen × 2, dezelfde weken van vorig jaar (± 3 weken) tellen × 1, en de rest van het seizoen telt licht mee.
  - Dagen die eruit springen, zoals een vakantie of een gat in de meting, tellen niet mee.
- Advies: de app rekent nu met meer dan één laadmoment per dag. Een extra moment overdag komt alleen in het advies als het genoeg oplevert, na aftrek van:
  - laad- en ontlaadverlies;
  - slijtage van de batterij (aanschafprijs gedeeld door capaciteit × cycli; standaard € 5.000 en 6.000 cycli, dat is € 0,17 per kWh).

  Het moet minstens € 0,25 per dag opleveren. De app bekijkt de nacht en de dag samen, dus soms is minder laden in de nacht en meer op de middag het goedkoopst.
- Het advies heet nu ‘Advies voor’ met de datum erbij. Elk laadmoment staat op een eigen regel met tijd, gemiddelde prijs en percentage.
- Instellingen → Stroom: nieuwe kaart ‘Laden van het net: wanneer loont het?’, met de aanschafprijs, de levensduur in cycli en het minimale voordeel per extra moment.
- Uur voor uur: de grafiek is hoger en elke rij heeft een as met eenheid.
  - Een doorgetrokken lijn is gemeten, een stippellijn is verwacht. Bij vandaag zie je voor de uren die al voorbij zijn allebei, en eronder hoe ver het verbruik en de zon er tot nu toe naast zaten.
  - De laadmomenten zijn genummerd.
- Waar de voorspelling op rust: het grafiekje toont nu ook de verwachte zon, met assen. Daaronder staat op welke dagen de verwachting rust en hoe zwaar die meetellen.
- Klopte het gisteren?: dit is nu een eigen kaart.
  - Bovenaan wat je laadschema opleverde tegenover niet laden.
  - Daaronder verbruik en zon (verwacht tegenover echt, met balkjes) en een tijdlijn voor ‘batterij leeg om’.
  - Onderaan hoe goed het de laatste 7 dagen klopte.
- ‘Beste moment voor apparaten’ is weg.

## 1.9.2

- Warmte, grafiek ‘Warmte en buitentemperatuur’ bij Dag: voor vandaag telden ook de uren mee die nog moesten komen. SVP geeft die uren als 0 door en de temperatuur kwam uit de verwachting, waardoor er een hele dag aan stippen stond. Nu tellen alleen de uren die al voorbij zijn en waarvoor SVP al een meting heeft. Ook de staafgrafiek van vandaag laat de komende uren leeg.
- De as van die grafiek gaat nu in stappen van minstens 0,001 GJ, zodat er niet twee keer ‘0,001’ op staat.

## 1.9.1

- Weer: bij de dag die openstaat viel de markering van ‘Nu’ in de strook per uur over de rand, met een witte lijn eromheen. Dat is opgelost.
- iPad liggend: in een detailpaneel blijven de titel en het kruisje bovenaan staan als je in het paneel scrolt. Bij het weer op Klimaat verdwenen ze uit beeld, waardoor je het paneel niet meer kon sluiten.

## 1.9.0

- Klimaat: nieuw onderste deel van het weerblok.
  - Bovenaan een zonneboog met waar de zon nu staat, en ernaast vandaag (min–max), de wind en de regen vandaag.
  - Daaronder de komende 12 uur, met temperatuur en een staafje regen per uur.
  - Er staan geen glazen vakken meer, zodat de bewegende lucht zichtbaar blijft. Een zachte waas houdt de tekst leesbaar, ook bij een heldere lucht.
- Onder de temperatuur staat nu een korte zin over regen, zoals ‘Regen · tot ongeveer 21:00’ of ‘Bewolkt · regen vanaf 19:40’. Die komt van de neerslagradar van Buienradar, voor de komende 2 uur. Lukt dat niet, dan gebruikt de app de neerslag per kwartier van Open-Meteo.
- Weer: de verwachting komt nu van Open-Meteo in plaats van de weer-entiteit.
  - Je krijgt 7 dagen in plaats van 5, per uur, met wind, windstoten, zonuren, ‘voelt als’, kans op neerslag en UV.
  - De wind van de komende dagen klopt nu. Buienradar gaf daar geen snelheid door, waardoor de app 0 Bft toonde.
  - De temperatuur en wind van nu blijven van je weer-entiteit in Home Assistant.
- Weer: de pagina ‘Komende 7 dagen’ is vernieuwd.
  - Bovenaan staat ‘Deze week’: per dag de minimum- en maximumtemperatuur en de neerslag, met een as links (°C) en rechts (mm).
  - Daaronder volgt per dag een grote kaart. Tik op een kaart om hem open te klappen. Je ziet dan een zin over de dag, zes vakken, een grafiek per uur en een strook per uur. Vandaag staat open.
- De app haalt de verwachting rustig op: eens per half uur, en de radar eens per 5 minuten, alleen als iemand het weer bekijkt.

## 1.8.3

- Overzicht: het laadblok in de grafiek van de batterij toont nu wanneer de batterij vandaag echt van het net laadde (gemeten), niet meer het ingestelde schema. Laadde hij niet, dan staat er geen blok. De melding ‘niet vol geworden’ verschijnt alleen nog als er ook echt geladen is.
- Warmte: ‘Warmte en buitentemperatuur’ volgt nu de keuze Dag, Maand of Jaar erboven: per uur van die dag, per dag van die maand, of per dag van het stookjaar.
- Warmte: ‘Per jaar’ voegt perioden van hetzelfde meetjaar samen. Een tussentijdse meterstand (zoals in november 2023) gaf twee kolommen; nu is dat één kolom 23/24 met de waarden opgeteld.

## 1.8.2

- De add-on ondersteunt niet langer `armv7` (32-bit). Home Assistant stopt daarmee en gaf er een waarschuwing over in de log. Een Raspberry Pi 4 met Home Assistant OS draait op `aarch64` (64-bit) en blijft gewoon werken.

## 1.8.1

- Zonwering: in de kaart ‘Verbinding’ bij een gordijn staat nu ook de knop ‘Home Assistant herstarten’, voor als opnieuw verbinden niet helpt. Tik twee keer om te bevestigen. Deze stap doet de app nooit vanzelf.

## 1.8.0

- Zonwering: een gordijn dat over Bluetooth vastzit, laat de app nu zelf opnieuw verbinden.
  - Komt een rail na 3 pogingen niet op zijn plek, of staat een gordijn na een scène uit de app niet goed, dan laat de app Bluetooth het gordijn vergeten, herlaadt de integratie PowerView (BLE) en probeert het na een minuut nog één keer.
  - Gaat het binnen twee uur opnieuw mis, dan zet de app ook Bluetooth van de Pi even uit en aan.
  - Hoogstens één keer per kwartier per gordijn. Lukt het daarna nog niet, dan krijg je een melding in Home Assistant.
  - Op de pagina van een gordijn staat een kaart ‘Verbinding’ met de knop ‘Opnieuw verbinden’ (doet alle stappen, ook Bluetooth uit en aan) en wanneer het voor het laatst gebeurde.
  - Het Bluetooth-adres zoekt de app zelf op in Home Assistant.
- De add-on heeft daarvoor toegang tot Bluetooth van het systeem nodig (`host_dbus: true`). Home Assistant toont daardoor een iets lagere beveiligingsscore.

## 1.7.3

- Warmte: kijk je terug naar een andere dag, dan staat in de band de datum in plaats van ‘Vandaag’.
- Warmte: de tegel ‘Kost totaal’ toont het totaal, met daaronder de opbouw: warmte plus vastrecht.

## 1.7.2

- Warmte:
  - Tik je op een staaf, dan was de tekst in het vlak eronder onleesbaar (dezelfde kleur als de achtergrond). Opgelost, in licht en donker.
  - GJ staat overal met drie cijfers achter de komma, ook op de assen van de grafieken en bij de jaren.
  - ‘Per jaar’ toont ook het lopende jaar tot nu, gestreept.

## 1.7.1

- Warmte:
  - Tarieven per periode: SVP past de prijs per GJ en het vastrecht elk jaar per 1 januari aan. Bij Instellingen → Algemeen → Stadsverwarming voeg je een tarief toe vanaf de dag dat het geldt (bijvoorbeeld 1 januari 2027). Elke dag rekent met het tarief dat die dag gold.
  - Het vastrecht is een prijs per dag (standaard € 1,7792, de tariefkaart van SVP 2026). Instellingen van 1.7.0 worden vanzelf omgezet.
  - ‘Jaar’ loopt nu van 1 maart tot 1 maart, zoals SVP afrekent. De kosten tot nu tellen het vastrecht per dag mee.
  - De vergelijking met vorig jaar in een lopende maand gaat over dezelfde dagen.
  - ‘Warmte en buitentemperatuur’ verschijnt meestal binnen een paar uur na het koppelen (de tekst zei ten onrechte ‘na een week of twee’).
- Grafieken: alle grafieken hebben nu een y-as met eenheid. Grafieken met twee soorten gegevens hebben een as links en rechts (warmte in GJ links, buitentemperatuur in °C rechts). In ‘Uur voor uur’ heeft elke rij zijn eigen as: prijs (€/kWh, vanaf 0), verbruik en zon (kWh) en batterij (%).

## 1.7.0

- Nieuw: **Warmte** van Stadsverwarming Purmerend, als onderdeel van Huis → Klimaat.
  - Op Klimaat een blok met de warmte van vandaag, wat het kost en hoe het zich verhoudt tot gisteren.
  - Tik erop voor de pagina Warmte: per uur, per dag in een maand en per maand in een jaar, met de buitentemperatuur erbij; hoeveel elke graad kouder je kost; en per jaar van meterstand tot meterstand, met de kosten tot nu.
  - Koppelen bij Instellingen → Algemeen → Stadsverwarming (SVP): gebruikersnaam, wachtwoord, prijs per GJ en vaste kosten (standaard de tariefkaart van SVP 2026).
  - Zuinig voor SVP: één sessie, elk uur één verzoek voor vandaag, de historie één keer rustig (één dag per 15 seconden, hoogstens 40 per uur), dagen die binnen zijn nooit opnieuw, bij fouten steeds langer wachten en bij een fout wachtwoord stoppen.

## 1.6.1

- Voorspelling: ‘Waar de voorspelling op rust’ zei na een herstart van de app dat de prijzen voor morgen nog niet bekend waren, terwijl ze er wel waren. Het tijdstip waarop de prijzen binnenkwamen wordt nu bewaard; is het niet bekend, dan staat er ‘bekend’ zonder tijd.

## 1.6.0

- Nieuw: **Stroom → Voorspelling**, in plaats van Prijzen en Inzicht. Stroom heeft nu twee onderdelen: Overzicht · Voorspelling.
  - Bovenaan het advies voor vannacht, met een zin uitleg, wat de dag naar verwachting kost en wat het scheelt. Zijn de prijzen van morgen nog niet bekend, dan zie je de rest van vandaag.
  - ‘Uur voor uur’ voor vandaag en morgen: prijs, verwacht verbruik en zon, en de lading van de batterij onder elkaar. Tik op een uur voor de details.
  - ‘Zo gaat de batterij’: wanneer hij laadt, levert en op reserve staat.
  - ‘Waar de voorspelling op rust’: je verbruik van de laatste 4 keer dezelfde weekdag, de zon en de prijzen.
  - ‘Klopte het gisteren?’: wat de app verwachtte naast wat er echt gebeurde (vanaf de tweede dag).
  - Beste moment voor apparaten, en onderaan ‘Verder vooruit kijken’: vast laadschema, 2027 en de AI-modus.

## 1.5.8

- Historie: uren zonder eigen metingen worden beter gereconstrueerd als Home Assistant geen batterijgegevens heeft (zoals bij jou). De verbruiksteller van Enphase in Home Assistant telt dan zonder batterij en wordt niet meer gebruikt. In plaats daarvan:
  - het huisverbruik komt uit je eigen gemeten verbruik op dezelfde weekdag en hetzelfde uur;
  - komt er duidelijk meer van het net dan het huis gebruikt (zeker binnen het laadvenster uit je Enphase-logboek), dan ging dat de batterij in;
  - staat het net rond nul terwijl het huis stroom nodig heeft, dan leverde de batterij;
  - de laadtoestand wordt doorgerekend en vastgezet op de eigen meting na het gat en op het moment dat het nachtladen stopte (batterij vol).
- De historie uit Home Assistant wordt nog één keer opnieuw opgehaald, met deze reconstructie.

## 1.5.7

- Nieuwe diagnosepagina voor de historie: `diagnose.html` (achter het adres van de app). Per uur zie je wat de app zelf mat, wat Home Assistant gaf en wat de app toont, plus de stukken zonder eigen metingen. Met een knop om alles te kopiëren.

## 1.5.6

- Historie: in uren zonder eigen metingen zet de app het laden van de batterij recht met de laadtoestand die hij zelf vlak ervoor en erna mat. Home Assistant heeft bij jouw installatie geen batterijtellers en telt het nachtladen anders als huisverbruik.
- De laadtoestand in Home Assistant wordt ruimer gezocht (ook sensoren van Encharge en IQ Battery).
- De historie uit Home Assistant wordt nog één keer opnieuw opgehaald, met deze verbetering.
- Batterij-status ‘prop.not.done’ (een instelling uit de Enphase-app wordt nog doorgezet) is nu ‘let op’ (gele stip) in plaats van een storing.

## 1.5.5

- Historie klopt beter:
  - Eigen metingen gaan voor. Mist de app een stukje van een uur (herstart, haperende gateway), dan wordt dat uur aangevuld uit de eigen metingen in plaats van helemaal vervangen door het uurtotaal uit Home Assistant.
  - Onmogelijke uurwaarden uit Home Assistant (zoals 423 kWh opgewekt in één uur, als een levensduurteller even wegvalt) worden overgeslagen.
  - Zien de batterijtellers in Home Assistant het laden niet, maar stijgt de laadtoestand wel, dan rekent de app het laden uit de laadtoestand. Nachtladen verschijnt dan als ‘net → batterij’ in plaats van ‘net → huis’.
  - De historie uit Home Assistant wordt na de update één keer helemaal opnieuw opgehaald, met deze regels.
- Energie per kwartier: de kleur van ‘Batterij’ in de legenda klopt weer (groen).

## 1.5.4

- De stip voor een systeemmelding staat nu bij Instellingen (waar Systeem sinds 1.5.0 staat), niet meer bij Stroom. Geel = let op, roze = storing.

## 1.5.3

- Zonwering: ‘Middelste rail’ en ‘Product’ heten nu ‘Bovenste rail’ en ‘Onderste rail’.
- Weer: kies zelf de weerbron (Instellingen → Algemeen → Woning → Weerbron). Staat Buienradar in Home Assistant, dan kiest de app die automatisch; die gebruikt metingen van het dichtstbijzijnde KNMI-weerstation. Eerder pakte de app de eerste weerbron op alfabet, meestal ‘Forecast Thuis’ van het Noorse Met.no.

## 1.5.2

- Inzicht: ‘Hoe goed is het advies?’ heet nu ‘Wat had het nachtadvies opgeleverd?’, met een duidelijkere uitleg en het aantal nagerekende dagen.
- Na 1 januari 2027: het vaste tarief vul je zelf in (Instellingen → Stroom → Vergelijken met een vast contract, of op de pagina zelf). Er staat geen aangenomen tarief meer; zonder tarief zie je alleen dynamisch.
- Na 1 januari 2027: de periode toont de eerste en laatste dag met metingen, plus het aantal dagen.

## 1.5.1

- De kop verspringt niet meer: hij is op elk scherm even hoog, ook bij Licht met de knop ‘Alles uit’.

## 1.5.0

Ontwerp 7: een rustigere indeling.

- Onderin nog drie knoppen: Stroom, Huis en Instellingen. Elk heeft drie onderdelen bovenin, en de app onthoudt per knop waar je het laatst was.
- Stroom: Overzicht, Prijzen en Inzicht.
- Huis: Klimaat, Zonwering en Licht. Het grote weerblok staat bij Klimaat; Zonwering en Licht hebben een smalle weerregel (zon onder en wind, of hoe lang het nog licht is). Tik erop voor 7 dagen.
- Instellingen: Algemeen (weergave, taal, woning, meldingen), Stroom (Enphase-instellingen en de panelen voor het advies) en Systeem (panelen, batterij, gateway; stond eerst bij Stroom).
- iPad: de zijbalk heeft drie groepen met elk drie onderdelen.

## 1.4.0

Ontwerp 6.

- Stroom heeft vier onderdelen: Overzicht, Prijzen, Inzicht en Systeem. Op Inzicht staan Hoe goed is het advies, Vast laadschema, AI-modus en Na 1 januari 2027.
- Eén betekenis per kleur: zon geel, batterij groen, stroomnet en kosten roze, goedkope uren blauwgroen, oranje alleen als accent.
- Bedragen overal hetzelfde: € 8,88, € 0,345, − € 0,26 (ook in de meldingen).
- Grote getallen in een tweede lettertype (Bricolage Grotesque), met cijfers van vaste breedte.
- De band kleurt mee met de zon: zonsopkomst, overdag, zonsondergang en nacht (met sterren). Nieuw thema ‘Met de zon’: licht van zonsopkomst tot zonsondergang, daarna donker.
- Energiestroom: afbeeldingen in de bollen (zonnepanelen, batterij met de echte lading, hoogspanningsmast, huis).
- Weerblok: vloeibaar glas, een mooiere lucht met de polder onderaan; regen, sneeuw en sterren bewegen (niet als ‘Minder beweging’ aan staat).

## 1.3.0

Ontwerp 5.

- Instellingen → Enphase-instellingen: leg vast wat er in de Enphase-app staat (Zelfverbruik of AI-optimalisatie, laden van het net, reserve) en vanaf welke dag. Het advies en alle vergelijkingen rekenen daarmee, ook als je een advies niet opvolgt. Eerder vastgelegde instellingen blijven in een lijst staan.
- De app leest de modus ook uit de gateway, als de firmware dat toestaat (alleen lezen). Wijkt die af van wat je vastlegde, dan zie je een waarschuwing.
- Prijzen & advies → Vast laadschema: het goedkoopste vaste schema van de afgelopen 4 weken, elke maandag opnieuw berekend. Scheelt het minder dan € 1 per maand, dan staat er ‘Je schema is goed’. Tik voor de vergelijking, de stappen in de Enphase-app en de knop ‘Ik heb het aangepast’.
- Prijzen & advies → Na 1 januari 2027: jouw verbruik en zon van dit jaar met de regels van 2027 (geen saldering), dynamisch tegenover een vast tarief. De bedragen van het vaste tarief vul je zelf in.
- Prijzen & advies → AI-modus van Enphase: voor de dagen waarop de AI-modus vastgelegd staat, wat je echt betaalde tegenover je eigen schema op dezelfde dag.

## 1.2.1

- Zonwering: het hulpscript `script.zonwering_gordijn` staat niet meer tussen de scènes.

## 1.2.0

Ontwerp 4.

- Zonwering betrouwbaarder: na een opdracht vanuit de app kijkt hij na 25 seconden of de rail op de goede stand staat, en probeert hij het zo nodig tot 3 keer opnieuw. Lukt het niet, dan komt er een melding in Home Assistant.
- Werkt samen met de nieuwe zonweringsscripts (versie 2, met `script.zonwering_gordijn`): de app herkent de scène weer aan de stand van de gordijnen.
- Prijzen & advies: tik op een uur in de prijsgrafiek voor het tarief van dat uur (vandaag en morgen); tik ernaast om te sluiten.
- Klimaat: kleine tegels, twee per regel, met verdieping, temperatuur, doel en luchtvochtigheid. Tik op een ruimte voor een pagina met de huidige temperatuur, luchtvochtigheid, ingestelde temperatuur en een schuif.
- Zonwering: Links en Rechts naast elkaar. Tik op een gordijn voor een pagina met een schuif per rail; tijdens het schuiven zie je naar welk percentage de rail gaat.
- Weerbericht: minimum- en maximumtemperatuur van vandaag in plaats van de luchtvochtigheid. Tik op het weer voor de verwachting van 7 dagen.
- iPad liggend: deze pagina's openen in een paneel rechts.

## 1.1.0

Minder is meer: Ontwerp 3.

- Menu: Stroom · Klimaat · Licht · Zonwering · Instellingen. De pagina Thuis is weg. De app opent op de pagina waar je het laatst was.
- Energie heet nu **Stroom**, zonder tandwiel. Drie tabs: Overzicht, Prijzen & advies en Systeem. Op de iPad staan ze als submenu onder Stroom in de zijbalk.
- Overzicht: geen melding meer over wanneer het tarief zakt en geen goedkoop/duur-label. Nieuw: de batterijgrafiek van vandaag, met het nachtlaadblok.
- Prijzen & advies (was Prijzen en Advies):
  - het advies voor vannacht staat bovenaan;
  - één prijsgrafiek voor vandaag en morgen, met de verwachte zon (gele lijn) en het laadblok van vannacht (groen), alles in de legenda;
  - daaronder Beste moment voor apparaten, Waarom dit advies en Hoe goed is het advies;
  - het blok met de stappen voor de Enphase-app is weg, net als de lijst met prijsblokken en de opbouw van de prijs.
- Het advies verschijnt zodra de prijzen van morgen binnen zijn en wordt om 00:00 nog eens doorgerekend met de nieuwste weersverwachting. Er komt geen pushmelding meer voor het advies.
- Systeem: alleen de status in het oranje blok; paneeltegels met opbrengst in 3 decimalen, zonder de teksten over het zwakste en beste paneel; de batterijgrafiek staat nu op Overzicht.
- Klimaat en Zonwering: het weer als lucht op de achtergrond van het blok, met het adres van de woning, zon op en zon onder, luchtvochtigheid en wind. Het adres stel je in bij Instellingen → Woning.
- Klimaat: de kleuren lopen nu van blauw bij 10° tot rood bij 25°.
- Zonwering: de app herkent aan de stand van de gordijnen welke scène actief is (binnen 3%), ook als iemand ze met de hand of de PowerView-app heeft verzet. Anders staat er "Eigen stand". Geen vinkje meer, alleen uitlichten.
- Kopjes van blokken zijn groter dan de tekst eronder.

## 1.0.0

- Nieuw ontwerp (Ontwerp 2) voor iPhone en iPad, met dezelfde onderdelen op elk scherm: titel boven de oranje band, glazen kaarten, één soort knoppen en schakelaars.
- Menu onderin: de actieve pagina licht oranje op en staat vetgedrukt. Thuis is alleen oranje als je erop staat.
- Energie heeft vier moderne tabs bovenaan die blijven staan bij scrollen: Overzicht, Prijzen, Advies en Systeem.
  - Overzicht (was Nu en Historie): stroomkosten van vandaag en het uurtarief, de energiestromen en daaronder de historie. Tik op een staaf in de grafiek voor de waarden van dat moment; tik ernaast en je ziet weer het geheel.
  - Advies is een eigen tab en verschijnt zodra de prijzen van morgen binnen zijn (de app kijkt vanaf 12:00 elke 5 minuten), met "prijzen bekend sinds".
  - Systeem (was Systeem en Status): 9 paneeltegels met status, opbrengst van vandaag, vermogen en temperatuur; de batterij met grafiek en statusgegevens; de gateway. Meters en "Over je panelen" zijn weg; de app-status staat nu bij Instellingen.
- Thuis: bovenaan Woonkamer, stroomkosten tot nu en batterij. Nieuw: "Nu slim om te doen" (zonwering bij veel zon, goedkoopste uren, batterij-advies), de Hue-groepen als snelle knoppen, zonwerings-scènes, en de ruimtes per verdieping in de kleur van hun temperatuur.
- Klimaat: weerbericht (temperatuur, weer, luchtvochtigheid, windkracht en -richting) en de ruimtes per verdieping uit Home Assistant, gekleurd van 10° blauw tot 30° rood.
- Licht: Hue-kamers en -zones (Keuken met Keukenraam, Eettafel, Woonkamer, Achtertuin) met een schakelaar en helderheid van laag tot hoog. Scènes per groep via ✦ in een onderblad.
- Zonwering: weerbericht in de band.

## 0.9.0

- De Enphase energie-app heet nu **Veerman Home**: één app voor het hele huis, met een nieuw icoon (glazen huis met de zon erachter).
- Nieuw menu: Energie · Klimaat · Thuis · Licht · Zonwering. Thuis staat in het midden en is het startscherm.
- Energie: de vijf bestaande schermen (Nu, Historie, Prijzen, Systeem, Status) staan ongewijzigd achter een schakelaar bovenin.
- Thuis: binnentemperatuur, stroomprijs en batterij, de zonwering met snelle scènes, de ruimtes, de lampen en de energie van dit moment.
- Klimaat: temperatuur, vochtigheid en doeltemperatuur per ruimte, met − en + (Tado X via Matter).
- Licht: Hue-scènes, alle lampen per ruimte aan en uit, helderheid, en "Alles uit".
- Zonwering: de zeven PowerView-scènes en per zonwering de middelste rail en het product, met een raampje dat de stand laat zien.
- iPad: liggend staat het menu als zijbalk links en staat de inhoud in kolommen; staand is de app iets breder.
- Instellingen open je met het tandwiel op Thuis of Energie (en op de iPad onderin de zijbalk).

## 0.8.0

- Adviseur voor het nachtladen: elke middag, zodra de prijzen van morgen bekend zijn, rekent de app uit wanneer en tot hoever je de batterij vannacht het beste van het net laadt. De app stuurt zelf niets aan; je stelt het in de Enphase-app in.
- Zonverwachting via Open-Meteo voor jouw dak (richting en hellingshoek), elke dag bijgesteld aan de werkelijke opbrengst.
- Verwacht verbruik per uur op basis van je eigen metingen.
- Adviesblok op Nu, een pagina met het hele advies en een stappenplan, en "Hoe goed is het advies?" (achteraf doorgerekend t.o.v. je vaste schema).
- Instellingen: je huidige laadschema en je dak. Melding om 15:00 als het advies afwijkt van je schema.

## 0.7.0

- Nieuwe pagina Systeem (was Batterij): opbrengst van vandaag per zonnepaneel, met een waarschuwing als een paneel duidelijk achterblijft, daaronder de batterij, en "Over je panelen" met totalen, records en temperatuur.
- "Gisteren" en de lijst met dagen op de batterijpagina zijn vervallen.
- Menu in de volgorde Historie, Systeem, Nu, Status, Prijzen.
- Nu: de prijsgrafiek per uur is vervallen.
- Historie: geen klikken meer op de grafiek en geen batterijgrafiek; nieuw: zelfvoorzienend en eigen gebruik van zon.
- Prijzen: beste moment voor apparaten (1, 2 of 3 uur), omlijnd in de grafiek.
- Meldingen via de Home Assistant-app: negatieve of zeer lage prijs, goedkoopste moment morgen, batterij niet vol, storing, token verloopt bijna. In te stellen bij Instellingen.

## 0.6.0

- Historie vernieuwd: dagoverzicht met een ring (welk deel van je verbruik uit zon, batterij en net kwam), een grafiek met boven de lijn wat binnenkwam en onder de lijn waar het naartoe ging, per kwartier op de dagweergave, en de laadtoestand van de batterij.
- Tik op een kolom voor de waarden van dat moment.

- Het ophalen van de historie uit Home Assistant startte niet: de toegangssleutel werd bij de start van de container gewist. Opgelost.
- Op Status staat nu altijd of de historie uit Home Assistant aan staat, en zo niet, waarom.
- Tijden in het logboek staan nu in Nederlandse tijd.
- Nieuw app-icoon: een glazen zon met een gloeiende bliksem.
- Historie: stroomkosten met twee cijfers achter de komma.

## 0.5.1

- Historie aanvullen uit Home Assistant: de app haalt uurtotalen op uit het Energie-dashboard (of de Enphase-integratie) voor de periode van vóór de app, inclusief de prijzen van die dagen. Te zien op Status onder App.
- Omvormers die 's nachts slapen geven geen storing meer. Een storing komt alleen nog als een omvormer overdag langer dan een uur niets meldt terwijl de rest wel werkt.

## 0.5.0

- Nieuw liquid-glass-ontwerp: doorschijnende glaskaarten, glanzend oranje kop en een zwevend glazen menu.
- Nieuw lettertype: Manrope.
- Instellingenpagina via het tandwiel naast "Live" op Nu.
- Weergave Licht, Donker of Automatisch (volgt je telefoon, ook bij zonsopgang en zonsondergang).
- Taal Nederlands of English; alle teksten in beide talen.

## 0.4.1

- Historie: het blokje met de opbrengst van de batterij is weg; de stroomkosten staan nu gecentreerd.

## 0.4.0

- Nieuw scherm Status: werkt alles nog? Per onderdeel de stand van zaken, met bovenaan een samenvatting en eventuele aandachtspunten.
  - Zonnepanelen en omvormers: per paneel het huidige vermogen, laatste melding, en of de omvormer communiceert.
  - Batterij: status, laadtoestand, temperatuur, communicatie, slaapstand.
  - Gateway: bereikbaarheid, wifi of ethernet en signaal, verbinding met de Enphase-cloud, opslag, firmware, en tot wanneer het token geldig is.
  - Meters: of de meters voor productie, verbruik en batterij actief zijn.
  - App: versie, prijzen binnen, database.
- Een rode stip bij Status in het menu als er iets aandacht nodig heeft, ook als je op een ander scherm bent.
- Menu met vijf knoppen: Prijzen, Historie, Nu (uitgelicht in het midden), Batterij, Status.
- Waarschuwing als het token binnen 30 dagen verloopt.

## 0.3.4

- iPhone-icoon: oranje zonnepaneel op een donkere achtergrond, zodat het oranje ook in de donkere stijl van het beginscherm zichtbaar blijft.

## 0.3.3

- iPhone-icoon: wit zonnepaneel op oranje, zodat het ook zichtbaar blijft als het beginscherm in de donkere stijl staat.

## 0.3.2

- Nieuw app-icoon: het zonnepaneel uit de zijbalk (solar-power-variant), zwart op oranje. Ook als PNG, zodat de iPhone het gebruikt bij "Zet op beginscherm".
- Icoon en logo in de App Store van Home Assistant.

## 0.3.1

- Het paneel Energie is ook te openen voor gebruikers die geen beheerder zijn (`panel_admin: false`).

## 0.3.0

- Energiestromen: groter diagram waarin zon, batterij, net en huis allemaal met elkaar verbonden zijn. De app berekent welke stroom van waar naar waar gaat (bijvoorbeeld zon naar batterij, of net naar batterij bij nachtladen).
- Geanimeerde stippen lopen van bron naar bestemming, twee keer per verversing. Lijndikte volgt het vermogen. Bij de systeeminstelling "minder beweging" staan de animaties uit.
- Bedragen en kWh overal met drie decimalen, ook op Nu en Prijzen.

## 0.2.1

- Scherm Nu: de melding zegt nu vanaf wanneer stroom weer voordelig is (eventueel morgen), of tot wanneer het voordelig blijft. Komt er eerst een duur blok, dan waarschuwt hij daarvoor.
- Historie en Batterij: kWh, bedragen en cycli met drie decimalen.

## 0.2.0

- Nieuw scherm Historie: kosten, verbruik, opwek, afname en teruglevering per dag, week, maand en jaar, met vergelijking met de vorige periode en een grafiek van waar je stroom vandaan kwam (zon, batterij of net).
- Nieuw scherm Batterij: laadcurve van vandaag, controle of het nachtladen gelukt is, geladen en ontladen, verlies, cycli en opbrengst per dag.
- Opbrengst van de batterij: waarde van de ontladen stroom min de inkoopwaarde van de stroom die daarvoor nodig was. Stroom die nog in de batterij zit telt niet als verlies.
- Scherm Nu toont vermogens in watt.
- Zwarte focusrand na een klik weggehaald; bij gebruik van het toetsenbord blijft hij zichtbaar.
- Nieuwe instelling: batterijcapaciteit (standaard 5,0 kWh).

## 0.1.1

- Installatie gerepareerd: de app wordt gebouwd op de nieuwe basis-image van Home Assistant.

## 0.1.0

- Eerste versie: scherm Nu (live energiestromen, prijs van dit moment, kosten vandaag) en scherm Prijzen (vandaag en morgen, blokken, opbouw van de prijs).
- Gateway lokaal uitlezen, opslag per minuut, EPEX-prijzen via EnergyZero, Vattenfall-tariefberekening.
- Historie en Batterij volgen in een volgende versie.
