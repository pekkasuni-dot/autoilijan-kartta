// Ajonäkymän kartta: MapLibre + Protomaps-pohjakartta (PMTiles R2:ssa, sama kuin Eräkartoissa), tumma tyyli.
// Kulkusuunta ylöspäin (tai valinnan mukaan pohjoinen ylös) ja oma sijainti alakolmanneksessa. Kohteet omana GeoJSON-lähteenään.
import { overlaps } from './fi-pure.js';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { Protocol } from 'pmtiles';
import { layers, namedFlavor } from '@protomaps/basemaps';
import { roadLayers, drawShield, pickShields, shieldNumber, shieldMinZoom, SHIELD_SOURCE } from './roads.js';
import { KIND_STYLE } from './icons.js';
import { TILT_BOTTOM, drawPin, drawCameraPin, drawCircleMark } from './pins.js';
import { bigZoom, sidePairs, dedupeNear } from './declutter-pure.js';
import { themeFor } from './sun-pure.js';

// Sama pohjakartta kuin Eräkartoissa: koko Suomi z0–14 (nimestä huolimatta), R2:n julkinen osoite.
export const PMTILES_URL = import.meta.env.VITE_PMTILES_URL || 'https://pub-4d2201b2ec46455b99c2284bebccfc3b.r2.dev/proto/lappi.pmtiles';
const BG = '#011230'; // logon tausta
const base = new URL('.', location.href).href;

maplibregl.setWorkerUrl(workerUrl);
const protocol = new Protocol({ metadata: true });
maplibregl.addProtocol('pmtiles', protocol.tile);

