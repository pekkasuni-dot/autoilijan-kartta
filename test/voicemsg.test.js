import test from 'node:test';
import assert from 'node:assert/strict';
import { hasSwear, hasSpeech, moderate, notifyDistance, aheadInfo, createInbox, createAvgSpeed, sayEta, bboxAround, TTL_MS } from '../src/voicemsg-pure.js';

test('kirosanat hylätään, tavalliset sanat eivät', () => {
  for (const t of ['vittu mikä keli', 'Perkeleen liukasta', 'saatanan porot', 'helvetin huono tie', 'paskakeli edessä', 'V*ttu', 'v**** mikä keli']) assert.equal(hasSwear(t), true, t);
  for (const t of ['poroja tiellä', 'erittäin liukas kohta', 'saatan olla väärässä mutta hirvi', 'vitamiinia', 'hirvi ojassa', 'perävaunu tiellä', 'kolari kaistalla']) assert.equal(hasSwear(t), false, t);
});

test('puhe: tyhjä tai pelkkä äännähdys ei kelpaa', () => {
  assert.equal(hasSpeech(''), false);
  assert.equal(hasSpeech('öö'), false);
  assert.equal(hasSpeech('ai ai'), false);
  assert.equal(hasSpeech('poroja tiellä'), true);
  assert.equal(moderate({ transcript: '' }), 'no-speech');
  assert.equal(moderate({ transcript: 'vittu porot' }), 'swear');
  assert.equal(moderate({ transcript: 'poroja tiellä', durationMs: 30000 }), 'too-long');
  assert.equal(moderate({ transcript: 'poroja tiellä', durationMs: 4000 }), null);
});

test('ilmoitusmatka 15 min keskinopeudella, 2–40 km', () => {
  assert.equal(Math.round(notifyDistance(80 / 3.6)), 20000);
  assert.equal(notifyDistance(1), 2000);
  assert.equal(notifyDistance(200 / 3.6), 40000);
});

// Oulu -> etelään vt 4: auto 64.90,25.50 suuntaan 180°.
const car = { lat: 64.9, lon: 25.5, heading: 180 };
test('edessä kummastakin suunnasta: viesti ei riipu viestijän suunnasta', () => {
  const south = { lat: 64.75, lon: 25.5, heading: 0 }; // 16,7 km etelässä, nauhoittaja ajoi pohjoiseen
  assert.equal(aheadInfo(south, car).ahead, true);
  assert.equal(aheadInfo({ ...south, heading: 180 }, car).ahead, true);
  const behind = { lat: 65.0, lon: 25.5 };
  assert.equal(aheadInfo(behind, car).ahead, false);
  const side = { lat: 64.85, lon: 25.9 }; // sivulla
  assert.equal(aheadInfo(side, car).ahead, false);
  // Navigoitaessa reitin varrella ja edessä.
  assert.equal(aheadInfo(side, { ...car, onRoute: () => true }).ahead, true); // reitin varrella edessä päin
  assert.equal(aheadInfo(behind, { ...car, onRoute: () => true }).ahead, false); // reitillä, mutta takana
  assert.equal(aheadInfo(south, { ...car, onRoute: () => false }).ahead, false);
});

test('ilmoitus kerran, kun matka alittaa 15 min ajon; ei omasta eikä vanhentuneesta', () => {
  const now = 1e12;
  const ib = createInbox();
  const m = (id, lat, extra = {}) => ({ id, lat, lon: 25.5, transcript: 'poroja tiellä', createdAt: now, expiresAt: now + TTL_MS, ...extra });
  ib.setMessages([m('a', 64.6), m('b', 64.8), m('c', 64.8), m('old', 64.8, { expiresAt: now - 1 })], now);
  const v = 90 / 3.6; // 90 km/h -> 22,5 km
  let out = ib.update({ ...car, speed: v, avgSpeed: v, mine: ['c'], now });
  assert.deepEqual(out.map((x) => x.msg.id), ['b']); // a 33 km päässä, c oma, old vanhentunut
  out = ib.update({ ...car, speed: v, avgSpeed: v, now });
  assert.deepEqual(out.map((x) => x.msg.id), ['c'].filter(() => true)); // c kun ei enää omana
  out = ib.update({ ...car, lat: 64.75, speed: v, avgSpeed: v, now });
  assert.deepEqual(out.map((x) => x.msg.id), ['a']);
  assert.deepEqual(ib.update({ ...car, lat: 64.75, speed: v, avgSpeed: v, now }), []);
  // Paikallaan ei ilmoiteta.
  const ib2 = createInbox();
  ib2.setMessages([m('b', 64.8)], now);
  assert.deepEqual(ib2.update({ ...car, speed: 0, avgSpeed: 20, now }), []);
});

test('keskinopeus ja puhuttava aika', () => {
  const a = createAvgSpeed(60000);
  a.push(20, 0);
  a.push(30, 30000);
  a.push(10, 90000); // ensimmäinen putoaa pois
  assert.equal(a.value(), 20);
  assert.equal(sayEta(12000, 20), 'noin 10 minuutin päässä');
  assert.equal(sayEta(1300, 20), 'noin minuutin päässä');
  assert.equal(sayEta(300, 20), 'aivan edessä');
});

test('hakualue pyöristetään 0,25° ruutuihin', () => {
  const b = bboxAround(64.9123, 25.4567);
  for (const x of b) assert.equal(x * 4, Math.round(x * 4));
  assert.ok(b[0] < 25.4567 && b[2] > 25.4567 && b[1] < 64.9123 && b[3] > 64.9123);
  assert.ok(b[2] - b[0] <= 4 && b[3] - b[1] <= 2); // palvelimen raja
});

test('ohitus kysytään kerran 200 m:n sisällä, ei omasta', async () => {
  const { createInbox, TTL_MS } = await import('../src/voicemsg-pure.js');
  const now = 1e12;
  const ib = createInbox();
  ib.setMessages([{ id: 'a', lat: 64.8, lon: 25.5, createdAt: now, expiresAt: now + TTL_MS }, { id: 'b', lat: 64.8, lon: 25.5005, createdAt: now, expiresAt: now + TTL_MS }], now);
  assert.deepEqual(ib.passed({ lat: 64.81, lon: 25.5, speed: 20, now }), []); // 1,1 km
  assert.deepEqual(ib.passed({ lat: 64.8005, lon: 25.5, speed: 20, mine: ['b'], now }).map((m) => m.id), ['a']);
  assert.deepEqual(ib.passed({ lat: 64.8, lon: 25.5, speed: 20, mine: ['b'], now }), []);
});

test('vahvistus: 30 min eteenpäin, enintään 3 h lähetyksestä', async () => {
  const { confirmedExpiry, TTL_MS, MAX_LIFE_MS } = await import('../src/voicemsg-pure.js');
  const t0 = 1e12;
  assert.equal(confirmedExpiry({ createdAt: t0, expiresAt: t0 + TTL_MS }, t0 + 20 * 60000), t0 + 50 * 60000);
  assert.equal(confirmedExpiry({ createdAt: t0, expiresAt: t0 + 170 * 60000 }, t0 + 160 * 60000), t0 + MAX_LIFE_MS);
  assert.equal(confirmedExpiry({ createdAt: t0, expiresAt: t0 + 30 * 60000 }, t0 + 1000), t0 + 30 * 60000 + 1000);
});
