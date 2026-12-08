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
const BG = '#0b1630';
const base = new URL('.', location.href).href;

maplibregl.setWorkerUrl(workerUrl);
const protocol = new Protocol({ metadata: true });
maplibregl.addProtocol('pmtiles', protocol.tile);

function style(url) {
  const s = { version: 8, glyphs: `${base}fonts/{fontstack}/{range}.pbf`, sprite: `${base}sprites/dark`, sources: {}, layers: [] };
  if (url) {
    s.sources.protomaps = { type: 'vector', url: `pmtiles://${url}`, attribution: '© OpenStreetMap contributors, Protomaps' };
    s.layers = layers('protomaps', { ...namedFlavor('dark'), background: BG }, { lang: 'fi' });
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
