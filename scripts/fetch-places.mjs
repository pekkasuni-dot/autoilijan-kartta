// Sovelluksen mukana tuleva kiinteä data (varakopio): public/kohteet.geojson (sopimus suni.autokartta.kohteet/1)
// ja siitä natiivin vertailumoottorin kamerat public/cameras.json ({ count, cameras: [[id, lat, lon, ajosuunta|null, rajoitus|null, talvirajoitus|null]] }).
// Ensisijaisesti suni-datan julkaisema tiedosto; jos sitä ei saada, sama sisältö haetaan Overpassista tällä
// skriptillä (sama logiikka kuin suni-datan autokartta/autokartta_kohteet.py). Data © OpenStreetMapin tekijät, ODbL.
import { parseConditional, parseSpeed } from '../src/limits-pure.js';
import { mkdirSync, writeFileSync } from 'node:fs';

const PLACES_URL = process.env.VITE_PLACES_URL || 'https://autokartta-data.suniapps.com/v1/kohteet.geojson';
const SCHEMA = 'suni.autokartta.kohteet/1';
const MIN = 800;

const QUERY = `[out:json][timeout:240];
area["ISO3166-1"="FI"][admin_level=2]->.fi;
(
  node["highway"="speed_camera"](area.fi);
  node["enforcement"~"maxspeed|traffic_signals"](area.fi);
)->.c;
relation["enforcement"~"maxspeed|traffic_signals"](area.fi)->.r;
node(r.r)->.rn;
(.c; .rn;)->.cams;
way(around.cams:60)["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential)(_link)?$"]->.w;
nwr["highway"~"^(rest_area|services)$"](area.fi)->.p;
nwr["amenity"~"^(toilets|fuel|restaurant|fast_food|cafe)$"](area.fi)->.a;
nwr["tourism"~"^(camp_site|caravan_site)$"](area.fi)->.t;
(.c; .r; .rn; .p; .a; .t;);
out body center qt;
.w out tags geom qt;`;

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
const brg = (a, b, c, d) => {
  const y = Math.sin(rad(d - b)) * Math.cos(rad(c));
  const x = Math.cos(rad(a)) * Math.sin(rad(c)) - Math.sin(rad(a)) * Math.cos(rad(c)) * Math.cos(rad(d - b));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
};
const AREA_LIMIT = { 'fi:urban': 50, 'fi:rural': 80, 'fi:motorway': 120 };
export function limitOf(v) {
  if (v == null) return null;
  v = String(v).trim().toLowerCase();
  if (AREA_LIMIT[v]) return AREA_LIMIT[v];
  if (v.endsWith('mph')) return null;
  v = v.replace('km/h', '').trim();
  return /^\d+$/.test(v) && +v >= 5 && +v <= 140 ? +v : null;
}
function segDist(lat, lon, a, b) {
  const kx = 111320 * Math.cos(rad(lat));
  const ky = 110574;
  const ax = (a.lon - lon) * kx, ay = (a.lat - lat) * ky, bx = (b.lon - lon) * kx, by = (b.lat - lat) * ky;
  const dx = bx - ax, dy = by - ay;
  const t = dx === 0 && dy === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy)));
  return Math.hypot(ax + t * dx, ay + t * dy);
}
// Tieluokka: kamera on yleensä pääväylällä, joten risteävä pienempi tie ei saa määrätä rajoitusta.
const RANK = { motorway: 0, trunk: 1, primary: 2, secondary: 3, tertiary: 4, unclassified: 5, residential: 6 };
// Talvirajoitus (Suomi: maxspeed:conditional "80 @ winter" tai kuukausiväli, maxspeed:winter). Arvioidaan keskitalven päivänä.
const MIDWINTER = new Date('2027-01-15T12:00:00Z');
export function winterOf(tags) {
  if (!tags) return null;
  return parseConditional(tags['maxspeed:conditional'], MIDWINTER) ?? parseSpeed(tags['maxspeed:winter']) ?? parseSpeed(tags['maxspeed:seasonal:winter']);
}
/** OSM ref -> tienumero ("4;E75" -> 4), tai null. */
export function refOf(v) {
  const n = parseInt(String(v ?? '').split(';')[0], 10);
  return Number.isInteger(n) && n > 0 ? n : null;
}
function roadIndex(els) {
  const out = [];
  for (const e of els) {
    const g = e.geometry || [];
    const lim = limitOf(e.tags?.maxspeed);
    const cls = (e.tags?.highway || '').replace('_link', '');
    // Myös tiet ilman maxspeed-tagia: niistä saadaan tienumero ja suunta (Pekka 26.12.: kamera kartalla, ei varoitusta).
    if (e.type !== 'way' || g.length < 2 || (lim == null && !(cls in RANK))) continue;
    const lats = g.map((p) => p.lat), lons = g.map((p) => p.lon);
    out.push({ s: Math.min(...lats), w: Math.min(...lons), n: Math.max(...lats), e: Math.max(...lons), g, lim, win: winterOf(e.tags), ref: refOf(e.tags?.ref), rank: RANK[cls] ?? 9, oneway: e.tags?.oneway === 'yes' || e.tags?.junction === 'roundabout' || cls === 'motorway' });
  }
  return out;
}
/** Lähin tie pisteessä: { d, rank, b: tien piirtosuunta, oneway, side: 1 = piste tien oikealla puolella, -1 = vasemmalla }, tai null. */
function roadNear(lat, lon, roads, maxM = 35) {
  let best = null;
  for (const r of roads) {
    if (lat < r.s - 0.0005 || lat > r.n + 0.0005 || lon < r.w - 0.001 || lon > r.e + 0.001) continue;
    for (let i = 0; i < r.g.length - 1; i++) {
      const d = segDist(lat, lon, r.g[i], r.g[i + 1]);
      if (d <= maxM && (!best || r.rank < best.rank || (r.rank === best.rank && d < best.d))) {
        const p = r.g[i], q = r.g[i + 1];
        const cross = (q.lon - p.lon) * (lat - p.lat) - (q.lat - p.lat) * (lon - p.lon);
        best = { d, rank: r.rank, b: brg(p.lat, p.lon, q.lat, q.lon), oneway: !!r.oneway, side: cross < 0 ? 1 : -1 };
      }
    }
  }
  return best;
}
const angDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
/**
 * Valvottu ajosuunta kameran omista tageista (Pekka 12.12.: lähes kaikki näkyivät "molempiin suuntiin").
 * direction=forward/backward: tien piirtosuunta / vastasuunta. direction=<asteet> on OSM:ssä suunta, johon kamera
 * katsoo; Suomessa kamera kuvaa lähestyvät autot edestä, joten ajosuunta = asteet + 180, ja se tarkennetaan tien suuntaan.
 * Pekka 26.12.: kartalla näkyvistä kameroista jäi varoitus tulematta. Väärä suunta mykistää kameran, joten suunta
 * tarkistetaan tiestä (yksisuuntainen ajorata, tai tolppa ajosuunnan oikealla puolella). Ristiriita -> null eli varoitus
 * molempiin suuntiin. forward/backward on kameroilla monitulkintainen (katse- vai ajosuunta), joten se kelpaa vain,
 * kun tie vahvistaa sen.
 */
