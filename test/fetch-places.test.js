import test from 'node:test';
import assert from 'node:assert/strict';
import { build, limitOf } from '../scripts/fetch-places.mjs';
import { parsePlaces } from '../src/places-pure.js';

// Sama esimerkki kuin suni-datan autokartta/test_autokartta_kohteet.py: varakopio tuottaa saman sopimuksen.
const OSM = {
  elements: [
    { type: 'node', id: 1, lat: 60.2, lon: 24.9, tags: { highway: 'speed_camera', direction: '90' } },
    { type: 'node', id: 2, lat: 60.2, lon: 24.9, tags: { enforcement: 'maxspeed' } },
    { type: 'node', id: 3, lat: 61.0, lon: 25.0, tags: {} },
    { type: 'node', id: 31, lat: 60.995, lon: 25.0, tags: {} },
    { type: 'relation', id: 4, tags: { enforcement: 'maxspeed' }, members: [{ type: 'node', ref: 3, role: 'device' }, { type: 'node', ref: 31, role: 'from' }] },
    { type: 'way', id: 40, tags: { highway: 'primary', maxspeed: '80' }, geometry: [{ lat: 60.99, lon: 25.0001 }, { lat: 61.01, lon: 25.0001 }] },
    { type: 'way', id: 41, tags: { highway: 'primary', maxspeed: 'FI:urban' }, geometry: [{ lat: 60.2, lon: 24.8 }, { lat: 60.2, lon: 24.85 }] },
    { type: 'way', id: 5, center: { lat: 62.0, lon: 26.0 }, tags: { highway: 'rest_area', name: 'Hirvikangas', toilets: 'yes' } },
    { type: 'node', id: 6, lat: 62.0003, lon: 26.0002, tags: { highway: 'rest_area' } },
    { type: 'node', id: 7, lat: 62.001, lon: 26.0, tags: { amenity: 'fuel' } },
    { type: 'node', id: 8, lat: 63.0, lon: 27.0, tags: { highway: 'services' } },
    { type: 'node', id: 9, lat: 63.01, lon: 27.0, tags: { amenity: 'restaurant' } },
    { type: 'node', id: 10, lat: 64.0, lon: 25.0, tags: { amenity: 'fuel', brand: 'Neste', name: 'Neste Oulu', opening_hours: '24/7' } },
    { type: 'way', id: 11, center: { lat: 64.0002, lon: 25.0002 }, tags: { amenity: 'fuel' } },
  ],
};

test('varakopio vastaa suni-datan tuotetta', () => {
  const fc = build(OSM, new Date('2026-12-07T00:00:00Z'));
  assert.equal(fc.schema, 'suni.autokartta.kohteet/1');
  assert.equal(fc.generated, '2026-12-07T00:00:00Z');
  assert.deepEqual(
    fc.features.map((f) => f.properties),
    [
      { laji: 'nopeuskamera', osm: 'relation/4', ajosuunta: 0, rajoitus: 80 },
      { laji: 'nopeuskamera', osm: 'node/1', suunta: 90, ajosuunta: 270 },
      { laji: 'levahdysalue', osm: 'way/5', nimi: 'Hirvikangas', palvelut: ['wc', 'polttoaine'] },
      { laji: 'huoltoalue', osm: 'node/8' },
      { laji: 'huoltoasema', osm: 'node/10', nimi: 'Neste Oulu', ketju: 'Neste', aukiolo: '24/7' },
      { laji: 'huoltoasema', osm: 'node/7' },
    ],
  );
  const p = parsePlaces(fc);
  assert.equal(p.cameras.length, 2);
  assert.equal(p.places[0].text, 'Palvelut: WC, polttoaine');
});

test('nopeusrajoituksen tulkinta', () => {
  assert.deepEqual(['80', '60 km/h', 'FI:urban', 'none', '30 mph', null].map(limitOf), [80, 60, 50, null, null, null]);
});

