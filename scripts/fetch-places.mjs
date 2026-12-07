// Sovelluksen mukana tuleva kiinteä data (varakopio): public/kohteet.geojson (sopimus suni.autokartta.kohteet/1)
// ja siitä natiivin vertailumoottorin kamerat public/cameras.json ({ count, cameras: [[id, lat, lon, dir|null]] }).
// Ensisijaisesti suni-datan julkaisema tiedosto; jos sitä ei saada, sama sisältö haetaan Overpassista tällä
// skriptillä (sama logiikka kuin suni-datan autokartta/autokartta_kohteet.py). Data © OpenStreetMapin tekijät, ODbL.
import { mkdirSync, writeFileSync } from 'node:fs';

const PLACES_URL = process.env.VITE_PLACES_URL || 'https://autokartta-data.suniapps.com/v1/kohteet.geojson';
const SCHEMA = 'suni.autokartta.kohteet/1';
const MIN = 800;

const QUERY = `[out:json][timeout:240];
area["ISO3166-1"="FI"][admin_level=2]->.fi;
(
  node["highway"="speed_camera"](area.fi);
  node["enforcement"="maxspeed"](area.fi);
)->.c;
relation["enforcement"="maxspeed"](area.fi)->.r;
node(r.r)->.rn;
nwr["highway"~"^(rest_area|services)$"](area.fi)->.p;
nwr["amenity"~"^(toilets|fuel|restaurant|fast_food|cafe)$"](area.fi)->.a;
(.c; .r; .rn; .p; .a;);
out body center qt;`;

const MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

async function fromSuniData() {
  try {
    const r = await fetch(PLACES_URL, { signal: AbortSignal.timeout(60_000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const fc = await r.json();
    if (fc.schema !== SCHEMA || !(fc.features?.length >= MIN)) throw new Error('ei kelpaa sopimukseen');
    return fc;
  } catch (e) {
    console.warn(`suni-data (${PLACES_URL}): ${e.message}; haetaan Overpassista`);
    return null;
  }
}

async function fetchOverpass() {
  let lastErr;
  for (let round = 0; round < 3; round++) {
    if (round) await new Promise((r) => setTimeout(r, 30_000 * round));
    for (const url of MIRRORS) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'autoilijan-kartta/1.0' },
          body: 'data=' + encodeURIComponent(QUERY),
          signal: AbortSignal.timeout(300_000),
        });
        if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
        const json = JSON.parse(await res.text());
        if (!Array.isArray(json.elements)) throw new Error(`${url}: ei elements-kenttää`);
        return json;
      } catch (e) {
        lastErr = e;
        console.warn(String(e));
      }
    }
  }
  throw lastErr;
}