// Värit logon mukaan (8.12.2026): yönsininen maa, syvänsininen vesi ja sinisävyiset tiet. Tiet jäävät himmeämmiksi
// kuin varoitusmerkit (keltainen/punainen), jotta merkit erottuvat.
const LOGO = {
  background: BG,
  earth: '#0A1C3F',
  water: '#0B3F7A',
  park_a: '#0C2546',
  park_b: '#0C2546',
  wood_a: '#0B2344',
  wood_b: '#0B2344',
  scrub_a: '#0B2142',
  scrub_b: '#0B2142',
  hospital: '#0D2449',
  industrial: '#0C1F44',
  school: '#0D2449',
  zoo: '#0C2546',
  military: '#0C1F44',
  cemetery: '#0C2546',
  beach: '#10294F',
  glacier: '#12305A',
  sand: '#10294F',
  aerodrome: '#0C1F44',
  runway: '#163F6E',
  pedestrian: '#0E2550',
  buildings: '#0E2550',
  highway: '#1C8FD6',
  highway_casing_early: '#071631',
  highway_casing_late: '#071631',
  major: '#1A5E9A',
  major_casing_early: '#071631',
  major_casing_late: '#071631',
  minor_a: '#163F6E',
  minor_b: '#13365F',
  minor_casing: '#071631',
  minor_service: '#12315A',
  minor_service_casing: '#071631',
  link: '#1A5E9A',
  link_casing: '#071631',
  other: '#12315A',
  railway: '#2A4E7E',
  boundaries: '#3A6EA8',
  roads_label_major: '#8DB8E8',
  roads_label_major_halo: '#071631',
  roads_label_minor: '#6E95C4',
  roads_label_minor_halo: '#071631',
  ocean_label: '#6EA8E0',
  city_label: '#B9D6F5',
  city_label_halo: '#071631',
  state_label: '#6E95C4',
  country_label: '#8DB8E8',
  address_label: '#6E95C4',
  subplace_label: '#8DB8E8',
  tunnel_other: '#0F2A4F',
  tunnel_minor: '#0F2A4F',
  tunnel_link: '#134270',
  tunnel_major: '#134270',
  tunnel_highway: '#16649A',
  tunnel_other_casing: '#071631',
  tunnel_minor_casing: '#071631',
  tunnel_link_casing: '#071631',
  tunnel_major_casing: '#071631',
  tunnel_highway_casing: '#071631',
  bridges_other: '#12315A',
  bridges_minor: '#163F6E',
  bridges_link: '#1A5E9A',
  bridges_major: '#1A5E9A',
  bridges_highway: '#1C8FD6',
  bridges_other_casing: '#071631',
  bridges_minor_casing: '#071631',
  bridges_link_casing: '#071631',
  bridges_major_casing: '#071631',
  bridges_highway_casing: '#071631',
  pier: '#0E2550',
  subplace_label_halo: '#071631',
  state_label_halo: '#071631',
  address_label_halo: '#071631',
  landcover: {
    grassland: '#0C2546',
    barren: '#0E2550',
    urban_area: '#0C1F44',
    farmland: '#0C2546',
    glacier: '#12305A',
    scrub: '#0B2142',
    forest: '#0B2344',
  },
};
const base0 = namedFlavor('dark');
// Kartan kirkkaus: kaikkia pohjakartan värejä vaalennetaan HSL-vaaleudella (0 = alkuperäinen tumma logoteema).
// Tekstit pysyvät ennallaan, koska ne ovat jo vaaleita. Pekka 9.12.2026: "kartta on aika tumma".
export const MAP_LIGHT = 0;
const LABEL_RE = /_label$/;
function shade(hex, dl) {
  const n = parseInt(hex.slice(1), 16);
  let [r, g, b] = [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  let h = 0, sat = 0;
  const l0 = (mx + mn) / 2;
  if (mx !== mn) {
    const d = mx - mn;
    sat = l0 > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  const l = Math.min(0.92, l0 + dl);
  const q = l < 0.5 ? l * (1 + sat) : l + sat - l * sat, p = 2 * l - q;
  const f = (t) => {
    t = (t + 1) % 1;
    return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p;
  };
  return '#' + [f(h + 1 / 3), f(h), f(h - 1 / 3)].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
}
export function lighten(obj, dl) {
  if (!dl) return obj;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v && typeof v === 'object') out[k] = lighten(v, dl);
    else out[k] = typeof v === 'string' && v[0] === '#' && !LABEL_RE.test(k) ? shade(v, dl) : v;
  }
  return out;
}
// Luonnonvärit (Pekka 9.12.2026: "metsät vihreitä", ympäristö helpompi hahmottaa). Tiet vaaleina, jotta ne erottuvat
// ja keltaiset kameramerkit eivät sekoitu teihin.
const NATURE_NIGHT = {
  background: '#151A17',
  earth: '#1C211D',
  water: '#23557F',
  wood_a: '#27482E',
  wood_b: '#27482E',
  park_a: '#2A4D31',
  park_b: '#2A4D31',
  scrub_a: '#232F24',
  scrub_b: '#232F24',
  beach: '#2E2C24',
  sand: '#2E2C24',
  buildings: '#2A2E2C',
  highway: '#AFB7BF', // moottoritie vain hieman vaaleampi kuin muut päätiet (Pekka 12.12.: Oulun vt 4 erottui liikaa)
  highway_casing_early: '#101311',
  highway_casing_late: '#101311',
  major: '#9AA3AC',
  major_casing_early: '#101311',
  major_casing_late: '#101311',
  link: '#9AA3AC',
  minor_a: '#4E5650',
  minor_b: '#454C47',
  minor_casing: '#101311',
  minor_service: '#3A403C',
  other: '#3A403C',
  // Alikulut (tunnel) samoilla väreillä hieman himmeämpinä ja sillat kuten tiet (Pekka 12.12.: Porkkalantien alikulku
  // vt 51:n alla näkyi lähes mustana, koska Protomapsin tumman teeman tunneliväri jäi voimaan).
  tunnel_other: '#2F3431',
  tunnel_minor: '#3E4541',
  tunnel_link: '#6B737B',
  tunnel_major: '#6B737B',
  tunnel_highway: '#7D858D',
  tunnel_other_casing: '#101311',
  tunnel_minor_casing: '#101311',
  tunnel_link_casing: '#101311',
  tunnel_major_casing: '#101311',
  tunnel_highway_casing: '#101311',
  bridges_other: '#3A403C',
  bridges_minor: '#4E5650',
  bridges_link: '#9AA3AC',
  bridges_major: '#9AA3AC',
  bridges_highway: '#AFB7BF',
  bridges_other_casing: '#0B0E0C',
  bridges_minor_casing: '#0B0E0C',
  bridges_link_casing: '#0B0E0C',
  bridges_major_casing: '#0B0E0C',
  bridges_highway_casing: '#0B0E0C',
  landcover: { grassland: '#202B21', barren: '#23241F', urban_area: '#202321', farmland: '#212A20', glacier: '#2B2F2D', scrub: '#212A21', forest: '#27482E' },
};
const NATURE_DAY = {
  background: '#E4E2DA',
  earth: '#EDEAE2',
  water: '#8EC3EE',
  wood_a: '#BFDBAF',
  wood_b: '#BFDBAF',
  park_a: '#C9E4BA',
  park_b: '#C9E4BA',
  scrub_a: '#D3E3C2',
  scrub_b: '#D3E3C2',
  highway: '#FFFFFF',
  highway_casing_early: '#8E8A80',
  highway_casing_late: '#8E8A80',
  major: '#FFFFFF',
  major_casing_early: '#ABA69B',
  major_casing_late: '#ABA69B',
  minor_a: '#FFFFFF',
  minor_b: '#FFFFFF',
  minor_casing: '#C9C4B8',
  landcover: { grassland: '#D6E8C8', barren: '#EFEADB', urban_area: '#E3E1DC', farmland: '#E2EDD2', glacier: '#FFFFFF', scrub: '#D3E3C2', forest: '#BFDBAF' },
};
// Rauhallisempi yöteema (Pekka 20.12.: kartta levoton, värit liian erilaiset). Googlen luokittelun ajatus, omat värit:
// maa ja metsä lähes samaa sävyä (metsä aavistuksen vihreämpi), puistot selvempi vihreä, taajama sinertävän harmaa,
// pellot maan värisiä, tiet himmeämmät. Vesi: A tummin (kuten Googlella), B hillitty sininen.
const CALM_NIGHT = (water) => ({
  ...NATURE_NIGHT,
  background: '#182023',
  earth: '#1A2326',
  water,
  wood_a: '#1D2B28',
  wood_b: '#1D2B28',
  park_a: '#21392F',
  park_b: '#21392F',
  scrub_a: '#1C2627',
  scrub_b: '#1C2627',
  beach: '#232A2B',
  sand: '#232A2B',
  buildings: '#2C343C',
  industrial: '#232B31',
  hospital: '#252D35',
  school: '#252D35',
  pedestrian: '#252D35',
  highway: '#98A3AD',
  major: '#7F8A94',
  link: '#7F8A94',
  minor_a: '#38424A',
  minor_b: '#333C43',
  minor_service: '#2E363C',
  other: '#2E363C',
  bridges_highway: '#98A3AD',
  bridges_major: '#7F8A94',
  bridges_link: '#7F8A94',
  bridges_minor: '#38424A',
  bridges_other: '#2E363C',
  landcover: { grassland: '#1C2627', barren: '#1E2528', urban_area: '#252D35', farmland: '#1C2527', glacier: '#2B3236', scrub: '#1C2627', forest: '#1D2B28' },
});
// Päiväversio samalla luokittelulla (Pekka 20.12.): vaalea maa, metsä aavistuksen vihreämpi, puistot selvempi vihreä,
// taajama vaalean sinertävän harmaa, vesi hillitty sininen, tiet valkoiset harmaalla reunalla.
const CALM_DAY = {
  ...NATURE_DAY,
  background: '#E9E8E3',
  earth: '#EFEEE9',
  water: '#A7C6E0',
  wood_a: '#DCE6D3',
  wood_b: '#DCE6D3',
  park_a: '#C7DFBF',
  park_b: '#C7DFBF',
  scrub_a: '#E3E8DA',
  scrub_b: '#E3E8DA',
  buildings: '#DADCE0',
  industrial: '#E4E5E8',
  hospital: '#E6E6EA',
  school: '#E6E6EA',
  pedestrian: '#E6E6EA',
  landcover: { grassland: '#E3E8DA', barren: '#ECEAE3', urban_area: '#E6E7EB', farmland: '#E9EDE1', glacier: '#FFFFFF', scrub: '#E3E8DA', forest: '#DCE6D3' },
};
export const MAP_THEME = 'rauhallinen-a'; // Pekan valinta 20.12.2026 (vesi tummin); aiemmin 'luonto-yo' (9.12.)
const THEMES = {
  sininen: () => ({ ...base0, ...pick(lighten(LOGO, Number(localStorage.getItem('mapLight') ?? MAP_LIGHT)), base0) }),
  'luonto-yo': () => ({ ...base0, ...NATURE_NIGHT, landcover: { ...base0.landcover, ...NATURE_NIGHT.landcover } }),
  'rauhallinen-a': () => { const t = CALM_NIGHT('#101B27'); return { ...base0, ...t, landcover: { ...base0.landcover, ...t.landcover } }; },
  'rauhallinen-b': () => { const t = CALM_NIGHT('#1B3550'); return { ...base0, ...t, landcover: { ...base0.landcover, ...t.landcover } }; },
  'rauhallinen-paiva': () => {
    const b = namedFlavor('light');
    return { ...b, ...CALM_DAY, landcover: { ...b.landcover, ...CALM_DAY.landcover } };
  },
  'luonto-paiva': () => {
    const b = namedFlavor('light');
    return { ...b, ...NATURE_DAY, landcover: { ...b.landcover, ...NATURE_DAY.landcover } };
  },
};
function pick(obj, base) {
  return Object.fromEntries(Object.entries(obj).filter(([k]) => k in base));
}
// Karttavärit asetuksesta (Valikko > Kartta > Karttavärit, Pekka 20.12.): automaattinen (auringon mukaan), vaalea,
// tumma tai sovelluksen värit (logon sininen). Kehittäjän mapTheme ohittaa.
const THEME_OF = { night: 'rauhallinen-a', day: 'rauhallinen-paiva', app: 'sininen' };
export function resolveTheme(pref, date = new Date(), lat, lon) {
  return THEME_OF[themeFor(pref || 'auto', date, lat, lon)];
}
const savedPrefs = (() => {
  try {
    return JSON.parse(localStorage.getItem('prefs')) || {};
  } catch {
    return {};
  }
})();
export const THEME_NAME = THEMES[localStorage.getItem('mapTheme')] ? localStorage.getItem('mapTheme') : resolveTheme(savedPrefs.mapColors);
export const FLAVOR = THEMES[THEME_NAME]();
const flavorLayers = (name) => roadLayers(layers('protomaps', THEMES[name](), { lang: 'fi' }));
if (import.meta.env.DEV) window.__flavor = FLAVOR;

