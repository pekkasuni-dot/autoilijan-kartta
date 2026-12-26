// Navigoinnin verkkohaut: osoitehaku (Digitransit) ja reitit (openrouteservice, api.heigit.org; vanha api.openrouteservice.org suljettiin 11/2026). Avaimet tulevat käännöksessä
// GitHubin salaisuuksista (VITE_DIGITRANSIT_KEY, VITE_ORS_KEY), eivät ole koodissa. Ilman avainta (kehitys) käytetään
// testidataa, jotta käyttöliittymää voi kokeilla.
import { getJson, postJson } from './http.js';
import { parsePlaces, parseRoutes } from './nav-pure.js';

const DT_KEY = import.meta.env.VITE_DIGITRANSIT_KEY || '';
const ORS_KEY = import.meta.env.VITE_ORS_KEY || '';
const ORS_URL = 'https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson';
export const navTestMode = !DT_KEY || !ORS_KEY;

const TEST_PLACES = [
  { id: 't1', name: 'Rovaniemi', sub: 'Lappi', lat: 66.5039, lon: 25.7294 },
  { id: 't2', name: 'Kemi', sub: 'Lappi', lat: 65.7364, lon: 24.5637 },
  { id: 't3', name: 'Oulun keskusta', sub: 'Oulu', lat: 65.0121, lon: 25.4651 },
  { id: 't4', name: 'Kempele', sub: 'Pohjois-Pohjanmaa', lat: 64.9119, lon: 25.5085 },
  { id: 't5', name: 'Raahe', sub: 'Pohjois-Pohjanmaa', lat: 64.6847, lon: 24.4791 },
  { id: 't6', name: 'Helsinki', sub: 'Uusimaa', lat: 60.1699, lon: 24.9384 },
];

/** Osoite- ja paikkahaku kirjoitettaessa. focus = oma sijainti (lähimmät ensin). */
export async function searchPlaces(text, focus) {
  const q = text.trim();
  if (q.length < 2) return [];
  if (!DT_KEY) return TEST_PLACES.filter((p) => `${p.name} ${p.sub}`.toLowerCase().includes(q.toLowerCase()));
  const f = focus ? `&focus.point.lat=${focus.lat.toFixed(4)}&focus.point.lon=${focus.lon.toFixed(4)}` : '';
  const url = `https://api.digitransit.fi/geocoding/v1/autocomplete?text=${encodeURIComponent(q)}&lang=fi&size=8${f}`;
  return parsePlaces(await getJson(url, { timeout: 8000, headers: { 'digitransit-subscription-key': DT_KEY } }));
}

/** Reitit lähtöpisteestä kohteeseen. pref = 'fastest' | 'shortest'. -> parseRoutes-muoto, nopein ensin. */
export async function fetchRoutes(from, to, pref = 'fastest', via = null) {
  if (!ORS_KEY) return via ? [joinTest(testRoutes(from, via, pref)[0], testRoutes(via, to, pref)[0])] : testRoutes(from, to, pref);
  const body = {
    coordinates: [[from.lon, from.lat], ...(via ? [[via.lon, via.lat]] : []), [to.lon, to.lat]],
    preference: pref,
    instructions: true,
    units: 'm',
    ...(pref === 'fastest' && !via ? { alternative_routes: { target_count: 3, share_factor: 0.6, weight_factor: 1.6 } } : {}),
  };
  // Accept: openrouteservice hylkää pelkän application/json-otsakkeen GeoJSON-vastaukselle (406).
  const opts = { timeout: 15000, headers: { Authorization: ORS_KEY, Accept: 'application/json, application/geo+json; charset=utf-8' } };
  try {
    return parseRoutes(await postJson(ORS_URL, body, opts));
  } catch (e) {
    // Vaihtoehtoiset reitit eivät aina onnistu (esim. yli 100 km); silloin yksi reitti.
    if (!body.alternative_routes) throw e;
    delete body.alternative_routes;
    return parseRoutes(await postJson(ORS_URL, body, opts));
  }
}

/** Ajoaika sekunteina kohteeseen (tietoikkuna, Pekka 19.12.): yksi reitti ilman ohjeita. */
export async function fetchDriveTime(from, to) {
  if (!ORS_KEY) {
    const t = testRoutes(from, to, 'fastest')[0];
    return { dur: t.dur, dist: t.dist };
  }
  const body = { coordinates: [[from.lon, from.lat], [to.lon, to.lat]], preference: 'fastest', instructions: false, units: 'm' };
  const opts = { timeout: 10000, headers: { Authorization: ORS_KEY, Accept: 'application/json, application/geo+json; charset=utf-8' } };
  const r = parseRoutes(await postJson(ORS_URL, body, opts))[0];
  return r ? { dur: r.dur, dist: r.dist } : null;
}

