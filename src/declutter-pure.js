// Karttamerkkien harvennus Revontulisovelluksen tapaan (revontulivahti index.html camBigZoom, Pekka 10.12.2026):
// jokaiselle merkille lasketaan etukäteen zoom, josta lähtien se mahtuu isona (ahne sijoittelu tärkeysjärjestyksessä,
// zoom-askelin). Sitä kauempana merkki on pieni pallo; lähemmäs zoomatessa se "pompsahtaa" isoksi eikä enää pienene.

/** Kuvakkeen koko zoomin mukaan (sama kuin icon-size-lauseke map.js:ssä). */
export function iconScale(z) {
  if (z <= 6) return 0.55;
  if (z <= 12) return 0.55 + ((z - 6) / 6) * 0.3;
  if (z <= 15) return 0.85 + ((z - 12) / 3) * 0.15;
  return 1;
}

/**
 * pts = [{ key, lat, lon, prio }] (pienempi prio = tärkeämpi). -> { key: zoom, josta lähtien iso } (Infinity = aina pallo).
 * boxW/boxH = kuvakkeen laatikko täysikokoisena (pisara 40 x 44 px + 2 px väli), step = zoom-askel.
 * Pekka 12.12.: aiemmin neliö 48 px ja askel 0,5 -> merkki jäi palloksi, vaikka tilaa oli selvästi.
 */
export function bigZoom(pts, { boxW = 42, boxH = 46, zMin = 5, zMax = 17, step = 0.25 } = {}) {
  const order = [...pts].sort((a, b) => a.prio - b.prio || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const merc = order.map((p) => {
    const s = Math.sin((p.lat * Math.PI) / 180);
    return [(p.lon + 180) / 360, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)];
  });
  const big = order.map(() => Infinity);
  const done = order.map(() => false);
  for (let z = zMax; z >= zMin - 1e-9; z -= step) {
    const sc = 512 * 2 ** z;
    const bw = boxW * iconScale(z);
    const bh = boxH * iconScale(z);
    const box = Math.max(bw, bh);
    const grid = new Map();
    const free = (x, y) => {
      const gx = Math.floor(x / box), gy = Math.floor(y / box);
      for (let a = gx - 1; a <= gx + 1; a++)
        for (let b = gy - 1; b <= gy + 1; b++)
          for (const [px, py] of grid.get(a * 4194304 + b) || []) if (Math.abs(px - x) < bw && Math.abs(py - y) < bh) return false;
      return true;
    };
    let left = 0;
    order.forEach((p, i) => {
      const x = merc[i][0] * sc, y = merc[i][1] * sc;
      const ok = free(x, y);
      if (ok) {
        const k = Math.floor(x / box) * 4194304 + Math.floor(y / box);
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push([x, y]);
      }
      if (done[i]) return;
      if (ok) big[i] = z;
      else done[i] = true;
      left++;
    });
    if (!left) break;
  }
  return Object.fromEntries(order.map((p, i) => [p.key, big[i]]));
}

/**
 * Huoltoalue ja huoltoasema samassa paikassa (Pekka 10.12.: molemmat näkyviin, mutta ei päällekkäin):
 * parit, joiden etäisyys < maxM. -> { side: { key: -1 | 1 }, partner: { huoltoalueen key: huoltoaseman key } }.
 * Huoltoalue piirretään vasemmalle, huoltoasema oikealle, ja pari tulee isoksi yhdessä.
 */
export function sidePairs(items, maxM = 120) {
  const side = {};
  const partner = {};
  const fuel = items.filter((it) => it.kind === 'fuel');
  for (const s of items) {
    if (s.kind !== 'services') continue;
    const [la, lo] = s.pts[0];
    let best = null;
    let bestD = maxM;
    for (const f of fuel) {
      if (f.key in side) continue;
      const dy = (f.pts[0][0] - la) * 111320;
      const dx = (f.pts[0][1] - lo) * 111320 * Math.cos((la * Math.PI) / 180);
      const d = Math.hypot(dx, dy);
      if (d < bestD) {
        bestD = d;
        best = f;
      }
    }
    if (best) {
      side[s.key] = -1;
      side[best.key] = 1;
      partner[s.key] = best.key;
    }
  }
  return { side, partner };
}

/**
 * Samanlajiset kohteet lähes samassa pisteessä (esim. kamera kummankin ajosuunnan merkintänä): kartalle vain yksi.
 * Muuten toinen jäi ikuisesti pieneksi palloksi ison merkin kärkeen (Pekka 11.12.: "keltaiset pisteet").
 * Pidetään se, jolla on rajoitus tiedossa. -> lista ilman kaksoiskappaleita.
 */
export function dedupeNear(items, maxM = 25) {
  const keep = [];
  const sorted = [...items].sort((a, b) => (b.limit != null) - (a.limit != null));
  for (const it of sorted) {
    if (it.pts.length !== 1) {
      keep.push(it);
      continue;
    }
    const [la, lo] = it.pts[0];
    const dup = keep.some((k) => {
      if (k.kind !== it.kind || k.pts.length !== 1 || (k.camType || 'speed') !== (it.camType || 'speed')) return false;
      const dy = (k.pts[0][0] - la) * 111320;
      const dx = (k.pts[0][1] - lo) * 111320 * Math.cos((la * Math.PI) / 180);
      return Math.hypot(dx, dy) < maxM;
    });
    if (!dup) keep.push(it);
  }
  return keep;
}