test('kameran rajoitus: pääväylän pienin rajoitus 35 m:n sisällä', () => {
  const osm = {
    elements: [
      { type: 'node', id: 900, lat: 64.3, lon: 24.5, tags: { highway: 'speed_camera' } },
      // Pääväylä kahtena pätkänä: 100 (lähin, 5 m) ja 80 (20 m). Risteävä pikkutie 50 (2 m).
      { type: 'way', id: 901, tags: { highway: 'trunk', maxspeed: '100' }, geometry: [{ lat: 64.3, lon: 24.50009 }, { lat: 64.31, lon: 24.50009 }] },
      { type: 'way', id: 902, tags: { highway: 'trunk', maxspeed: '80' }, geometry: [{ lat: 64.29, lon: 24.5004 }, { lat: 64.3, lon: 24.5004 }] },
      { type: 'way', id: 903, tags: { highway: 'residential', maxspeed: '50' }, geometry: [{ lat: 64.30002, lon: 24.49 }, { lat: 64.30002, lon: 24.51 }] },
    ],
  };
  const cam = build(osm, new Date('2026-12-09T00:00:00Z')).features.find((f) => f.properties.laji === 'nopeuskamera');
  assert.equal(cam.properties.rajoitus, 80);
});

test('kameran talvirajoitus maxspeed:conditional-tagista', () => {
  const osm = {
    elements: [
      { type: 'node', id: 910, lat: 64.45979, lon: 24.257995, tags: { highway: 'speed_camera' } },
      { type: 'way', id: 144197326, tags: { highway: 'trunk', maxspeed: '100', 'maxspeed:conditional': '80 @ winter' }, geometry: [{ lat: 64.455, lon: 24.25 }, { lat: 64.465, lon: 24.266 }] },
    ],
  };
  const cam = build(osm, new Date('2026-12-09T00:00:00Z')).features.find((f) => f.properties.laji === 'nopeuskamera');
  assert.equal(cam.properties.rajoitus, 100);
  assert.equal(cam.properties.talvirajoitus, 80);
});

test('kameran ajosuunta omista tageista: forward/backward tien mukaan, asteet = kameran katsesuunta + 180', async () => {
  const { camDriveDir } = await import('../scripts/fetch-places.mjs');
  const roads = [{ s: 60.99, w: 25.0, n: 61.01, e: 25.0002, g: [{ lat: 60.99, lon: 25.0001 }, { lat: 61.01, lon: 25.0001 }], lim: 80, rank: 2 }];
  // forward/backward vain, kun tien puoli tai yksisuuntaisuus vahvistaa sen (Pekka 26.12.)
  assert.equal(camDriveDir({ direction: 'forward' }, 61.0, 25.0001, roads), null);
  assert.equal(camDriveDir({ direction: 'forward' }, 61.0, 25.00025, roads), 0); // tolppa tien itäpuolella = pohjoiseen ajavan oikealla
  assert.equal(camDriveDir({ direction: 'backward' }, 61.0, 25.00025, roads), null);
  assert.equal(camDriveDir({ direction: 'backward' }, 61.0, 24.99995, roads), 180);
  assert.equal(camDriveDir({ direction: '170' }, 61.0, 25.00025, roads), 0);
  assert.equal(camDriveDir({ direction: '170' }, 61.0, 24.99995, roads), null); // ristiriita -> molemmat suunnat
  const oneway = [{ ...roads[0], oneway: true }];
  assert.equal(camDriveDir({ direction: '170' }, 61.0, 25.0001, oneway), 0);
  assert.equal(camDriveDir({ direction: '350' }, 61.0, 25.0001, oneway), null);
  assert.equal(camDriveDir({ direction: '170' }, 61.0, 25.0001, roads), 0); // katsoo etelään -> valvoo pohjoiseen ajavia
  assert.equal(camDriveDir({ direction: 'S' }, 61.0, 25.0001, roads), 0);
  assert.equal(camDriveDir({ direction: 'abc' }, 61.0, 25.0001, roads), null);
  assert.equal(camDriveDir({}, 61.0, 25.0001, roads), null);
});

