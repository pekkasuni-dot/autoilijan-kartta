# Autoilijan kartta

Mobiilikarttasovellus autoilijalle (nopeuskamerat, levähdysalueet, ruuhkat ja onnettomuudet ajosuunnassa). Nyt työn alla on koeversio.

## Koeversio: tuleeko varoitus näyttö lukittuna?
- **Selainosa** (`src/`, Capacitor-WebView) saa sijainnit taustapaikannuslisäosalta (sama kuin Eräkartoissa), laskee varoitukset (`src/engine-pure.js`) ja pyytää puhetta.
- **Natiiviosa** (`ios/App/App/KoePlugin.swift`) kuuntelee sijaintia itse ja laskee samat varoitukset. Se on vertailukohta: jos iOS pysäyttää tai lataa selainosan uudelleen taustalla, natiivi huomaa sen (`js-silent`), ja yhteenveto näyttää puuttuneet varoitukset.
- Puhe tulee natiivin AVSpeechSynthesizerin kautta (pysäyttää musiikin tai podcastin puheen ajaksi, jonka jälkeen se jatkuu). Kumpi moottori puhuu, valitaan sovelluksessa: "Selainosa" on testattava vaihtoehto, "Natiivi" on varasuunnitelma.
- Lokit: `Documents/koe/js-<ajo>.jsonl` ja `native-<ajo>.jsonl`. Näkyvät Tiedostot-sovelluksessa (Omassa iPhonessa → Autokartta Dev) ja jaettavissa sovelluksesta.

## Data
Nopeusvalvontakamerat OpenStreetMapista (Overpass) käännöksen aikana: `npm run cameras` → `public/cameras.json`. © OpenStreetMapin tekijät, ODbL.

## Kehitys
`npm ci`, `npm test`, `npm run cameras`, `npm run build`, `npx cap sync ios`. iOS-käännös: `.github/workflows/ios.yml` (push `claude/**`-haaraan = käännöstarkistus; käsiajo = TestFlight).
