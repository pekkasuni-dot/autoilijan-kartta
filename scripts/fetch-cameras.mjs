// Hakee Suomen nopeusvalvontakamerat OpenStreetMapista (Overpass) tiedostoon public/cameras.json.
// Ajetaan käännöksen yhteydessä (ios.yml). Data © OpenStreetMapin tekijät, ODbL.
// Muoto: { source, fetched, count, cameras: [[id, lat, lon, dir|null], ...] }
import { mkdirSync, writeFileSync } from 'node:fs';

const QUERY = `[out:json][timeout:120];
area["ISO3166-1"="FI"][admin_level=2]->.fi;
(
  node["highway"="speed_camera"](area.fi);
  node["enforcement"="maxspeed"](area.fi);
  relation["enforcement"="maxspeed"](area.fi);
);
out body;
>;
out skel qt;`;

const MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

async function fetchOverpass() {
  let lastErr;
  // Overpass on välillä ruuhkainen (502/504): kolme kierrosta, tauko välissä.
  for (let round = 0; round < 3; round++) {
    if (round) await new Promise((r) => setTimeout(r, 30_000 * round));
    for (const url of MIRRORS) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'autoilijan-kartta-koe/0.1' },
          body: 'data=' + encodeURIComponent(QUERY),
          signal: AbortSignal.timeout(180_000),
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

const data = await fetchOverpass();
const nodes = new Map();
for (const el of data.elements) if (el.type === 'node') nodes.set(el.id, el);

const cams = new Map(); // avain "lat,lon" -> rivi (kaksoiskappaleet pois)
const add = (id, lat, lon, dir) => {
  const key = `${lat.toFixed(5)},${lon.toFixed(5)}`;
  if (!cams.has(key)) cams.set(key, [id, +lat.toFixed(6), +lon.toFixed(6), dir ?? null]);
};
const dirOf = (tags = {}) => {
  const d = Number(tags['direction'] ?? tags['camera:direction']);
  return Number.isFinite(d) ? d : null;
};

for (const el of data.elements) {
  if (el.type === 'node' && el.tags?.highway === 'speed_camera') add(`n${el.id}`, el.lat, el.lon, dirOf(el.tags));
}
// enforcement=maxspeed -relaatiot: jäsen "device" on kamera; jos sitä ei ole, käytetään "from"-jäsentä.
for (const el of data.elements) {
  if (el.type !== 'relation') continue;
  const m =
    el.members.find((x) => x.type === 'node' && x.role === 'device') || el.members.find((x) => x.type === 'node' && x.role === 'from');
  const n = m && nodes.get(m.ref);
  if (n) add(`r${el.id}`, n.lat, n.lon, dirOf(n.tags));
}
for (const el of data.elements) {
  if (el.type === 'node' && el.tags?.enforcement === 'maxspeed') add(`n${el.id}`, el.lat, el.lon, dirOf(el.tags));
}

const out = {
  source: 'OpenStreetMap (© OpenStreetMapin tekijät, ODbL)',
  fetched: new Date().toISOString(),
  count: cams.size,
  cameras: [...cams.values()],
};
if (out.count < 100) throw new Error(`Liian vähän kameroita (${out.count}), jotain meni vikaan`);
mkdirSync(new URL('../public/', import.meta.url), { recursive: true });
writeFileSync(new URL('../public/cameras.json', import.meta.url), JSON.stringify(out));
console.log(`public/cameras.json: ${out.count} kameraa`);
