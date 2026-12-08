// Ajonäkymän kartta: MapLibre + Protomaps-pohjakartta (PMTiles R2:ssa, sama kuin Eräkartoissa), tumma tyyli.
// Kulkusuunta ylöspäin (tai valinnan mukaan pohjoinen ylös) ja oma sijainti alakolmanneksessa. Kohteet omana GeoJSON-lähteenään.
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { Protocol } from 'pmtiles';
import { layers, namedFlavor } from '@protomaps/basemaps';
import { KIND_STYLE, drawIcon } from './icons.js';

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
export const FLAVOR = { ...base0, ...Object.fromEntries(Object.entries(LOGO).filter(([k]) => k in base0)) };
if (import.meta.env.DEV) window.__flavor = FLAVOR;

function style(url) {
  const s = { version: 8, glyphs: `${base}fonts/{fontstack}/{range}.pbf`, sprite: `${base}sprites/dark`, sources: {}, layers: [] };
  if (url) {
    s.sources.protomaps = { type: 'vector', url: `pmtiles://${url}`, attribution: '© OpenStreetMap contributors, Protomaps' };
    s.layers = layers('protomaps', FLAVOR, { lang: 'fi' });
  } else {
    s.layers = [{ id: 'bg', type: 'background', paint: { 'background-color': BG } }];
  }
  return s;
}

const FINLAND = [
  [19.0, 59.6],
  [31.6, 70.1],
];

export function createMap(container, { onPick, onUserMove, northUp: north = false } = {}) {
  let northUp = north;
  const url = localStorage.getItem('pmtilesUrl') || PMTILES_URL;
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
  if (import.meta.env.DEV) window.__map = map; // kehityspalvelimen kuvakaappauksia varten

  ready.then(() => {
    for (const kind of Object.keys(KIND_STYLE)) {
      const img = drawIcon(kind);
      map.addImage(`k-${kind}`, img.data, { pixelRatio: img.ratio });
    }
    map.addSource('items', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({
      id: 'item-lines',
      type: 'line',
      source: 'items',
      filter: ['==', ['geometry-type'], 'LineString'],
      paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 2, 14, 6], 'line-opacity': 0.8 },
    });
    map.addLayer({
      id: 'item-icons',
      type: 'symbol',
      source: 'items',
      filter: ['==', ['geometry-type'], 'Point'],
      layout: {
        'icon-image': ['concat', 'k-', ['get', 'kind']],
        'icon-size': ['interpolate', ['linear'], ['zoom'], 6, 0.55, 12, 0.85, 15, 1],
        'icon-allow-overlap': true,
        'icon-rotation-alignment': 'viewport',
        'symbol-sort-key': ['get', 'prio'],
      },
    });
    map.on('click', 'item-icons', (e) => onPick?.(e.features[0]?.properties?.key));
    map.on('click', 'item-lines', (e) => onPick?.(e.features[0]?.properties?.key));
  });

  // Oma sijainti: nuoli (kartta käännetään kulkusuunnan mukaan, joten nuoli osoittaa ylös).
  const el = document.createElement('div');
  el.className = 'me';
  const me = new maplibregl.Marker({ element: el, rotationAlignment: 'map' });
  let meAdded = false;
  let follow = true;
  let lastH = null;

  for (const ev of ['dragstart', 'pitchstart']) map.on(ev, (e) => {
    if (e.originalEvent) {
      follow = false;
      onUserMove?.();
    }
  });

  return {
    map,
    ready,
    hasBasemap: !!url,
    setItems(list) {
      ready.then(() => {
        const features = [];
        for (const it of list) {
          const st = KIND_STYLE[it.kind] || KIND_STYLE.disruption;
          const props = { key: it.key, kind: it.kind, color: st.color, prio: st.prio };
          if (it.bearing != null) props.dir = it.bearing;
          const mid = it.pts[Math.floor(it.pts.length / 2)];
          features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [mid[1], mid[0]] }, properties: props });
          if (it.pts.length > 1) {
            features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: it.pts.map(([a, b]) => [b, a]) }, properties: props });
          }
        }
        map.getSource('items')?.setData({ type: 'FeatureCollection', features });
      });
    },
    setMe({ lat, lon, heading, speed }) {
      me.setLngLat([lon, lat]);
      el.classList.toggle('dir', heading != null);
      me.setRotation(heading ?? 0); // kartan mukana: kulkusuunta ylös -tilassa osoittaa ylös, pohjoinen ylös -tilassa kulkusuuntaan
      if (!meAdded) {
        me.addTo(map);
        meAdded = true;
      }
      if (!follow || document.hidden) return;
      const kmh = (speed || 0) * 3.6;
      const zoom = kmh < 40 ? 15.5 : kmh < 80 ? 14.5 : 13.5;
      const h = map.getContainer().clientHeight;
      map.easeTo({
        center: [lon, lat],
        bearing: northUp ? 0 : heading ?? map.getBearing(),
        zoom,
        padding: { top: Math.round(h * (northUp ? 0.2 : 0.4)), bottom: 0, left: 0, right: 0 },
        duration: 900,
        easing: (t) => t,
      });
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
      if (northUp) map.easeTo({ bearing: 0, duration: 400 });
    },
    recenter() {
      follow = true;
    },
    isFollowing: () => follow,
  };
}
