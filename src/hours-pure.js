// Aukioloajat OpenStreetMapin opening_hours-merkinnästä (Pekka 19.12.: "Suljettu · Avataan klo 9.00" Googlen tapaan).
// Tulkitaan vain yleisin osa muodosta: 24/7, viikonpäivät ja -välit (Mo-Fr, Sa,Su), kellonajat (06:00-22:00, useampi
// pilkulla, yli puolenyön 22:00-02:00), off/closed ja ;-säännöt (myöhempi sääntö korvaa aiemman samoille päiville).
// Pyhäpäiväsäännöt (PH) ohitetaan, koska pyhäpäiviä ei tiedetä. Kaikki muu (kuukaudet, viikot, sunrise, "||",
// kommentit) -> null, jolloin sovellus näyttää alkuperäisen tekstin eikä väitä paikkaa auki tai kiinni.
const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const DAY_FI = ['ma', 'ti', 'ke', 'to', 'pe', 'la', 'su'];
const WEEK = 7 * 1440;

function parseDays(sel) {
  const out = new Set();
  for (const part of sel.split(',')) {
    const m = /^(Mo|Tu|We|Th|Fr|Sa|Su)(?:-(Mo|Tu|We|Th|Fr|Sa|Su))?$/.exec(part.trim());
    if (!m) return null;
    const a = DAYS.indexOf(m[1]);
    const b = m[2] ? DAYS.indexOf(m[2]) : a;
    for (let i = a; ; i = (i + 1) % 7) {
      out.add(i);
      if (i === b) break;
    }
  }
  return out;
}

function parseTimes(s) {
  const out = [];
  for (const part of s.split(',')) {
    const m = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})\+?$/.exec(part.trim());
    if (!m) return null;
    const from = Number(m[1]) * 60 + Number(m[2]);
    let to = Number(m[3]) * 60 + Number(m[4]);
    if (from > 1440 || to > 1440 * 2) return null;
    if (to <= from) to += 1440; // yli puolenyön
    out.push([from, to]);
  }
  return out;
}

/** opening_hours -> viikon aukiolot [[alku, loppu]] minuutteina maanantaista 00:00 tai null (ei tulkittavissa). */
export function parseHours(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  if (/^24\/7$/.test(t)) return [[0, WEEK]];
  const perDay = Array.from({ length: 7 }, () => []);
  let any = false;
  for (const raw of t.split(';')) {
    const rule = raw.trim();
    if (!rule) continue;
    if (/\bPH\b|\bSH\b/.test(rule)) continue; // pyhäpäivät: ei tiedetä
    const m = /^(?:([A-Za-z,\- ]+?)\s+)?(off|closed|\d{1,2}:\d{2}-\d{1,2}:\d{2}\+?(?:\s*,\s*\d{1,2}:\d{2}-\d{1,2}:\d{2}\+?)*)$/.exec(rule);
    let days;
    let times;
    if (m) {
      days = m[1] ? parseDays(m[1].replace(/\s+/g, '')) : new Set([0, 1, 2, 3, 4, 5, 6]);
      times = /^(off|closed)$/.test(m[2]) ? [] : parseTimes(m[2].replace(/\s+/g, ''));
    } else {
      // Pelkät päivät ilman kellonaikaa ("Mo-Su") = koko päivä; "Mo-Fr off".
      const d = /^([A-Za-z,\-]+)(?:\s+(off|closed))?$/.exec(rule);
      if (!d) return null;
      days = parseDays(d[1]);
      times = d[2] ? [] : [[0, 1440]];
    }
    if (!days || !times) return null;
    for (const day of days) perDay[day] = times;
    any = true;
  }
  if (!any) return null;
  const out = [];
  perDay.forEach((list, day) => {
    for (const [a, b] of list) out.push([day * 1440 + a, day * 1440 + b]);
  });
  return out;
}

const minuteOfWeek = (d) => ((d.getDay() + 6) % 7) * 1440 + d.getHours() * 60 + d.getMinutes();
const clock = (m) => `${Math.floor((m % 1440) / 60)}.${String(m % 60).padStart(2, '0')}`;

function isOpen(iv, w) {
  for (const [a, b] of iv) {
    if ((w >= a && w < b) || (w + WEEK >= a && w + WEEK < b)) return true;
  }
  return false;
}

/**
 * Aukiolon tila nyt: { open: true|false, text } tai null (ei tulkittavissa).
 * Teksti: "Avoinna 24 h", "Avoinna · Sulkeutuu klo 22.00", "Suljettu · Avataan klo 9.00", "Suljettu · Avataan ma klo 7.00".
 */
export function hoursStatus(text, now = new Date()) {
  const iv = parseHours(text);
  if (!iv) return null;
  const w = minuteOfWeek(now);
  const open = isOpen(iv, w);
  // Seuraava muutos minuutin tarkkuudella viikon sisällä (tarkistus 1 min välein riittää; enintään 10 080 kierrosta).
  let change = null;
  for (let i = 1; i <= WEEK; i++) {
    if (isOpen(iv, (w + i) % WEEK) !== open) {
      change = i;
      break;
    }
  }
  if (open && change == null) return { open: true, text: 'Avoinna 24 h' };
  if (!open && change == null) return { open: false, text: 'Suljettu' };
  const at = (w + change) % WEEK;
  const today = Math.floor(w / 1440);
  const day = Math.floor(at / 1440);
  const dayTxt = day === today && change < 1440 ? '' : day === (today + 1) % 7 && change < 2 * 1440 ? 'huomenna ' : `${DAY_FI[day]} `;
  return open ? { open: true, text: `Avoinna · Sulkeutuu ${dayTxt}klo ${clock(at)}` } : { open: false, text: `Suljettu · Avataan ${dayTxt}klo ${clock(at)}` };
}
