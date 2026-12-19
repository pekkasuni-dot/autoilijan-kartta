import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roadLayers, shieldColors } from '../src/roads.js';

test('tienumerokilpien värit: valtatie punainen, kantatie keltainen, seututie valkoinen', () => {
  assert.equal(shieldColors(8).bg, '#D52B1E');
  assert.equal(shieldColors(66).bg, '#FFD200');
  assert.equal(shieldColors(348).bg, '#FFFFFF');
});

test('roadLayers korvaa Protomapsin kilvet omilla ja aikaistaa pienten teiden nimet', () => {
  const src = [
    { id: 'roads_shields', type: 'symbol' },
    { id: 'roads_labels_minor', type: 'symbol', minzoom: 15, layout: {}, paint: {} },
    { id: 'roads_labels_major', type: 'symbol', minzoom: 11, layout: {}, paint: {} },
  ];
  const out = roadLayers(src);
  const ids = out.map((l) => l.id);
  assert.ok(!ids.includes('roads_shields'));
  assert.ok(ids.includes('fi_shields'));
  assert.equal(out.find((l) => l.id === 'roads_labels_minor').minzoom, 13);
});

test('kilpien valinta: sama numero harvaan, lähimmät ensin (Pekka 19.12.)', async () => {
  const { pickShields, shieldNumber, shieldMinZoom } = await import('../src/roads.js');
  const cands = Array.from({ length: 16 }, (_, i) => ({ n: 4, x: 200, y: 800 - i * 50 }));
  cands.push({ n: 22, x: 210, y: 500 }, { n: 22, x: 330, y: 300 });
  const p = pickShields(cands, { origin: [200, 800], minSame: 340 });
  assert.deepEqual(p.filter((c) => c.n === 4).map((c) => c.y), [800, 400, 50]);
  assert.deepEqual(p.filter((c) => c.n === 22).map((c) => c.y), [500]); // toinen 22 liian lähellä ensimmäistä
  assert.equal(shieldNumber({ kind: 'highway', ref: '4;E75' }), 4);
  assert.equal(shieldNumber({ kind: 'highway', ref: '4', is_link: true }), 0);
  assert.equal(shieldNumber({ kind: 'minor_road', ref: '18751' }), 0);
  assert.equal(shieldMinZoom(847), 11);
});
