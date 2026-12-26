// Digiroadin tietolajien yhdistäminen (puhdas osa): tielinkit + nopeusrajoitukset + talvirajoitukset -> tieosat ruuduittain.
// Kentät (Tietolajien kuvaus 3/2022): linkki LINK_ID, AJOSUUNTA (2 molemmat, 3 vastaan, 4 digitointisuuntaan), TIENUMERO,
// TIENIMI_SU; rajoitus LINK_ID, ALKU_M, LOPPU_M, VAIK_SUUNT (1 molemmat, 2 digitointisuuntaan, 3 vastaan), ARVO.
import { TILE, encodePts, tileOf } from '../src/digiroad-pure.js';

const KX = (lat) => 111320 * Math.cos((lat * Math.PI) / 180);
const KY = 110540;
const dist = (a, b) => Math.hypot((b[1] - a[1]) * KX(a[0]), (b[0] - a[0]) * KY);

/** Viivan osa mittaväliltä [from, to] metreinä alusta. */
export function slice(pts, from, to) {
  const out = [];
  let m = 0;
  const at = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const len = dist(a, b);
    if (len > 0 && m + len > from && m < to) {
      if (!out.length) out.push(at(a, b, Math.max(0, (from - m) / len)));
      out.push(at(a, b, Math.min(1, (to - m) / len)));
    }
    m += len;
  }
  return out;
}

const group = (rows) => {
  const m = new Map();
  for (const r of rows) (m.get(r.link) ?? m.set(r.link, []).get(r.link)).push(r);
  return m;
};

// Päällekkäisistä (sama kohta ja suunta) valitaan pienempi: varovaisempi.
const valueAt = (rows, m, dir) => {
  let v = 0;
  for (const r of rows) if (m > r.from && m < r.to && (r.dir === 1 || r.dir === dir) && r.kmh && (!v || r.kmh < v)) v = r.kmh;
  return v;
};

/**
 * links: [{link, pts, len, drive, ref, name}], limits/winters: [{link, from, to, dir, kmh}]
 * -> [{ref, name, oneway, f, b, wf, wb, pts}]. Vastaan digitointisuuntaa kulkeva yksisuuntainen käännetään.
 */
export function joinRoads(links, limits, winters) {
  const L = group(limits), W = group(winters);
  const out = [];
  for (const k of links) {
    const ls = L.get(k.link) ?? [], ws = W.get(k.link) ?? [];
    if (!ls.length && !ws.length && !k.ref) continue;
    const geo = k.pts.reduce((s, p, i) => (i ? s + dist(k.pts[i - 1], p) : 0), 0);
    const len = k.len || geo;
    if (!(geo > 0)) continue;
    const cuts = [...new Set([0, len, ...[...ls, ...ws].flatMap((r) => [r.from, r.to])].map((v) => Math.min(len, Math.max(0, Math.round(v * 10) / 10))))].sort((a, b) => a - b);
    let prev = null;
    for (let i = 1; i < cuts.length; i++) {
      if (cuts[i] - cuts[i - 1] < 1) continue;
      const mid = (cuts[i] + cuts[i - 1]) / 2;
      const s = { f: valueAt(ls, mid, 2), b: valueAt(ls, mid, 3), wf: valueAt(ws, mid, 2), wb: valueAt(ws, mid, 3), from: cuts[i - 1], to: cuts[i] };
      // Paikoin talvirajoitus on perusrajoitusta korkeampi (perusrajoitusta laskettu myöhemmin): pienempi jää voimaan.
      if (s.f && s.wf >= s.f) s.wf = 0;
      if (s.b && s.wb >= s.b) s.wb = 0;
      if (prev && prev.f === s.f && prev.b === s.b && prev.wf === s.wf && prev.wb === s.wb) { prev.to = s.to; continue; }
      if (prev) push(prev);
      prev = s;
    }
    if (prev) push(prev);
    function push(s) {
      const pts = slice(k.pts, (s.from / len) * geo, (s.to / len) * geo);
      if (pts.length < 2) return;
      const w = { ref: k.ref || 0, name: k.name || null, oneway: k.drive === 3 || k.drive === 4, f: s.f, b: s.b, wf: s.wf, wb: s.wb, pts };
      if (k.drive === 3) Object.assign(w, { f: s.b, wf: s.wb, pts: pts.reverse() });
      if (w.oneway) { w.b = 0; w.wb = 0; }
      out.push(w);
    }
  }
  return out;
}

