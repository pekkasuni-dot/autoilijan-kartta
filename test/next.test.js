import test from 'node:test';
import assert from 'node:assert/strict';
import { createNext } from '../src/next-pure.js';

const m = (n) => 64 + n / 111195; // n metriä pohjoiseen
const cam = { key: 'c', pts: [[m(2000), 25]] };
const rw = { key: 'r', pts: [[m(2500), 25]] };

test('seuraava kohde pysyy, vaikka putoaa hetkeksi listalta, ja vaihtuu ohituksen jälkeen', () => {
  const n = createNext();
  let r = n.update({ list: [{ item: cam, d: 2000 }, { item: rw, d: 2500 }], lat: m(0), lon: 25, now: 0 });
  assert.equal(r.item.key, 'c');
  // Kaarteessa kamera putoaa sektorista: palkki pysyy kamerassa, etäisyys suorasta etäisyydestä.
  r = n.update({ list: [{ item: rw, d: 2400 }], lat: m(100), lon: 25, now: 2000 });
  assert.equal(r.item.key, 'c');
  assert.ok(Math.abs(r.d - 1900) < 2);
  // Pieni kasvu ei näy.
  r = n.update({ list: [{ item: cam, d: 1950 }, { item: rw, d: 2400 }], lat: m(100), lon: 25, now: 3000 });
  assert.ok(Math.abs(r.d - 1900) < 2);
  // Ohitettu: vaihtuu tietyöhön.
  r = n.update({ list: [{ item: rw, d: 300 }], lat: m(2200), lon: 25, now: 60000 });
  assert.equal(r.item.key, 'r');
});
