import test from 'node:test';
import assert from 'node:assert/strict';
import { detailModel, parseDesc, workingHoursFi, rangeFi, compassFi } from '../src/details-pure.js';

const NOW = Date.parse('2026-12-11T13:00:00Z');

test('parseDesc: Fintrafficin vakiorivit, linkkirivi pois', () => {
  const p = parseDesc('Tie 148 välillä Hyrylä - Sköldvik.\nTarkempi paikka: Paikasta Lahdentie 600 m, vaikutusalue 800 m, suuntaan Nikkiläntie.\nLiikenne- ja kelitiedot verkossa: https://liikennetilanne.fintraffic.fi/');
  assert.deepEqual(p, { segment: 'Tie 148 välillä Hyrylä - Sköldvik', place: 'Lahdentie 600 m, suuntaan Nikkiläntie', length: '800 m' });
});

test('workingHoursFi ja rangeFi', () => {
  const wd = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'].map((weekday) => ({ weekday, startTime: '07:00', endTime: '18:00' }));
  assert.equal(workingHoursFi([...wd, { weekday: 'SATURDAY', startTime: '09:00', endTime: '15:30' }]), 'ma–pe 7–18, la 9–15.30');
  assert.equal(rangeFi(Date.parse('2026-10-11T21:00:00Z'), Date.parse('2026-12-31T21:59:00Z'), NOW), '12.10. – 31.12.2026');
  assert.equal(compassFi(350), 'pohjoiseen');
});

test('detailModel: tietyö Pekan esimerkistä', () => {
  const m = detailModel({
    kind: 'roadwork', road: 148, title: 'Tie 148, Sipoo, Kerava. Tietyö.', text: 'x',
    start: Date.parse('2026-10-11T21:00:00Z'), end: Date.parse('2026-12-31T21:59:00Z'),
    detail: {
      desc: 'Tie 148 välillä Hyrylä - Sköldvik.\nTarkempi paikka: Paikasta Lahdentie 600 m, vaikutusalue 800 m, suuntaan Nikkiläntie.',
      feats: [{ name: 'Nopeusrajoitus', q: 50, unit: 'km/h' }, { name: 'Liikenne ohjataan vuorotellen tapahtumapaikan ohi', q: null }],
      restr: ['SINGLE_ALTERNATE_LINE_TRAFFIC', 'INTERMITTENT_SHORT_TERM_STOPS', 'NARROW_LANES', 'SPEED_LIMIT'],
      hours: [],
    },
    info: { phases: [] },
  }, { distTxt: '2,4 km', now: NOW });
  assert.equal(m.title, 'Tietyö, tie 148');
  assert.equal(m.sub, 'Hyrylä – Sköldvik · 2,4 km edessä');
  assert.equal(m.key, 'Nopeusrajoitus 50 km/h');
  assert.deepEqual(m.chips, ['Vuorottelu', 'Pysäytyksiä', 'Kavennetut kaistat']);
  assert.deepEqual(m.rows.map((r) => r[0]), ['Sijainti', 'Pituus', 'Voimassa']);
});

test('detailModel: kamera ja huoltoalue', () => {
  const c = detailModel({ kind: 'camera', camType: 'speed', limit: 80, bearing: 0, summer: 100, winter: 80 });
  assert.equal(c.key, 'Rajoitus 80 km/h');
  assert.deepEqual(c.rows[0], ['Valvontasuunta', 'Ajo pohjoiseen']);
  const s = detailModel({ kind: 'services', title: 'ABC Tupos', services: ['WC', 'polttoaine'] });
  assert.deepEqual(s.chips, ['WC', 'Polttoaine']);
  assert.equal(s.sub, 'Huoltoalue');
});
