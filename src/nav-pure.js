// Navigoinnin puhdas logiikka (Pekka 19.12.2026, Googlen mallin mukaan): osoitehaun ja reittien vastausten tulkinta,
// aikojen muotoilu ja ajon edistyminen reitillä. Ei DOMia eikä verkkoa, jotta testattavissa.

/** Digitransitin geokoodauksen vastaus (GeoJSON) -> [{ id, name, sub, lat, lon }]. */
export function parsePlaces(fc) {
  const out = [];
  const seen = new Set();
  for (const f of fc?.features || []) {
    const c = f?.geometry?.coordinates;
    const p = f?.properties || {};
    if (!Array.isArray(c) || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
    const name = String(p.name || p.label || '').trim();
    if (!name) continue;
    const sub = [p.street && p.housenumber && p.name !== `${p.street} ${p.housenumber}` ? `${p.street} ${p.housenumber}` : '', p.postalcode, p.localadmin || p.locality].filter(Boolean).join(', ');
    const key = `${name}|${sub}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: p.gid || p.id || key, name, sub, lat: c[1], lon: c[0] });
  }
  return out;
}

// openrouteservice: ohjeen tyyppi -> oma nuolen tunnus.
const TURN = { 0: 'left', 1: 'right', 2: 'sharp-left', 3: 'sharp-right', 4: 'slight-left', 5: 'slight-right', 6: 'straight', 7: 'roundabout', 8: 'roundabout', 9: 'uturn', 10: 'arrive', 11: 'depart', 12: 'keep-left', 13: 'keep-right' };

/**
 * openrouteservicen GeoJSON-vastaus -> reitit [{ coords: [[lat, lon]], dist (m), dur (s), steps }] nopein ensin.
 * steps: [{ turn, text, name, dist, dur, at (coords-indeksi, jossa ohje tapahtuu), exit }].
 */
export function parseRoutes(fc) {
  const out = [];
  for (const f of fc?.features || []) {
    const coords = (f?.geometry?.coordinates || []).filter((c) => Number.isFinite(c?.[0]) && Number.isFinite(c?.[1])).map((c) => [c[1], c[0]]);
    const sum = f?.properties?.summary || {};
    if (coords.length < 2) continue;
    const steps = [];
    for (const seg of f?.properties?.segments || []) {
      for (const s of seg?.steps || []) {
        const wp = Array.isArray(s?.way_points) ? s.way_points : [0, 0];
        steps.push({ turn: TURN[s?.type] || 'straight', text: String(s?.instruction || ''), name: s?.name && s.name !== '-' ? String(s.name) : '', dist: Number(s?.distance) || 0, dur: Number(s?.duration) || 0, at: wp[0] ?? 0, exit: s?.exit_number ?? null });
      }
    }
    out.push({ coords, dist: Number(sum.distance) || 0, dur: Number(sum.duration) || 0, steps });
  }
  return out.sort((a, b) => a.dur - b.dur);
}

/** Kesto Googlen tapaan: "52 min", "2 t 52 min", "1 pv 3 t". */
export function fmtDur(s) {
  const m = Math.max(1, Math.round(s / 60));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h >= 24) return `${Math.floor(h / 24)} pv ${h % 24} t`;
  return m % 60 ? `${h} t ${m % 60} min` : `${h} t`;
}
/** Lyhyt kesto alapalkkiin: "2 t 51", "35 min". */
export function fmtDurShort(s) {
  const m = Math.max(1, Math.round(s / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} t ${String(m % 60).padStart(2, '0')}`;
}
/** Matka: "228 km", "12,4 km", "850 m". */
export function fmtDist(m) {
  if (m >= 100000) return `${Math.round(m / 1000)} km`;
  if (m >= 1000) return `${(m / 1000).toFixed(1).replace('.', ',')} km`;
  return `${Math.max(10, Math.round(m / 10) * 10)} m`;
}
/** Perilläoloaika Suomen aikaa "14.03". */
export function fmtClock(t) {
  return new Intl.DateTimeFormat('fi-FI', { timeZone: 'Europe/Helsinki', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(t)).replace(':', '.');
}

const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;
export function distance(a, b) {
  const dLat = rad(b[0] - a[0]), dLon = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Kumulatiivinen matka reitin pisteisiin (m). */
export function cumulative(coords) {
  const c = [0];
  for (let i = 1; i < coords.length; i++) c.push(c[i - 1] + distance(coords[i - 1], coords[i]));
  return c;
}

/**
 * Sijainti reitillä: lähin janan kohta. hint = edellinen indeksi (haetaan sen läheltä eteenpäin).
 * -> { i (janan alku), along (m reitin alusta), off (m reitiltä) }.
 */
export function locate(coords, cum, p, hint = 0) {
  let best = null;
  const from = Math.max(0, hint - 5), to = Math.min(coords.length - 1, hint + 400);
  for (let i = from; i < to; i++) {
    const a = coords[i], b = coords[i + 1];
    const kx = 111320 * Math.cos(rad(p[0])), ky = 110540;
    const ax = (a[1] - p[1]) * kx, ay = (a[0] - p[0]) * ky, bx = (b[1] - p[1]) * kx, by = (b[0] - p[0]) * ky;
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
    const off = Math.hypot(ax + t * dx, ay + t * dy);
    if (!best || off < best.off) best = { i, along: cum[i] + t * Math.sqrt(l2), off };
  }
  return best || { i: 0, along: 0, off: Infinity };
}

/**
 * Ajon tila reitillä. -> { step (seuraava ohje), toStep (m), left (m), leftDur (s), off, i, arrived }.
 * Jäljellä oleva aika = reitin kesto suhteessa jäljellä olevaan matkaan.
 */
export function progress(route, cum, p, hint = 0) {
  const loc = locate(route.coords, cum, p, hint);
  const total = cum[cum.length - 1] || 1;
  const left = Math.max(0, total - loc.along);
  let step = null;
  for (const s of route.steps) {
    if (cum[s.at] > loc.along + 5) {
      step = s;
      break;
    }
  }
  if (!step) step = route.steps[route.steps.length - 1] || null;
  const toStep = step ? Math.max(0, cum[step.at] - loc.along) : left;
  return { step, toStep, left, leftDur: (route.dur * left) / total, off: loc.off, i: loc.i, arrived: left < 30 };
}

/** Ohjeen pääteksti bannerissa: kadun nimi tai ohjeen teksti. */
export function stepTitle(s) {
  if (!s) return '';
  if (s.turn === 'arrive') return 'Olet perillä';
  return s.name || (s.turn === 'roundabout' ? `${s.exit ? `${s.exit}. liittymä` : 'Liikenneympyrä'}` : VERB[s.turn] || 'Jatka');
}

// Ohjeet suomeksi itse (openrouteservice ei tue suomea): tyyppi + kadun nimi + liittymän numero.
const VERB = {
  left: 'Käänny vasemmalle', right: 'Käänny oikealle', 'sharp-left': 'Käänny jyrkästi vasemmalle', 'sharp-right': 'Käänny jyrkästi oikealle',
  'slight-left': 'Kaarra vasemmalle', 'slight-right': 'Kaarra oikealle', straight: 'Jatka suoraan', uturn: 'Tee U-käännös',
  'keep-left': 'Pysy vasemmalla', 'keep-right': 'Pysy oikealla', depart: 'Aja', arrive: 'Olet perillä',
};
/** Ohjeen teksti: "Käänny oikealle, Siipipeilintie" / "Liikenneympyrästä 2. liittymä, Kemintie". */
export function stepText(s) {
  if (!s) return '';
  if (s.turn === 'arrive') return 'Olet perillä';
  const head = s.turn === 'roundabout' ? `Liikenneympyrästä ${s.exit ? `${s.exit}. liittymä` : 'ulos'}` : VERB[s.turn] || 'Jatka';
  return s.name ? `${head}, ${s.name}` : head;
}
/** Bannerin pieni etuliite Googlen tapaan ("suuntaan" Siipipeilintie). */
export const stepLead = (s) => (!s || s.turn === 'arrive' ? '' : s.turn === 'depart' || s.turn === 'straight' ? 'suuntaan' : (VERB[s.turn] || '').toLowerCase());

/** Onko piste p enintään m metrin päässä reitistä kohdasta from eteenpäin. */
export function nearRoute(coords, from, p, m = 50) {
  const kx = 111320 * Math.cos(rad(p[0])), ky = 110540;
  for (let i = Math.max(0, from - 2); i < coords.length - 1; i++) {
    const a = coords[i], b = coords[i + 1];
    const ax = (a[1] - p[1]) * kx, ay = (a[0] - p[0]) * ky, bx = (b[1] - p[1]) * kx, by = (b[0] - p[0]) * ky;
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
    if (Math.hypot(ax + t * dx, ay + t * dy) <= m) return true;
  }
  return false;
}

/**
 * Kadun nimi ja tienumerot erikseen bannerin kilpiä varten (Pekka 19.12., Googlen malli "E75 E8 Oulutie").
 * openrouteservicen nimi on esim. "Oulutie, 4" tai "4, E75". -> { name, refs: ['E75', '4'] } (E-tiet ensin).
 */
export function splitRefs(name) {
  const refs = [];
  const rest = [];
  for (const part of String(name || '').split(/[,;]\s*/)) {
    const t = part.trim();
    if (!t) continue;
    if (/^E ?\d{1,3}$/i.test(t)) refs.push(t.replace(/\s/g, '').toUpperCase());
    else if (/^\d{1,3}$/.test(t)) refs.push(t);
    else rest.push(t);
  }
  refs.sort((a, b) => (a[0] === 'E') === (b[0] === 'E') ? 0 : a[0] === 'E' ? -1 : 1);
  return { name: rest.join(', '), refs: [...new Set(refs)] };
}

/** Käännökset, joille piirretään valkoinen nuoli reitille (Pekka 19.12., Googlen tapaan). */
export const ARROW_TURNS = new Set(['left', 'right', 'sharp-left', 'sharp-right', 'slight-left', 'slight-right', 'roundabout', 'uturn', 'keep-left', 'keep-right']);

/**
 * Reitin pätkä käännöksen kohdalta: alkaa `before` m ennen käännöstä ja jatkuu `after` m sen jälkeen.
 * Liikenneympyrässä jatketaan ulosajoon asti (seuraava ohje lähellä). -> [[lat, lon]] tai null.
 */
export function turnArrow(coords, cum, at, before = 40, after = 25) {
  if (!coords?.length || at <= 0 || at >= coords.length - 1) return null;
  const a = Math.max(0, cum[at] - before), b = Math.min(cum[cum.length - 1], cum[at] + after);
  const pointAt = (d) => {
    let i = 0;
    while (i < cum.length - 2 && cum[i + 1] < d) i++;
    const seg = cum[i + 1] - cum[i];
    const t = seg ? (d - cum[i]) / seg : 0;
    return [coords[i][0] + t * (coords[i + 1][0] - coords[i][0]), coords[i][1] + t * (coords[i + 1][1] - coords[i][1])];
  };
  const out = [pointAt(a)];
  for (let i = 0; i < coords.length; i++) if (cum[i] > a && cum[i] < b) out.push(coords[i]);
  out.push(pointAt(b));
  return out.length >= 2 ? out : null;
}

/** Suunta asteina (0 = pohjoinen) pisteestä a pisteeseen b, [lat, lon]. */
export function bearing(a, b) {
  const y = Math.sin(rad(b[1] - a[1])) * Math.cos(rad(b[0]));
  const x = Math.cos(rad(a[0])) * Math.sin(rad(b[0])) - Math.sin(rad(a[0])) * Math.cos(rad(b[0])) * Math.cos(rad(b[1] - a[1]));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}
