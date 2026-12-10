// Kiinteä data (sopimus suni.autokartta.kohteet/1, suni-data): nopeuskamerat ja levähdys-/huoltoalueet.
// Tuntemattomat kentät ja lajit ohitetaan (sopimuksen versiointisääntö).

export const SCHEMA = 'suni.autokartta.kohteet/1';
export const MIN_FEATURES = 500;
export const MAX_AGE_MS = 7 * 24 * 3600 * 1000; // päivitys kerran viikossa

import { distance } from './engine-pure.js';

export const SERVICES_FUEL_M = 300; // huoltoalue piilotetaan, jos huoltoasema on näin lähellä (Googlen tapaan pelkkä pumppu)

const PALVELU = { wc: 'WC', polttoaine: 'polttoaine', ruoka: 'ruokailu', kahvila: 'kahvila' };

/** Kelpaako tiedosto käyttöön (oikea sopimus ja riittävästi kohteita). */
export function isValidPlaces(fc) {
  return fc?.schema === SCHEMA && Array.isArray(fc.features) && fc.features.length >= MIN_FEATURES;
}

/** -> { cameras: [{ id, lat, lon }], places: [kohde (alerts-pure)] , generated } */
export function parsePlaces(fc) {
  const cameras = [];
  const places = [];
  for (const f of fc?.features || []) {
    const c = f?.geometry?.coordinates;
    const p = f?.properties || {};
    if (f?.geometry?.type !== 'Point' || !Array.isArray(c)) continue;
    const [lon, lat] = c;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (p.laji === 'nopeuskamera') {
      // dir = valvottu kulkusuunta (vain relaatiosta, luotettava), limit = nopeusrajoitus km/h.
      cameras.push({ id: p.osm || `k${f.id}`, lat, lon, dir: Number.isInteger(p.ajosuunta) ? p.ajosuunta : null, limit: Number.isInteger(p.rajoitus) ? p.rajoitus : null, winter: Number.isInteger(p.talvirajoitus) ? p.talvirajoitus : null, type: p.valvonta === 'liikennevalo' ? 'signal' : 'speed' });
    } else if (p.laji === 'huoltoasema') {
      const info = [p.ketju && p.ketju !== p.nimi ? p.ketju : '', p.aukiolo ? `Auki: ${p.aukiolo}` : ''].filter(Boolean);
      places.push({
        key: `osm:${p.osm || f.id}`,
        kind: 'fuel',
        pts: [[lat, lon]],
        bearing: null,
        road: null,
        name: p.nimi || p.ketju || null,
        title: p.nimi || p.ketju || 'Huoltoasema',
        text: info.join('\n'),
        start: null,
        end: null,
        source: 'OpenStreetMap',
      });
    } else if (p.laji === 'levahdysalue' || p.laji === 'huoltoalue') {
      const kind = p.laji === 'levahdysalue' ? 'rest' : 'services';
      const services = (p.palvelut || []).map((x) => PALVELU[x]).filter(Boolean);
      places.push({
        key: `osm:${p.osm || f.id}`,
        kind,
        pts: [[lat, lon]],
        bearing: null,
        road: null,
        name: p.nimi || null,
        title: p.nimi || (kind === 'rest' ? 'Levähdysalue' : 'Huoltoalue'),
        text: services.length ? `Palvelut: ${services.join(', ')}` : '',
        start: null,
        end: null,
        source: 'OpenStreetMap',
      });
    }
  }
  const fuel = places.filter((x) => x.kind === 'fuel');
  const kept = places.filter((x) => x.kind !== 'services' || !fuel.some((f) => distance(x.pts[0][0], x.pts[0][1], f.pts[0][0], f.pts[0][1]) < SERVICES_FUEL_M));
  return { cameras, places: kept, generated: fc?.generated || null };
}
