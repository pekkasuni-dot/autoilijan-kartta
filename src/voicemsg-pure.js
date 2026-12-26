// Kuljettajien ääniviestit (Pekka 19.12.2026), puhdas logiikka ilman riippuvuuksia.
// Käytössä sekä sovelluksessa (src/voicemsg.js) että palvelimella (worker/index.js), jotta säännöt ovat samat.
//
// - Kuljettaja nauhoittaa lyhyen viestin ("poroja tiellä"). Viestiin tallentuu paikka, jossa nauhoitus aloitettiin.
// - Viesti hylätään, jos siinä ei ole puhetta (tekstiksi tunnistettu alle 2 sanaa / 4 kirjainta) tai siinä on kirosana.
// - Viesti on voimassa 30 min. Kaikki, jotka ajavat kohti paikkaa (kummasta suunnasta tahansa), saavat ilmoituksen
//   noin 15 min ennen paikkaa keskinopeudella laskettuna.
import { distance, bearing, angleDiff } from './engine-pure.js';

export const TTL_MS = 30 * 60000;
// Ohi ajava voi vahvistaa viestin yhä ajankohtaiseksi (Pekka 26.12.): voimassa taas 30 min vahvistuksesta,
// mutta enintään 3 h viestin lähetyksestä, ettei vanha viesti jää kiertämään.
export const MAX_LIFE_MS = 3 * 3600000;
export const PASS_M = 200; // viestin kohta ohitetaan, kun ollaan tätä lähempänä
export const MAX_REC_MS = 10000; // Pekka 26.12.: 10 s riittää
export const NOTIFY_S = 15 * 60; // ilmoitus noin 15 min ennen
export const MIN_NOTIFY_M = 2000;
export const MAX_NOTIFY_M = 40000;
export const MAX_AUDIO_BYTES = 400 * 1024; // 15 s AAC 32 kbit/s on noin 60 kt
export const RATE_PER_HOUR = 6; // viestiä tunnissa yhdestä puhelimesta

// Kirosanat sanan alkuina (taivutusmuodot mukaan): vittu, vitun, vittuuntunut, perkeleen, saatanan...
// Lyhyet ja muuten yleiset alut (esim. "hel") vältetään, ettei tavallisia sanoja hylätä.
const SWEAR_STEMS = [
  'vittu', 'vitun', 'vitu', 'vitt',
  'perkele', 'perkel', 'perkee',
  'saatana', 'saakeli', 'saakel',
  'helvet', 'helvat',
  'jumalaut', 'jumalavit',
  'paska', 'paskan', 'paskaa',
  'kyrpä', 'kyrvä', 'kyrpi',
  'mulkku', 'mulku',
  'huora', 'huoru',
  'kusipää', 'kusipä', 'kusetta',
  'runkk', 'nussi', 'pillu', 'perse', 'persee',
  'hintti', 'neekeri', 'ryssä',
  'fuck', 'shit', 'bitch', 'cunt',
];
// Sanat, jotka alkavat kuin kirosana, mutta ovat tavallisia.
// Huom: pelkkä "saatan" (= voin, esim. "saatan olla väärässä") ei ole kirosana, siksi vain "saatana".
const SWEAR_OK = ['vitamiini', 'perseverans', 'helvetica'];

