// Tienumerot ja tiennimet Google Mapsin tapaan (Pekka 10.12.2026).
// Suomalaiset kilvet: valtatie 1–39 punainen kilpi + valkoinen numero, kantatie 40–99 keltainen + musta,
// seututie 100–999 valkoinen + musta. Yhdysteille (1000+) ei kilpeä, kuten Googlellakaan.
// Näkyvyys (Pekka 12.12., mitattu hänen Google Maps -kuvastaan Oulu–Kempele, noin 59 m/pt = zoom 9,1):
// valta- ja kantatiet zoomista 9, seututiet zoomista 11. Pienten teiden nimet tien suuntaisesti zoomista 13.

const REF = ['to-string', ['coalesce', ['get', 'shield_text'], ['get', 'ref'], '']];
// OSM:n ref voi olla "8;E8": otetaan ensimmäinen osa.
const FIRST = ['case', ['>=', ['index-of', ';', REF], 0], ['slice', REF, 0, ['index-of', ';', REF]], REF];
export const ROAD_NUM = ['to-number', FIRST, 0];

const ROAD_KINDS = ['literal', ['highway', 'major_road', 'medium_road', 'minor_road']];

export function shieldColors(n) {
  if (n < 40) return { bg: '#D52B1E', fg: '#FFFFFF', border: '#FFFFFF' };
  if (n < 100) return { bg: '#FFD200', fg: '#111111', border: '#111111' };
  return { bg: '#FFFFFF', fg: '#111111', border: '#111111' };
}

/** Tienumerokilpi canvasille. id-muoto `fish:<numero>`. */
export function drawShield(n) {
  const ratio = 2;
  const t = String(n);
  // Mittasuhteet Googlen kilvestä (Pekka 12.12.): noin 15 pt korkea, numeron korkeus noin 36 % kilvestä.
  const h = 15;
  const w = Math.max(15, 6 + t.length * 5.2);
  const c = document.createElement('canvas');
  c.width = Math.ceil((w + 4) * ratio);
  c.height = Math.ceil((h + 4) * ratio);
  const g = c.getContext('2d');
  g.scale(ratio, ratio);
  const { bg, fg, border } = shieldColors(n);
  g.shadowColor = 'rgba(0,0,0,0.45)';
  g.shadowBlur = 2;
  g.shadowOffsetY = 0.8;
  g.beginPath();
  g.roundRect(2, 1.5, w, h, 3);
  g.fillStyle = border;
  g.fill();
  g.shadowColor = 'transparent';
  g.beginPath();
  g.roundRect(3.2, 2.7, w - 2.4, h - 2.4, 2);
  g.fillStyle = bg;
  g.fill();
  g.fillStyle = fg;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `700 8.5px -apple-system, system-ui, sans-serif`;
  g.fillText(t, 2 + w / 2, 1.5 + h / 2 + 0.5);
  return { data: g.getImageData(0, 0, c.width, c.height), ratio };
}

// Pekka 17.12. ja 19.12.: kilpiä liikaa. MapLibre piirtää viivalle sijoitetun kilven jokaiseen tienpätkään erikseen
// (tiili- ja tieosuuskohtaisesti), eikä sillä ole "sama numero kerran näkymässä" -asetusta. Siksi kilvet valitaan
// itse: ruudulla näkyvistä teistä otetaan ehdokaspisteitä, ja samaa numeroa näytetään vain harvakseltaan
// (lähimmät ajajaa ensin). Kilvet ovat omana GeoJSON-lähteenään 'shields'.
export const SHIELD_SOURCE = 'shields';
function shieldLayer() {
  return {
    id: 'fi_shields',
    type: 'symbol',
    source: SHIELD_SOURCE,
    layout: {
      'icon-image': ['concat', 'fish:', ['to-string', ['get', 'n']]],
      'icon-size': 1.15, // Pekka 19.12.: aavistuksen isommaksi, numero luettavampi ajaessa
      'icon-padding': 6,
      // Päällekkäisyys hoidetaan itse (pickShields); muuten kilvet välkkyvät nimien kanssa ajon aikana (Pekka 19.12.).
      'icon-allow-overlap': true,
      'symbol-sort-key': ['get', 'rank'],
    },
  };
}

