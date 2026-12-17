import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMessages, parseStations, parseDirections, parseStationData, jamsAt, geomPoints, norm, bboxAround } from '../src/fi-pure.js';
import { parsePlaces, isValidPlaces } from '../src/places-pure.js';

const NOW = Date.parse('2026-12-07T12:00:00Z');
const ann = (situationType, title, extra = {}, props = {}) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [24.9, 60.2] },
  properties: {
    situationId: `GUID${Math.random()}`,
    situationType,
    trafficAnnouncementType: 'general',
    announcements: [{ language: 'fi', title, timeAndDuration: { startTime: '2026-12-07T10:00:00Z' }, locationDetails: { roadAddressLocation: { primaryPoint: { roadAddress: { road: 4 } }, direction: 'pos' } }, ...extra }],
    ...props,
  },
});

test('tiedotteet: laji, tie, ohitukset', () => {
  const items = parseMessages(
    {
      features: [
        ann('traffic announcement', 'Tie 4, Kärsämäki. Liikenneonnettomuus.'),
        ann('TRAFFIC_ANNOUNCEMENT', 'Tie 4. Tie suljettu.', {}, { trafficAnnouncementType: 'ACCIDENT_REPORT' }),
        ann('traffic announcement', 'Eläin tiellä'),
        ann('traffic announcement', 'Päättynyt', {}, { trafficAnnouncementType: 'ended' }),
        ann('road work', 'Päällystystyö', { roadWorkPhases: [{ severity: 'high' }] }),
        ann('road work', 'Pientä työtä', { roadWorkPhases: [{ severity: 'low' }] }),
        ann('road work', 'Siltatyö', { features: [{ name: 'Kaista suljettu' }] }),
        ann('road work', 'Vanha', { timeAndDuration: { endTime: '2026-12-01T00:00:00Z' }, roadWorkPhases: [{ severity: 'highest' }] }),
        { type: 'Feature', geometry: null, properties: { situationType: 'traffic announcement', announcements: [{ title: 'x' }] } },
      ],
    },
    NOW,
  );
  // Joulukuussa päällystystyö (vain vakava haitta, alku tuntematon) on talvitauolla, kaistasulku jää.
  assert.deepEqual(items.map((i) => i.kind), ['accident', 'accident', 'disruption', 'roadwork']);
  assert.equal(items[0].road, 4);
  assert.equal(items[0].start, Date.parse('2026-12-07T10:00:00Z'));
  assert.equal(items[0].dirInfo, 'pos');
});

test('geometria pisteiksi ja harvennus', () => {
  assert.deepEqual(geomPoints({ type: 'Point', coordinates: [25, 61] }), [[61, 25]]);
  const line = { type: 'MultiLineString', coordinates: [Array.from({ length: 100 }, (_, i) => [25 + i / 1000, 61])] };
  const p = geomPoints(line, 10);
  assert.equal(p.length, 10);
  assert.deepEqual(p[0], [61, 25]);
  assert.deepEqual(p[9], [61, 25.099]);
  assert.equal(norm('ROAD_WORK'), norm('road work'));
  const b = bboxAround(60, 25);
  assert.ok(b.xMax - b.xMin > 1.9 && b.yMax - b.yMin < 1.0);
});

