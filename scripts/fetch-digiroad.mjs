// Digiroad-ruudut sovelluksen mukaan (public/digiroad/): nopeusrajoitukset, talvirajoitukset ja tienumerot.
// Lähde: Väyläviraston avoin WFS-rajapinta, Digiroad, CC BY 4.0 ("Lähde: Väylävirasto / Digiroad").
// Kokeilualue (Pekka 26.12.2026): Kalajoki–Oulu–Kemi–Rovaniemi sekä Rovaniemeltä Leville, Sodankylään, Saariselälle,
// Kemijärvelle ja Ranualle. Ajo: npm run digiroad (tulos tallennetaan repoon, ei haeta CI:ssä).
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { corridorTiles, fillWinterGaps, joinRoads, mergeRoads, simplify, tileBox, toTiles } from './digiroad-pure.mjs';

const WFS = 'https://avoinapi.vaylapilvi.fi/vaylatiedot/wfs';
const OUT = new URL('../public/digiroad/', import.meta.url);
const PAGE = 5000;
// [tienumero, [etelä, länsi, pohjoinen, itä]]
const ROUTES = [
  [8, [64.2, 23.7, 65.1, 25.6]], // Kalajoki–Oulu
  [4, [64.9, 25.0, 68.5, 28.0]], // Oulu–Kemi–Rovaniemi–Sodankylä–Saariselkä
  [29, [65.7, 24.4, 65.95, 24.8]], // Kemin moottoritie
  [79, [66.4, 24.5, 67.85, 25.9]], // Rovaniemi–Kittilä–Levi
  [82, [66.3, 25.6, 66.8, 27.6]], // Rovaniemi–Kemijärvi
  [78, [65.85, 25.6, 66.55, 26.7]], // Ranua–Rovaniemi
];
// Kävely- ja pyörätiet, ajopolut ja huoltoaukot eivät ole autoiltavia teitä.
const SKIP_TYPES = new Set([8, 9, 12, 13]);

async function features(layer, cql) {
  const out = [];
  for (let start = 0; ; start += PAGE) {
    const q = new URLSearchParams({ service: 'WFS', version: '2.0.0', request: 'GetFeature', typeNames: `digiroad:${layer}`, outputFormat: 'application/json', srsName: 'EPSG:4326', count: PAGE, startIndex: start, sortBy: 'link_id', cql_filter: cql });
    let fc;
    for (let n = 0; ; n++) {
      try {
        const r = await fetch(`${WFS}?${q}`, { signal: AbortSignal.timeout(120_000) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        fc = await r.json();
        break;
      } catch (e) {
        if (n >= 3) throw new Error(`${layer} ${cql}: ${e.message}`);
        await new Promise((ok) => setTimeout(ok, 3000 * 2 ** n));
      }
    }
    out.push(...fc.features);
    if (fc.features.length < PAGE) return out;
  }
}

const line = (f) => {
  const g = f.geometry;
  const c = g?.type === 'LineString' ? g.coordinates : g?.type === 'MultiLineString' && g.coordinates.length === 1 ? g.coordinates[0] : null;
  return c?.map(([lon, lat]) => [lat, lon]) ?? null;
};
const bbox = ([s, w, n, e]) => `BBOX(geom,${w},${s},${e},${n},'EPSG:4326')`;

const routes = [];
for (const [ref, box] of ROUTES) {
  const fs = await features('dr_tielinkki_toim_lk', `tienumero=${ref} AND ${bbox(box)}`);
  const lines = fs.map(line).filter(Boolean);
  if (!lines.length) throw new Error(`tietä ${ref} ei löytynyt`);
  console.log(`tie ${ref}: ${lines.length} linkkiä`);
  routes.push(...lines);
}
const keys = [...corridorTiles(routes)].sort();
console.log(`ruutuja ${keys.length}`);

const links = new Map(), limits = new Map(), winters = new Map();
const row = (f) => { const p = f.properties; return { link: p.link_id, from: p.alku_m, to: p.loppu_m, dir: p.vaik_suunt, kmh: p.arvo }; };
const todo = [...keys];
await Promise.all([1, 2, 3].map(async () => {
  for (let key; (key = todo.pop()); ) {
    const b = bbox(tileBox(key));
    for (const f of await features('dr_tielinkki_toim_lk', b)) {
      const p = f.properties, pts = line(f);
      if (!pts || SKIP_TYPES.has(p.linkkityyp)) continue;
      links.set(p.link_id, { link: p.link_id, pts, drive: p.ajosuunta, ref: p.tienumero || 0, name: p.tienimi_su || p.tienimi_ru || p.tienim_psa || null });
    }
    for (const f of await features('dr_nopeusrajoitus', b)) limits.set(f.id, row(f));
    for (const f of await features('dr_talvinopeusrajoitus', b)) winters.set(f.id, row(f));
  }
}));

const want = new Set(keys);
const joined = joinRoads([...links.values()], [...limits.values()], [...winters.values()]);
const filled = fillWinterGaps(joined);
const roads = mergeRoads(joined).map((r) => ({ ...r, pts: simplify(r.pts) }));
const tiles = new Map([...toTiles(roads)].filter(([k]) => want.has(k)));
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
let bytes = 0;
for (const [k, t] of tiles) { const s = JSON.stringify(t); bytes += s.length; writeFileSync(new URL(`${k}.json`, OUT), s); }
writeFileSync(new URL('index.json', OUT), JSON.stringify({ v: 1, source: 'Väylävirasto / Digiroad, CC BY 4.0', generated: new Date().toISOString(), tiles: [...tiles.keys()].sort() }));
console.log(`linkkejä ${links.size}, rajoituksia ${limits.size}, talvirajoituksia ${winters.size}; talviaukkoja täytetty ${filled}; tieosia ${joined.length} -> ${roads.length}, ruutuja ${tiles.size}, ${(bytes / 1e6).toFixed(1)} Mt`);
