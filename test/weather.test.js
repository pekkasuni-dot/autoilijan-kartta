import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWeather, weatherAt, inPolygon, parsePolygon, areaAt } from '../src/weather-pure.js';
import { detailModel } from '../src/details-pure.js';

const NOW = Date.parse('2026-12-11T13:00:00Z');
const alert = ({ id = 'a1', code = 'trafficWeather', color = 'yellow', cause = 'snow iceCoveredRoads', onset = '2026-12-11T12:00:00+02:00', expires = '2026-12-12T06:00:00+02:00', msgType = 'Alert', poly = '64.0,25.0 64.0,26.0 65.0,26.0 65.0,25.0 64.0,25.0' } = {}) => `
<entry><title>x</title><content type="text/xml"><alert xmlns="urn:oasis:names:tc:emergency:cap:1.2">
<identifier>${id}</identifier><sent>2026-12-11T10:00:00+02:00</sent><msgType>${msgType}</msgType>
<info><language>sv-FI</language><eventCode><valueName>profile:cap:https://alerts.fmi.fi/cap/profile/v1.0.0</valueName><value>${code}</value></eventCode><areaDesc>Norra</areaDesc></info>
<info><language>fi-FI</language><category>Met</category><event>Liikennesää</event>
<eventCode><valueName>profile:cap:https://alerts.fmi.fi/cap/profile/v1.0.0</valueName><value>${code}</value></eventCode>
<onset>${onset}</onset><expires>${expires}</expires><headline>Keltainen liikennesäävaroitus</headline>
<description>Lumisade ja tienpintojen jäätyminen tekevät ajokelistä huonon.</description>
<parameter><valueName>color</valueName><value>${color}</value></parameter>
<parameter><valueName>eventCause</valueName><value>${cause}</value></parameter>
<area><areaDesc>Pohjois-Pohjanmaa &amp; Kainuu</areaDesc><polygon>${poly}</polygon></area>
</info></alert></content></entry>`;
const feed = (...a) => `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">${a.join('')}</feed>`;

test('parseWeather: liikennesää, syyt suomeksi ja tiivistelmä', () => {
  const [w, ...rest] = parseWeather(feed(alert(), alert({ id: 'b', code: 'wind' })), NOW);
  assert.equal(rest.length, 0);
  assert.equal(w.kind, 'weather');
  assert.equal(w.title, 'Huono ajokeli');
  assert.equal(w.summary, 'Huono ajokeli: lumisade ja liukkaus');
  assert.deepEqual(w.causes, ['lumisade', 'jäiset tiet']);
  assert.deepEqual(w.areas, ['Pohjois-Pohjanmaa & Kainuu']);
  assert.equal(w.polys[0].length, 5);
  assert.ok(inPolygon(w.pts[0][0], w.pts[0][1], w.polys[0]));
});

test('parseWeather: päättyneet, tulevat, peruutukset ja tuplat pois; oranssi', () => {
  const xml = feed(
    alert({ id: 'old', expires: '2026-12-11T14:00:00+02:00' }),
    alert({ id: 'fut', onset: '2026-12-12T14:00:00+02:00' }),
    alert({ id: 'can', msgType: 'Cancel' }),
    alert({ id: 'o', color: 'orange', cause: 'blowingSnow' }),
    alert({ id: 'o', color: 'orange', cause: 'blowingSnow' }),
  );
  const ws = parseWeather(xml, NOW);
  assert.equal(ws.length, 1);
  assert.equal(ws[0].summary, 'Erittäin huono ajokeli: lumipyry');
});

test('parseWeather: escapattu CAP sisällössä', () => {
  const esc = alert().replace(/<alert[\s\S]*<\/alert>/, (m) => m.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'));
  assert.equal(parseWeather(feed(esc), NOW).length, 1);
});

test('weatherAt ja inPolygon', () => {
  const ws = parseWeather(feed(alert(), alert({ id: 'r', color: 'red' })), NOW);
  assert.equal(weatherAt(ws, 64.5, 25.5).level, 'red');
  assert.equal(weatherAt(ws, 63.5, 25.5), null);
  assert.deepEqual(parsePolygon('60.1,24.9 60.2,25'), [[60.1, 24.9], [60.2, 25]]);
});

test('detailModel: huono ajokeli', () => {
  const [w] = parseWeather(feed(alert()), NOW);
  const m = detailModel(w, { now: NOW });
  assert.equal(m.title, 'Huono ajokeli');
  assert.equal(m.key, 'Lumisade ja liukkaus');
  assert.deepEqual(m.chips, ['Jäiset tiet']); // lumisade on jo pääkohdassa
  assert.match(m.sub, /Keltainen varoitus/);
  assert.ok(m.rows.some(([k, v]) => k === 'Alue' && v === 'Pohjois-Pohjanmaa & Kainuu'));
  const many = detailModel({ ...w, areas: ['A', 'B', 'C', 'D', 'E'] }, { now: NOW, here: 'D' });
  const alue = many.rows.find(([k]) => k === 'Alue')[1];
  assert.deepEqual(alue, { short: 'D (olet täällä), A ja 3 muuta', full: 'D (olet täällä), A, B, C, E' });
  assert.ok(m.rows.some(([k]) => k === 'Voimassa'));
});

test('areaAt: maakunta pisteen kohdalla', () => {
  const [w] = parseWeather(feed(alert()), NOW);
  assert.equal(areaAt(w, 64.5, 25.5), 'Pohjois-Pohjanmaa & Kainuu');
  assert.equal(areaAt(w, 60, 25), null);
});
