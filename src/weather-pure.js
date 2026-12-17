// Ilmatieteen laitoksen liikennesäävaroitukset (huono ajokeli), CAP 1.2 -syöte (Atom), CC BY 4.0.
// Syöte: https://alerts.fmi.fi/cap/feed/atom_fi-FI.xml. Jokaisessa entryssä on koko CAP-hälytys (<content>).
// Liikennesää tunnistetaan eventCodesta trafficWeather (FMI CAP -profiili v1.0.0). Alueet ovat polygoneja
// "lat,lon lat,lon ...". Värit: keltainen = huono ajokeli, oranssi = erittäin huono, punainen = vaarallinen.
// Jäsennys säännöllisillä lausekkeilla, jotta sama koodi toimii testeissä (node) ja puhelimessa.

export const FMI_FEED = 'https://alerts.fmi.fi/cap/feed/atom_fi-FI.xml';

const LEVEL = {
  yellow: 'Huono ajokeli',
  orange: 'Erittäin huono ajokeli',
  red: 'Liikennekeli on vaarallinen',
};
const LEVEL_FI = { yellow: 'Keltainen', orange: 'Oranssi', red: 'Punainen' };

// Syyt (eventCause) suomeksi. surface = tienpinnan liukkaus -> tiivistelmään "liukkaus".
const CAUSE = {
  snow: ['lumisade'],
  snowOrSleet: ['lumi- tai räntäsade'],
  sleet: ['räntäsade'],
  snowstorm: ['lumimyräkkä'],
  blowingSnow: ['lumipyry'],
  driftingSnow: ['lumen kinostuminen'],
  freezingRain: ['jäätävä sade', true],
  freezingDrizzle: ['jäätävä tihku', true],
  fog: ['sumu'],
  strongWind: ['kova tuuli'],
  fallingTemperature: ['lämpötilan lasku', true],
  risingTemperature: ['lämpötilan nousu', true],
  iceCoveredRoads: ['jäiset tiet', true],
  snowCoveredRoads: ['lumiset tiet', true],
  slushCoveredRoads: ['sohjoiset tiet', true],
  snowRuttedRoads: ['urautuneet tiet', true],
  hoarfrostAffectedRoads: ['kuuraiset tiet', true],
};

