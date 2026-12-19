import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHours, hoursStatus } from '../src/hours-pure.js';

// 2026-12-21 on maanantai.
const at = (day, h, m = 0) => new Date(2026, 11, 21 + day, h, m);

test('24/7 ja tavallinen viikko', () => {
  assert.deepEqual(hoursStatus('24/7', at(0, 3)), { open: true, text: 'Avoinna 24 h' });
  const oh = 'Mo-Fr 06:00-22:00; Sa 08:00-22:00; Su 10:00-21:00';
  assert.equal(hoursStatus(oh, at(0, 12)).text, 'Avoinna · Sulkeutuu klo 22.00');
  assert.equal(hoursStatus(oh, at(0, 5)).text, 'Suljettu · Avataan klo 6.00');
  assert.equal(hoursStatus(oh, at(4, 23)).text, 'Suljettu · Avataan huomenna klo 8.00');
  assert.equal(hoursStatus(oh, at(6, 22)).text, 'Suljettu · Avataan huomenna klo 6.00');
});

test('yli puolenyön, off, pilkut ja korvaava sääntö', () => {
  assert.equal(hoursStatus('Mo-Su 07:00-02:00', at(1, 1)).text, 'Avoinna · Sulkeutuu klo 2.00');
  assert.equal(hoursStatus('Mo-Sa 07:00-21:00; Su off', at(6, 12)).text, 'Suljettu · Avataan huomenna klo 7.00');
  assert.equal(hoursStatus('Mo-Fr 07:00-11:00,12:00-17:00', at(2, 11, 30)).text, 'Suljettu · Avataan klo 12.00');
  assert.equal(hoursStatus('Mo-Su 06:00-23:00; Su 09:00-21:00', at(6, 7)).text, 'Suljettu · Avataan klo 9.00');
  assert.equal(hoursStatus('Mo-Fr 06:00-22:00; PH off', at(0, 12)).open, true);
  assert.equal(hoursStatus('Sa,Su 10:00-16:00', at(3, 12)).text, 'Suljettu · Avataan la klo 10.00');
});

test('tuntematon muoto -> null', () => {
  assert.equal(parseHours('Mo-Fr 08:00-16:00; Jun-Aug Sa 10:00-14:00'), null);
  assert.equal(parseHours('sunrise-sunset'), null);
  assert.equal(hoursStatus('"soita ennen"'), null);
  assert.equal(hoursStatus(''), null);
});
