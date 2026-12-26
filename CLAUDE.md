# Autoilijan kartta – ohjeet Claudelle

- Vastaa suomeksi, lyhyesti, tulos ensin. Pekka lukee puhelimelta eikä ole ohjelmoija.
- Tila nyt: **v1 Suomeen** (haara `claude/project-thread-0d1zgk`, pohjana koeversio). Määrittely: projektin v1-määrittely (Claude Doc). Koeajon (7.12.) perusteella ei natiivia varoitusmoottoria; ajoloki ja natiivi kameravertailu pysyvät kehitysversiossa (Valikko > Kehittäjä).
- Kiinteä data (kamerat, levähdysalueet) tulee suni-datasta (sopimus `suni.autokartta.kohteet/1`), varakopio sovelluksen mukana (`npm run places`). Reaaliaikainen data suoraan Digitrafficista (`src/live.js`); oma Worker myöhemmin (kameravaroituksen maakytkin ennen julkista jakelua).
- Tien nopeusrajoitus ja tienumero: ensin Digiroad (`public/digiroad/`, ruudut repossa, päivitys `npm run digiroad`; kokeilualue Kalajoki–Oulu–Rovaniemi ja Lapin reitit), muualla OSM: maxspeed haetaan ajon aikana Overpassista ympäriltä (`src/limits.js`, talvirajoitus 15.10.–15.4. arviona). Myöhemmin voi siirtyä suni-dataan. Puhelun aikana natiivi puhe ja piippaus ovat hiljaa (CallKit, KoePlugin).
- Jokainen tehtävä omaan `claude/<aihe>`-haaraan. PR, yhdistäminen ja TestFlight-julkaisu vain Pekan pyynnöstä.
- Aja `npm test` ennen pushia.
- Kerro raportissa, onko muutos verkko- (`src/`, `index.html`) vai natiivipuolta (`ios/`, Info.plist, lisäosat). Koeversiossa ei ole OTA-päivityksiä, joten kaikki muutokset vaativat uuden TestFlight-käännöksen.
- Salaisuuksia ei koskaan keskusteluun, koodiin eikä lokeihin. Älä koske Pekan muiden sovellusten repoihin ilman Pekan lupaa.
- TestFlight: käsiajo `ios.yml` (upload = true) tai push `claude/**`-haaraan commitilla, jonka viestissä on `[testflight]`. Pelkkä käännöstarkistus: `[ios-check]`. Muut pushit eivät aja macOS-käännöstä (yksityinen repo, minuutit 10x). Bundle-tunniste `fi.suni.autokartta.dev` ("Autokartta Dev").