test('leirintä- ja matkailuvaunualueet: vain nimetyt ja julkiset', () => {
  const fc = build({ elements: [
    { type: 'way', id: 20, center: { lat: 65.0, lon: 25.5 }, tags: { tourism: 'camp_site', name: 'Nallikari Camping', website: 'https://example.fi' } },
    { type: 'node', id: 21, lat: 65.0003, lon: 25.5, tags: { tourism: 'camp_site', name: 'Nallikari' } },
    { type: 'node', id: 22, lat: 65.1, lon: 25.5, tags: { tourism: 'camp_site', name: 'Laavu', backcountry: 'yes' } },
    { type: 'node', id: 23, lat: 65.2, lon: 25.5, tags: { tourism: 'camp_site' } },
    { type: 'node', id: 24, lat: 65.3, lon: 25.5, tags: { tourism: 'caravan_site', name: 'Vaunualue', opening_hours: 'May-Sep' } },
  ] }, new Date('2026-12-15T00:00:00Z'));
  assert.deepEqual(fc.features.map((f) => f.properties), [
    { laji: 'leirintaalue', osm: 'way/20', nimi: 'Nallikari Camping', www: 'https://example.fi' },
    { laji: 'matkailuvaunualue', osm: 'node/24', nimi: 'Vaunualue', aukiolo: 'May-Sep' },
  ]);
  const p = parsePlaces(fc).places;
  assert.deepEqual(p.map((x) => [x.kind, x.title]), [['camp', 'Nallikari Camping'], ['caravan', 'Vaunualue']]);
});

// Pekka 26.12.: kamera kartalla, mutta varoitus jäi tulematta. Ajetaan kameran ohi molempiin suuntiin tiellä 8.
async function passes(elements, road = 8) {
  const { createEngine } = await import('../src/engine-pure.js');
  const cams = parsePlaces(build({ elements })).cameras;
  return [1, -1].map((s) => {
    const e = createEngine(cams);
    let n = 0;
    for (let k = -30; k < 30; k++) n += e.update({ latitude: 64.5 + s * k * 0.0003, longitude: 24.2, speed: 22, bearing: s > 0 ? 0 : 180, road, time: k * 1000 }).warnings.length;
    return n;
  });
}
const vt8 = (tags = {}) => ({ type: 'way', id: 9, tags: { highway: 'trunk', ref: '8', maxspeed: '80', ...tags }, geometry: [{ lat: 64.4, lon: 24.2 }, { lat: 64.6, lon: 24.2 }] });
const pole = (lon = 24.2001, tags = {}) => ({ type: 'node', id: 1, lat: 64.5, lon, tags: { highway: 'speed_camera', ...tags } });
const from = { type: 'node', id: 2, lat: 64.498, lon: 24.2 };
const to = { type: 'node', id: 3, lat: 64.502, lon: 24.2 };
const rel = (id, a, b) => ({ type: 'relation', id, tags: { enforcement: 'maxspeed' }, members: [{ type: 'node', role: 'device', ref: 1 }, { type: 'node', role: 'from', ref: a }, { type: 'node', role: 'to', ref: b }] });

test('molempiin suuntiin valvova tolppa varoittaa kumpaankin suuntaan', async () => {
  assert.deepEqual(await passes([pole(), from, to, rel(1, 2, 3), rel(2, 3, 2), vt8()]), [1, 1]);
  assert.deepEqual(await passes([pole(), from, to, rel(1, 2, 3), vt8()]), [1, 0]);
});

test('tienumero ilman maxspeed-tagia ja kauempana tien keskilinjasta', async () => {
  assert.deepEqual(await passes([pole(), vt8({ maxspeed: undefined })]), [1, 1]);
  assert.deepEqual(await passes([pole(24.20094), vt8()]), [1, 1]); // 45 m
});

test('kadun kamera 45 m valtatiestä ei varoita valtatiellä', async () => {
  const street = { type: 'way', id: 10, tags: { highway: 'residential', maxspeed: '40' }, geometry: [{ lat: 64.4, lon: 24.20095 }, { lat: 64.6, lon: 24.20095 }] };
  assert.deepEqual(await passes([pole(24.20094), vt8(), street]), [0, 0]);
});