/**
 * Ajoajat (s) ja matkat (m) yhdellä matriisikyselyllä (Pekka 26.12.: pilleririvin kohteet kartalla ajoajan kanssa).
 * Jos dest annetaan (navigointi), palautetaan myös lisäaika: oma -> kohde -> määränpää miinus oma -> määränpää.
 * -> [{ dur, dist, extra }] samassa järjestyksessä kuin list.
 */
const ORS_MATRIX = 'https://api.heigit.org/openrouteservice/v2/matrix/driving-car';
export async function fetchDriveTimes(from, list, dest = null) {
  if (!ORS_KEY) {
    // Testitila: linnuntie x 1,25 nopeudella 70 km/h.
    const est = (a, b) => (Math.hypot((b.lat - a.lat) * 110540, (b.lon - a.lon) * 111320 * Math.cos((a.lat * Math.PI) / 180)) * 1.25);
    return list.map((p) => {
      const dist = est(from, p);
      const extra = dest ? ((dist + est(p, dest) - est(from, dest)) / 19.4) : null;
      return { dur: dist / 19.4, dist, extra };
    });
  }
  const locs = [from, ...list, ...(dest ? [dest] : [])].map((p) => [p.lon, p.lat]);
  const n = list.length;
  const body = {
    locations: locs,
    sources: dest ? [0, ...list.map((_, i) => i + 1)] : [0],
    destinations: dest ? [...list.map((_, i) => i + 1), n + 1] : list.map((_, i) => i + 1),
    metrics: ['duration', 'distance'],
  };
  const r = await postJson(ORS_MATRIX, body, { timeout: 12000, headers: { Authorization: ORS_KEY, Accept: 'application/json' } });
  const D = r?.durations || [], L = r?.distances || [];
  return list.map((_, i) => {
    const dur = D[0]?.[i], dist = L[0]?.[i];
    const extra = dest && D[i + 1]?.[n] != null && D[0]?.[n] != null ? dur + D[i + 1][n] - D[0][n] : null;
    return dur == null ? null : { dur, dist, extra };
  });
}

/** Osoite koordinaateista (merkitty kohta, Pekka 20.12.): { name, sub } tai null. */
export async function reverseGeocode(lat, lon) {
  if (!DT_KEY) return null;
  const url = `https://api.digitransit.fi/geocoding/v1/reverse?point.lat=${lat.toFixed(6)}&point.lon=${lon.toFixed(6)}&size=1&lang=fi&layers=address,street,venue`;
  const list = parsePlaces(await getJson(url, { timeout: 8000, headers: { 'digitransit-subscription-key': DT_KEY } }));
  return list[0] ? { name: list[0].name, sub: list[0].sub } : null;
}

// Kaksi testireittiä peräkkäin (pysähdys välissä).
function joinTest(a, b) {
  const off = a.coords.length;
  return { coords: [...a.coords, ...b.coords.slice(1)], dist: a.dist + b.dist, dur: a.dur + b.dur, steps: [...a.steps.slice(0, -1), ...b.steps.slice(1).map((s) => ({ ...s, at: s.at + off - 1 }))] };
}

// Testireitit: kolme kaarevaa linjaa, ohjeet muutaman kilometrin välein (vain kehitykseen).
function testRoutes(from, to, pref) {
  const mk = (bend, speed, names) => {
    const coords = [];
    const n = 120;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const s = Math.sin(t * Math.PI) * bend;
      coords.push([from.lat + (to.lat - from.lat) * t + s * 0.3, from.lon + (to.lon - from.lon) * t - s]);
    }
    let dist = 0;
    for (let i = 1; i < coords.length; i++) {
      const [a, b] = [coords[i - 1], coords[i]];
      dist += Math.hypot((b[0] - a[0]) * 111320, (b[1] - a[1]) * 111320 * Math.cos((a[0] * Math.PI) / 180));
    }
    const turns = ['depart', 'right', 'slight-left', 'roundabout', 'left', 'arrive'];
    const steps = turns.map((turn, k) => ({ turn, text: '', name: names[k] || '', dist: dist / 5, dur: dist / speed / 5, at: Math.round((k * n) / 5), exit: turn === 'roundabout' ? 2 : null }));
    return { coords, dist, dur: dist / speed, steps };
  };
  const r = [mk(0, 24, ['Siipipeilintie', 'Oulutie, 4, E75', 'Valtatie 4', 'Kemintie', 'Koskikatu', '']), mk(0.35, 23, ['Siipipeilintie', 'Ouluntie', 'Valtatie 20', 'Ranuantie', 'Koskikatu', '']), mk(-0.25, 21, ['Siipipeilintie', 'Rantatie', 'Seututie 847', 'Kemintie', 'Koskikatu', ''])];
  return pref === 'shortest' ? [r.sort((a, b) => a.dist - b.dist)[0]] : r.sort((a, b) => a.dur - b.dur);
}
