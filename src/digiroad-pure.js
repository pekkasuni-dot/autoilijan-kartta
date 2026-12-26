// Digiroadin (Väylävirasto, CC BY 4.0) tieruudut: tiedoston muoto ja purku. Ruudut tehdään valmiiksi skriptillä
// scripts/fetch-digiroad.mjs, joten ajon aikana ei tarvita hakupalvelua. Puretut tiet ovat samaa muotoa kuin
// limits-pure.js:n parseWays palauttaa, joten sovitus (matchLimit, matchRoad) on yhteinen.
//
// Ruutu: { v: 1, names: [...], ways: [[tienumero|0, nimi (indeksi)|-1, yksisuuntainen 0|1, eteen, taakse, talvi eteen, talvi taakse, pisteet]] }
// Rajoitus 0 = ei tiedossa. Pisteet: [lat, lon, dlat, dlon, ...] kokonaislukuina (1e-5 astetta, noin 1 m).
export const TILE = 0.1; // astetta leveyttä; pituus kaksinkertainen
const Q = 1e5;

export function tileOf(lat, lon) {
  const i = Math.floor(lat / TILE + 1e-9);
  const j = Math.floor(lon / (2 * TILE) + 1e-9);
  return { key: `${i}_${j}`, i, j };
}

export function encodePts(pts) {
  const out = [];
  let la = 0, lo = 0;
  for (const [lat, lon] of pts) {
    const a = Math.round(lat * Q), o = Math.round(lon * Q);
    if (out.length && a === la && o === lo) continue;
    out.push(a - la, o - lo);
    la = a; lo = o;
  }
  return out;
}

export function decodePts(d) {
  const pts = [];
  let la = 0, lo = 0;
  for (let i = 0; i + 1 < d.length; i += 2) {
    la += d[i]; lo += d[i + 1];
    pts.push([la / Q, lo / Q]);
  }
  return pts;
}

/** Ruudun tiedosto -> tiet limits-pure.js:n muodossa. */
export function parseTile(tile, key = '') {
  if (tile?.v !== 1 || !Array.isArray(tile.ways)) return [];
  return tile.ways.map(([ref, name, oneway, f, b, wf, wb, d], n) => {
    const tags = {};
    if (f) tags['maxspeed:forward'] = String(f);
    if (b) tags['maxspeed:backward'] = String(b);
    if (wf) tags['maxspeed:forward:winter'] = String(wf);
    if (wb) tags['maxspeed:backward:winter'] = String(wb);
    return { id: `dr${key}/${n}`, src: 'digiroad', rail: false, oneway: !!oneway, tags, ref: ref || null, name: tile.names?.[name] ?? null, pts: decodePts(d) };
  });
}

/**
 * Digiroad ensin, OpenStreetMap täydentää: OSM:n tie valitaan vain, kun Digiroadissa ei ole sopivaa tietä tai
 * OSM:n tie on selvästi (yli 10 m) lähempänä, esim. rinnakkaiskatu, jota Digiroadin ruudussa ei ole.
 */
export function preferDigiroad(dr, osm, marginM = 10) {
  if (!dr) return osm ?? null;
  if (!osm) return dr;
  return osm.d + marginM < dr.d ? osm : dr;
}
