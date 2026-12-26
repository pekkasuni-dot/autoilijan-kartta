// Tien nopeusrajoitus OpenStreetMapista (maxspeed). Puhdas osa: tagien tulkinta ja sijainnin sovitus tiehen.
// Suomessa talvirajoitukset merkitään yleensä maxspeed:winter / maxspeed:seasonal:winter -tageilla (päivät vaihtelevat
// vuosittain), joten talvikausi on arvio: 15.10.–15.4. Epävarmalla rajalla valitaan pienempi (talvi)rajoitus.
import { angleDiff } from './engine-pure.js';

export const MATCH_M = 25; // sijainnin enimmäisetäisyys tiestä
export const MATCH_DEG = 35; // tien suunnan ja kulkusuunnan enimmäisero
export const CELL = 0.02; // haun ruutu (astetta leveyttä); pituus kaksinkertainen

const NAMED = { 'FI:urban': 50, 'FI:rural': 80, 'FI:motorway': 120, 'FI:living_street': 20 };
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** "80", "50 mph", "FI:urban" -> km/h tai null. */
export function parseSpeed(v) {
  if (v == null) return null;
  const s = String(v).trim().split(';')[0].trim();
  if (NAMED[s]) return NAMED[s];
  const m = s.match(/^(\d+(?:\.\d+)?)\s*(mph|km\/h|kmh)?$/i);
  if (!m) return null;
  const n = Number(m[1]) * (m[2]?.toLowerCase() === 'mph' ? 1.609 : 1);
  return n >= 5 && n <= 140 ? Math.round(n) : null;
}

export function isWinter(date) {
  const m = date.getMonth() + 1;
  const d = date.getDate();
  return m >= 11 || m <= 3 || (m === 10 && d >= 15) || (m === 4 && d < 15);
}

// "Oct 15-Apr 15", "Nov-Mar", "winter" -> onko voimassa annettuna päivänä.
function inRange(cond, date) {
  const c = cond.trim().toLowerCase();
  if (c === 'winter') return isWinter(date);
  if (c === 'summer') return !isWinter(date);
  const m = c.match(/^([a-z]{3})\s*(\d{1,2})?\s*-\s*([a-z]{3})\s*(\d{1,2})?$/);
  if (!m) return null;
  const a = MONTHS.indexOf(m[1]);
  const b = MONTHS.indexOf(m[3]);
  if (a < 0 || b < 0) return null;
  const v = (mo, dd) => mo * 100 + dd;
  const from = v(a, Number(m[2] || 1));
  const to = v(b, Number(m[4] || 31));
  const now = v(date.getMonth(), date.getDate());
  return from <= to ? now >= from && now <= to : now >= from || now <= to;
}

/** maxspeed:conditional, esim. "100 @ (Oct 15-Apr 15); 80 @ (winter)". Palauttaa voimassa olevan tai null. */
export function parseConditional(v, date) {
  if (!v) return null;
  for (const part of String(v).split(';')) {
    const m = part.match(/^\s*([^@]+?)\s*@\s*\(?([^)]*)\)?\s*$/);
    if (!m) continue;
    const ok = inRange(m[2], date);
    if (ok) return parseSpeed(m[1]);
  }
  return null;
}

/** Tien rajoitus kulkusuuntaan (forward = tien piirtosuuntaan). */
export function limitOfTags(t, forward, date) {
  const dir = forward ? 'forward' : 'backward';
  const winter = isWinter(date);
  const pick = (...keys) => {
    for (const k of keys) {
      const v = k.endsWith(':conditional') ? parseConditional(t[k], date) : parseSpeed(t[k]);
      if (v != null) return v;
    }
    return null;
  };
  const cond = pick(`maxspeed:${dir}:conditional`, 'maxspeed:conditional');
  if (cond != null) return cond;
  if (winter) {
    const w = pick(`maxspeed:${dir}:winter`, 'maxspeed:winter', `maxspeed:seasonal:winter`);
    if (w != null) return w;
  }
  return pick(`maxspeed:${dir}`, 'maxspeed');
}