const SIDE_MIN_M = 4; // tätä lähempänä tien keskilinjaa olevasta pisteestä ei päätellä puolta
export function camDriveDir(tags, lat, lon, roads) {
  const v = String(tags?.direction ?? tags?.['camera:direction'] ?? '').trim().toLowerCase();
  if (!v) return null;
  const near = roadNear(lat, lon, roads);
  const rb = near ? near.b : null;
  const proof = !near ? null : near.oneway ? rb : near.d >= SIDE_MIN_M ? (near.side > 0 ? rb : rb + 180) : null;
  const agrees = (x) => proof == null || angDiff(x, proof) <= 90;
  if (v === 'forward' || v === 'backward') {
    if (proof == null) return null;
    const x = v === 'forward' ? rb : rb + 180;
    return agrees(x) ? Math.round(x) % 360 : null;
  }
  const CARD = { n: 0, nne: 22.5, ne: 45, ene: 67.5, e: 90, ese: 112.5, se: 135, sse: 157.5, s: 180, ssw: 202.5, sw: 225, wsw: 247.5, w: 270, wnw: 292.5, nw: 315, nnw: 337.5 };
  const d = dirOf(tags) ?? CARD[v] ?? null;
  if (d == null) return null;
  const want = (d + 180) % 360;
  if (rb == null) return want;
  if (!agrees(want)) return null;
  const pick = angDiff(rb, want) <= angDiff(rb + 180, want) ? rb : rb + 180;
  return angDiff(pick, want) <= 60 ? Math.round(pick) % 360 : want;
}

