import test from 'node:test';
import assert from 'node:assert/strict';
import { sunElevation, themeFor } from '../src/sun-pure.js';

test('auringon korkeus Oulussa', () => {
  // Kesäpäivänseisaus keskipäivällä noin 48°, talvipäivänseisaus keskipäivällä noin 1–2°.
  const summer = sunElevation(new Date('2026-06-21T10:20:00Z'), 65.01, 25.47);
  assert.ok(summer > 45 && summer < 50, String(summer));
  const winter = sunElevation(new Date('2026-12-21T10:20:00Z'), 65.01, 25.47);
  assert.ok(winter > 0 && winter < 3, String(winter));
  assert.ok(sunElevation(new Date('2026-12-21T22:00:00Z'), 65.01, 25.47) < -30);
});

test('teema asetuksen mukaan', () => {
  const noon = new Date('2026-06-21T10:00:00Z');
  const night = new Date('2026-12-20T22:00:00Z');
  assert.equal(themeFor('auto', noon, 65, 25.5), 'day');
  assert.equal(themeFor('auto', night, 65, 25.5), 'night');
  assert.equal(themeFor('dark', noon), 'night');
  assert.equal(themeFor('light', night), 'day');
  assert.equal(themeFor('app', noon), 'app');
});