test('LAM: asemat, suunnat ja ruuhka', () => {
  const st = parseStations({ features: [{ geometry: { coordinates: [24.9, 60.2, 0] }, properties: { id: 23001, name: 'vt4_Kirri', roadAddress: { roadNumber: 4 }, collectionStatus: 'GATHERING' } }, { geometry: { coordinates: [25, 61] }, properties: { id: 2, collectionStatus: 'REMOVED_TEMPORARILY' } }] });
  assert.equal(st.length, 1);
  assert.equal(st[0].road, 4);
  const dirs = parseDirections({ stations: [{ id: 23001, sensorConstantValues: [{ name: 'VVAPAAS1', value: 100 }, { name: 'Tien_suunta', value: 350 }] }] });
  assert.deepEqual(dirs, { 23001: 350 });
  const sv = (o) => ({ sensorValues: Object.entries(o).map(([name, value]) => ({ name, value })) });
  const data = parseStationData(
    sv({
      KESKINOPEUS_5MIN_LIUKUVA_SUUNTA1_VVAPAAS1: 30,
      KESKINOPEUS_5MIN_KIINTEA_SUUNTA1_VVAPAAS1: 40,
      OHITUKSET_5MIN_LIUKUVA_SUUNTA1: 900,
      KESKINOPEUS_5MIN_LIUKUVA_SUUNTA1: 31,
      KESKINOPEUS_5MIN_LIUKUVA_SUUNTA2_VVAPAAS2: 20,
      OHITUKSET_5MIN_LIUKUVA_SUUNTA2: 10, // liian vähän liikennettä
    }),
  );
  const tr = {};
  const j = jamsAt(st[0], 350, data, tr, NOW);
  assert.equal(j.length, 1);
  assert.equal(j[0].bearing, 350);
  assert.match(j[0].text, /31 km\/h, 30 %/);
  // Ilman kiinteää arvoa ruuhka vaatii 3 min.
  const d2 = { 1: { pct: 30, flow: 500 }, 2: { pct: 30, flow: 500 } };
  const tr2 = {};
  assert.equal(jamsAt(st[0], 10, d2, tr2, NOW).length, 0);
  const late = jamsAt(st[0], 10, d2, tr2, NOW + 3 * 60000);
  assert.deepEqual(late.map((x) => x.bearing), [10, 190]);
  assert.equal(jamsAt(st[0], 10, { 1: { pct: 80, flow: 500 }, 2: {} }, tr2, NOW).length, 0);
  assert.deepEqual(Object.keys(tr2), []);
});

test('kiinteä data sopimuksesta', () => {
  const fc = {
    schema: 'suni.autokartta.kohteet/1',
    generated: '2026-12-07T00:00:00Z',
    features: [
      { type: 'Feature', id: 1, geometry: { type: 'Point', coordinates: [24.9, 60.2] }, properties: { laji: 'nopeuskamera', osm: 'node/1' } },
      { type: 'Feature', id: 2, geometry: { type: 'Point', coordinates: [26, 62] }, properties: { laji: 'levahdysalue', osm: 'way/5', nimi: 'Hirvikangas', palvelut: ['wc', 'ruoka'] } },
      { type: 'Feature', id: 3, geometry: { type: 'Point', coordinates: [27, 63] }, properties: { laji: 'huoltoalue', osm: 'node/8' } },
      { type: 'Feature', id: 4, geometry: { type: 'Point', coordinates: [27, 63] }, properties: { laji: 'tuntematon', osm: 'node/9' } },
    ],
  };
  const r = parsePlaces(fc);
  assert.deepEqual(r.cameras, [{ id: 'node/1', lat: 60.2, lon: 24.9, dir: null, limit: null, winter: null, type: 'speed', road: null }]);
  assert.deepEqual(r.places.map((p) => [p.kind, p.title, p.text]), [['rest', 'Hirvikangas', 'Palvelut: WC, ruokailu'], ['services', 'Huoltoalue', '']]);
  assert.equal(isValidPlaces(fc), false); // liian vähän kohteita
});

