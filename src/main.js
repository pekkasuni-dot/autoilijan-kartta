// Koeversio: tuleeko puhevaroitus luotettavasti, kun näyttö on lukittu?
// Selainosa (tämä tiedosto) ja natiiviosa (KoePlugin.swift) laskevat varoitukset rinnakkain samalla
// logiikalla ja kirjoittavat kumpikin oman lokinsa. Puheen antaa valittu moottori (oletus selainosa),
// ja ajon jälkeen yhteenveto vertaa lokeja.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Share } from '@capacitor/share';
import { createEngine, phrase } from './engine-pure.js';
import { summarize } from './summary-pure.js';
import { log, openLog, onLine, recent, readRows, uriOf, DIR } from './log.js';

const BG = registerPlugin('BackgroundGeolocation');
const Koe = registerPlugin('Koe', {
  web: () => ({
    async start() {},
    async stop() {},
    async ping() {},
    async jsBoot() {},
    async setMode() {},
    async speak({ text }) {
      speechSynthesis.speak(Object.assign(new SpeechSynthesisUtterance(text), { lang: 'fi-FI' }));
    },
  }),
});

const BUILD = import.meta.env.VITE_BUILD || 'dev';
const native = Capacitor.isNativePlatform();
const $ = (id) => document.getElementById(id);
const ls = {
  get: (k, d = null) => {
    try {
      return JSON.parse(localStorage.getItem(k)) ?? d;
    } catch {
      return d;
    }
  },
  set: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
};

let cameras = [];
let camInfo = '';
let engine = createEngine([]);
let watcherId = null;
let lastLoc = null;
let mode = ls.get('mode', 'js'); // 'js' | 'native': kumpi puhuu
let testTimer = null;

// ---------- Data ----------
async function loadCameras() {
  try {
    const r = await fetch('./cameras.json');
    const j = await r.json();
    cameras = j.cameras.map(([id, lat, lon]) => ({ id, lat, lon }));
    camInfo = `${j.count} kameraa (OSM, haettu ${new Date(j.fetched).toLocaleDateString('fi-FI')})`;
  } catch {
    cameras = [];
    camInfo = 'Kameradataa ei löytynyt';
  }
  engine.setCameras([...cameras, ...testPoints()]);
}
const testPoints = () => ls.get('testPoints', []);

// ---------- Ajo ----------
async function startDrive({ resumed = false } = {}) {
  let driveId = ls.get('driveId');
  if (!resumed || !driveId) {
    driveId = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    ls.set('driveId', driveId);
  }
  ls.set('driving', true);
  await openLog(driveId);
  log(resumed ? 'drive-resume' : 'drive-start', { mode, cams: cameras.length, build: BUILD });
  await Koe.start({ driveId, mode, testPoints: testPoints() }).catch((e) => log('err', { where: 'Koe.start', msg: String(e) }));
  if (native) {
    watcherId = await BG.addWatcher(
      {
        backgroundTitle: 'Autoilijan kartta',
        backgroundMessage: 'Varoitukset ovat päällä',
        requestPermissions: true,
        stale: false,
        distanceFilter: 0,
      },
      onLocation,
    );
  } else {
    watcherId = navigator.geolocation.watchPosition(
      (g) => onLocation({ latitude: g.coords.latitude, longitude: g.coords.longitude, speed: g.coords.speed, bearing: g.coords.heading, accuracy: g.coords.accuracy, time: g.timestamp }),
      (e) => onLocation(null, e),
      { enableHighAccuracy: true },
    );
  }
  render();
}

async function stopDrive() {
  log('drive-stop');
  ls.set('driving', false);
  if (watcherId != null) {
    if (native) await BG.removeWatcher({ id: watcherId }).catch(() => {});
    else navigator.geolocation.clearWatch(watcherId);
  }
  watcherId = null;
  await Koe.stop().catch(() => {});
  render();
  showSummary();
}

