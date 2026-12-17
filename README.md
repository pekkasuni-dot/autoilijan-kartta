# Autoilijan kartta (Autokartta)

Mobiilikarttasovellus autoilijalle: kertoo äänellä edessä olevista nopeuskameroista, onnettomuuksista ja häiriöistä,
ruuhkista, tietöistä ja levähdysalueista, vain omaan ajosuuntaan. V1 Suomeen, iPhone (TestFlight), Android myöhemmin.

## Rakenne
| Osa | Tiedostot |
|---|---|
| Ajonäkymä, ajo, asetukset, käyttöönotto | `index.html`, `src/main.js`, `src/style.css`, `src/vendor/suni-ui/` (yhteinen UI-kitti 0.1.1) |
| Kartta | `src/map.js` (MapLibre + Protomaps-pohjakartta PMTilesinä, `VITE_PMTILES_URL`), `src/icons.js`, `public/fonts`, `public/sprites` |
| Kameravaroitus | `src/engine-pure.js` (sama logiikka natiivina: `ios/App/App/KoePlugin.swift`) |
| Muut varoitukset | `src/alerts-pure.js` (onnettomuus/häiriö 20 km + 2 km, ruuhka 10 km, tietyö 2 km, levähdysalue 10 km + 1 km) |
| Suomen data | `src/fi-pure.js` + `src/live.js` (Digitraffic v2 -tiedotteet ja LAM), `src/places*.js` (suni-data) |
| Nopeusrajoitus | `src/limits-pure.js` + `src/limits.js` (OSM maxspeed Overpassista ajon aikana, talvirajoitus, ylinopeuden piippaus marginaalilla 0/3/5) |
| Puhe ja ääni | `KoePlugin.speak` / `beep` (AVSpeech; muu ääni pysähtyy puheen ajaksi ja jatkuu; piippaus soi musiikin päälle; oma voimakkuus; hiljaa puhelun aikana, CallKit) |
| Kehittäjä | `src/dev.js`, `src/log.js`, `src/summary-pure.js`: ajoloki `Documents/koe/`, natiivi kameravertailu, testit |

## Data
- Nopeuskamerat ja levähdys-/huoltoalueet: © OpenStreetMapin tekijät (ODbL), suni-datan tuote `suni.autokartta.kohteet/1`
  (`https://autokartta-data.suniapps.com/v1/kohteet.geojson`, viikoittain). Varakopio käännöksessä: `npm run places`.
- Liikennetiedotteet, tietyöt ja LAM-mittaukset: Fintraffic / digitraffic.fi, CC 4.0 BY. Ruuhka = 5 min keskinopeus alle
  50 % vapaasta nopeudesta (sekä liukuva että kiinteä 5 min arvo), vähintään 60 ajon./h.

## Kehitys
`npm ci`, `npm test`, `npm run places`, `npm run build`, `npx cap sync ios`. iOS-käännös: `.github/workflows/ios.yml`
(push `claude/**`-haaraan = käännöstarkistus; commit-viestissä `[testflight]` = TestFlight). GitHub-muuttujat:
valinnaiset `PMTILES_URL` (oletus: Eräkarttojen koko Suomen pohjakartta) ja `PLACES_URL`.
