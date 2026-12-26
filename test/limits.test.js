import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSpeed, parseConditional, limitOfTags, isWinter, parseWays, matchLimit, overspeed, cellOf, cellBox } from '../src/limits-pure.js';

const summer = new Date('2026-07-01T12:00:00');
const winter = new Date('2026-12-08T12:00:00');

test('rajoituksen tulkinta', () => {
  assert.equal(parseSpeed('80'), 80);
  assert.equal(parseSpeed('FI:urban'), 50);
  assert.equal(parseSpeed('30 mph'), 48);
  assert.equal(parseSpeed('none'), null);
  assert.equal(parseSpeed('signals'), null);
  assert.equal(isWinter(winter), true);
  assert.equal(isWinter(summer), false);
  assert.equal(parseConditional('100 @ (Oct 15-Apr 15)', winter), 100);
  assert.equal(parseConditional('100 @ (Oct 15-Apr 15)', summer), null);
  assert.equal(parseConditional('80 @ winter', winter), 80);
});

test('talvirajoitus ja suunta', () => {
  const t = { maxspeed: '100', 'maxspeed:winter': '80', 'maxspeed:backward': '60' };
  assert.equal(limitOfTags(t, true, summer), 100);
  assert.equal(limitOfTags(t, true, winter), 80);
  assert.equal(limitOfTags({ maxspeed: '100', 'maxspeed:seasonal:winter': '80' }, true, winter), 80);
  assert.equal(limitOfTags({ maxspeed: '100', 'maxspeed:conditional': '80 @ (Nov-Mar)' }, true, winter), 80);
  assert.equal(limitOfTags(t, false, summer), 60);
});

// Kaksi rinnakkaista tietä: pohjois-etelä (80) ja 200 m idempänä toinen (60). Yksisuuntainen ramppi.
const osm = {
  elements: [
    { type: 'way', id: 1, tags: { highway: 'primary', maxspeed: '80', name: 'x' }, geometry: [{ lat: 60.0, lon: 25.0 }, { lat: 60.02, lon: 25.0 }] },
    { type: 'way', id: 2, tags: { highway: 'secondary', maxspeed: '60' }, geometry: [{ lat: 60.0, lon: 25.0036 }, { lat: 60.02, lon: 25.0036 }] },
    { type: 'way', id: 3, tags: { highway: 'motorway_link', maxspeed: '50' }, geometry: [{ lat: 60.01, lon: 25.0001 }, { lat: 60.0, lon: 25.0001 }] },
    { type: 'way', id: 4, tags: { highway: 'residential' }, geometry: [{ lat: 60.0, lon: 25.0 }, { lat: 60.01, lon: 25.0 }] },
  ],
};

test('sijainti tiehen', () => {
  const ways = parseWays(osm);
  assert.equal(ways.length, 3);
  assert.deepEqual(ways[0].tags, { maxspeed: '80' });
  // Pohjoiseen tien 1 kohdalla: ramppi 3 (yksisuuntainen etelään) ei kelpaa.
  assert.equal(matchLimit(ways, 60.005, 25.00005, 0, summer)?.limit, 80);
  // Etelään: lähimpänä ramppi (5 m), joka kulkee etelään.
  assert.equal(matchLimit(ways, 60.005, 25.0001, 180, summer)?.limit, 50);
  // Itään (poikittain): ei sovitusta.
  assert.equal(matchLimit(ways, 60.005, 25.0, 90, summer), null);
  // Tie 2:
  assert.equal(matchLimit(ways, 60.005, 25.0035, 2, summer)?.limit, 60);
  // Kaukana tiestä:
  assert.equal(matchLimit(ways, 60.005, 25.0018, 0, summer), null);
  // Paikallaan (suunta ei tiedossa): lähin tie 15 m:n sisällä (Pekka 20.12.), kauempaa ei mitään.
  assert.equal(matchLimit(ways, 60.005, 25.0, null, summer)?.limit, 80);
  assert.equal(matchLimit(ways, 60.005, 25.0004, null, summer), null);
});