function onLocation(loc, err) {
  if (err) return log('loc-err', { code: err.code, msg: err.message });
  const now = Date.now();
  lastLoc = { ...loc, recv: now };
  const r = engine.update(loc);
  log('pos', {
    lat: +loc.latitude.toFixed(6),
    lon: +loc.longitude.toFixed(6),
    spd: loc.speed == null ? null : +loc.speed.toFixed(1),
    brg: loc.bearing == null ? null : Math.round(loc.bearing),
    acc: Math.round(loc.accuracy),
    lag: loc.time ? now - loc.time : null,
    vis: document.visibilityState,
  });
  Koe.ping().catch(() => {});
  for (const w of r.warnings) {
    const text = phrase(w.cam, w.d);
    log('warn', { cam: w.cam.id, d: Math.round(w.d), text, spoke: mode === 'js' });
    if (mode === 'js') speak(text, w.cam.id);
  }
  lastLoc.nearest = r.nearest;
  lastLoc.speedEst = r.speed;
  renderLive();
}

async function speak(text, cam) {
  const t0 = Date.now();
  try {
    await Koe.speak({ text, by: 'js', cam });
    log('speak-called', { ms: Date.now() - t0 });
  } catch (e) {
    log('err', { where: 'speak', msg: String(e) });
  }
}

// ---------- Testit ----------
function testWarningIn(sec) {
  clearTimeout(testTimer);
  const due = Date.now() + sec * 1000;
  log('test-timer-set', { sec });
  testTimer = setTimeout(() => {
    const late = Date.now() - due;
    log('test-timer-fired', { late, vis: document.visibilityState });
    speak(`Testivaroitus. Ajastin myöhästyi ${Math.max(0, Math.round(late / 1000))} sekuntia.`, 'ajastin');
  }, sec * 1000);
  flash(`Testivaroitus tulee ${sec} s kuluttua. Lukitse näyttö nyt.`);
}

function addTestPoint() {
  if (!lastLoc) return flash('Sijaintia ei vielä ole. Aloita ajo ensin.');
  const list = testPoints();
  const p = { id: `t${Date.now()}`, lat: +lastLoc.latitude.toFixed(6), lon: +lastLoc.longitude.toFixed(6), test: true };
  list.push(p);
  ls.set('testPoints', list);
  engine.setCameras([...cameras, ...list]);
  Koe.start({ driveId: ls.get('driveId'), mode, testPoints: list }).catch(() => {});
  log('test-point', p);
  flash('Testipiste lisätty tähän. Aja yli 1,5 km pois ja palaa samaa tietä: varoitus tulee noin 400–1000 m ennen pistettä.');
  render();
}

function clearTestPoints() {
  ls.set('testPoints', []);
  engine.setCameras(cameras);
  Koe.start({ driveId: ls.get('driveId'), mode, testPoints: [] }).catch(() => {});
  render();
}

// ---------- Yhteenveto ja jako ----------
async function showSummary() {
  const id = ls.get('driveId');
  if (!id) return;
  const js = await readRows(`${DIR}/js-${id}.jsonl`);
  const nat = await readRows(`${DIR}/native-${id}.jsonl`);
  const s = summarize(js, nat);
  $('summary').innerHTML = `
    <p class="verdict">${s.verdict}</p>
    <table>
      <tr><td>Ajon kesto</td><td>${s.minutes} min</td></tr>
      <tr><td>Sijainteja: selainosa / natiivi</td><td>${s.jsPositions} / ${s.nativePositions}</td></tr>
      <tr><td>Selainosan katkot</td><td>${s.gaps.length} kpl, yht. ${s.gapSeconds} s, pisin ${s.longestGapSeconds} s</td></tr>
      <tr><td>Selainosan uudelleenkäynnistykset</td><td>${s.reloads}</td></tr>
      <tr><td>Varoituksia natiivin mukaan</td><td>${s.nativeWarnings}</td></tr>
      <tr><td>Selainosa varoitti samoista</td><td>${s.matched}</td></tr>
      <tr><td>Puuttui selainosalta</td><td>${s.missed.length}</td></tr>
      <tr><td>Puhe aloitettu / valmis</td><td>${s.spoken} / ${s.spokenDone}</td></tr>
    </table>`;
}

