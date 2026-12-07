import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from '../scripts/fetch-places.mjs';
import { parsePlaces } from '../src/places-pure.js';

// Sama esimerkki kuin suni-datan autokartta/test_autokartta_kohteet.py: varakopio tuottaa saman sopimuksen.
const OSM = {
  elements: [
    { type: 'node', id: 1, lat: 60.2, lon: 24.9, tags: { highway: 'speed_camera', direction: '90' } },
    { type: 'node', id: 2, lat: 60.2, lon: 24.9, tags: { enforcement: 'maxspeed' } },
    { type: 'node', id: 3, lat: 61.0, lon: 25.0, tags: {} },
    { type: 'relation', id: 4, tags: { enforcement: 'maxspeed' }, members: [{ type: 'node', ref: 3, role: 'device' }] },
    { type: 'way', id: 5, center: { lat: 62.0, lon: 26.0 }, tags: { highway: 'rest_area', name: 'Hirvikangas', toilets: 'yes' } },
    { type: 'node', id: 6, lat: 62.0003, lon: 26.0002, tags: { highway: 'rest_area' } },
    { type: 'node', id: 7, lat: 62.001, lon: 26.0, tags: { amenity: 'fuel' } },
    { type: 'node', id: 8, lat: 63.0, lon: 27.0, tags: { highway: 'services' } },
    { type: 'node', id: 9, lat: 63.01, lon: 27.0, tags: { amenity: 'restaurant' } },
  ],
};

test('varakopio vastaa suni-datan tuotetta', () => {
  const fc = build(OSM, new Date('2026-12-07T00:00:00Z'));
  assert.equal(fc.schema, 'suni.autokartta.kohteet/1');
  assert.equal(fc.generated, '2026-12-07T00:00:00Z');
  assert.deepEqual(
    fc.features.map((f) => f.properties),
    [
      { laji: 'nopeuskamera', osm: 'node/1', suunta: 90 },
      { laji: 'nopeuskamera', osm: 'relation/4' },
      { laji: 'levahdysalue', osm: 'way/5', nimi: 'Hirvikangas', palvelut: ['wc', 'polttoaine'] },
      { laji: 'huoltoalue', osm: 'node/8' },
    ],
  );
  const p = parsePlaces(fc);
  assert.equal(p.cameras.length, 2);
  assert.equal(p.places[0].text, 'Palvelut: WC, polttoaine');
});