export function normalize(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^a-zåäöé0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function hasSwear(text) {
  // Applen puheentunnistus voi peittää kirosanan tähdillä ("v****"): tähti sanan sisällä = kirosana.
  if (/[a-zåäö]\*|\*[a-zåäö]/i.test(String(text ?? ''))) return true;
  const words = normalize(text).split(' ');
  // Myös yhdyssanat: "vittumainen", "paskakeli". Alku riittää, sana voi jatkua mitä tahansa.
  return words.some((w) => !SWEAR_OK.some((ok) => w.startsWith(ok)) && SWEAR_STEMS.some((s) => w.startsWith(s) || (s.length >= 5 && w.includes(s))));
}

/** Onko tunnistetussa tekstissä puhetta: vähintään 4 kirjainta ja yksi sana, joka on yli 2 merkkiä. */
export function hasSpeech(text) {
  const t = normalize(text);
  const letters = t.replace(/[^a-zåäöé]/g, '').length;
  return letters >= 4 && t.split(' ').some((w) => w.length >= 3);
}

/** Tarkistus ennen lähetystä ja palvelimella. Palauttaa null (ok) tai syyn: 'no-speech' | 'swear' | 'too-long'. */
export function moderate({ transcript, durationMs = 0 }) {
  if (durationMs > MAX_REC_MS + 2000) return 'too-long';
  if (!hasSpeech(transcript)) return 'no-speech';
  if (hasSwear(transcript)) return 'swear';
  return null;
}

export const REJECT_FI = {
  'no-speech': 'Viestissä ei kuulunut puhetta, joten sitä ei lähetetty.',
  swear: 'Viestissä oli kirosana, joten sitä ei lähetetty.',
  'too-long': 'Viesti oli liian pitkä (enintään 10 s).',
  rate: 'Olet lähettänyt jo monta viestiä tunnin sisällä. Yritä hetken päästä.',
  'too-big': 'Äänitiedosto oli liian suuri.',
};

/**
 * Keskinopeus ilmoitusajan laskemiseen: viimeisen 10 minuutin nopeuksien keskiarvo (m/s).
 * Seisahdukset (valot) laskevat keskiarvoa, kuten pitääkin. Alussa ennen dataa käytetään nykyistä nopeutta.
 */
export function createAvgSpeed(windowMs = 10 * 60000) {
  const samples = [];
  return {
    push(speed, now) {
      if (speed == null || !(speed >= 0)) return;
      samples.push([now, speed]);
      while (samples.length && now - samples[0][0] > windowMs) samples.shift();
    },
    value() {
      if (!samples.length) return 0;
      return samples.reduce((s, x) => s + x[1], 0) / samples.length;
    },
  };
}

/** Matka, jolta ilmoitetaan: 15 min keskinopeudella, 2–40 km. 80 km/h -> 20 km, 100 km/h -> 25 km. */
export function notifyDistance(avgSpeed) {
  return Math.max(MIN_NOTIFY_M, Math.min(MAX_NOTIFY_M, avgSpeed * NOTIFY_S));
}

/**
 * Onko viesti edessä. Viesti ei riipu ajosuunnasta, joten tärkeintä on, ajetaanko sitä kohti.
 * - Navigoitaessa: viesti on reitin varrella (onRoute) ja edessä päin (alle 90° kulkusuunnasta).
 * - Muuten: suunta viestiin poikkeaa kulkusuunnasta enintään 35° (sama tie: 50°, koska tie voi kaartaa).
 * Lähellä (alle 300 m) riittää, että viesti on edessä puolipallossa.
 */
export function aheadInfo(msg, { lat, lon, heading, road = null, onRoute = null }) {
  const d = distance(lat, lon, msg.lat, msg.lon);
  if (heading == null) return { d, ahead: false };
  const ang = angleDiff(bearing(lat, lon, msg.lat, msg.lon), heading);
  if (onRoute) return { d, ahead: ang <= 90 && onRoute(msg.lat, msg.lon) };
  const sameRoad = road != null && msg.road != null && String(road) === String(msg.road);
  const max = d < 300 ? 90 : sameRoad ? 50 : 35;
  return { d, ahead: ang <= max };
}

/** Puhuttava aika: "noin 12 minuutin päässä" / "noin minuutin päässä" / "aivan edessä". */
export function sayEta(d, avgSpeed) {
  const s = avgSpeed > 1 ? d / avgSpeed : Infinity;
  if (d < 500) return 'aivan edessä';
  if (!Number.isFinite(s)) return `noin ${Math.round(d / 1000)} kilometrin päässä`;
  const m = Math.max(1, Math.round(s / 60));
  return m === 1 ? 'noin minuutin päässä' : `noin ${m} minuutin päässä`;
}

/** Uusi voimassaolo vahvistuksesta: 30 min eteenpäin, enintään 3 h lähetyksestä, ei koskaan lyhyempi kuin ennen. */
export function confirmedExpiry({ createdAt, expiresAt }, now = Date.now()) {
  return Math.max(expiresAt, Math.min(now + TTL_MS, createdAt + MAX_LIFE_MS));
}

/** Viestin ikä tekstinä: "juuri nyt", "5 min sitten". */
export function ageFi(createdAt, now = Date.now()) {
  const m = Math.round((now - createdAt) / 60000);
  return m < 1 ? 'juuri nyt' : `${m} min sitten`;
}

/**
 * Hakualue pyöristettynä 0,25° ruudukkoon (yksityisyys: palvelin ei näe tarkkaa sijaintia).
 * radius m -> [minLon, minLat, maxLon, maxLat].
 */
export function bboxAround(lat, lon, radius = MAX_NOTIFY_M + 5000) {
  const dLat = radius / 111320;
  const dLon = radius / (111320 * Math.cos((lat * Math.PI) / 180));
  const f = (v) => Math.floor(v * 4) / 4;
  const c = (v) => Math.ceil(v * 4) / 4;
  return [f(lon - dLon), f(lat - dLat), c(lon + dLon), c(lat + dLat)];
}

/**
 * Vastaanoton tila: mistä viesteistä on jo ilmoitettu. update() palauttaa viestit, joista ilmoitetaan nyt.
 * mine = omien viestien id:t (omasta ei ilmoiteta).
 */
export function createInbox({ notified: initial = [], asked: askedInit = [] } = {}) {
  const notified = new Set(initial);
  const asked = new Set(askedInit);
  let msgs = [];
  return {
    setMessages(list, now = Date.now()) {
      msgs = list.filter((m) => m.expiresAt > now);
      for (const id of notified) if (!msgs.some((m) => m.id === id)) notified.delete(id);
      for (const id of asked) if (!msgs.some((m) => m.id === id)) asked.delete(id);
    },
    messages: (now = Date.now()) => msgs.filter((m) => m.expiresAt > now),
    notifiedIds: () => [...notified],
    /** Viestit, joiden kohdan ohi ajetaan nyt (kysytään kerran, onko yhä ajankohtainen). */
    passed({ lat, lon, speed, mine = [], now = Date.now() }) {
      const out = [];
      if ((speed ?? 0) < 4) return out;
      for (const m of msgs) {
        if (m.expiresAt <= now || asked.has(m.id) || mine.includes(m.id)) continue;
        if (distance(lat, lon, m.lat, m.lon) <= PASS_M) {
          asked.add(m.id);
          out.push(m);
        }
      }
      return out;
    },
    askedIds: () => [...asked],
    update({ lat, lon, heading, speed, avgSpeed, road = null, onRoute = null, mine = [], now = Date.now() }) {
      const out = [];
      if ((speed ?? 0) < 4 || heading == null) return out; // ei paikallaan eikä kävellen
      const limit = notifyDistance(Math.max(avgSpeed, speed * 0.6));
      for (const m of msgs) {
        if (m.expiresAt <= now || notified.has(m.id) || mine.includes(m.id)) continue;
        const a = aheadInfo(m, { lat, lon, heading, road, onRoute });
        if (a.ahead && a.d <= limit) {
          notified.add(m.id);
          out.push({ msg: m, d: a.d });
        }
      }
      return out;
    },
  };
}