const R = 6371008.8;
const rad = (d) => (d * Math.PI) / 180;
const dist = (a, b, c, d) => {
  const x = Math.sin(rad(c - a) / 2) ** 2 + Math.cos(rad(a)) * Math.cos(rad(c)) * Math.sin(rad(d - b) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
};
const where = (e) => (e.lat != null ? [e.lat, e.lon] : e.center ? [e.center.lat, e.center.lon] : null);
const dirOf = (t = {}) => {
  for (const k of ['direction', 'camera:direction']) {
    const d = Number(t[k]);
    if (t[k] != null && t[k] !== '' && Number.isFinite(d)) return Math.round(((d % 360) + 360) % 360) % 360;
  }
  return null;
};
const pt = (lat, lon) => ({ type: 'Point', coordinates: [+lon.toFixed(6), +lat.toFixed(6)] });
const PALVELU = { toilets: 'wc', fuel: 'polttoaine', restaurant: 'ruoka', fast_food: 'ruoka', cafe: 'kahvila' };
const ORDER = ['wc', 'polttoaine', 'ruoka', 'kahvila'];

export function build(osm, now = new Date()) {
  const els = osm.elements;
  const nodes = new Map(els.filter((e) => e.type === 'node').map((e) => [e.id, e]));
  const feats = [];
  const seen = new Set();
  const addCam = (oid, lat, lon, tags) => {
    const key = `${lat.toFixed(5)},${lon.toFixed(5)}`;
    if (seen.has(key)) return;
    seen.add(key);
    const p = { laji: 'nopeuskamera', osm: oid };
    const d = dirOf(tags);
    if (d != null) p.suunta = d;
    feats.push({ type: 'Feature', geometry: pt(lat, lon), properties: p });
  };
  for (const e of els) if (e.type === 'node' && e.tags?.highway === 'speed_camera') addCam(`node/${e.id}`, e.lat, e.lon, e.tags);
  for (const e of els) {
    if (e.type !== 'relation' || e.tags?.enforcement !== 'maxspeed') continue;
    const ms = e.members || [];
    const m = ms.find((x) => x.type === 'node' && x.role === 'device') || ms.find((x) => x.type === 'node' && x.role === 'from');
    const n = m && nodes.get(m.ref);
    if (n) addCam(`relation/${e.id}`, n.lat, n.lon, n.tags);
  }
  for (const e of els) if (e.type === 'node' && e.tags?.enforcement === 'maxspeed') addCam(`node/${e.id}`, e.lat, e.lon, e.tags);

  const svc = [];
  for (const e of els) {
    const a = e.tags?.amenity;
    const p = where(e);
    if (PALVELU[a] && p) svc.push([p[0], p[1], PALVELU[a]]);
  }
  const areas = [];
  for (const e of [...els].sort((x, y) => (x.type === 'node') - (y.type === 'node'))) {
    const t = e.tags || {};
    if (t.highway !== 'rest_area' && t.highway !== 'services') continue;
    const p = where(e);
    if (!p) continue;
    const [lat, lon] = p;
    if (areas.some((a) => dist(lat, lon, a.lat, a.lon) < 120)) continue;
    const own = new Set();
    if (t.toilets === 'yes') own.add('wc');
    if (t.fuel === 'yes') own.add('polttoaine');
    if (t.restaurant === 'yes' || t.food === 'yes') own.add('ruoka');
    for (const [a, b, k] of svc) if (Math.abs(a - lat) < 0.003 && Math.abs(b - lon) < 0.006 && dist(lat, lon, a, b) <= 250) own.add(k);
    const props = { laji: t.highway === 'rest_area' ? 'levahdysalue' : 'huoltoalue', osm: `${e.type}/${e.id}` };
    const nimi = (t['name:fi'] || t.name || '').trim();
    if (nimi) props.nimi = nimi.slice(0, 80);
    if (own.size) props.palvelut = ORDER.filter((x) => own.has(x));
    areas.push({ lat, lon });
    feats.push({ type: 'Feature', geometry: pt(lat, lon), properties: props });
  }
  feats.forEach((f, i) => (f.id = i + 1));
  return {
    type: 'FeatureCollection',
    schema: SCHEMA,
    attribution: '© OpenStreetMap contributors (ODbL)',
    generated: now.toISOString().slice(0, 19) + 'Z',
    features: feats,
  };
}

async function main() {
  const fc = (await fromSuniData()) || build(await fetchOverpass());
  const cams = fc.features.filter((f) => f.properties.laji === 'nopeuskamera');
  const counts = {};
  for (const f of fc.features) counts[f.properties.laji] = (counts[f.properties.laji] || 0) + 1;
  if (cams.length < 100 || fc.features.length < MIN) throw new Error(`Liian vähän kohteita (${JSON.stringify(counts)}), jotain meni vikaan`);
  mkdirSync(new URL('../public/', import.meta.url), { recursive: true });
  writeFileSync(new URL('../public/kohteet.geojson', import.meta.url), JSON.stringify(fc));
  const camsOut = {
    source: 'OpenStreetMap (© OpenStreetMapin tekijät, ODbL)',
    fetched: fc.generated,
    count: cams.length,
    cameras: cams.map((f) => [f.properties.osm, f.geometry.coordinates[1], f.geometry.coordinates[0], f.properties.suunta ?? null]),
  };
  writeFileSync(new URL('../public/cameras.json', import.meta.url), JSON.stringify(camsOut));
  console.log(`kohteet: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ')}`);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) await main();
