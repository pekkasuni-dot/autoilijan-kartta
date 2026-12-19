import test from 'node:test';
import assert from 'node:assert/strict';
import { createStabilizer } from '../src/stable-pure.js';

test('paikallaan merkki ei vapise, suunta säilyy', () => {
  const s = createStabilizer();
  s.update({ lat: 65, lon: 25, acc: 10, speed: 15, heading: 90, now: 0 });
  const a = s.update({ lat: 65.00005, lon: 25.0001, acc: 10, speed: 0.3, heading: null, now: 1000 }); // ~7 m heitto
  assert.equal(a.lat, 65);
  assert.equal(a.heading, 90);
  const b = s.update({ lat: 65.0003, lon: 25, acc: 10, speed: 0.3, heading: null, now: 2000 }); // ~33 m
  assert.equal(b.lat, 65.0003);
});

test('epätarkka sijainti liikkuu vain osittain, reitille napsautus', () => {
  const s = createStabilizer();
  s.update({ lat: 65, lon: 25, acc: 10, speed: 20, heading: 0, now: 0 });
  const a = s.update({ lat: 65.001, lon: 25, acc: 100, speed: 20, heading: 0, now: 1000 });
  assert.ok(a.lat > 65 && a.lat < 65.0005);
  const t = createStabilizer();
  const b = t.update({ lat: 65, lon: 25.0003, acc: 10, speed: 20, heading: 0, now: 0, snap: { lat: 65, lon: 25, off: 14 } });
  assert.equal(b.lon, 25);
});
