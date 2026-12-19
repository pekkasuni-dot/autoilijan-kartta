import test from 'node:test';
import assert from 'node:assert/strict';
import { createAlerts, sayDist, showDist, phraseFor, trackHeading, pushTrack, aheadOf } from '../src/alerts-pure.js';

const N = (m) => 60.2 + m / 111195; // m metriä pohjoiseen
const LON = 24.9;
const item = (key, kind, m, extra = {}) => ({ key, kind, pts: [[N(m), LON]], bearing: null, road: 4, start: null, end: null, ...extra });

function drive(a, from, to, { step = 100, heading = 0, now = 1e12, enabled } = {}) {
  const out = [];
  const dir = to >= from ? 1 : -1;
  for (let m = from; dir > 0 ? m <= to : m >= to; m += dir * step) {
    const r = a.update({ lat: N(m), lon: LON, speed: 25, heading, farHeading: heading, now, enabled });
    for (const w of r.warnings) out.push({ at: m, key: w.item.key, stage: w.stage, d: Math.round(w.d), text: w.text });
  }
  return out;
}

test('etäisyydet puheessa ja näytöllä', () => {
  assert.equal(sayDist(640), '600 metrin');
  assert.equal(sayDist(1200), '1 kilometrin');
  assert.equal(sayDist(12400), '12 kilometrin');
  assert.equal(showDist(1234), '1,2 km');
  assert.equal(showDist(15600), '16 km');
  assert.equal(phraseFor({ kind: 'accident', road: 4 }, 12000), 'Onnettomuus edessä 12 kilometrin päässä, tie 4.');
  assert.equal(phraseFor({ kind: 'rest', name: 'Hirvikangas' }, 10000), 'Levähdysalue 10 kilometrin päässä, Hirvikangas.');
  assert.equal(phraseFor({ kind: 'jam' }, 8000), 'Ruuhkaa 8 kilometrin päässä.');
});

test('onnettomuus: ennakkovaroitus 20 km ja muistutus 2 km, kerran kumpikin', () => {
  const a = createAlerts();
  a.setItems([item('o', 'accident', 30000)]);
  const w = drive(a, 0, 31000);
  assert.deepEqual(w.map((x) => x.stage), [1, 2]);
  assert.ok(w[0].d > 19800 && w[0].d <= 20000 && w[1].d > 1800 && w[1].d <= 2000, JSON.stringify(w));
});

test('takana, vastakkainen suunta ja vanhentunut eivät varoita', () => {
  const a = createAlerts();
  a.setItems([
    item('taka', 'accident', -5000),
    item('vasta', 'jam', 8000, { bearing: 180 }),
    item('vanha', 'accident', 5000, { end: 1e12 - 1 }),
    item('sama', 'jam', 9000, { bearing: 10 }),
  ]);
  const w = drive(a, 0, 1000);
  assert.deepEqual(w.map((x) => x.key), ['sama']);
});

test('lajin voi kytkeä pois, ja tila säilyy uudelleenkäynnistyksessä', () => {
  const a = createAlerts();
  a.setItems([item('l', 'rest', 12000)]);
  assert.equal(drive(a, 0, 3000, { enabled: (k) => k !== 'rest' }).length, 0);
  const b = createAlerts();
  b.setItems([item('l', 'rest', 12000)]);
  assert.equal(drive(b, 0, 3000).length, 1);
  const c = createAlerts({ state: b.state() });
  c.setItems([item('l', 'rest', 12000)]);
  assert.deepEqual(drive(c, 3000, 11500).map((x) => x.stage), [2]);
});

test('järjestys: tärkeämpi ensin samalla päivityksellä', () => {
  const a = createAlerts();
  a.setItems([item('t', 'roadwork', 1900), item('r', 'jam', 9000), item('o', 'accident', 15000)]);
  const r = a.update({ lat: N(0), lon: LON, speed: 25, heading: 0, farHeading: 0, now: 1e12 });
  assert.deepEqual(r.warnings.map((w) => w.item.kind), ['accident', 'jam', 'roadwork']);
  assert.deepEqual(r.ahead.map((x) => x.item.key), ['t', 'r', 'o']);
});

