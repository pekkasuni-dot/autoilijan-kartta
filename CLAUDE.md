# Autoilijan kartta – ohjeet Claudelle

- Vastaa suomeksi, lyhyesti, tulos ensin. Pekka lukee puhelimelta eikä ole ohjelmoija.
- Tila nyt: **koeversio** (haara `claude/koeversio-taustavaroitukset`), jolla testataan, tuleeko puhevaroitus luotettavasti näyttö lukittuna Capacitor-sovelluksessa. Määrittely: projektin v1-määrittely (Claude Doc).
- Jokainen tehtävä omaan `claude/<aihe>`-haaraan. PR, yhdistäminen ja TestFlight-julkaisu vain Pekan pyynnöstä.
- Aja `npm test` ennen pushia.
- Kerro raportissa, onko muutos verkko- (`src/`, `index.html`) vai natiivipuolta (`ios/`, Info.plist, lisäosat). Koeversiossa ei ole OTA-päivityksiä, joten kaikki muutokset vaativat uuden TestFlight-käännöksen.
- Salaisuuksia ei koskaan keskusteluun, koodiin eikä lokeihin. Älä koske Pekan muiden sovellusten repoihin.
- TestFlight: käsiajo `ios.yml` (upload = true) tai push `claude/**`-haaraan commitilla, jonka viestissä on `[testflight]`. Bundle-tunniste `fi.suni.autokartta.dev` ("Autokartta Dev").
