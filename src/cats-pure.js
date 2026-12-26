// Pilleririvin kohteiden valinta (Pekka 26.12.): navigoidessa reitin varrelta, ajaessa edestä samalta suunnalta,
// paikallaan lähimmät joka suunnasta. Ei verkkoa eikä DOMia (testattava).

const M_LAT = 110540;
const mLon = (lat) => 111320 * Math.cos((lat * Math.PI) / 180);

/** Paikallinen tasokoordinaatti metreinä (x itään, y pohjoiseen) pisteestä o. */
function xy(o, p) {
  return [(p[1] - o[1]) * mLon(o[0]), (p[0] - o[0]) * M_LAT];
}

/**
 * items: [{ pts: [[lat, lon]], ... }], loc [lat, lon].
 * opts.route = { coords, cum, along } (navigointi), opts.heading (ajosuunta asteina, null = paikallaan).
 * -> [{ it, d, mode }] enintään max kpl, d = matka reittiä/suuntaa pitkin tai linnuntietä (m).
 */
export function pickAlong(items, loc, { route = null, heading = null, max = 8, buffer = 1000, far = 80000, near = 50000 } = {}) {
  const out = [];
  if (route?.coords?.length > 1) {
    const { coords, cum, along = 0 } = route;
    // Karkea rajaus: reitin jäljellä olevan osan rajat + 0,02°.
    let s = 90, n = -90, w = 180, e = -180;
    for (let i = 0; i < coords.length; i++) {
      if (cum[i + 1] != null && cum[i + 1] < along) continue;
      const [a, b] = coords[i];
      s = Math.min(s, a); n = Math.max(n, a); w = Math.min(w, b); e = Math.max(e, b);
    }
    const pad = 0.02;
    for (const it of items) {
      const p = it.pts?.[0];
      if (!p || p[0] < s - pad || p[0] > n + pad || p[1] < w - pad * 2 || p[1] > e + pad * 2) continue;
      let best = null;
      for (let i = 0; i < coords.length - 1; i++) {
        if (cum[i + 1] < along) continue;
        const a = coords[i], b = coords[i + 1];
        if ((a[0] - p[0] > 0.02 && b[0] - p[0] > 0.02) || (p[0] - a[0] > 0.02 && p[0] - b[0] > 0.02)) continue;
        const [ax, ay] = xy(p, a), [bx, by] = xy(p, b);
        const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
        const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
        const off = Math.hypot(ax + t * dx, ay + t * dy);
        if (off <= buffer && (!best || off < best.off)) best = { off, at: cum[i] + t * Math.sqrt(l2) };
      }
      if (best && best.at > along) out.push({ it, d: best.at - along, mode: 'route' });
    }
  } else if (heading != null) {
    const h = (heading * Math.PI) / 180;
    const fx = Math.sin(h), fy = Math.cos(h);
    for (const it of items) {
      const p = it.pts?.[0];
      if (!p) continue;
      const [x, y] = xy(loc, p);
      const f = x * fx + y * fy;
      const l = Math.abs(x * fy - y * fx);
      // Käytävä levenee matkan mukaan, koska tie kaartaa: 1 km + 15 % etäisyydestä.
      if (f > 0 && f <= far && l <= buffer + 0.15 * f) out.push({ it, d: Math.hypot(x, y), mode: 'ahead' });
    }
  } else {
    for (const it of items) {
      const p = it.pts?.[0];
      if (!p) continue;
      const [x, y] = xy(loc, p);
      const d = Math.hypot(x, y);
      if (d <= near) out.push({ it, d, mode: 'near' });
    }
  }
  return out.sort((a, b) => a.d - b.d).slice(0, max);
}

/** Ajoaika näytettäväksi kuplassa: "12 min", "1 h 5 min"; lisäaika "+3 min". */
export function fmtTag(sec, plus = false) {
  const m = Math.max(1, Math.round(sec / 60));
  const t = m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
  return plus ? `+${t}` : t;
}