const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${name}>`));
  return m ? unxml(m[1].trim()) : '';
};
const tags = (xml, name) => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${name}>`, 'g'))].map((m) => m[1]);
function unxml(s) {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/&amp;/g, '&');
}
function param(info, name) {
  for (const p of tags(info, 'parameter')) if (tag(p, 'valueName') === name) return tag(p, 'value');
  return '';
}
const listFi = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} ja ${a[a.length - 1]}`);

/** "lat,lon lat,lon ..." -> [[lat, lon], ...] */
export function parsePolygon(s) {
  return String(s || '')
    .trim()
    .split(/\s+/)
    .map((p) => p.split(',').map(Number))
    .filter((p) => p.length === 2 && p.every(Number.isFinite));
}

/** Piste monikulmion sisällä (säde-menetelmä). poly = [[lat, lon], ...] */
export function inPolygon(lat, lon, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [yi, xi] = poly[i];
    const [yj, xj] = poly[j];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Merkin paikka: suurimman monikulmion keskipiste, tai sen sisältä löytyvä piste, jos keskipiste jää ulos. */
function markerPoint(polys) {
  let best = null;
  let bestA = -1;
  for (const p of polys) {
    let a = 0;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += p[j][1] * p[i][0] - p[i][1] * p[j][0];
    if (Math.abs(a) > bestA) {
      bestA = Math.abs(a);
      best = p;
    }
  }
  if (!best?.length) return null;
  const lat = best.reduce((s, q) => s + q[0], 0) / best.length;
  const lon = best.reduce((s, q) => s + q[1], 0) / best.length;
  if (inPolygon(lat, lon, best)) return [lat, lon];
  // Keskipiste ulkona (esim. kaareva alue): vaakaviiva keskipisteen korkeudella, pisimmän sisäosuuden keskikohta.
  const xs = [];
  for (let i = 0, j = best.length - 1; i < best.length; j = i++) {
    const [yi, xi] = best[i];
    const [yj, xj] = best[j];
    if (yi > lat !== yj > lat) xs.push(((xj - xi) * (lat - yi)) / (yj - yi) + xi);
  }
  xs.sort((a, b) => a - b);
  let mid = best[0][1];
  let w = -1;
  for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > w) [w, mid] = [xs[i + 1] - xs[i], (xs[i] + xs[i + 1]) / 2];
  return [lat, mid];
}

/**
 * Atom-syöte (teksti) -> voimassa olevat liikennesäävaroitukset kohteina:
 * { key, kind: 'weather', title, summary, level, causes, areas, polys, pts, start, end, text }
 */
export function parseWeather(xml, now = Date.now()) {
  const out = [];
  const seen = new Set();
  let doc = String(xml || '');
  // Jos CAP on upotettu escapattuna tekstinä (&lt;alert&gt;), puretaan ensin.
  if (!/<(?:\w+:)?alert\b/.test(doc) && /&lt;(?:\w+:)?alert\b/.test(doc)) doc = unxml(doc);
  const alerts = tags(doc, 'alert');
  for (const al of alerts) {
    if (/^cancel$/i.test(tag(al, 'msgType'))) continue;
    const infos = tags(al, 'info');
    const info = infos.find((i) => tag(i, 'language') === 'fi-FI') || infos[0];
    if (!info) continue;
    const codes = tags(info, 'eventCode').map((c) => tag(c, 'value'));
    if (!codes.includes('trafficWeather')) continue;
    const start = Date.parse(tag(info, 'onset') || tag(info, 'effective') || tag(al, 'sent'));
    const end = Date.parse(tag(info, 'expires'));
    if (Number.isFinite(end) && end <= now) continue;
    if (Number.isFinite(start) && start > now) continue; // tulevat ohitetaan (vain voimassa olevat kartalle)
    const id = tag(al, 'identifier');
    if (seen.has(id)) continue;
    seen.add(id);
    const color = (param(info, 'color') || '').toLowerCase();
    const level = LEVEL[color] ? color : 'yellow';
    const codesC = param(info, 'eventCause').split(/\s+/).filter(Boolean);
    const causes = codesC.map((c) => CAUSE[c]?.[0] || c);
    const weatherWords = codesC.filter((c) => CAUSE[c] && !CAUSE[c][1]).map((c) => CAUSE[c][0]);
    const slippery = codesC.some((c) => CAUSE[c]?.[1]);
    const words = [...weatherWords, ...(slippery ? ['liukkaus'] : [])];
    const title = LEVEL[level];
    const areas = [];
    const polys = [];
    const areaPolys = {}; // maakunta -> sen monikulmiot (ikkunan "olet täällä")
    for (const ar of tags(info, 'area')) {
      const d = tag(ar, 'areaDesc');
      if (d && !areas.includes(d)) areas.push(d);
      for (const p of tags(ar, 'polygon')) {
        const poly = parsePolygon(unxml(p));
        if (poly.length < 3) continue;
        polys.push(poly);
        if (d) (areaPolys[d] ||= []).push(poly);
      }
    }
    const pt = markerPoint(polys);
    if (!pt) continue;
    out.push({
      key: `w:${id}`,
      kind: 'weather',
      title,
      summary: words.length ? `${title}: ${listFi(words)}` : title,
      level,
      levelFi: LEVEL_FI[level],
      causes,
      areas,
      areaPolys,
      polys,
      pts: [pt],
      start: Number.isFinite(start) ? start : null,
      end: Number.isFinite(end) ? end : null,
      text: [tag(info, 'description'), param(info, 'typicalImpacts')].filter(Boolean).join('\n\n'),
    });
  }
  return out;
}

/** Ensimmäinen varoitus, jonka alueella piste on (vakavin ensin), tai null. */
export function weatherAt(items, lat, lon) {
  const order = { red: 0, orange: 1, yellow: 2 };
  const hits = items.filter((w) => w.kind === 'weather' && w.polys.some((p) => inPolygon(lat, lon, p)));
  hits.sort((a, b) => (order[a.level] ?? 3) - (order[b.level] ?? 3));
  return hits[0] || null;
}

/** Maakunta, jossa piste on (varoituksen alueista), tai null. */
export function areaAt(w, lat, lon) {
  for (const [name, ps] of Object.entries(w.areaPolys || {})) if (ps.some((p) => inPolygon(lat, lon, p))) return name;
  return null;
}