const LIMIT_KEY = /^maxspeed/;
export const MAJOR_RE = /^(motorway|trunk|primary|secondary|tertiary)(_link)?$/;

/** Lähimmän tien ja rautatien etäisyys (m), enintään maxD:hen asti; muuten Infinity. */
export function nearestRoadRail(ways, lat, lon, maxD = 80) {
  let road = Infinity;
  let rail = Infinity;
  for (const w of ways) {
    const p = w.pts;
    for (let i = 1; i < p.length; i++) {
      const a = p[i - 1], b = p[i];
      if (farSide(a, b, lat)) continue;
      const { d } = segInfo(lat, lon, a, b);
      if (d > maxD) continue;
      if (w.rail) rail = Math.min(rail, d);
      else road = Math.min(road, d);
    }
  }
  return { road, rail };
}

/**
 * Junan tunnistus (Pekka 10.12.2026: junassa sovellus varoitti kameroista). Junassa = liikutaan yli 30 km/h,
 * rata on alle 20 m päässä eikä tietä ole 40 m:n sisällä, 20 s yhtäjaksoisesti. Pois, kun tie on alle 20 m päässä
 * ja rata yli 30 m päässä 10 s ajan. prev = { on, since } -> uusi tila.
 */
export function trainState(prev, { road, rail, kmh, now }) {
  const st = { on: !!prev?.on, since: prev?.since ?? null };
  const looksTrain = kmh > 30 && rail < 20 && road > 40;
  const looksRoad = road < 20 && rail > 30;
  if (!st.on) {
    if (looksTrain) st.since ??= now;
    else st.since = null;
    if (st.since != null && now - st.since >= 20000) return { on: true, since: null };
  } else {
    if (looksRoad) st.since ??= now;
    else st.since = null;
    if (st.since != null && now - st.since >= 10000) return { on: false, since: null };
  }
  return st;
}
const refNum = (v) => {
  const n = parseInt(String(v ?? '').split(';')[0], 10);
  return Number.isInteger(n) && n > 0 ? n : null;
};
/** Overpassin vastaus -> [{id, oneway, ref, tags, pts:[[lat,lon]...]}] (vain rajoituksen sisältävät). */
export function parseWays(json) {
  const out = [];
  for (const e of json?.elements || []) {
    if (e.type !== 'way' || !Array.isArray(e.geometry) || e.geometry.length < 2) continue;
    const tags = {};
    for (const [k, v] of Object.entries(e.tags || {})) if (LIMIT_KEY.test(k)) tags[k] = v;
    const rail = e.tags?.railway === 'rail';
    // Isot tiet ja rautatiet otetaan myös ilman rajoitusta (junan tunnistus: rata lähellä, tietä ei).
    if (!Object.keys(tags).length && !rail && !MAJOR_RE.test(e.tags?.highway || '')) continue;
    out.push({
      id: e.id,
      rail,
      oneway: e.tags?.oneway === 'yes' || e.tags?.junction === 'roundabout' || /^motorway/.test(e.tags?.highway || ''),
      tags,
      ref: refNum(e.tags?.ref),
      name: e.tags?.name ?? null,
      pts: e.geometry.map((g) => [g.lat, g.lon]),
    });
  }
  return out;
}

// Pisteen etäisyys janaan paikallisessa tasokoordinaatistossa (metreinä) ja janan suunta.
function segInfo(lat, lon, a, b) {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180);
  const ky = 110540;
  const ax = (a[1] - lon) * kx, ay = (a[0] - lat) * ky;
  const bx = (b[1] - lon) * kx, by = (b[0] - lat) * ky;
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
  const px = ax + t * dx, py = ay + t * dy;
  const brg = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
  return { d: Math.hypot(px, py), brg, len: Math.sqrt(len2) };
}