function roadLimit(lat, lon, roads, maxM = 35) {
  let best = null;
  for (const r of roads) {
    if (r.lim == null || lat < r.s - 0.0005 || lat > r.n + 0.0005 || lon < r.w - 0.001 || lon > r.e + 0.001) continue;
    let d = Infinity;
    for (let i = 0; i < r.g.length - 1; i++) d = Math.min(d, segDist(lat, lon, r.g[i], r.g[i + 1]));
    // Korkeimman tieluokan teistä pienin rajoitus 35 m:n sisällä: rajoitusalueen rajalla ja risteyksissä lähin
    // tienpätkä voi olla väärä (koeajo 9.12.2026: Yppärin kamera vt 8, näytti 100, oikea 80).
    if (d <= maxM && (!best || r.rank < best.rank || (r.rank === best.rank && r.lim < best.lim))) best = { d, lim: r.lim, win: r.win, rank: r.rank };
  }
  return best ? { lim: best.lim, win: best.win } : null;
}
/**
 * Kameran tienumero: 35 m:n sisällä korkeimman tieluokan lähin numeroitu tie; muuten 60 m:iin asti lähin tie, jos se on
 * numeroitu (tolppa kaukana leveän tien keskilinjasta, mutta ei numeroa kadun kameralle viereiseltä valtatieltä).
 */
function roadRef(lat, lon, roads) {
  let close = null;
  let any = null;
  for (const r of roads) {
    if (lat < r.s - 0.0006 || lat > r.n + 0.0006 || lon < r.w - 0.0016 || lon > r.e + 0.0016) continue;
    let d = Infinity;
    for (let i = 0; i < r.g.length - 1; i++) d = Math.min(d, segDist(lat, lon, r.g[i], r.g[i + 1]));
    if (d <= 35 && r.ref != null && (!close || r.rank < close.rank || (r.rank === close.rank && d < close.d))) close = { d, rank: r.rank, ref: r.ref };
    if (d <= 60 && (!any || d < any.d)) any = { d, ref: r.ref };
  }
  return close?.ref ?? any?.ref ?? null;
}
const pt = (lat, lon) => ({ type: 'Point', coordinates: [+lon.toFixed(6), +lat.toFixed(6)] });
const PALVELU = { toilets: 'wc', fuel: 'polttoaine', restaurant: 'ruoka', fast_food: 'ruoka', cafe: 'kahvila' };
const ORDER = ['wc', 'polttoaine', 'ruoka', 'kahvila'];