function style(url) {
  const s = { version: 8, glyphs: `${base}fonts/{fontstack}/{range}.pbf`, sprite: `${base}sprites/dark`, sources: {}, layers: [] };
  if (url) {
    s.sources.protomaps = { type: 'vector', url: `pmtiles://${url}`, attribution: '© OpenStreetMap contributors, Protomaps' };
    s.sources[SHIELD_SOURCE] = { type: 'geojson', data: { type: 'FeatureCollection', features: [] } };
    s.layers = roadLayers(layers('protomaps', FLAVOR, { lang: 'fi' }));
  } else {
    s.layers = [{ id: 'bg', type: 'background', paint: { 'background-color': BG } }];
  }
  return s;
}

// Oman sijainnin merkit (Valikko > Kartta > Oma sijainti). Ilman kulkusuuntaa näytetään aina piste.
const ME_SVG = {
  arrow: '<svg viewBox="0 0 40 40" width="52" height="52"><path d="M20 3 33.5 35 20 27.5 6.5 35Z" fill="#02DDFB" stroke="#fff" stroke-width="2.6" stroke-linejoin="round"/></svg>',
  car: '<svg viewBox="0 0 40 40" width="52" height="52"><rect x="10" y="4" width="20" height="32" rx="7" fill="#02DDFB" stroke="#fff" stroke-width="2.4"/><path d="M13.5 13.5q6.5-3 13 0l-1.5 5h-10z" fill="#011230"/><path d="M14.5 28.5h11l1.2 3.5q-6.7 2-13.4 0z" fill="#011230"/></svg>',
  dot: '',
};

// Kameran pisara kallellaan sille puolelle tietä, jolla kamera on (Pekka 19.12., Googlen kameramerkin malli).
// Suomessa kamera on tien oikealla puolella valvontasuuntaansa nähden. Ruudulla oikea puoli = suunta lähellä kartan
// suuntaa (alle 90°). Suunta tuntematon -> pysty. Kuva cam-80~r / cam-80~l (pins.js tilt).
const CAM_TILT = 32;
const TILT_DY = (TILT_BOTTOM * 40) / 56; // kallistetun kuvan lisätila alareunassa kuvan pikseleinä (px 40)
const camBase = [
  'case',
  ['has', 'ctype'],
  ['concat', 'cam-', ['get', 'ctype'], '-', ['to-string', ['coalesce', ['get', 'limit'], 0]]],
  ['has', 'limit'],
  ['concat', 'cam-', ['to-string', ['get', 'limit']]],
  'cam-0',
];
const tiltSide = (b) => ['case', ['<=', ['abs', ['-', ['%', ['+', ['%', ['-', ['get', 'dir'], b], 360], 540], 360], 180]], 90], '~r', '~l'];
function iconImageExpr(bearing) {
  const cam = bearing == null ? camBase : ['case', ['has', 'dir'], ['concat', camBase, tiltSide(bearing)], camBase];
  return ['case', ['all', ['==', ['get', 'kind'], 'camera'], ['any', ['has', 'ctype'], ['has', 'limit'], ['has', 'dir']]], cam, ['==', ['get', 'kind'], 'camera'], camBase, ['concat', 'k-', ['get', 'kind']]];
}
function iconOffsetExpr(bearing) {
  const side = ['match', ['coalesce', ['get', 'side'], 0], -1, ['literal', [-21, 0]], 1, ['literal', [21, 0]], ['literal', [0, 0]]];
  if (bearing == null) return side;
  return ['case', ['all', ['==', ['get', 'kind'], 'camera'], ['has', 'dir']], ['literal', [0, TILT_DY]], side];
}

const PITCH_3D = 55; // kallistus ajosuunta ylös -tilassa (asteina)
const CLUSTER_UNTIL = 9; // tätä kauempaa (pienempi zoom) kohteet ryhmitellään lukumääräpalloiksi
// Pekka 15.12.: koko Suomen näkymä sekava -> kamera- ja tietyöpallot vasta maakuntatasolta, sitä kauempaa vain ajokeli.
const CLUSTER_FROM = 6.5;

const FINLAND = [
  [19.0, 59.6],
  [31.6, 70.1],
];

// Säävaroituksen väri tason mukaan (keltainen / oranssi / punainen).
const AREA_COLOR = { yellow: '#FEB70C', orange: '#FF8C2B', red: '#E8304A' };