test('paluumatkalla varoitus tulee uudelleen', () => {
  const a = createAlerts();
  a.setItems([item('o', 'disruption', 10000)]);
  assert.equal(drive(a, 0, 40000, { step: 500 }).filter((x) => x.stage === 1).length, 1);
  assert.equal(drive(a, 40000, 0, { step: 500, heading: 180 }).filter((x) => x.stage === 1).length, 1);
});

test('viiva: lähin edessä oleva piste', () => {
  const it = { pts: [[N(-500), LON], [N(1000), LON], [N(2000), LON]], bearing: null };
  assert.equal(Math.round(aheadOf(it, N(0), LON, 0).ahead.d), 1000);
  assert.equal(aheadOf(it, N(0), LON, null).ahead, null);
});

test('jäljen suunta', () => {
  const t = [];
  for (let m = 0; m <= 600; m += 30) pushTrack(t, N(m), LON + m / 1e6);
  assert.ok(Math.abs(trackHeading(t)) < 5);
  assert.equal(trackHeading([{ lat: 60, lon: 25 }]), null);
});

test('vain oma tie: eri tienumero tai kaukana sivussa ei ole edessä (Pekka 17.12.)', () => {
  // Ajetaan pohjoiseen (0°). Kohde 1,8 km edessä mutta 400 m sivussa (sektorin sisällä, 12,5°).
  const side = { pts: [[65.0 + 1800 / 111320, 25.0 + 400 / (111320 * Math.cos((65 * Math.PI) / 180))]], bearing: null };
  assert.equal(aheadOf(side, 65.0, 25.0, 0).ahead, null);
  const straight = { pts: [[65.0 + 1800 / 111320, 25.0]], bearing: null, road: 847 };
  assert.ok(aheadOf(straight, 65.0, 25.0, 0).ahead);
  assert.equal(aheadOf(straight, 65.0, 25.0, 0, 4).ahead, null);
  assert.ok(aheadOf(straight, 65.0, 25.0, 0, 847).ahead);
});

test('numeroidulla tiellä kamera ilman tienumeroa ei ole edessä (19.12.)', () => {
  const cam = { kind: 'camera', pts: [[65.01, 25.47]], bearing: null, road: null };
  assert.ok(aheadOf(cam, 65.0, 25.47, 0, null).ahead);
  assert.equal(aheadOf(cam, 65.0, 25.47, 0, 4).ahead, null);
  assert.ok(aheadOf({ ...cam, user: true }, 65.0, 25.47, 0, 4).ahead);
  assert.ok(aheadOf({ ...cam, road: 4 }, 65.0, 25.47, 0, 4).ahead);
});

test('samalla tiellä oleva kohde pysyy edessä kaarteessa, kunnes ohitettu tai tie vaihtuu (Pekka 19.12.)', () => {
  const a = createAlerts();
  a.setItems([item('o', 'accident', 14000)]);
  const at = (m, heading, road = 4) => a.update({ lat: N(m), lon: LON, speed: 25, heading, farHeading: heading, now: 1e12, road }).ahead.map((x) => x.item.key);
  assert.deepEqual(at(0, 0), ['o']);
  assert.deepEqual(at(200, 70), ['o']); // tie kaartaa, suunta ei osoita kohteeseen
  assert.deepEqual(at(400, 70, 847), []); // toinen tie
  assert.deepEqual(at(600, 70), []); // pidätys purkautui tien vaihtuessa
  const b = createAlerts();
  b.setItems([item('o', 'accident', 2000)]);
  const bt = (m, heading) => b.update({ lat: N(m), lon: LON, speed: 25, heading, farHeading: heading, now: 1e12, road: 4 }).ahead.length;
  assert.equal(bt(0, 0), 1);
  assert.equal(bt(1900, 0), 1);
  assert.equal(bt(2700, 90), 0); // ohitettu: etäisyys kasvoi
});