/**
 * Kilpien valinta ruudun pisteistä. cands = [{ n, x, y, lng, lat }] (x, y ruudun pikseleinä), origin = ajajan kohta
 * ruudulla. Samalle numerolle vähintään minSame px väli, kaikille minAny px. -> valitut lähimmästä alkaen.
 */
export function pickShields(cands, { origin = [0, 0], minSame = 320, minAny = 56 } = {}) {
  const d0 = (c) => Math.hypot(c.x - origin[0], c.y - origin[1]);
  // Jo näkyvät kilvet (keep) ensin, jotta ne pysyvät paikallaan eivätkä hypi (Pekka 19.12.).
  const sorted = cands.slice().sort((a, b) => (b.keep ? 1 : 0) - (a.keep ? 1 : 0) || d0(a) - d0(b));
  const out = [];
  for (const c of sorted) {
    let ok = true;
    for (const o of out) {
      const d = Math.hypot(c.x - o.x, c.y - o.y);
      if (d < minAny || (o.n === c.n && d < minSame)) {
        ok = false;
        break;
      }
    }
    if (ok) out.push(c);
  }
  return out;
}

/** Tieluokan numeroväli ja näkyvyyden alaraja: valta- ja kantatiet zoomista 9, seututiet 11. */
export const shieldMinZoom = (n) => (n < 100 ? 9 : n < 1000 ? 11 : Infinity);
const refNum = (v) => {
  const n = parseInt(String(v ?? '').split(';')[0], 10);
  return Number.isInteger(n) && n > 0 ? n : 0;
};
export const ROAD_KIND_SET = new Set(['highway', 'major_road', 'medium_road', 'minor_road']);
/** Tien ominaisuuksista kilven numero tai 0 (ei kilpeä: ramppi, yhdystie tai tuntematon). */
export function shieldNumber(props) {
  if (!ROAD_KIND_SET.has(props?.kind) || props?.is_link) return 0;
  const n = refNum(props?.shield_text ?? props?.ref);
  return n > 0 && n < 1000 ? n : 0;
}

/**
 * Muokkaa Protomapsin tasot: oma kilpitaso Protomapsin harmaiden kilpien tilalle, nimet tien suuntaisesti
 * pienille teille zoomista 13 (Protomapsissa vasta 15) ja numeroiduille teille vain kilpi, ei nimeä (Googlen tapaan).
 */
export function roadLayers(layers) {
  const out = [];
  for (const l of layers) {
    if (l.id === 'roads_shields') continue;
    if (l.id === 'roads_labels_minor' || l.id === 'roads_labels_major') {
      const minor = l.id === 'roads_labels_minor';
      out.push({
        ...l,
        minzoom: minor ? 13 : 11.5,
        filter: ['all', ['in', ['get', 'kind'], ['literal', minor ? ['minor_road', 'other'] : ['highway', 'major_road', 'medium_road']]], ['any', ['==', ROAD_NUM, 0], ['>=', ROAD_NUM, 1000]]],
        // Googlen tapaan vaalea teksti ja tumma reunus, luettava myös tummalla kartalla.
        paint: { ...l.paint, 'text-color': minor ? '#D5DDE8' : '#EEF2F7', 'text-halo-color': 'rgba(8,14,24,0.85)', 'text-halo-width': 1.6 },
        layout: { ...l.layout, 'text-size': ['interpolate', ['linear'], ['zoom'], 13, 11, 17, 14], 'text-max-angle': 30, 'symbol-spacing': 350 },
      });
      continue;
    }
    out.push(l);
  }
  // Kilvet kaikkien muiden symbolien (paikannimet) alle, mutta tiemerkintöjen päälle: lisätään loppuun ennen omia tasoja.
  out.push(shieldLayer());
  return out;
}