test('tietyöt: vaihe, työaika, tuleva ja pelkkä nopeusrajoitus', async () => {
  const { roadworkImpacts, inWorkingHours, helsinkiNow } = await import('../src/fi-pure.js');
  // 2026-12-09 ke klo 18.00 Suomen aikaa
  const T = Date.parse('2026-12-09T16:00:00Z');
  assert.deepEqual(helsinkiNow(T), { day: 3, min: 18 * 60 });
  const ph = (o) => ({ roadWorkPhases: [{ severity: 'high', restrictions: [{ type: 'ROAD_CLOSED' }], timeAndDuration: { startTime: '2026-05-01T00:00:00Z', endTime: '2027-10-31T00:00:00Z' }, ...o }] });
  assert.equal(roadworkImpacts(ph({}), '', T), true);
  assert.equal(roadworkImpacts(ph({ timeAndDuration: { startTime: '2027-04-01T00:00:00Z' } }), '', T), 'ei-vaihetta-nyt');
  const days = (s, e) => ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'].map((weekday) => ({ weekday, startTime: s, endTime: e }));
  assert.equal(roadworkImpacts(ph({ workingHours: days('07:00:00', '17:00:00') }), '', T), 'ei-tyoaikaa');
  assert.equal(roadworkImpacts(ph({ workingHours: days('07:00', '20:00') }), '', T), true);
  assert.equal(inWorkingHours([{ weekday: 'TUESDAY', startTime: '22:00', endTime: '06:00' }], Date.parse('2026-12-09T02:00:00Z')), true); // ke 04.00
  assert.equal(inWorkingHours([{ weekday: 'outo' }], T), true);
  const onlySpeed = { roadWorkPhases: [{ severity: 'low', restrictions: [{ type: 'SPEED_LIMIT', restriction: { name: 'Nopeusrajoitus', quantity: 50 } }] }] };
  assert.equal(roadworkImpacts(onlySpeed, 'Nopeusrajoitus 50 km/h', T), 'ei-haittaa');
  const lane = { roadWorkPhases: [{ severity: 'low', restrictions: [{ type: 'SINGLE_LANE_CLOSED' }] }] };
  assert.equal(roadworkImpacts(lane, '', T), true);
  // Talvi (Pekka 15.12.): kesältä jatkuva vaihe (ph alkaa 1.5.) näkyy vain fyysisellä sululla tai liikennevaloilla;
  // saattoajo, kiertotie ja kavennus ovat tauolla. Talvella alkanut vaihe noudattaa tavallisia sääntöjä.
  const old = (restrictions, sev = 'low') => ({ roadWorkPhases: [{ severity: sev, restrictions, timeAndDuration: { startTime: '2026-05-01T00:00:00Z' } }] });
  assert.equal(roadworkImpacts(old([], 'high'), 'Kaistan kavennus', T), 'talvi-tauko');
  assert.equal(roadworkImpacts(old([{ type: 'LANE_NARROWING' }]), '', T), 'talvi-tauko');
  assert.equal(roadworkImpacts(old([{ type: 'ESCORT' }]), 'Saattoajo', T), 'talvi-tauko');
  assert.equal(roadworkImpacts(old([{ type: 'TRAFFIC_LIGHTS' }]), '', T), true);
  assert.equal(roadworkImpacts(old([{ type: 'ESCORT' }]), 'Tie suljettu', T), true);
  assert.equal(roadworkImpacts({ roadWorkPhases: [{ severity: 'high', timeAndDuration: { startTime: '2026-12-01T00:00:00Z' } }] }, '', T), true);
  assert.equal(roadworkImpacts(old([], 'high'), '', Date.parse('2026-06-10T10:00:00Z')), true);
  const skipped = {};
  const items = parseMessages({ features: [ann('road work', 'Tuleva', { timeAndDuration: { startTime: '2026-12-20T00:00:00Z' }, roadWorkPhases: [{ severity: 'high', restrictions: [{ type: 'ROAD_CLOSED' }] }] })] }, T, skipped);
  assert.equal(items.length, 0);
  assert.deepEqual(skipped, { tuleva: 1 });
});

test('tietyön viiva osina: harvennus ja päällekkäisten osien poisto (Pekka 17.12.)', async () => {
  const { geomLines } = await import('../src/fi-pure.js');
  const a = Array.from({ length: 50 }, (_, i) => [25 + i * 0.0003, 65]); // ~14 m välein, ~700 m
  const back = a.map(([x, y]) => [x, y + 0.00005]).reverse(); // toinen ajosuunta 5 m vieressä
  const other = [[25.1, 65.1], [25.11, 65.1]];
  const parts = geomLines({ type: 'MultiLineString', coordinates: [a, back, other] });
  assert.equal(parts.length, 2);
  assert.ok(parts[0].length >= 20 && parts[0].length < 50);
  assert.deepEqual(parts[0].at(-1), [65, 25 + 49 * 0.0003]); // loppupiste säilyy
  assert.deepEqual(parts[1], [[65.1, 25.1], [65.1, 25.11]]);
});
