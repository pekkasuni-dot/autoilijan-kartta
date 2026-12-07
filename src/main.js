// Autokartta v1 (Suomi): ajonäkymä, varoitukset ja ajon hallinta.
// - Sijainti: taustapaikannuslisäosa (sama kuin Eräkartoissa), toimii näyttö lukittuna.
// - Kamerat: engine-pure.js (sama logiikka kuin natiivissa vertailumoottorissa KoePlugin.swift).
// - Muut: alerts-pure.js (onnettomuudet, häiriöt, ruuhkat, tietyöt, levähdysalueet).
// - Puhe: natiivi AVSpeech (KoePlugin.speak): muu ääni pysähtyy puheen ajaksi ja jatkuu sen jälkeen.
// - Kehitysversiossa (päätös 7.12.2026) ajoloki ja natiivi vertailu ovat aina päällä, joten tavalliset ajot ovat
//   pitkän ajon testejä. Yhteenveto ja lokien jako: Valikko > Kehittäjä.
import './vendor/suni-ui/suni-ui.css';
import './vendor/suni-ui/suni-ui.js';
import './style.css';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { KeepAwake } from '@capacitor-community/keep-awake';
import { createEngine, phrase, MIN_SPEED } from './engine-pure.js';
import { createAlerts, trackHeading, pushTrack, aheadOf, showDist, KINDS, LIST_M } from './alerts-pure.js';
import { ATTRIBUTION as FI_ATTR } from './fi-pure.js';
import { loadPlaces, refreshPlaces } from './places.js';
import { poll, liveStatus } from './live.js';
import { createMap } from './map.js';
import { KIND_STYLE, iconHtml } from './icons.js';
import { log, openLog } from './log.js';
import { renderDev } from './dev.js';

