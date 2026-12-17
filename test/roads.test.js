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
  assert.ok(ids.includes('fi_shields_main') && ids.includes('fi_shields_seutu'));
  assert.equal(out.find((l) => l.id === 'roads_labels_minor').minzoom, 13);
  assert.equal(out.find((l) => l.id === 'fi_shields_main').minzoom, 9);
  assert.equal(out.find((l) => l.id === 'fi_shields_seutu').minzoom, 11);
});