const endKey = (p) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`;
const lenOf = (pts) => pts.reduce((s, p, i) => (i ? s + dist(pts[i - 1], p) : 0), 0);
const byEnds = (roads) => {
  const m = new Map();
  for (const r of roads) for (const p of [r.pts[0], r.pts.at(-1)]) {
    const k = endKey(p);
    (m.get(k) ?? m.set(k, []).get(k)).push(r);
  }
  return m;
};

/**
 * Talvirajoituksen lyhyet aukot: Digiroadissa talvirajoitus puuttuu paikoin yksittäiseltä linkiltä (esim. vt 8 Yppäri–Pyhäjoki,
 * 235 m), jolloin näyttö hyppäisi hetkeksi 80 -> 100 -> 80. Aukko (perusrajoitus vähintään 100, enintään maxGap m)
 * täytetään, kun saman tien talvirajoitus on sen molemmissa päissä sama. Alemmat rajoitukset (risteykset) eivät muutu.
 */
export function fillWinterGaps(roads, maxGap = 800) {
  const mine = roads.filter((r) => r.ref);
  const ends = byEnds(mine);
  const missing = (r) => Math.max(r.f, r.b) >= 100 && !r.wf && !r.wb;
  const seen = new Set();
  let filled = 0;
  for (const r0 of mine) {
    if (seen.has(r0) || !missing(r0)) continue;
    const comp = [r0], edge = new Map(); // edge: talvirajoitettu naapuri -> arvo
    let total = 0, open = false;
    seen.add(r0);
    for (let n = 0; n < comp.length; n++) {
      total += lenOf(comp[n].pts);
      for (const p of [comp[n].pts[0], comp[n].pts.at(-1)]) for (const q of ends.get(endKey(p))) {
        if (q === comp[n] || q.ref !== r0.ref) continue;
        if (missing(q)) { if (!seen.has(q)) { seen.add(q); comp.push(q); } }
        else if (q.wf || q.wb) edge.set(q, Math.max(q.wf, q.wb));
        else open = true;
      }
    }
    const v = new Set(edge.values());
    if (open || total > maxGap || edge.size < 2 || v.size !== 1) continue;
    const [kmh] = v;
    for (const r of comp) { if (r.f > kmh) r.wf = kmh; if (r.b > kmh) r.wb = kmh; }
    filled += comp.length;
  }
  return filled;
}

/** Peräkkäiset samanlaiset tieosat yhdeksi (pienempi tiedosto). Vain, kun pisteessä kohtaa tasan kaksi osaa. */
export function mergeRoads(roads) {
  const ends = byEnds(roads);
  const used = new Set();
  const same = (a, b, flip) => a.ref === b.ref && a.name === b.name && a.oneway === b.oneway && !(flip && a.oneway)
    && a.f === (flip ? b.b : b.f) && a.b === (flip ? b.f : b.b) && a.wf === (flip ? b.wb : b.wf) && a.wb === (flip ? b.wf : b.wb);
  const out = [];
  for (const r of roads) {
    if (used.has(r)) continue;
    used.add(r);
    let pts = r.pts;
    for (const tail of [true, false]) {
      let cur = r;
      while (pts.length < 200) {
        const k = endKey(tail ? pts.at(-1) : pts[0]);
        const at = ends.get(k);
        const q = at.length === 2 ? at.find((x) => x !== cur) : null;
        if (!q || used.has(q)) break;
        const flip = tail ? endKey(q.pts[0]) !== k : endKey(q.pts.at(-1)) !== k;
        if (!same(r, q, flip)) break;
        used.add(q);
        cur = q;
        const add = flip ? [...q.pts].reverse() : q.pts;
        pts = tail ? [...pts, ...add.slice(1)] : [...add.slice(0, -1), ...pts];
      }
    }
    out.push({ ...r, pts });
  }
  return out;
}

/** Douglas–Peucker: poistaa pisteet, jotka ovat alle tol m:n päässä suorasta. */
export function simplify(pts, tol = 1.5) {
  const keep = new Set([0, pts.length - 1]);
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const kx = KX(pts[a][0]);
    const dx = (pts[b][1] - pts[a][1]) * kx, dy = (pts[b][0] - pts[a][0]) * KY, l2 = dx * dx + dy * dy;
    let far = tol, at = -1;
    for (let i = a + 1; i < b; i++) {
      const x = (pts[i][1] - pts[a][1]) * kx, y = (pts[i][0] - pts[a][0]) * KY;
      const t = l2 ? Math.max(0, Math.min(1, (x * dx + y * dy) / l2)) : 0;
      const d = Math.hypot(x - t * dx, y - t * dy);
      if (d > far) { far = d; at = i; }
    }
    if (at > 0) { keep.add(at); stack.push([a, at], [at, b]); }
  }
  return pts.filter((_, i) => keep.has(i));
}

/** Tieosat ruutuihin: tie kuuluu jokaiseen ruutuun, jonka sen rajaus koskee. -> Map(avain -> ruutu) */
export function toTiles(roads) {
  const tiles = new Map();
  for (const r of roads) {
    const lats = r.pts.map((p) => p[0]), lons = r.pts.map((p) => p[1]);
    const a = tileOf(Math.min(...lats), Math.min(...lons)), b = tileOf(Math.max(...lats), Math.max(...lons));
    for (let i = a.i; i <= b.i; i++) for (let j = a.j; j <= b.j; j++) {
      const key = `${i}_${j}`;
      const t = tiles.get(key) ?? tiles.set(key, { v: 1, names: [], ways: [] }).get(key);
      let n = -1;
      if (r.name) { n = t.names.indexOf(r.name); if (n < 0) n = t.names.push(r.name) - 1; }
      t.ways.push([r.ref, n, r.oneway ? 1 : 0, r.f, r.b, r.wf, r.wb, encodePts(r.pts)]);
    }
  }
  return tiles;
}

/** Ruudut, jotka ovat enintään yhden ruudun päässä reittiviivasta. */
export function corridorTiles(routes) {
  const keys = new Set();
  for (const pts of routes) for (let n = 1; n < pts.length; n++) {
    const steps = Math.ceil(dist(pts[n - 1], pts[n]) / 2000) || 1;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const c = tileOf(pts[n - 1][0] + (pts[n][0] - pts[n - 1][0]) * t, pts[n - 1][1] + (pts[n][1] - pts[n - 1][1]) * t);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) keys.add(`${c.i + a}_${c.j + b}`);
    }
  }
  return keys;
}

export const tileBox = (key) => { const [i, j] = key.split('_').map(Number); return [i * TILE, j * 2 * TILE, (i + 1) * TILE, (j + 1) * 2 * TILE]; };
