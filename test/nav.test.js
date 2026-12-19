import test from 'node:test';
import assert from 'node:assert/strict';
import { splitRefs, nearRoute, parsePlaces, parseRoutes, fmtDur, fmtDurShort, fmtDist, cumulative, progress, stepText, stepTitle, stepLead } from '../src/nav-pure.js';

test('osoitehaun vastaus', () => {
  const fc = { features: [
    { geometry: { coordinates: [25.47, 65.01] }, properties: { gid: 'a', name: 'Kauppurienkatu 1', street: 'Kauppurienkatu', housenumber: '1', postalcode: '90100', locality: 'Oulu' } },
    { geometry: { coordinates: [25.47, 65.01] }, properties: { gid: 'b', name: 'Kauppurienkatu 1', street: 'Kauppurienkatu', housenumber: '1', postalcode: '90100', locality: 'Oulu' } },
    { geometry: { coordinates: [null, 1] }, properties: { name: 'Rikki' } },
  ] };
  assert.deepEqual(parsePlaces(fc), [{ id: 'a', name: 'Kauppurienkatu 1', sub: '90100, Oulu', lat: 65.01, lon: 25.47 }]);
});

test('reitit nopein ensin ja ohjeet', () => {
  const f = (dur, steps) => ({ geometry: { coordinates: [[25, 65], [25.01, 65], [25.02, 65.01]] }, properties: { summary: { distance: 1500, duration: dur }, segments: [{ steps }] } });
  const rs = parseRoutes({ features: [
    f(300, []),
    f(200, [{ type: 11, name: 'Siipipeilintie', way_points: [0, 1] }, { type: 7, exit_number: 2, name: '-', way_points: [1, 2] }, { type: 10, way_points: [2, 2] }]),
  ] });
  assert.equal(rs[0].dur, 200);
  assert.deepEqual(rs[0].steps.map((s) => s.turn), ['depart', 'roundabout', 'arrive']);
  assert.equal(rs[0].steps[1].name, '');
  assert.deepEqual(rs[0].coords[0], [65, 25]);
});

test('muotoilu Googlen tapaan', () => {
  assert.equal(fmtDur(52 * 60), '52 min');
  assert.equal(fmtDur(10320), '2 t 52 min');
  assert.equal(fmtDurShort(10260), '2 t 51');
  assert.equal(fmtDist(228400), '228 km');
  assert.equal(fmtDist(450), '450 m');
});

test('ohjetekstit suomeksi', () => {
  assert.equal(stepText({ turn: 'right', name: 'Siipipeilintie' }), 'Käänny oikealle, Siipipeilintie');
  assert.equal(stepText({ turn: 'roundabout', exit: 2, name: 'Kemintie' }), 'Liikenneympyrästä 2. liittymä, Kemintie');
  assert.equal(stepTitle({ turn: 'roundabout', exit: 3, name: '' }), '3. liittymä');
  assert.equal(stepLead({ turn: 'depart', name: 'X' }), 'suuntaan');
  assert.equal(stepTitle({ turn: 'arrive' }), 'Olet perillä');
});

test('edistyminen reitillä ja perille saapuminen', () => {
  const coords = [];
  for (let i = 0; i <= 10; i++) coords.push([65 + i * 0.001, 25]); // ~111 m välein pohjoiseen
  const route = { coords, dist: 1113, dur: 100, steps: [{ turn: 'depart', at: 0 }, { turn: 'right', name: 'A', at: 5 }, { turn: 'arrive', at: 10 }] };
  const cum = cumulative(coords);
  const a = progress(route, cum, [65.0021, 25.0002]);
  assert.equal(a.step.turn, 'right');
  assert.ok(Math.abs(a.toStep - 323) < 15, String(a.toStep));
  assert.ok(a.off < 15);
  assert.ok(a.leftDur > 70 && a.leftDur < 85);
  const b = progress(route, cum, [65.0099, 25]);
  assert.equal(b.arrived, true);
  const off = progress(route, cum, [65.005, 25.003]);
  assert.ok(off.off > 100);
});

test('piste reitin varrella', () => {
  const coords = [[65, 25], [65.01, 25], [65.02, 25]];
  assert.equal(nearRoute(coords, 0, [65.015, 25.0005], 50), true);
  assert.equal(nearRoute(coords, 0, [65.015, 25.003], 50), false);
});

test('tienumerot kilviksi', () => {
  assert.deepEqual(splitRefs('Oulutie, 4'), { name: 'Oulutie', refs: ['4'] });
  assert.deepEqual(splitRefs('4, E75; E8'), { name: '', refs: ['E75', 'E8', '4'] });
  assert.deepEqual(splitRefs('Kauppatie'), { name: 'Kauppatie', refs: [] });
});

test('käännösnuoli: 40 m ennen ja 25 m jälkeen käännöksen', async () => {
  const { turnArrow, bearing } = await import('../src/nav-pure.js');
  // Pohjoiseen 200 m, sitten itään 200 m (käännös indeksissä 2).
  const N = 0.0009, E = 0.0009 / Math.cos((65 * Math.PI) / 180);
  const coords = [[65, 25], [65 + N, 25], [65 + 2 * N, 25], [65 + 2 * N, 25 + E], [65 + 2 * N, 25 + 2 * E]];
  const cum = cumulative(coords);
  const arr = turnArrow(coords, cum, 2);
  const len = cumulative(arr).at(-1);
  assert.ok(Math.abs(len - 65) < 2, `pituus ${len}`);
  assert.deepEqual(arr[1], coords[2]);
  assert.ok(Math.abs(bearing(arr.at(-2), arr.at(-1)) - 90) < 1);
  assert.equal(turnArrow(coords, cum, 0), null);
});