export function createMap(container, { onPick, onUserMove, onFollow, onLongPress, northUp: north = false, meIcon = 'arrow' } = {}) {
  let northUp = north;
  const url = localStorage.getItem('pmtilesUrl') || PMTILES_URL;
  let themeNow = THEME_NAME;
  const map = new maplibregl.Map({
    container,
    style: style(url),
    bounds: FINLAND,
    attributionControl: false,
    pitchWithRotate: false,
    touchPitch: false,
    maxZoom: 17.5,
  });
  const ready = new Promise((r) => map.once('load', r));
  // Tienumerokilvet piirretään tarvittaessa (fish:<numero>, ks. roads.js).
  // Kamerakuvat (cam-80, cam-signal-0, ...) piirretään tarvittaessa. MapLibre 6: resolver ennen ruudun piirtoa
  // (styleimagemissing-tapahtuma tulee vasta, kun ruutu on jo piirretty ilman kuvaa).
  map.setMissingStyleImageResolver((id) => {
    if (map.hasImage(id)) return;
    const f = /^fish:(\d+)$/.exec(id);
    const c = /^cam-(?:(signal|user)-)?(\d+)(?:~([lr]))?$/.exec(id);
    const tilt = c?.[3] === 'r' ? CAM_TILT : c?.[3] === 'l' ? -CAM_TILT : 0;
    const img = f ? drawShield(Number(f[1])) : c ? drawCameraPin(Number(c[2]), c[1] || 'speed', 40, tilt) : null;
    if (img) map.addImage(id, img.data, { pixelRatio: img.ratio });
  });
  if (import.meta.env.DEV) window.__map = map; // kehityspalvelimen kuvakaappauksia varten

  // Tienumerokilvet (Pekka 19.12.): valitaan ruudulla näkyvistä teistä enintään sekunnin välein, samaa numeroa
  // vain noin 40 % ruudun korkeuden välein. Ehdokkaat 110 px välein teiden varrelta.
  let shieldAt = 0;
  let shieldTimer = 0;
  let shownShields = [];
  let shieldKey = '';
  const updateShields = () => {
    shieldTimer = 0;
    shieldAt = Date.now();
    if (!map.getSource(SHIELD_SOURCE) || !map.getSource('protomaps')) return;
    const z = map.getZoom();
    if (z < 9) {
      shownShields = [];
      shieldKey = '';
      return map.getSource(SHIELD_SOURCE).setData({ type: 'FeatureCollection', features: [] });
    }
    const { width: W, height: H } = map.getCanvas().getBoundingClientRect();
    const cands = [];
    let feats = [];
    try {
      feats = map.querySourceFeatures('protomaps', { sourceLayer: 'roads' });
    } catch {
      return;
    }
    for (const f of feats) {
      const n = shieldNumber(f.properties);
      if (!n || z < shieldMinZoom(n)) continue;
      const g = f.geometry;
      const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
      for (const line of lines) {
        let acc = 55; // ensimmäinen ehdokas puolen välin päähän
        let prev = null;
        for (const c of line) {
          const p = map.project(c);
          if (prev) {
            const seg = Math.hypot(p.x - prev.x, p.y - prev.y);
            let t = 110 - acc;
            while (t <= seg) {
              const k = t / seg;
              const x = prev.x + (p.x - prev.x) * k, y = prev.y + (p.y - prev.y) * k;
              if (x > 20 && x < W - 20 && y > 40 && y < H - 20) cands.push({ n, x, y });
              t += 110;
            }
            acc = (acc + seg) % 110;
          }
          prev = p;
        }
      }
    }
    // Edelliset kilvet pysyvät maantieteellisesti paikallaan, kun ne ovat yhä ruudulla ja tie näkyy yhä.
    const nums = new Set(cands.map((c) => c.n));
    for (const k of shownShields) {
      if (!nums.has(k.n) || z < shieldMinZoom(k.n)) continue;
      const p = map.project(k.ll);
      if (p.x > 20 && p.x < W - 20 && p.y > 40 && p.y < H - 20) cands.push({ n: k.n, x: p.x, y: p.y, ll: k.ll, keep: true });
    }
    const minSame = Math.max(260, 0.4 * H);
    const picked = pickShields(cands, { origin: [W / 2, H * 0.75], minSame });
    shownShields = picked.map((c) => {
      const ll = c.ll || map.unproject([c.x, c.y]);
      return { n: c.n, ll: [ll.lng ?? ll[0], ll.lat ?? ll[1]] };
    });
    const key = shownShields.map((k) => `${k.n}@${k.ll[0].toFixed(6)},${k.ll[1].toFixed(6)}`).join('|');
    if (key === shieldKey) return;
    shieldKey = key;
    map.getSource(SHIELD_SOURCE).setData({
      type: 'FeatureCollection',
      features: shownShields.map((k, i) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: k.ll }, properties: { n: k.n, rank: i } })),
    });
  };
  const queueShields = () => {
    if (shieldTimer) return;
    shieldTimer = setTimeout(updateShields, Math.max(0, 1000 - (Date.now() - shieldAt)));
  };
  map.on('moveend', queueShields);
  map.on('move', queueShields);
  map.on('sourcedata', (e) => e.sourceId === 'protomaps' && e.isSourceLoaded && queueShields());

  ready.then(() => {
    for (const kind of Object.keys(KIND_STYLE)) {
      const img = drawPin(kind);
      map.addImage(`k-${kind}`, img.data, { pixelRatio: img.ratio });
    }
    map.addSource('items', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, promoteId: 'key' });
    // Huonon ajokelin alueet (Pekka 15.12.): tasavärinen täyttö ilman viivoitusta ja selkeä reunaviiva; täyttö
    // himmenee lähemmäs zoomatessa, jotta tiet näkyvät ajozoomilla. Alueen keskellä pyöreä merkki (ei pisaraa).
    const wx = drawCircleMark('weather', 56);
    map.addImage('wx-mark', wx.data, { pixelRatio: wx.ratio });
    map.addSource('areas', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    // Pekka 15.12.: varoitus koko Suomessa = kymmeniä palloja -> lähekkäiset pallot yhdistetään yhdeksi (ryhmittely).
    map.addSource('area-marks', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, cluster: true, clusterRadius: 100, clusterMaxZoom: 10 });
    map.addLayer({
      id: 'area-fill',
      type: 'fill',
      source: 'areas',
      paint: { 'fill-color': ['get', 'color'], 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 7, 0.2, 11, 0.07] },
    });
    map.addLayer({
      id: 'area-line',
      type: 'line',
      source: 'areas',
      paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 1.5, 10, 2.5], 'line-opacity': 0.95 },
    });
    map.addLayer({
      id: 'area-mark',
      type: 'symbol',
      source: 'area-marks',
      // Pekka 15.12.: koko Suomen näkymässä selvästi isompi (56 px), ajozoomilla 40 px.
      layout: { 'icon-image': 'wx-mark', 'icon-size': ['interpolate', ['linear'], ['zoom'], 4, 1, 7, 0.85, 12, 0.72],
        'icon-allow-overlap': true, 'icon-ignore-placement': true },
    });
    map.addLayer({
      id: 'item-lines',
      type: 'line',
      source: 'items',
      filter: ['==', ['geometry-type'], 'LineString'],
      paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 2, 14, 6], 'line-opacity': 0.8 },
    });
    // Pallo + pompsahdus (Revontulen tapaan): op 0 = pieni pallo, 1 = iso kuvake (feature-state, ks. declutter).
    const op = ['coalesce', ['feature-state', 'op'], 0];
    map.addLayer({
      id: 'item-dots',
      minzoom: CLUSTER_UNTIL,
      type: 'circle',
      source: 'items',
      filter: ['==', ['geometry-type'], 'Point'],
      layout: { 'circle-sort-key': ['-', 0, ['get', 'bz']] },
      paint: {
        // Pallo kasvaa kiekoksi (ylitys easeOutBackista) ja häipyy, kun kuvake tulee esiin.
        'circle-radius': ['+', 5, ['*', 11, op]],
        'circle-color': ['get', 'color'],
        'circle-stroke-color': '#0b1630',
        'circle-stroke-width': 1.5,
        'circle-opacity': ['interpolate', ['linear'], op, 0, 0.95, 0.6, 0.95, 1, 0],
        'circle-stroke-opacity': ['interpolate', ['linear'], op, 0, 0.95, 0.6, 0.95, 1, 0],
      },
    });
    map.addLayer({
      id: 'item-icons',
      minzoom: CLUSTER_UNTIL,
      type: 'symbol',
      source: 'items',
      filter: ['==', ['geometry-type'], 'Point'],
      layout: {
        // Kamera, jonka rajoitus tiedetään: liikennemerkki + kamerasymboli (kuvat piirretään tarvittaessa).
        // Kamerat pisaroina: nopeuskamera cam-80, liikennevalokamera cam-signal-0, ilmoitettu cam-user-60 / cam-user-0.
        'icon-image': iconImageExpr(null),
        'icon-size': ['interpolate', ['linear'], ['zoom'], 6, 0.55, 12, 0.85, 15, 1],
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
        // Pisaran kärki kameran kohtaan.
        'icon-anchor': 'bottom', // merkin kärki kohteen paikkaan
        // Huoltoalue ja huoltoasema samassa paikassa: vierekkäin (declutter-pure sidePairs).
        'icon-offset': iconOffsetExpr(null),
        'icon-rotation-alignment': 'viewport',
        'symbol-sort-key': ['get', 'prio'],
      },
      paint: { 'icon-opacity': ['interpolate', ['linear'], op, 0.5, 0, 1, 1] },
    });
    // Ryhmittely kaukaa katsottuna (Pekka 11.12., Radarbotin tapaan): kamerat ja muut kohteet omina ryhminään,
    // pallossa likimääräinen lukumäärä (10+, 50+). Ajozoomilla (CLUSTER_UNTIL ja lähempänä) kaikki erikseen.
    const IMG = map.getLayoutProperty('item-icons', 'icon-image');
    // Kallistus päivitetään kartan kääntyessä (10° välein).
    let tiltB = null;
    const updateTilt = () => {
      const b = map.getBearing();
      if (tiltB != null && Math.abs(((b - tiltB + 540) % 360) - 180) < 10) return;
      tiltB = b;
      map.setLayoutProperty('item-icons', 'icon-image', iconImageExpr(Math.round(b)));
      map.setLayoutProperty('item-icons', 'icon-offset', iconOffsetExpr(Math.round(b)));
    };
    map.on('rotate', updateTilt);
    updateTilt();
    for (const [id, color] of [['cl-cam', '#FEB70C'], ['cl-oth', '#FF8C2B']]) {
      map.addSource(id, { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, cluster: true, clusterRadius: 64, clusterMaxZoom: CLUSTER_UNTIL - 1 });
      map.addLayer({
        id: `${id}-c`,
        type: 'circle',
        source: id,
        minzoom: CLUSTER_FROM,
        maxzoom: CLUSTER_UNTIL,
        filter: ['has', 'point_count'],
        paint: {
          'circle-color': color,
          'circle-radius': ['step', ['get', 'point_count'], 13, 10, 16, 50, 19],
          'circle-stroke-color': '#fff',
          'circle-stroke-width': 2,
        },
      });
      map.addLayer({
        id: `${id}-n`,
        type: 'symbol',
        source: id,
        minzoom: CLUSTER_FROM,
        maxzoom: CLUSTER_UNTIL,
        filter: ['has', 'point_count'],
        layout: {
          'text-field': ['step', ['get', 'point_count'], ['to-string', ['get', 'point_count']], 10, '10+', 50, '50+', 100, '100+'],
          'text-font': ['Noto Sans Medium'],
          'text-size': 12,
          'text-allow-overlap': true,
        },
        paint: { 'text-color': '#111' },
      });
      map.addLayer({
        id: `${id}-1`,
        type: 'symbol',
        source: id,
        minzoom: CLUSTER_FROM,
        maxzoom: CLUSTER_UNTIL,
        filter: ['!', ['has', 'point_count']],
        layout: { 'icon-image': IMG, 'icon-size': 0.6, 'icon-anchor': 'bottom', 'icon-allow-overlap': true },
      });
      map.on('click', `${id}-c`, async (e) => {
        const f = e.features[0];
        const z = await map.getSource(id).getClusterExpansionZoom(f.properties.cluster_id);
        map.easeTo({ center: f.geometry.coordinates, zoom: Math.max(z, map.getZoom() + 1), duration: 450 });
      });
      map.on('click', `${id}-1`, (e) => map.easeTo({ center: e.features[0].geometry.coordinates, zoom: CLUSTER_UNTIL + 1, duration: 450 }));
    }
    map.on('zoom', () => updateIcons(true));
    // Vain isot kuvakkeet ovat napautettavia; pallosta napautus zoomaa lähemmäs.
    map.on('click', 'item-icons', (e) => {
      const k = e.features.map((f) => f.properties.key).find((key) => isBig(key));
      if (k) onPick?.(k);
    });
    map.on('click', 'item-dots', (e) => {
      if (e.features.some((f) => isBig(f.properties.key))) return;
      map.easeTo({ center: e.lngLat, zoom: map.getZoom() + 2, duration: 400 });
    });
    // Tien viivan napautus avaa saman ikkunan kuin kuvake (Pekka 11.12.). Näkymätön leveä viiva = helppo osua.
    map.addLayer({
      id: 'item-lines-hit',
      type: 'line',
      source: 'items',
      filter: ['==', ['geometry-type'], 'LineString'],
      paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 28 },
    }, 'item-dots');
    // Alueen napautus avaa varoituksen, jos kohdassa ei ole muuta kohdetta.
    map.on('click', 'area-fill', (e) => {
      const hit = map.queryRenderedFeatures(e.point, { layers: ['item-icons', 'item-lines-hit', 'cl-cam-c', 'cl-oth-c', 'cl-cam-1', 'cl-oth-1', 'area-mark'].filter((l) => map.getLayer(l)) });
      if (hit.length) return;
      onPick?.(e.features[0]?.properties?.key);
    });
    map.on('click', 'area-mark', (e) => {
      if (map.queryRenderedFeatures(e.point, { layers: ['item-icons', 'cl-cam-c', 'cl-oth-c'].filter((l) => map.getLayer(l)) }).length) return;
      const f = e.features[0];
      if (f?.properties?.cluster_id != null) {
        // Yhdistetty pallo: lähennetään, kunnes varoitukset erottuvat.
        Promise.resolve(map.getSource('area-marks').getClusterExpansionZoom(f.properties.cluster_id))
          .then((z) => map.easeTo({ center: f.geometry.coordinates, zoom: Math.min(z, 11), duration: 400 }))
          .catch(() => {});
        return;
      }
      onPick?.(f?.properties?.key);
    });
    map.on('click', 'item-lines-hit', (e) => {
      if (map.queryRenderedFeatures(e.point, { layers: ['item-icons'] }).some((f) => isBig(f.properties.key))) return;
      onPick?.(e.features[0]?.properties?.key);
    });
    for (const l of ['item-lines-hit', 'item-icons']) {
      map.on('mouseenter', l, () => (map.getCanvas().style.cursor = 'pointer'));
      map.on('mouseleave', l, () => (map.getCanvas().style.cursor = ''));
    }
  });

  // ---- Harvennus (declutter-pure.js): bz = zoom, josta lähtien iso; op animoidaan feature-statena. ----
  let bz = {};
  let bzSig = '';
  let bzCache = {};
  let pairs = { side: {}, partner: {} };
  let opNow = {};
  let opTgt = {};
  let opAnim = 0;
  const isBig = (key) => map.getZoom() >= (bz[key] ?? Infinity) - 1e-6;
  const ease = (k, up) => {
    if (!up) return 1 - (1 - k) ** 3;
    const c = 1.6, x = k - 1;
    return 1 + (c + 1) * x * x * x + c * x * x; // easeOutBack: pieni ylitys ja asettuminen
  };
  function updateIcons(anim) {
    if (!map.getSource('items')) return;
    const now = performance.now();
    for (const key of Object.keys(bz)) {
      const to = isBig(key) ? 1 : 0;
      const cur = opNow[key] ?? 0;
      const a = opTgt[key];
      if (!anim) {
        opTgt[key] = null;
        opNow[key] = to;
        map.setFeatureState({ source: 'items', id: key }, { op: to });
      } else if (a ? a.to !== to : cur !== to) opTgt[key] = { from: cur, to, t0: now, ms: to ? 420 : 200 };
    }
    if (opAnim || !anim) return;
    const step = (t) => {
      let more = false;
      for (const key of Object.keys(opTgt)) {
        const a = opTgt[key];
        if (!a) continue;
        const k = Math.min(1, (t - a.t0) / a.ms);
        const v = k >= 1 ? a.to : a.from + (a.to - a.from) * ease(k, a.to > a.from);
        opNow[key] = v;
        map.setFeatureState({ source: 'items', id: key }, { op: v });
        if (k < 1) more = true;
        else opTgt[key] = null;
      }
      opAnim = more ? requestAnimationFrame(step) : 0;
    };
    opAnim = requestAnimationFrame(step);
  }

  // Oma sijainti: nuoli (kartta käännetään kulkusuunnan mukaan, joten nuoli osoittaa ylös).
  const el = document.createElement('div');
  el.className = 'me';
  let icon = meIcon;
  let hasDir = false;
  // Pekka 20.12.: nuoli vain navigoidessa; muuten pieni pyöreä piste kuten Googlella.
  let navArrow = false;
  function drawMe() {
    const k = hasDir && navArrow ? icon : 'dot';
    el.dataset.icon = k;
    el.innerHTML = ME_SVG[k] || '';
    // Piste pysyy pyöreänä myös 3D-kallistuksessa (muuten litistyy soikioksi).
    if (typeof me !== 'undefined') me.setPitchAlignment(k === 'dot' ? 'viewport' : 'map');
  }
  const me = new maplibregl.Marker({ element: el, rotationAlignment: 'map' });
  drawMe();

  // Pitkä painallus kartalla (Pekka 20.12., Google Mapsin tapaan): punainen neula ja kohdan tiedot. Kosketuksella
  // 550 ms paikallaan (alle 10 px liikettä), hiirellä oikea painike.
  const pinEl = document.createElement('div');
  pinEl.className = 'drop-pin';
  pinEl.innerHTML = '<svg viewBox="0 0 28 40" width="30" height="43" aria-hidden="true"><path d="M14 39C14 39 2 23.5 2 13.5A12 12 0 0 1 26 13.5C26 23.5 14 39 14 39Z" fill="#E8304A" stroke="#fff" stroke-width="1.6"/><circle cx="14" cy="13.5" r="4.6" fill="#7A0F1F"/></svg>';
  const pin = new maplibregl.Marker({ element: pinEl, anchor: 'bottom' });
  {
    const cv = map.getCanvasContainer();
    let lp = null;
    const cancel = () => {
      if (lp) clearTimeout(lp.t);
      lp = null;
    };
    cv.addEventListener('touchstart', (e) => {
      cancel();
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      const r = cv.getBoundingClientRect();
      const x = t.clientX - r.left, y = t.clientY - r.top;
      lp = { x: t.clientX, y: t.clientY, t: setTimeout(() => {
        lp = null;
        const ll = map.unproject([x, y]);
        onLongPress?.({ lat: ll.lat, lon: ll.lng });
      }, 550) };
    }, { passive: true });
    cv.addEventListener('touchmove', (e) => {
      if (lp && Math.hypot(e.touches[0].clientX - lp.x, e.touches[0].clientY - lp.y) > 10) cancel();
    }, { passive: true });
    cv.addEventListener('touchend', cancel, { passive: true });
    cv.addEventListener('touchcancel', cancel, { passive: true });
    map.on('contextmenu', (e) => onLongPress?.({ lat: e.lngLat.lat, lon: e.lngLat.lng }));
  }
  let meAdded = false;
  let follow = true;
  let lastH = null;
  let fix = null; // viimeisin sijainti {lat, lon, heading, speed, t}
  let bottomInset = 0;
  let shown = null; // näytetty (pehmennetty) {lat, lon, h, zoom}
  let rafId = 0;
  let lastFrame = 0;
  const M_LAT = 111320;
  const angDelta = (a, b) => ((b - a + 540) % 360) - 180;

  function anim(ts) {
    rafId = 0;
    if (!fix || document.hidden) return;
    const dtFrame = Math.min(0.1, lastFrame ? (ts - lastFrame) / 1000 : 0.016);
    lastFrame = ts;
    // Ennuste: viimeisin sijainti + nopeus x aika suuntaan (enintään 1,5 s eteenpäin).
    const age = Math.min(1.5, (ts - fix.t) / 1000);
    let plat = fix.lat;
    let plon = fix.lon;
    if (fix.heading != null && fix.speed > 1) {
      const dist = fix.speed * age;
      const r = (fix.heading * Math.PI) / 180;
      plat += (dist * Math.cos(r)) / M_LAT;
      plon += (dist * Math.sin(r)) / (M_LAT * Math.cos((fix.lat * Math.PI) / 180));
    }
    // Pehmennys kohti ennustetta (aikavakio 0,3 s); iso hyppy (yli 200 m) siirretään heti.
    const jump = Math.abs(plat - shown.lat) * M_LAT > 200 || Math.abs(plon - shown.lon) * M_LAT * 0.5 > 200;
    const k = jump ? 1 : 1 - Math.exp(-dtFrame / 0.3);
    shown.lat += (plat - shown.lat) * k;
    shown.lon += (plon - shown.lon) * k;
    if (fix.heading != null) shown.h = (shown.h + angDelta(shown.h, fix.heading) * (1 - Math.exp(-dtFrame / 0.5)) + 360) % 360;
    const kmh = fix.speed * 3.6;
    const zTarget = kmh < 40 ? 15.5 : kmh < 80 ? 14.5 : 13.5;
    shown.zoom += (zTarget - shown.zoom) * (1 - Math.exp(-dtFrame / 2));
    me.setLngLat([shown.lon, shown.lat]);
    me.setRotation(shown.h);
    // Ajosuunta ylös = kallistettu 3D-näkymä (kuten Google Mapsissa), oma sijainti ruudun alaosassa.
    // Pohjoinen ylös = tasainen kartta. Kallistus vaihtuu pehmeästi (aikavakio 0,4 s).
    const pTarget = northUp ? 0 : PITCH_3D;
    shown.pitch += (pTarget - shown.pitch) * (1 - Math.exp(-dtFrame / 0.4));
    // Sormi kartalla: ei siirretä karttaa, muuten jumpTo katkaisee vedon ennen kuin se ehtii alkaa (palaute 10.12.2026).
    if (follow && !touching) {
      const h = map.getContainer().clientHeight;
      map.jumpTo({
        center: [shown.lon, shown.lat],
        bearing: northUp ? 0 : shown.h,
        pitch: shown.pitch,
        zoom: shown.zoom,
        // bottomInset: navigoinnin alapalkki ei saa peittää omaa sijaintia (Pekka 19.12.).
        padding: { top: Math.round((h - bottomInset) * (northUp ? 0.2 : 0.5)), bottom: bottomInset, left: 0, right: 0 },
      });
    }
    // Silmukka pysähtyy, kun uutta sijaintia ei ole tullut 5 sekuntiin (auto seisoo tai signaali puuttuu).
    if (ts - fix.t < 5000) rafId = requestAnimationFrame(anim);
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && fix && !rafId) {
      lastFrame = 0;
      rafId = requestAnimationFrame(anim);
    }
  });

  let touching = false;
  const cont = map.getCanvasContainer();
  cont.addEventListener('pointerdown', () => (touching = true), { passive: true });
  for (const ev of ['pointerup', 'pointercancel']) window.addEventListener(ev, () => (touching = false), { passive: true });
  cont.addEventListener('touchstart', () => (touching = true), { passive: true });
  window.addEventListener('touchend', (e) => !e.touches.length && (touching = false), { passive: true });
  for (const ev of ['dragstart', 'pitchstart', 'zoomstart', 'rotatestart']) map.on(ev, (e) => {
    if (e.originalEvent) {
      if (follow) {
        follow = false;
        onFollow?.(false);
      }
      onUserMove?.();
    }
  });

  return {
    map,
    ready,
    hasBasemap: !!url,
    setItems(all) {
      ready.then(() => {
        // Huono ajokeli: alue + pyöreä merkki omina tasoinaan (area-*), ei pisaroiden harvennukseen eikä ryhmiin.
        const areaItems = all.filter((it) => it.polys);
        const list = dedupeNear(all.filter((it) => it.kind !== 'weather'));
        const features = [];
        // Lasketaan uudelleen vain, kun kohteet muuttuvat (laskenta ~kymmeniä ms tuhansille kohteille).
        const sig = list.map((it) => it.key).join('|');
        if (sig !== bzSig) {
          bzSig = sig;
          pairs = sidePairs(list);
          bzCache = bigZoom(list.filter((it) => !(it.key in pairs.partner)).map((it) => {
            const mid = it.pts[Math.floor(it.pts.length / 2)];
            return { key: it.key, lat: mid[0], lon: mid[1], prio: (KIND_STYLE[it.kind] || KIND_STYLE.disruption).prio };
          }));
          for (const [s, f] of Object.entries(pairs.partner)) bzCache[s] = bzCache[f];
        }
        const zs = bzCache;
        const drawn = [];
        for (const it of list) {
          const st = KIND_STYLE[it.kind] || KIND_STYLE.disruption;
          const props = { key: it.key, kind: it.kind, color: it.kind === 'camera' ? '#FEB70C' : st.color, prio: st.prio, bz: Math.min(99, zs[it.key] ?? 99) };
          if (it.bearing != null) props.dir = it.bearing;
          if (pairs.side[it.key]) props.side = pairs.side[it.key];
          if (it.kind === 'camera' && it.limit != null) props.limit = it.limit;
          if (it.kind === 'camera' && it.camType && it.camType !== 'speed') props.ctype = it.camType;
          // Viiva tien muotoisena osittain (Pekka 17.12.); merkki pisimmän osan keskelle. Saman tien päällekkäiset
          // tietyöt (eri tiedotteet samasta kohdasta) piirretään vain kerran.
          const parts = (it.lines || []).filter((l) => !overlaps(l, drawn));
          const longest = (it.lines || [])[0];
          const mid = longest ? longest[Math.floor(longest.length / 2)] : it.pts[Math.floor(it.pts.length / 2)];
          features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [mid[1], mid[0]] }, properties: props });
          for (const l of parts) {
            drawn.push(l);
            features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: l.map(([a, b]) => [b, a]) }, properties: props });
          }
        }
        map.getSource('items')?.setData({ type: 'FeatureCollection', features });
        const areas = [];
        for (const it of areaItems) {
          for (const poly of it.polys || []) {
            const ring = poly.map(([a, b]) => [b, a]);
            areas.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: { key: it.key, color: AREA_COLOR[it.level] || AREA_COLOR.yellow } });
          }
        }
        map.getSource('areas')?.setData({ type: 'FeatureCollection', features: areas });
        map.getSource('area-marks')?.setData({
          type: 'FeatureCollection',
          features: areaItems.map((it) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [it.pts[0][1], it.pts[0][0]] }, properties: { key: it.key} })),
        });
        const pts = features.filter((f) => f.geometry.type === 'Point');
        map.getSource('cl-cam')?.setData({ type: 'FeatureCollection', features: pts.filter((f) => f.properties.kind === 'camera') });
        map.getSource('cl-oth')?.setData({ type: 'FeatureCollection', features: pts.filter((f) => f.properties.kind !== 'camera') });
        bz = zs;
        for (const k of Object.keys(opNow)) if (!(k in zs)) delete opNow[k];
        updateIcons(false);
      });
    },
    setMe({ lat, lon, heading, speed }) {
      // Sijainti tulee noin kerran sekunnissa. Nuoli ja kartta liikkuvat sulavasti animaatiosilmukassa (anim),
      // joka ennustaa sijainnin nopeuden ja suunnan perusteella fixien välissä (koeajo 9.12.2026: nuoli töksähteli).
      if (hasDir !== (heading != null)) {
        hasDir = heading != null;
        drawMe();
      }
      fix = { lat, lon, heading, speed: speed || 0, t: performance.now() };
      if (!meAdded) {
        me.setLngLat([lon, lat]).addTo(map);
        meAdded = true;
        shown = { lat, lon, h: heading ?? 0, zoom: map.getZoom(), pitch: map.getPitch() };
      }
      if (!rafId && !document.hidden) rafId = requestAnimationFrame(anim);
    },
    /** Karttavärien vaihto lennossa: pohjakartan tasojen värit uudesta teemasta (ei uutta tyyliä, ei välähdystä). */
    setTheme(name) {
      if (!THEMES[name] || name === themeNow || !url) return;
      themeNow = name;
      ready.then(() => {
        for (const l of flavorLayers(name)) {
          if (!map.getLayer(l.id)) continue;
          for (const [k, v] of Object.entries(l.paint || {})) {
            try {
              map.setPaintProperty(l.id, k, v);
            } catch {
              /* ominaisuus ei käy tasolle */
            }
          }
        }
      });
    },
    themeName: () => themeNow,
    /** Nuoli (navigointi) vai piste (muulloin). */
    setNavArrow(on) {
      if (navArrow === !!on) return;
      navArrow = !!on;
      drawMe();
    },
    /** Merkitty kohta (pitkä painallus, Pekka 20.12.): punainen neula. null = pois. */
    setPin(p) {
      if (!p) return pin.remove();
      pin.setLngLat([p.lon, p.lat]).addTo(map);
    },
    /** Vastasuunnan kohteet (kamerat, ruuhkat) himmeiksi: kohteen suunta yli 90° omasta. */
    setHeading(h) {
      if (h == null || document.hidden) return;
      if (lastH != null && Math.abs(((h - lastH + 540) % 360) - 180) < 10) return;
      lastH = h;
      ready.then(() => {
        const diff = ['abs', ['-', ['%', ['+', ['%', ['-', ['get', 'dir'], h], 360], 540], 360], 180]];
        map.setPaintProperty('item-icons', 'icon-opacity', ['case', ['all', ['has', 'dir'], ['>', diff, 90]], 0.3, 1]);
      });
    },
    setNorthUp(v) {
      northUp = !!v;
      // Animaatiosilmukka hoitaa vaihdon ajon aikana; paikallaan (ei uusia sijainteja) käännetään tässä.
      if (!rafId) map.easeTo({ bearing: northUp ? 0 : (shown?.h ?? map.getBearing()), pitch: northUp ? 0 : PITCH_3D, duration: 500 });
      if (shown && !rafId) shown.pitch = northUp ? 0 : PITCH_3D;
    },
    recenter() {
      follow = true;
      onFollow?.(true);
      if (fix && !rafId) rafId = requestAnimationFrame(anim);
    },
    /** Alareunan peitetty korkeus (px), jonka yläpuolelle oma sijainti sijoitetaan. */
    setBottomInset(px) {
      bottomInset = Math.max(0, Math.round(px || 0));
      if (follow && fix && !rafId) rafId = requestAnimationFrame(anim);
    },
    /** Seuranta pois ohjelmallisesti (reittinäkymä näyttää koko reitin). */
    unfollow() {
      follow = false;
      onFollow?.(false);
      // Seurannan yläreunan täyte pois, muuten koko reitin sovitus (fitBounds) loitontaa liikaa.
      map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
    },
    isFollowing: () => follow,
    setMeIcon(k) {
      icon = k;
      drawMe();
    },
  };
}