test('ylinopeus ja ruudut', () => {
  assert.equal(overspeed(false, 83, 80, 3), false);
  assert.equal(overspeed(false, 84, 80, 3), true);
  assert.equal(overspeed(true, 82, 80, 3), true); // hystereesi
  assert.equal(overspeed(true, 81, 80, 3), false);
  assert.equal(overspeed(false, 81, 80, 0), true);
  assert.equal(overspeed(false, 200, null, 0), false);
  const c = cellOf(60.005, 25.0);
  const [s, w, n, e] = cellBox(c.i, c.j, 1);
  assert.ok(s < 60.005 && n > 60.005 && w < 25 && e > 25);
});

import { trainState, nearestRoadRail, parseWays as pw } from '../src/limits-pure.js';
test('junan tunnistus: rata lähellä, tie kaukana 20 s -> junassa; tie lähellä 10 s -> pois', () => {
  let st = null;
  for (let t = 0; t <= 20000; t += 1000) st = trainState(st, { road: 300, rail: 5, kmh: 150, now: t });
  assert.equal(st.on, true);
  for (let t = 21000; t <= 31000; t += 1000) st = trainState(st, { road: 5, rail: 200, kmh: 80, now: t });
  assert.equal(st.on, false);
  // Tie ja rata vierekkäin: ei junaa.
  st = null;
  for (let t = 0; t <= 60000; t += 1000) st = trainState(st, { road: 15, rail: 10, kmh: 100, now: t });
  assert.equal(st.on, false);
});
test('rautatie ja iso tie ilman rajoitusta mukana, etäisyydet', () => {
  const ways = pw({ elements: [
    { type: 'way', id: 1, tags: { railway: 'rail' }, geometry: [{ lat: 60, lon: 25 }, { lat: 60.01, lon: 25 }] },
    { type: 'way', id: 2, tags: { highway: 'primary' }, geometry: [{ lat: 60, lon: 25.001 }, { lat: 60.01, lon: 25.001 }] },
    { type: 'way', id: 3, tags: { highway: 'residential' }, geometry: [{ lat: 60, lon: 25.0005 }, { lat: 60.01, lon: 25.0005 }] },
  ] });
  assert.equal(ways.length, 2);
  const r = nearestRoadRail(ways, 60.005, 25);
  assert.ok(r.rail < 1 && r.road > 50 && r.road < 60);
});

test('nykyinen tie: tienumero kulkusuuntaan sopivalta tieltä', async () => {
  const { parseWays, matchRoad } = await import('../src/limits-pure.js');
  const ways = parseWays({ elements: [
    { type: 'way', id: 1, tags: { highway: 'motorway', ref: '4;E75' }, geometry: [{ lat: 65.0, lon: 25.0 }, { lat: 65.01, lon: 25.0 }] },
    { type: 'way', id: 2, tags: { highway: 'primary', ref: '847', maxspeed: '60' }, geometry: [{ lat: 65.005, lon: 24.99 }, { lat: 65.005, lon: 25.01 }] },
  ] });
  assert.equal(matchRoad(ways, 65.002, 25.0001, 0).ref, 4);
  assert.equal(matchRoad(ways, 65.005, 25.0050, 90).ref, 847);
  assert.equal(matchRoad(ways, 65.002, 25.0001, 90), null);
});

test('pitkä suora jana löytyy, vaikka kumpikin pää on yli 1 km päässä (26.12.)', () => {
  const ways = [{ id: 1, oneway: false, tags: { maxspeed: '100' }, pts: [[65.0, 25.5], [65.04, 25.5]] }];
  assert.equal(matchLimit(ways, 65.02, 25.5001, 0, new Date('2026-07-01'))?.limit, 100);
  assert.equal(matchLimit(ways, 65.06, 25.5, 0, new Date('2026-07-01')), null);
});