// Nopea esikarsinta: jana on kokonaan yli 0,01° (noin 1 km) etelässä tai pohjoisessa. 26.12. korjaus: aiemmin
// ohitettiin jana, jonka kumpikin pää oli yli 1 km päässä, vaikka jana kulki vierestä (pitkät suorat, esim. vt 4).
function farSide(a, b, lat) {
  return (a[0] - lat > 0.01 && b[0] - lat > 0.01) || (lat - a[0] > 0.01 && lat - b[0] > 0.01);
}

/** Lähin tie, jonka suunta täsmää kulkusuuntaan. Palauttaa {limit, way, d} tai null. */
export function matchLimit(ways, lat, lon, heading, date = new Date(), maxD = MATCH_M) {
  // Pekka 20.12.: paikallaan (suunta ei tiedossa) näytetään lähimmän tien rajoitus, mutta vain hyvin läheltä (15 m),
  // ettei viereinen tie sekoitu. Suunnasta riippuva rajoitus luetaan menosuuntaan.
  if (heading == null) maxD = Math.min(maxD, 15);
  let best = null;
  for (const w of ways) {
    const p = w.pts;
    for (let i = 1; i < p.length; i++) {
      const a = p[i - 1], b = p[i];
      if (farSide(a, b, lat)) continue;
      if (w.rail) break;
      const s = segInfo(lat, lon, a, b);
      if (s.d > maxD || s.len < 1 || (best && s.d >= best.d)) continue;
      const fwd = heading == null || angleDiff(s.brg, heading) <= MATCH_DEG;
      const back = heading != null && angleDiff((s.brg + 180) % 360, heading) <= MATCH_DEG;
      if (!fwd && !(back && !w.oneway)) continue;
      const limit = limitOfTags(w.tags, fwd, date);
      if (limit != null) best = { limit, way: w.id, d: s.d };
    }
  }
  return best;
}

/**
 * Tie, jolla ajetaan (lähin kulkusuuntaan sopiva tie 25 m:n sisällä), rajoituksesta riippumatta.
 * -> { ref: tienumero | null, way, d } tai null. Pekka 17.12.: varoitukset vain omalta tieltä.
 */
export function matchRoad(ways, lat, lon, heading, maxD = 25) {
  if (heading == null) return null;
  let best = null;
  for (const w of ways) {
    if (w.rail) continue;
    const p = w.pts;
    for (let i = 1; i < p.length; i++) {
      const a = p[i - 1], b = p[i];
      if (farSide(a, b, lat)) continue;
      const s = segInfo(lat, lon, a, b);
      if (s.d > maxD || s.len < 1 || (best && s.d >= best.d)) continue;
      if (angleDiff(s.brg, heading) > MATCH_DEG && angleDiff((s.brg + 180) % 360, heading) > MATCH_DEG) continue;
      best = { ref: w.ref ?? null, name: w.name ?? null, way: w.id, d: s.d };
    }
  }
  return best;
}

/** Haettavan ruudun tunnus ja rajat (lat CELL, lon 2*CELL). */
export function cellOf(lat, lon) {
  const i = Math.floor(lat / CELL);
  const j = Math.floor(lon / (2 * CELL));
  return { key: `${i}:${j}`, i, j };
}
export function cellBox(i, j, n = 1) {
  // n ruutua joka suuntaan: [s, w, n, e]
  return [(i - n) * CELL, (j - n) * 2 * CELL, (i + n + 1) * CELL, (j + n + 1) * 2 * CELL];
}

/** Ylinopeuden tila: alkaa, kun nopeus > rajoitus + marginaali; päättyy 2 km/h alempana. */
export function overspeed(prev, kmh, limit, margin) {
  if (limit == null || kmh == null) return false;
  if (kmh > limit + margin) return true;
  return prev && kmh > limit + margin - 2;
}