async function shareLogs() {
  const id = ls.get('driveId');
  if (!id) return flash('Ei ajoa vielä.');
  if (!native) return flash('Jako toimii vain puhelimessa.');
  const files = [];
  for (const p of [`${DIR}/js-${id}.jsonl`, `${DIR}/native-${id}.jsonl`]) {
    try {
      files.push(await uriOf(p));
    } catch {
      /* puuttuu */
    }
  }
  await Share.share({ title: `Koeajo ${id}`, files }).catch((e) => flash(String(e)));
}

// ---------- Näkymä ----------
function flash(msg) {
  $('flash').textContent = msg;
  $('flash').hidden = false;
  clearTimeout(flash.t);
  flash.t = setTimeout(() => ($('flash').hidden = true), 8000);
}

function render() {
  const driving = ls.get('driving', false);
  $('drive').textContent = driving ? 'Lopeta ajo' : 'Aloita ajo';
  $('drive').classList.toggle('stop', driving);
  $('state').textContent = driving ? 'Ajo käynnissä' : 'Ei ajoa';
  $('cams').textContent = camInfo + (testPoints().length ? ` + ${testPoints().length} testipistettä` : '');
  for (const b of document.querySelectorAll('[data-mode]')) b.classList.toggle('on', b.dataset.mode === mode);
  $('build').textContent = `Versio ${BUILD.slice(0, 7)}`;
  renderLive();
}

function renderLive() {
  const l = lastLoc;
  if (!l) {
    $('speed').textContent = '–';
    $('next').textContent = '–';
    $('gps').textContent = '';
    return;
  }
  $('speed').textContent = Math.round((l.speedEst ?? 0) * 3.6);
  $('next').textContent = l.nearest ? `${l.nearest.cam.test ? 'Testipiste' : 'Kamera'} ${Math.round(l.nearest.d)} m` : 'Ei kameraa edessä 1,5 km:n sisällä';
  $('gps').textContent = `GPS ±${Math.round(l.accuracy)} m`;
}

onLine((row) => {
  const el = $('log');
  if (!el) return;
  const time = new Date(row.t).toLocaleTimeString('fi-FI');
  const { t, type, ...rest } = row;
  if (type === 'pos' && !$('showPos').checked) return;
  const div = document.createElement('div');
  div.textContent = `${time} ${type} ${JSON.stringify(rest)}`;
  el.prepend(div);
  while (el.childNodes.length > 60) el.lastChild.remove();
});

// ---------- Käynnistys ----------
async function boot() {
  $('drive').onclick = () => (ls.get('driving', false) ? stopDrive() : startDrive());
  $('t30').onclick = () => testWarningIn(30);
  $('tpoint').onclick = addTestPoint;
  $('tclear').onclick = clearTestPoints;
  $('share').onclick = shareLogs;
  $('sum').onclick = showSummary;
  for (const b of document.querySelectorAll('[data-mode]')) {
    b.onclick = () => {
      mode = b.dataset.mode;
      ls.set('mode', mode);
      Koe.setMode({ mode }).catch(() => {});
      log('mode', { mode });
      render();
    };
  }
  document.addEventListener('visibilitychange', () => log('vis', { state: document.visibilityState }));
  App.addListener('appStateChange', ({ isActive }) => log('app', { active: isActive })).catch(() => {});
  setInterval(() => ls.get('driving', false) && log('tick', { vis: document.visibilityState }), 10000);

  await loadCameras();
  const wasDriving = ls.get('driving', false);
  if (wasDriving) {
    // Selainosa käynnistyi uudelleen kesken ajon (iOS sulki sen): jatketaan samaa ajoa ja kirjataan katko.
    await openLog(ls.get('driveId'));
    log('boot', { resumed: true, vis: document.visibilityState, build: BUILD });
    Koe.jsBoot({ resumed: true }).catch(() => {});
    await startDrive({ resumed: true });
  } else {
    Koe.jsBoot({ resumed: false }).catch(() => {});
  }
  render();
}

boot();
