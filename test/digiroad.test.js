import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseTile, preferDigiroad, tileOf } from '../src/digiroad-pure.js';
import { fillWinterGaps, joinRoads, mergeRoads, simplify, toTiles, slice } from '../scripts/digiroad-pure.mjs';
import { matchLimit, matchRoad } from '../src/limits-pure.js';

const summer = new Date('2026-07-01T12:00:00');
const winter = new Date('2026-12-26T12:00:00');
// Tie pohjoiseen, 0,02° = noin 2211 m.
const link = (o = {}) => ({ link: 'a', pts: [[64.41, 24.3], [64.43, 24.3]], len: 2211, drive: 2, ref: 8, name: 'Kokkolantie', ...o });
const lim = (kmh, o = {}) => ({ link: 'a', from: 0, to: 2211, dir: 1, kmh, ...o });
const ways = (links, l, w = []) => [...toTiles(joinRoads(links, l, w))].flatMap(([k, t]) => parseTile(JSON.parse(JSON.stringify(t)), k));
const at = (ws, lat, hdg, date = summer) => matchLimit(ws, lat, 24.3, hdg, date)?.limit ?? null;

test('rajoitus vaihtuu kesken linkin oikeassa kohdassa', () => {
  const ws = ways([link()], [lim(100, { to: 1105 }), lim(80, { from: 1105 })]);
  assert.equal(at(ws, 64.415, 0), 100);
  assert.equal(at(ws, 64.425, 0), 80);
  assert.equal(matchRoad(ws, 64.415, 24.3, 0).ref, 8);
  assert.equal(matchRoad(ws, 64.415, 24.3, 0).name, 'Kokkolantie');
});

test('talvirajoitus vain talvella ja vain omalla osuudellaan', () => {
  const ws = ways([link()], [lim(100)], [lim(80, { to: 1105 })]);
  assert.equal(at(ws, 64.415, 0, winter), 80);
  assert.equal(at(ws, 64.425, 0, winter), 100);
  assert.equal(at(ws, 64.415, 0, summer), 100);
});

test('perusrajoitusta korkeampi talvirajoitus ei nosta rajoitusta', () => {
  assert.equal(at(ways([link()], [lim(80)], [lim(100)]), 64.42, 0, winter), 80);
});

test('suuntakohtainen rajoitus', () => {
  const ws = ways([link()], [lim(100, { dir: 2 }), lim(60, { dir: 3 })], [lim(80, { dir: 2 })]);
  assert.equal(at(ws, 64.42, 0), 100);
  assert.equal(at(ws, 64.42, 180), 60);
  assert.equal(at(ws, 64.42, 0, winter), 80);
  assert.equal(at(ws, 64.42, 180, winter), 60);
});

test('yksisuuntainen vastaan digitointisuuntaa', () => {
  const ws = ways([link({ drive: 3 })], [lim(120, { dir: 3 })]);
  assert.equal(at(ws, 64.42, 180), 120);
  assert.equal(at(ws, 64.42, 0), null);
});

test('leikkaus ja ruudut', () => {
  const s = slice([[64.41, 24.3], [64.43, 24.3]], 500, 1000);
  assert.equal(s.length, 2);
  assert.ok(s[0][0] > 64.414 && s[1][0] < 64.42);
  const t = toTiles(joinRoads([link({ pts: [[64.39, 24.3], [64.41, 24.3]] })], [lim(80)], []));
  assert.equal(t.size, 2);
  assert.ok(t.has(tileOf(64.395, 24.3).key));
  assert.deepEqual(parseTile({ v: 9 }), []);
});

test('Digiroad ensin, OSM täydentää', () => {
  assert.equal(preferDigiroad({ limit: 80, d: 8 }, { limit: 100, d: 3 }).limit, 80);
  assert.equal(preferDigiroad({ limit: 80, d: 22 }, { limit: 40, d: 2 }).limit, 40);
  assert.equal(preferDigiroad(null, { limit: 40, d: 2 }).limit, 40);
  assert.equal(preferDigiroad(null, null), null);
});

test('talvirajoituksen lyhyt aukko täytetään, pitkä ja alempi rajoitus eivät muutu', () => {
  const seg = (a, b, o) => ({ ref: 8, name: null, oneway: false, f: 100, b: 100, wf: 80, wb: 80, pts: [[a, 24.3], [b, 24.3]], ...o });
  const none = { wf: 0, wb: 0 };
  const gap = [seg(64.40, 64.41), seg(64.41, 64.412, none), seg(64.412, 64.42)];
  assert.equal(fillWinterGaps(gap), 1);
  assert.equal(gap[1].wf, 80);
  assert.equal(fillWinterGaps([seg(64.40, 64.41), seg(64.41, 64.43, none), seg(64.43, 64.44)]), 0);
  assert.equal(fillWinterGaps([seg(64.40, 64.41), seg(64.41, 64.412, none)]), 0); // talvirajoitus päättyy
  const low = [seg(64.40, 64.41), seg(64.41, 64.412, { ...none, f: 60, b: 60 }), seg(64.412, 64.42)];
  assert.equal(fillWinterGaps(low), 0);
});

test('samanlaiset osat yhdistyvät myös vastakkaiseen suuntaan piirrettyinä', () => {
  const a = { ref: 8, name: null, oneway: false, f: 100, b: 60, wf: 0, wb: 0, pts: [[64.4, 24.3], [64.41, 24.3]] };
  const b = { ...a, f: 60, b: 100, pts: [[64.42, 24.3], [64.41, 24.3]] };
  const m = mergeRoads([a, b]);
  assert.equal(m.length, 1);
  assert.deepEqual(m[0].pts.map((p) => p[0]), [64.4, 64.41, 64.42]);
  assert.equal(simplify(m[0].pts).length, 2);
  assert.equal(mergeRoads([a, { ...b, f: 80 }]).length, 2);
});

// Pekan vertailukohta: Yppärin kamera (vt 8) on 80 ympäri vuoden, OpenStreetMapissa 100 ja talvella 80.
test('repon ruuduissa Yppärin kameran kohdalla on 80 kesällä ja talvella', () => {
  const { key } = tileOf(64.40818, 24.10646);
  const ws = parseTile(JSON.parse(readFileSync(new URL(`../public/digiroad/${key}.json`, import.meta.url))), key);
  for (const d of [summer, winter]) for (const h of [50, 230]) assert.equal(matchLimit(ws, 64.40818, 24.10646, h, d)?.limit, 80);
});