const BG = registerPlugin('BackgroundGeolocation');
export const Koe = registerPlugin('Koe', {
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

export const BUILD = import.meta.env.VITE_BUILD || 'dev';
const native = Capacitor.isNativePlatform();
const $ = (id) => document.getElementById(id);
export const ls = {
  get: (k, d = null) => {
    try {
      return JSON.parse(localStorage.getItem(k)) ?? d;
    } catch {
      return d;
    }
  },
  set: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
};
// "Tie 4 · Tie 4, Järvenpää…" -> tienumero vain, jos otsikko ei jo ala sillä.
const roadTxt = (it) => (it.road && !new RegExp(`^Tie ${it.road}\\b`).test(it.title || '') ? `Tie ${it.road}` : '');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// ---------- Asetukset ----------
const DEFAULT_PREFS = { sound: true, camera: true, accident: true, jam: true, roadwork: true, rest: false, restTypes: { rest: true, services: true } };
export const prefs = { ...DEFAULT_PREFS, ...ls.get('prefs', {}) };
prefs.restTypes = { ...DEFAULT_PREFS.restTypes, ...(prefs.restTypes || {}) };
const savePrefs = () => ls.set('prefs', prefs);
// Varoitetaanko lajista: onnettomuus ja häiriö samalla kytkimellä, levähdys- ja huoltoalue samalla.
const enabledKind = (k) => (k === 'disruption' ? prefs.accident : k === 'services' ? prefs.rest : !!prefs[k]);
const shownKind = (k) => (k === 'rest' || k === 'services' ? prefs.restTypes[k] : true);

// ---------- Tila ----------
export const S = {
  cameras: [],
  camItems: [],
  places: [],
  placesInfo: '',
  live: [],
  lastLoc: null,
  lastAhead: [],
  next: null,
  stillSince: null,
  watcherId: null,
  polling: false,
  mode: ls.get('mode', 'js'), // 'js' | 'native': kumpi moottori puhuu (kehitysversion vertailu)
};
let engine = createEngine([]);
let alerts = createAlerts();
const track = [];
let mapView = null;
let alertTimer = null;

export const testPoints = () => ls.get('testPoints', []);
export const isDriving = () => ls.get('driving', false);
export const isStopped = () => !isDriving() || !S.lastLoc || (S.lastLoc.speedEst ?? 0) < 5 / 3.6;

function setAllItems() {
  const rest = S.places.filter((p) => shownKind(p.kind));
  alerts.setItems([...rest, ...S.live]);
  mapView?.setItems([...(prefs.camera ? S.camItems : []), ...rest, ...S.live]);
}

function setCameras(cams) {
  S.cameras = cams;
  S.camItems = cams.map((c) => ({ key: `cam:${c.id}`, kind: 'camera', pts: [[c.lat, c.lon]], bearing: null, title: 'Nopeuskamera', text: '', source: 'OpenStreetMap' }));
  engine.setCameras([...cams, ...testPoints()]);
}

async function initData() {
  const p = await loadPlaces();
  applyPlaces(p);
  refreshPlaces(p).then((n) => n && applyPlaces(n));
}
function applyPlaces(p) {
  setCameras(p.cameras);
  S.places = p.places;
  S.placesInfo = `${p.cameras.length} kameraa, ${p.places.length} levähdys- ja huoltoaluetta (${p.from}${p.generated ? `, ${new Date(p.generated).toLocaleDateString('fi-FI')}` : ''})`;
  setAllItems();
}

// ---------- Ajo ----------
function saveDriveState() {
  ls.set('driveState', { id: ls.get('driveId'), cams: engine.warnedIds(), alerts: alerts.state() });
}

export async function startDrive({ resumed = false } = {}) {
  let driveId = ls.get('driveId');
  if (!resumed || !driveId) {
    driveId = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    ls.set('driveId', driveId);
  }
  // Sama kohde ei toistu, vaikka selainosa käynnistyisi uudelleen saman ajon aikana.
  const ds = ls.get('driveState');
  const same = resumed && ds?.id === driveId;
  engine = createEngine([...S.cameras, ...testPoints()], { warned: same ? ds.cams : [] });
  alerts = createAlerts({ state: same ? ds.alerts : {} });
  setAllItems();
  ls.set('driving', true);
  S.stillSince = null;
  await openLog(driveId);
  log(resumed ? 'drive-resume' : 'drive-start', { mode: S.mode, cams: S.cameras.length, build: BUILD });
  await Koe.start({ driveId, mode: S.mode, testPoints: testPoints() }).catch((e) => log('err', { where: 'Koe.start', msg: String(e) }));
  if (native) {
    S.watcherId = await BG.addWatcher(
      { backgroundTitle: 'Autokartta', backgroundMessage: 'Varoitukset ovat päällä', requestPermissions: true, stale: false, distanceFilter: 0 },
      onLocation,
    );
    KeepAwake.keepAwake().catch(() => {});
  } else if (navigator.geolocation) {
    S.watcherId = navigator.geolocation.watchPosition(
      (g) => onLocation({ latitude: g.coords.latitude, longitude: g.coords.longitude, speed: g.coords.speed, bearing: g.coords.heading, accuracy: g.coords.accuracy, time: g.timestamp }),
      (e) => onLocation(null, e),
      { enableHighAccuracy: true },
    );
  }
  render();
}

export async function stopDrive({ auto = false } = {}) {
  log('drive-stop', { auto });
  ls.set('driving', false);
  if (S.watcherId != null) {
    if (native) await BG.removeWatcher({ id: S.watcherId }).catch(() => {});
    else navigator.geolocation.clearWatch(S.watcherId);
  }
  S.watcherId = null;
  if (native) KeepAwake.allowSleep().catch(() => {});
  await Koe.stop().catch(() => {});
  if (auto) flash('Ajo päättyi: auto on seissyt 10 minuuttia.');
  render();
}

function onLocation(loc, err) {
  if (err) {
    log('loc-err', { code: err.code, msg: err.message });
    if (err.code === 'NOT_AUTHORIZED') flash('Sijaintilupa puuttuu. Salli sijainti "Aina" iPhonen asetuksista: Asetukset > Autokartta Dev > Sijainti.');
    return;
  }
  const now = Date.now();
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
  const lat = loc.latitude;
  const lon = loc.longitude;
  S.lastLoc = { ...loc, recv: now, speedEst: r.speed, heading: r.heading };

  // Kamerat (kirjataan aina 'warn'-riveinä, jotta natiivivertailu pysyy vertailukelpoisena).
  for (const w of r.warnings) {
    const text = phrase(w.cam, w.d);
    const say = S.mode === 'js' && (prefs.camera || w.cam.test);
    log('warn', { cam: w.cam.id, d: Math.round(w.d), text, spoke: say && prefs.sound });
    if (say) announce(text, { key: `cam:${w.cam.id}`, kind: 'camera', title: w.cam.test ? 'Testipiste' : 'Nopeuskamera' }, w.d, w.cam.id);
  }

  // Muut kohteet
  pushTrack(track, lat, lon);
  const farHeading = trackHeading(track);
  const res = alerts.update({ lat, lon, speed: r.speed, heading: r.heading, farHeading, now, enabled: enabledKind, shown: shownKind });
  for (const w of res.warnings) {
    log('alert', { key: w.item.key, kind: w.item.kind, stage: w.stage, d: Math.round(w.d), text: w.text, dir: w.item.dirInfo ?? null });
    if (S.mode === 'js') announce(w.text, w.item, w.d, w.item.key);
  }
  if (res.warnings.length || r.warnings.length) saveDriveState();

  // Edessä-lista: kamerat + muut, lähin ensin.
  const hd = r.heading ?? farHeading;
  const cams = prefs.camera
    ? S.camItems
        .filter((c) => Math.abs(c.pts[0][0] - lat) < 0.3 && Math.abs(c.pts[0][1] - lon) < 0.6)
        .map((c) => ({ item: c, d: aheadOf(c, lat, lon, hd).ahead?.d }))
        .filter((x) => x.d != null && x.d <= LIST_M)
    : [];
  S.lastAhead = [...cams, ...res.ahead].sort((a, b) => a.d - b.d);

  // Reaaliaikainen data (aikavälein, ei päällekkäin)
  if (!S.polling) {
    S.polling = true;
    poll({ lat, lon, heading: hd, now })
      .then((list) => {
        if (list) {
          S.live = list;
          setAllItems();
        }
      })
      .catch((e) => log('err', { where: 'poll', msg: String(e) }))
      .finally(() => (S.polling = false));
  }

  // Automaattinen lopetus: seissyt 10 min.
  if ((r.speed ?? 0) < 1.5) {
    S.stillSince ??= now;
    if (now - S.stillSince > 10 * 60000) stopDrive({ auto: true });
  } else S.stillSince = null;

  mapView?.setMe({ lat, lon, heading: r.heading, speed: r.speed });
  renderNext();
  if (sheetMode === 'ahead') renderAhead();
}

function announce(text, item, d, id) {
  if (prefs.sound) {
    const t0 = Date.now();
    Koe.speak({ text, by: 'js', cam: String(id) })
      .then(() => log('speak-called', { ms: Date.now() - t0 }))
      .catch((e) => log('err', { where: 'speak', msg: String(e) }));
  }
  // Kortti suurenee ja vaihtaa väriä hetkeksi.
  S.next = { item, d, alertUntil: Date.now() + 10000 };
  clearTimeout(alertTimer);
  alertTimer = setTimeout(renderNext, 10100);
  renderNext();
}

// ---------- Näkymä ----------
export function flash(msg, ms = 7000) {
  $('flash').textContent = msg;
  $('flash').hidden = false;
  clearTimeout(flash.t);
  flash.t = setTimeout(() => ($('flash').hidden = true), ms);
}

function renderNext() {
  const card = $('next');
  const top = S.lastAhead.find((x) => x.item.kind === 'camera' || enabledKind(x.item.kind)) || S.lastAhead[0];
  // Kortti pienenee takaisin 10 s kuluttua tai kun kohde on ohitettu.
  const still = S.next && S.lastAhead.some((x) => x.item.key === S.next.item.key);
  const alerting = S.next && S.next.alertUntil > Date.now() && (still || Date.now() < S.next.alertUntil - 7000);
  card.classList.toggle('alert', !!alerting);
  const it = alerting ? S.next.item : top?.item;
  // Varoituksen aikana etäisyys päivittyy, jos kohde on yhä edessä.
  const d = alerting ? S.lastAhead.find((x) => x.item.key === S.next.item.key)?.d ?? null : top?.d;
  if (!isDriving()) {
    $('nextIcon').innerHTML = '';
    $('nextTitle').textContent = 'Ajo ei ole käynnissä';
    $('nextSub').textContent = 'Aloita valikosta (☰)';
    $('nextDist').textContent = '';
    return;
  }
  if (!it) {
    $('nextIcon').innerHTML = '';
    $('nextTitle').textContent = S.lastLoc ? 'Ei varoituksia edessä' : 'Odotetaan sijaintia…';
    $('nextSub').textContent = S.lastLoc ? `${Math.round((S.lastLoc.speedEst ?? 0) * 3.6)} km/h` : '';
    $('nextDist').textContent = '';
    return;
  }
  $('nextIcon').innerHTML = iconHtml(it.kind);
  $('nextTitle').textContent = it.kind === 'rest' || it.kind === 'services' ? it.title : KIND_STYLE[it.kind]?.label || it.title;
  $('nextSub').textContent = [roadTxt(it), it.kind !== 'camera' && it.kind !== 'rest' && it.kind !== 'services' ? it.title : ''].filter(Boolean).join(' · ');
  $('nextDist').textContent = d != null ? showDist(d) : '';
}

function renderSound() {
  $('btnSound').setAttribute('aria-pressed', String(prefs.sound));
  $('soundIco').textContent = prefs.sound ? '🔊' : '🔇';
  $('soundTxt').textContent = prefs.sound ? 'Äänet' : 'Mykistetty';
}

export function render() {
  renderSound();
  renderNext();
  if (sheetMode === 'menu') renderMenu();
}

// ---------- Alaikkuna ----------
let sheetMode = null;
const stack = [];
function openSheet(mode, title, html, { back = false } = {}) {
  if (!back) stack.length = 0;
  else if (sheetMode) stack.push(sheetMode);
  sheetMode = mode;
  $('sheetTitle').textContent = title;
  $('sheetBody').innerHTML = html;
  $('sheetBack').hidden = !stack.length;
  $('sheet').hidden = false;
}
function closeSheet() {
  $('sheet').hidden = true;
  sheetMode = null;
  stack.length = 0;
}
function sheetBack() {
  const prev = stack.pop();
  if (prev === 'menu') renderMenu(true);
  else if (prev === 'ahead') renderAhead(true);
  else closeSheet();
}

function renderAhead(force) {
  const rows = S.lastAhead.slice(0, 40);
  const html = rows.length
    ? `<div class="rows">${rows
        .map(
          ({ item, d }) => `<div class="row" data-key="${esc(item.key)}">${iconHtml(item.kind)}<div class="grow"><b>${esc(
            item.kind === 'camera' ? 'Nopeuskamera' : item.kind === 'rest' || item.kind === 'services' ? item.title : KIND_STYLE[item.kind]?.label,
          )}</b><small>${esc([roadTxt(item), item.kind === 'camera' || item.kind === 'rest' || item.kind === 'services' ? item.text : item.title].filter(Boolean).join(' · '))}</small></div><span class="dist">${showDist(d)}</span></div>`,
        )
        .join('')}</div><p class="hint">Kohteet samassa suunnassa ${LIST_M / 1000} km:n matkalla. Napauta riviä, kun auto on pysähtynyt.</p>`
    : `<p class="empty">${isDriving() ? (S.lastLoc ? 'Ei kohteita edessä 30 km:n matkalla.' : 'Odotetaan sijaintia…') : 'Ajo ei ole käynnissä.'}</p>`;
  if (sheetMode === 'ahead' && !force) {
    $('sheetBody').innerHTML = html;
    return;
  }
  openSheet('ahead', 'Edessä', html);
}

function renderDetails(key) {
  const all = [...S.camItems, ...S.places, ...S.live];
  const it = all.find((x) => x.key === key);
  if (!it) return;
  const d = S.lastAhead.find((x) => x.item.key === key)?.d;
  const fmt = (t) => (t ? new Date(t).toLocaleString('fi-FI', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
  const when = it.start || it.end ? `${fmt(it.start)}${it.end ? ` – ${fmt(it.end)}` : ''}` : '';
  const src = it.source === 'OpenStreetMap' ? '© OpenStreetMap contributors' : FI_ATTR;
  openSheet(
    'details',
    KIND_STYLE[it.kind]?.label || 'Kohde',
    `<div class="row">${iconHtml(it.kind)}<div class="grow"><b>${esc(it.title)}</b><small>${esc([it.road ? `Tie ${it.road}` : '', d != null ? `${showDist(d)} edessä` : ''].filter(Boolean).join(' · '))}</small></div></div>
     ${it.text ? `<p class="text">${esc(it.text)}</p>` : ''}
     ${when ? `<p class="hint">Voimassa: ${esc(when)}</p>` : ''}
     <p class="hint">${esc(src)}</p>`,
    { back: !!sheetMode },
  );
}

const sw = (id, on, label, sub = '') =>
  `<button class="row" role="switch" aria-checked="${on}" data-sw="${id}"><span class="grow"><b>${label}</b>${sub ? `<small>${sub}</small>` : ''}</span><span class="sw-track"><span class="sw-knob"></span></span></button>`;

function renderMenu(force) {
  const driving = isDriving();
  const html = `
    <div class="btnrow">${driving ? '<button class="btn danger" data-act="stop">Lopeta ajo</button>' : '<button class="btn primary" data-act="start">Aloita ajo</button>'}</div>
    <h3>Varoitukset</h3>
    <div class="rows">
      ${sw('camera', prefs.camera, 'Nopeuskamerat', '600 m ennen, alle 60 km/h 300 m')}
      ${sw('accident', prefs.accident, 'Onnettomuudet ja häiriöt', '20 km ja 2 km ennen')}
      ${sw('jam', prefs.jam, 'Ruuhkat', '10 km ennen, pääteiden mittauspisteistä')}
      ${sw('roadwork', prefs.roadwork, 'Tietyöt', '2 km ennen, vain liikennettä haittaavat')}
      ${sw('rest', prefs.rest, 'Levähdysalueet', '10 km ja 1 km ennen')}
    </div>
    <h3>Levähdysalueet kartalla ja listassa</h3>
    <div class="rows">
      ${sw('rt-rest', prefs.restTypes.rest, 'Levähdysalueet')}
      ${sw('rt-services', prefs.restTypes.services, 'Huoltoalueet')}
    </div>
    <h3>Lisää</h3>
    <div class="rows">
      <button class="row" data-act="about"><span class="grow"><b>Tietoja</b><small>Lähteet ja tietosuoja</small></span><span class="chev">›</span></button>
      <button class="row" data-act="dev"><span class="grow"><b>Kehittäjä</b><small>Ajoloki, vertailu, testit</small></span><span class="chev">›</span></button>
    </div>`;
  if (sheetMode === 'menu' && !force) $('sheetBody').innerHTML = html;
  else openSheet('menu', 'Valikko', html);
}

function renderAbout() {
  openSheet(
    'about',
    'Tietoja',
    `<p class="text">Autokartta kertoo äänellä edessä olevista nopeuskameroista, onnettomuuksista, häiriöistä, ruuhkista, tietöistä ja levähdysalueista Suomessa.</p>
     <h3>Lähteet</h3>
     <p class="hint">${esc(FI_ATTR)}. Liikennetiedotteet, tietyöt ja LAM-mittaukset (ruuhka = keskinopeus alle puolet tavallisesta).</p>
     <p class="hint">© OpenStreetMap contributors (ODbL): nopeuskamerat, levähdys- ja huoltoalueet sekä pohjakartta (Protomaps).</p>
     <p class="hint">${esc(S.placesInfo)}</p>
     <h3>Tietosuoja</h3>
     <p class="hint">Sijainti käsitellään vain puhelimessa. Liikennetiedot haetaan Digitrafficista noin 55 km:n alueelta, eikä ajohistoriaa lähetetä minnekään. Kehitysversio tallentaa ajolokin puhelimeen (Tiedostot > Autokartta Dev).</p>
     <p class="hint">Versio ${esc(BUILD.slice(0, 7))}</p>`,
    { back: true },
  );
}

function onSheetClick(e) {
  const swEl = e.target.closest('[data-sw]');
  if (swEl) {
    const id = swEl.dataset.sw;
    if (id.startsWith('rt-')) prefs.restTypes[id.slice(3)] = !prefs.restTypes[id.slice(3)];
    else prefs[id] = !prefs[id];
    savePrefs();
    swEl.setAttribute('aria-checked', String(id.startsWith('rt-') ? prefs.restTypes[id.slice(3)] : prefs[id]));
    log('prefs', { [id]: swEl.getAttribute('aria-checked') });
    setAllItems();
    return;
  }
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'stop') stopDrive().then(() => renderMenu());
  else if (act === 'start') startDrive().then(() => closeSheet());
  else if (act === 'about') renderAbout();
  else if (act === 'dev') {
    openSheet('dev', 'Kehittäjä', '<div class="dev" id="devBody"></div>', { back: true });
    renderDev($('devBody'));
  }
  const row = e.target.closest('.row[data-key]');
  if (row && sheetMode === 'ahead') {
    if (!isStopped()) return flash('Tiedot avautuvat, kun auto on pysähtynyt.');
    renderDetails(row.dataset.key);
  }
}

// ---------- Käyttöönotto ----------
function onboarding() {
  return new Promise((resolve) => {
    const pages = [...document.querySelectorAll('.ob-page')];
    let i = 0;
    $('onboard').hidden = false;
    $('obNext').onclick = () => {
      if (i < pages.length - 1) {
        pages[i].hidden = true;
        pages[++i].hidden = false;
        if (i === pages.length - 1) $('obNext').textContent = 'Salli sijainti ja aloita';
        return;
      }
      $('onboard').hidden = true;
      ls.set('onboarded', 1);
      resolve();
    };
  });
}

// ---------- Käynnistys ----------
async function boot() {
  $('btnSound').onclick = () => {
    prefs.sound = !prefs.sound;
    savePrefs();
    log('prefs', { sound: prefs.sound });
    renderSound();
  };
  $('btnAhead').onclick = () => (sheetMode === 'ahead' ? closeSheet() : renderAhead(true));
  $('btnMenu').onclick = () => {
    if (!isStopped()) return flash('Valikko avautuu, kun auto on pysähtynyt.');
    sheetMode === 'menu' ? closeSheet() : renderMenu(true);
  };
  $('sheetClose').onclick = closeSheet;
  $('sheetBack').onclick = sheetBack;
  $('sheetBody').addEventListener('click', onSheetClick);
  $('recenter').onclick = () => {
    mapView?.recenter();
    $('recenter').hidden = true;
  };
  document.addEventListener('visibilitychange', () => log('vis', { state: document.visibilityState }));
  App.addListener('appStateChange', ({ isActive }) => log('app', { active: isActive })).catch(() => {});
  setInterval(() => isDriving() && log('tick', { vis: document.visibilityState }), 10000);
  setInterval(() => !document.hidden && renderNext(), 5000);

  mapView = createMap($('map'), {
    onPick: (key) => {
      if (!isStopped()) return;
      renderDetails(key);
    },
    onUserMove: () => ($('recenter').hidden = false),
  });
  if (!mapView.hasBasemap) $('credit').textContent = 'Pohjakartta puuttuu · © OpenStreetMap · Fintraffic';

  await initData();
  render();

  const wasDriving = isDriving();
  if (wasDriving) {
    // Selainosa käynnistyi uudelleen kesken ajon (iOS sulki sen): jatketaan samaa ajoa ja kirjataan katko.
    await openLog(ls.get('driveId'));
    log('boot', { resumed: true, vis: document.visibilityState, build: BUILD });
    Koe.jsBoot({ resumed: true }).catch(() => {});
    await startDrive({ resumed: true });
    return;
  }
  Koe.jsBoot({ resumed: false }).catch(() => {});
  if (!ls.get('onboarded')) await onboarding();
  // V1: ajo alkaa, kun sovellus avataan.
  await startDrive();
}

boot();

// Kehittäjäosan tarvitsemat (dev.js)
export const devApi = {
  setMode(m) {
    S.mode = m;
    ls.set('mode', m);
    Koe.setMode({ mode: m }).catch(() => {});
    log('mode', { mode: m });
  },
  setTestPoints(list) {
    ls.set('testPoints', list);
    engine.setCameras([...S.cameras, ...list]);
    Koe.start({ driveId: ls.get('driveId'), mode: S.mode, testPoints: list }).catch(() => {});
  },
  speakTest(text) {
    announce(text, { kind: 'camera', title: 'Testivaroitus' }, 0, 'ajastin');
  },
  liveStatus,
  minSpeed: MIN_SPEED,
  kinds: KINDS,
};
