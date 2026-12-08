import test from 'node:test';
import assert from 'node:assert/strict';
import { createEngine, distance, bearing, warnDistance, phrase } from '../src/engine-pure.js';

// Ajetaan suoraan pohjoiseen 25 m/s (90 km/h) 1 s välein; kamera 2 km päässä tiellä.
const start = { lat: 60.2, lon: 24.9 };
const metersNorth = (m) => start.lat + m / 111195;
const cam = { id: 'n1', lat: metersNorth(2000), lon: start.lon };
const behind = { id: 'n2', lat: metersNorth(-300), lon: start.lon };
const opposite = { id: 'n3', lat: metersNorth(1500), lon: start.lon + 0.03 }; // sivulla 1,7 km

function drive(engine, fromM, toM, step = 25) {
  const out = [];
  for (let m = fromM, t = 0; m <= toM; m += step, t += 1000) {
    const r = engine.update({ latitude: metersNorth(m), longitude: start.lon, speed: 25, bearing: 0, time: t });
    for (const w of r.warnings) out.push({ at: m, id: w.cam.id, d: Math.round(w.d) });
  }
  return out;
}

test('apufunktiot', () => {
  assert.ok(Math.abs(distance(60, 25, 60.01, 25) - 1112) < 3);
  assert.ok(Math.abs(bearing(60, 25, 61, 25)) < 0.01);
  assert.equal(warnDistance(10), 300);
  assert.equal(warnDistance(100 / 3.6), 611);
  assert.equal(warnDistance(120 / 3.6), 733);
  assert.equal(warnDistance(60), 1000);
  assert.equal(warnDistance(25, 250), 250);
  assert.equal(phrase({}, 640), 'Nopeuskamera 600 metrin päässä.');
  assert.equal(phrase({ test: true }, 980), 'Testipiste 1 kilometrin päässä.');
});

test('varoittaa kerran edessä olevasta kamerasta oikealla etäisyydellä', () => {
  const e = createEngine([cam, behind, opposite]);
  const w = drive(e, 0, 2500);
  assert.equal(w.length, 1);
  assert.equal(w[0].id, 'n1');
  assert.ok(w[0].d <= 550 && w[0].d > 520, `etäisyys ${w[0].d}`);
});

test('ei varoita takana olevasta eikä paikallaan ollessa', () => {
  const e = createEngine([behind]);
  assert.equal(drive(e, 0, 1000).length, 0);
  const e2 = createEngine([cam]);
  const r = e2.update({ latitude: metersNorth(1700), longitude: start.lon, speed: 0, bearing: null, time: 0 });
  assert.equal(r.warnings.length, 0);
});

test('varoitus palautuu, kun kamerasta on ajettu kauas, ja toistuu paluumatkalla', () => {
  const e = createEngine([cam]);
  assert.equal(drive(e, 0, 4000).length, 1);
  // Paluu etelään
  const w = [];
  for (let m = 4000, t = 100000; m >= 0; m -= 25, t += 1000) {
    const r = e.update({ latitude: metersNorth(m), longitude: start.lon, speed: 25, bearing: 180, time: t });
    w.push(...r.warnings);
  }
  assert.equal(w.length, 1);
});

test('kulkusuunta lasketaan sijainneista, jos GPS ei anna sitä', () => {
  const e = createEngine([cam]);
  const w = [];
  for (let m = 0, t = 0; m <= 2000; m += 25, t += 1000) {
    w.push(...e.update({ latitude: metersNorth(m), longitude: start.lon, speed: null, bearing: null, time: t }).warnings);
  }
  assert.equal(w.length, 1);
});

test('varoitettu kamera ei toistu uudelleenkäynnistyksen jälkeen', () => {
  const e = createEngine([cam]);
  assert.equal(drive(e, 0, 1600).length, 1);
  const e2 = createEngine([cam], { warned: e.warnedIds() });
  assert.equal(drive(e2, 1500, 1900).length, 0);
});

test('vastasuunnan kamera ei varoita, oman suunnan varoittaa; kiinteä etäisyys', () => {
  const e = createEngine([{ ...cam, dir: 180 }]);
  assert.equal(drive(e, 0, 2500).length, 0);
  const e2 = createEngine([{ ...cam, dir: 10 }], { fixedDistance: () => 1000 });
  const w = drive(e2, 0, 2500);
  assert.equal(w.length, 1);
  assert.ok(w[0].d <= 1000 && w[0].d > 970);
});
