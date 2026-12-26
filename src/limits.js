// Tien nopeusrajoitus ajon aikana: OpenStreetMapin maxspeed-tiet haetaan Overpassista noin 6 x 7 km:n alueelta
// ympäriltä aina, kun auto tulee ruutuun, jonka naapurusto puuttuu. Tiet pidetään muistissa (enintään noin 30 km
// säteellä). Myöhemmin tiedot voidaan tuoda suni-datasta valmiina (ei verkkoa ajon aikana).
import { getJson } from './http.js';
import { parseWays, matchLimit, matchRoad, cellOf, cellBox, nearestRoadRail } from './limits-pure.js';
import { log } from './log.js';

const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
// Overpass estää 4/2026 alkaen pyynnöt, jotka eivät tunnista itseään (406/403). iOS:n oletus-User-Agent on "App/…
// CFNetwork", joten annetaan oma tunniste ja Referer (Pekka 19.12.: rajoitus ei näkynyt vt 4:llä).
const OVERPASS_HEADERS = { 'User-Agent': 'Autokartta/1.4 (iOS; +https://github.com/pekkasuni-dot/autoilijan-kartta)', Referer: 'https://github.com/pekkasuni-dot/autoilijan-kartta' };
const HW = 'motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|unclassified|residential|living_street|road';
const MAJOR = 'motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link';
const RETRY_MS = 20000;
const HOLD_MS = 8000; // rajoitus pysyy näkyvissä risteyksissä ym., kun tietä ei hetkeen löydy

const ways = new Map();
const loaded = new Set();
let busy = false;
let failUntil = 0;
let server = 0;
let last = null; // {limit, at}

function query([s, w, n, e]) {
  const bb = [s, w, n, e].map((v) => v.toFixed(4)).join(',');
  // Rajoitukselliset tiet, isot tiet ilman rajoitusta ja rautatiet (junan tunnistus).
  return `[out:json][timeout:25];(way[highway~"^(${HW})$"](${bb})[~"^maxspeed"~"."];way[highway~"^(${MAJOR})$"](${bb});way[railway=rail](${bb}););out tags geom;`;
}

async function load(lat, lon, now) {
  const { i, j } = cellOf(lat, lon);
  const box = cellBox(i, j, 1);
  busy = true;
  const t0 = Date.now();
  try {
    const url = `${SERVERS[server]}?data=${encodeURIComponent(query(box))}`;
    const list = parseWays(await getJson(url, { timeout: 30000, headers: OVERPASS_HEADERS }));
    for (const w of list) ways.set(w.id, w);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) loaded.add(`${i + a}:${j + b}`);
    log('limits', { ways: list.length, total: ways.size, ms: Date.now() - t0 });
    prune(lat, lon);
  } catch (e) {
    failUntil = now + RETRY_MS;
    server = (server + 1) % SERVERS.length;
    log('err', { where: 'limits', server: SERVERS[server], msg: String(e) });
  } finally {
    busy = false;
  }
}

function prune(lat, lon) {
  if (ways.size < 4000) return;
  for (const [id, w] of ways) {
    const p = w.pts[0];
    if (Math.abs(p[0] - lat) > 0.3 || Math.abs(p[1] - lon) > 0.6) ways.delete(id);
  }
  loaded.clear(); // ladataan tarvittaessa uudelleen
}

/** Nykyinen rajoitus (km/h) tai null. Käynnistää taustahaun, jos alue puuttuu. */
export function limitAt({ lat, lon, heading, now = Date.now() }) {
  // Haetaan etukäteen: kun yksikin naapuriruutu puuttuu, haetaan alue nykyisen ruudun ympäriltä. Aiemmin haku
  // alkoi vasta tyhjään ruutuun tultaessa, ja haun ajan (jopa 30 s) rajoitus puuttui noin 4 km:n välein (Pekka 26.12.).
  const { i, j } = cellOf(lat, lon);
  let missing = false;
  for (let a = -1; a <= 1 && !missing; a++) for (let b = -1; b <= 1; b++) if (!loaded.has(`${i + a}:${j + b}`)) { missing = true; break; }
  if (missing && !busy && now >= failUntil) load(lat, lon, now);
  // Paikallaan (liikennevalot): edellinen rajoitus pysyy, kun ollaan yhä samassa kohdassa (Pekka 20.12.).
  if (heading == null && last && Math.abs(last.lat - lat) < 0.0004 && Math.abs(last.lon - lon) < 0.0008) return last.limit;
  const m = matchLimit([...ways.values()], lat, lon, heading, new Date(now));
  if (m) {
    last = { limit: m.limit, at: now, lat, lon };
    return m.limit;
  }
  return last && now - last.at < HOLD_MS ? last.limit : null;
}

let lastRoad = null;
/** Tienumero, jolla nyt ajetaan, tai null (ei tiedossa / tiellä ei numeroa). */
export function roadAt({ lat, lon, heading, now = Date.now() }) {
  const m = matchRoad([...ways.values()], lat, lon, heading);
  if (m) {
    lastRoad = { ref: m.ref, name: m.name ?? null, at: now };
    return m.ref;
  }
  return lastRoad && now - lastRoad.at < 30000 ? lastRoad.ref : null;
}

/** Nykyinen tie alapalkkia varten: { ref, name } tai null (Pekka 19.12.). */
export function roadInfo(now = Date.now()) {
  return lastRoad && now - lastRoad.at < 30000 && (lastRoad.ref || lastRoad.name) ? { ref: lastRoad.ref, name: lastRoad.name } : null;
}

export const limitsStatus = () => ({ ways: ways.size, cells: loaded.size, failing: Date.now() < failUntil });

/** Lähimmän tien ja radan etäisyys, tai null, jos aluetta ei ole vielä haettu. */
export function roadRailAt(lat, lon) {
  if (!loaded.has(cellOf(lat, lon).key)) return null;
  return nearestRoadRail([...ways.values()], lat, lon);
}
