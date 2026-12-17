import test from 'node:test';
import assert from 'node:assert/strict';
import { bigZoom } from '../src/declutter-pure.js';

test('lähekkäiset: tärkeämpi iso aiemmin, toinen vasta lähempää; yksinäinen iso heti', () => {
  const r = bigZoom([
    { key: 'a', lat: 65, lon: 25, prio: 0 },
    { key: 'b', lat: 65.001, lon: 25, prio: 5 },
    { key: 'c', lat: 61, lon: 22, prio: 5 },
  ]);
  assert.equal(r.a, 5);
  assert.equal(r.c, 5);
  assert.ok(r.b > 12 && r.b <= 17, String(r.b));
});

test('sidePairs: huoltoalue ja lähellä oleva huoltoasema vierekkäin', async () => {
  const { sidePairs } = await import('../src/declutter-pure.js');
  const { side, partner } = sidePairs([
    { key: 's', kind: 'services', pts: [[61.48, 23.77]] },
    { key: 'f', kind: 'fuel', pts: [[61.4803, 23.7702]] },
    { key: 'f2', kind: 'fuel', pts: [[61.5, 23.8]] },
  ]);
  assert.deepEqual(side, { s: -1, f: 1 });
  assert.deepEqual(partner, { s: 'f' });
});

test('dedupeNear: sama kamera kahdesti -> kartalle yksi (rajoituksellinen)', async () => {
  const { dedupeNear } = await import('../src/declutter-pure.js');
  const out = dedupeNear([
    { key: 'a', kind: 'camera', pts: [[61, 25]] },
    { key: 'b', kind: 'camera', limit: 80, pts: [[61.0001, 25]] },
    { key: 'c', kind: 'fuel', pts: [[61, 25]] },
    { key: 'd', kind: 'camera', pts: [[61.01, 25]] },
  ]);
  assert.deepEqual(out.map((x) => x.key).sort(), ['b', 'c', 'd']);
});