export function build(osm, now = new Date()) {
  const els = osm.elements;
  const nodes = new Map(els.filter((e) => e.type === 'node').map((e) => [e.id, e]));
  const roads = roadIndex(els);
  const feats = [];
  const seen = new Map(); // sijainti -> kameran ominaisuudet
  const addCam = (oid, lat, lon, tags, relTags, ajo) => {
    const key = `${lat.toFixed(5)},${lon.toFixed(5)}`;
    const old = seen.get(key);
    if (old) {
      // Sama tolppa kahdessa valvontarelaatiossa (kumpikin ajosuunta, Pekka 26.12.): aiemmin toinen suunta hävisi ja
      // jäi ilman varoitusta. Eri tai tuntematon suunta -> varoitus molempiin suuntiin.
      if (relTags && old.ajosuunta != null && (ajo == null || angDiff(ajo, old.ajosuunta) > 45)) delete old.ajosuunta;
      return;
    }
    const p = { laji: 'nopeuskamera', osm: oid };
    seen.set(key, p);
    // Liikennevalokamera (OSM enforcement=traffic_signals), Pekka 9.12.2026: oma merkki.
    if (/traffic_signals/.test(relTags?.enforcement || tags?.enforcement || '')) p.valvonta = 'liikennevalo';
    const d = dirOf(tags);
    if (d != null) p.suunta = d;
    ajo ??= camDriveDir(tags, lat, lon, roads);
    if (ajo != null) p.ajosuunta = Math.round(ajo) % 360;
    const own = limitOf(tags?.maxspeed) ?? limitOf(relTags?.maxspeed);
    const road = own == null ? roadLimit(lat, lon, roads) : null;
    const tie = roadRef(lat, lon, roads);
    // Tienumero (Pekka 17.12.: varoitus tuli toisen tien kamerasta) -> sovellus varoittaa vain samalla tiellä.
    if (tie != null) p.tie = tie;
    const lim = own ?? road?.lim ?? null;
    const win = own != null ? winterOf(tags) ?? winterOf(relTags) : road?.win ?? null;
    if (lim != null) p.rajoitus = lim;
    // Talvirajoitus erikseen, jos eri kuin kesällä (koeajo 9.12.2026: Yppäri vt 8 "80 @ winter").
    if (win != null && win !== lim) p.talvirajoitus = win;
    feats.push({ type: 'Feature', geometry: pt(lat, lon), properties: p });
  };
  for (const e of els) {
    if (e.type !== 'relation' || !/maxspeed|traffic_signals/.test(e.tags?.enforcement || '')) continue;
    const ms = e.members || [];
    const m = ms.find((x) => x.type === 'node' && x.role === 'device') || ms.find((x) => x.type === 'node' && x.role === 'from');
    const n = m && nodes.get(m.ref);
    if (!n) continue;
    // Valvottu kulkusuunta: from -> to (tai from -> device).
    const role = {};
    for (const x of ms) if (x.type === 'node' && ['from', 'to', 'device'].includes(x.role) && nodes.has(x.ref)) role[x.role] ??= nodes.get(x.ref);
    const a = role.from;
    const b = role.to || role.device;
    const ajo = a && b && dist(a.lat, a.lon, b.lat, b.lon) > 10 ? brg(a.lat, a.lon, b.lat, b.lon) : null;
    addCam(`relation/${e.id}`, n.lat, n.lon, n.tags, e.tags, ajo);
  }
  // Relaatiot ensin: sama kamera on usein sekä highway=speed_camera-piste että relaation device, ja vain relaatiossa
  // on valvottu suunta (from -> to). Aiemmin piste lisättiin ensin ja relaation suunta hävisi tuplana.
  for (const e of els) if (e.type === 'node' && e.tags?.highway === 'speed_camera') addCam(`node/${e.id}`, e.lat, e.lon, e.tags);
  for (const e of els) if (e.type === 'node' && /maxspeed|traffic_signals/.test(e.tags?.enforcement || '')) addCam(`node/${e.id}`, e.lat, e.lon, e.tags);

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
  // Huoltoasemat (amenity=fuel), ei hintoja. Nimetty ensin, jotta kaksoiskappaleista jää se.
  const rich = (x) => !(x.tags?.name || x.tags?.brand);
  const stations = [];
  for (const e of [...els].sort((x, y) => rich(x) - rich(y) || (x.type === 'node') - (y.type === 'node'))) {
    const t = e.tags || {};
    if (t.amenity !== 'fuel') continue;
    const p = where(e);
    if (!p) continue;
    const [lat, lon] = p;
    if (stations.some((a) => dist(lat, lon, a.lat, a.lon) < 50)) continue;
    stations.push({ lat, lon });
    const props = { laji: 'huoltoasema', osm: `${e.type}/${e.id}` };
    const nimi = (t['name:fi'] || t.name || t.brand || '').trim();
    if (nimi) props.nimi = nimi.slice(0, 80);
    if (t.brand) props.ketju = t.brand.trim().slice(0, 40);
    if (t.opening_hours) props.aukiolo = t.opening_hours.trim().slice(0, 120);
    feats.push({ type: 'Feature', geometry: pt(lat, lon), properties: props });
  }
  // Leirintä- ja matkailuvaunualueet (tourism=camp_site|caravan_site, Pekka 15.12.). Autoilijalle vain nimetyt,
  // julkiset alueet: retkeilyn telttapaikat (backcountry, camp_site=basic) ja yksityiset ohitetaan.
  const camps = [];
  for (const e of [...els].sort((x, y) => (x.type === 'node') - (y.type === 'node'))) {
    const t = e.tags || {};
    if (t.tourism !== 'camp_site' && t.tourism !== 'caravan_site') continue;
    if (t.backcountry === 'yes' || t.camp_site === 'basic' || /^(private|no)$/.test(t.access || '')) continue;
    const nimi = (t['name:fi'] || t.name || '').trim();
    if (!nimi) continue;
    const p = where(e);
    if (!p) continue;
    const [lat, lon] = p;
    const laji = t.tourism === 'camp_site' ? 'leirintaalue' : 'matkailuvaunualue';
    if (camps.some((a) => a.laji === laji && dist(lat, lon, a.lat, a.lon) < 150)) continue;
    camps.push({ lat, lon, laji });
    const props = { laji, osm: `${e.type}/${e.id}`, nimi: nimi.slice(0, 80) };
    if (t.opening_hours) props.aukiolo = t.opening_hours.trim().slice(0, 120);
    if (t.website || t['contact:website']) props.www = (t.website || t['contact:website']).trim().slice(0, 200);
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
    // [id, lat, lon, ajosuunta|null, rajoitus|null, talvirajoitus|null] (natiivi vertailumoottori, KoePlugin.swift)
    cameras: cams.map((f) => [f.properties.osm, f.geometry.coordinates[1], f.geometry.coordinates[0], f.properties.ajosuunta ?? null, f.properties.rajoitus ?? null, f.properties.talvirajoitus ?? null]),
  };
  writeFileSync(new URL('../public/cameras.json', import.meta.url), JSON.stringify(camsOut));
  const lim = cams.filter((f) => f.properties.rajoitus != null).length;
  const ajo = cams.filter((f) => f.properties.ajosuunta != null).length;
  console.log(`kohteet: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ')}; kameroista rajoitus ${lim}, ajosuunta ${ajo}`);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) await main();
