import test from 'node:test';
import assert from 'node:assert/strict';
import { pickAlong, fmtTag } from '../src/cats-pure.js';
import { cumulative } from '../src/nav-pure.js';

const N = 0.009; // noin 1 km leveyttä
const items = [
  { key: 'a', pts: [[65 + 5 * N, 25]] }, // 5 km pohjoiseen
  { key: 'b', pts: [[65 - 3 * N, 25]] }, // 3 km etelään
  { key: 'c', pts: [[65 + 2 * N, 25.1]] }, // 2 km pohj., 4,7 km itään (sivussa)
  { key: 'd', pts: [[65 + 20 * N, 25.01]] }, // 20 km pohjoiseen, hieman sivussa
];

test('paikallaan: lähimmät joka suunnasta', () => {
  assert.deepEqual(pickAlong(items, [65, 25]).map((x) => x.it.key), ['b', 'a', 'c', 'd']);
});
test('ajaessa pohjoiseen: vain edessä käytävällä', () => {
  assert.deepEqual(pickAlong(items, [65, 25], { heading: 0 }).map((x) => x.it.key), ['a', 'd']);
});
test('navigoidessa: reitin varrelta 1 km:n sisältä, järjestys reittiä pitkin', () => {
  const coords = [[65, 25], [65 + 10 * N, 25], [65 + 10 * N, 25.2]];
  const route = { coords, cum: cumulative(coords), along: 0 };
  assert.deepEqual(pickAlong(items, [65, 25], { route }).map((x) => x.it.key), ['a']);
  const r2 = { ...route, along: 6000 };
  assert.deepEqual(pickAlong(items, [65 + 6 * N, 25], { route: r2 }).length, 0);
});
test('aikakupla', () => {
  assert.equal(fmtTag(700), '12 min');
  assert.equal(fmtTag(3900), '1 h 5 min');
  assert.equal(fmtTag(170, true), '+3 min');
});
