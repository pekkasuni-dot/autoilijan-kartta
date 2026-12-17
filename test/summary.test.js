import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize } from '../src/summary-pure.js';

const pos = (from, to, step = 1000) => {
  const r = [];
  for (let t = from; t <= to; t += step) r.push({ t, type: 'pos' });
  return r;
};

test('kaikki hyvin: ei katkoja, varoitukset täsmäävät', () => {
  const nat = [...pos(0, 600000), { t: 100000, type: 'warn', cam: 'n1' }, { t: 100100, type: 'speak' }, { t: 103000, type: 'speak-done' }];
  const js = [{ t: 0, type: 'boot', resumed: false }, ...pos(500, 600500), { t: 101000, type: 'warn', cam: 'n1' }];
  const s = summarize(js, nat);
  assert.equal(s.gaps.length, 0);
  assert.equal(s.matched, 1);
  assert.equal(s.missed.length, 0);
  assert.match(s.verdict, /Natiiviosaa ei/);
});

test('selainosa katkeaa: katko ja puuttuva varoitus havaitaan', () => {
  const nat = [...pos(0, 600000), { t: 300000, type: 'warn', cam: 'n2' }];
  const js = [...pos(500, 200500), { t: 400000, type: 'boot', resumed: true }, ...pos(400500, 600500)];
  const s = summarize(js, nat);
  assert.equal(s.gaps.length, 1);
  assert.ok(s.longestGapSeconds >= 199);
  assert.equal(s.missed.length, 1);
  assert.equal(s.reloads, 1);
  assert.match(s.verdict, /natiiviksi/);
});
