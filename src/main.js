// Autokartta v1 (Suomi): ajonäkymä, varoitukset ja ajon hallinta.
// - Sijainti: taustapaikannuslisäosa (sama kuin Eräkartoissa), toimii näyttö lukittuna.
// - Kamerat: engine-pure.js (sama logiikka kuin natiivissa vertailumoottorissa KoePlugin.swift).
// - Muut: alerts-pure.js (onnettomuudet, häiriöt, ruuhkat, tietyöt, levähdysalueet).
// - Puhe: natiivi AVSpeech (KoePlugin.speak): muu ääni pysähtyy puheen ajaksi ja jatkuu sen jälkeen.
// - Kehitysversiossa (päätös 7.12.2026) ajoloki ja natiivi vertailu ovat aina päällä, joten tavalliset ajot ovat
//   pitkän ajon testejä. Yhteenveto ja lokien jako: Valikko > Kehittäjä.
import './vendor/suni-ui/suni-ui.css';
import './vendor/suni-ui/suni-ui.js';
import { haptic, hapticsSupported, initHaptics } from './haptics.js';
import { voiceSupported } from './voice.js';
import './style.css';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { KeepAwake } from '@capacitor-community/keep-awake';
import { createEngine, phrase, MIN_SPEED, distance } from './engine-pure.js';
import { createAlerts, trackHeading, pushTrack, aheadOf, showDist, KINDS, LIST_M } from './alerts-pure.js';
import { ATTRIBUTION as FI_ATTR } from './fi-pure.js';
import { loadPlaces, refreshPlaces } from './places.js';
import { poll, liveStatus } from './live.js';
import { weatherAt, areaAt } from './weather-pure.js';
import { A13_PATH, A13_CX, A13_CY } from './a13.js';
import { limitAt, limitsStatus, roadRailAt, roadAt, roadInfo } from './limits.js';
import { overspeed, isWinter, trainState } from './limits-pure.js';
import { createNext } from './next-pure.js';
import { createMap, resolveTheme } from './map.js';
import { createNav, shieldHtml } from './nav-ui.js';
import { createStabilizer } from './stable-pure.js';
import { KIND_STYLE, iconHtml } from './icons.js';
import { detailModel, rangeFi } from './details-pure.js';
import { hoursStatus } from './hours-pure.js';
import { fetchDriveTime, fetchDriveTimes, reverseGeocode } from './nav.js';
import { pickAlong, fmtTag } from './cats-pure.js';
import * as maplibregl from 'maplibre-gl';
import { fmtDur } from './nav-pure.js';
import { log, openLog } from './log.js';
import { renderDev } from './dev.js';
import * as vm from './voicemsg.js';

const BG = registerPlugin('BackgroundGeolocation');
export const Koe = registerPlugin('Koe', {
  web: () => ({
    async start() {},
    async stop() {},
    async ping() {},
    async jsBoot() {},
    async setMode() {},
    async setAutoStart() {},
    async volume() {
      return { volume: 1, route: 'web' };
    },
    async setAudio() {},
    async callState() {
      return { inCall: false };
    },
    async beep() {
      try {
        const ac = new AudioContext();
        for (const t of [0, 0.21]) {
          const o = ac.createOscillator();
          o.frequency.value = 1000;
          o.connect(ac.destination);
          o.start(ac.currentTime + t);
          o.stop(ac.currentTime + t + 0.12);
        }
      } catch {
        /* ei ääntä */
      }
    },
    async addListener() {
      return { remove() {} };
    },
    async speak({ text }) {
      speechSynthesis.speak(Object.assign(new SpeechSynthesisUtterance(text), { lang: 'fi-FI', volume: prefs.voiceVolume }));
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
const DEFAULT_PREFS = {
  mapColors: 'auto', // Pekka 20.12.: auto (auringon mukaan) | light | dark | app
  sound: true,
  camera: true,
  accident: true,
  jam: true,
  roadwork: true,
  rest: false,
  fuel: false,
  onlySpeeding: true, // kameran ääni vain, jos ajat yli rajoituksen (kun rajoitus tiedetään)
  warnDist: 0, // 0 = Auto, muuten 250/500/750/1000 m
  autoStart: true,
  limitBeep: true, // äänimerkki, kun nopeus ylittää tien rajoituksen + marginaalin
  margin: 3, // 0 = tarkka, 3 tai 5 km/h
  keepAwake: true, // näyttö ei lukitu, kun sovellus on auki
  gpsWarn: true, // varoitus, kun GPS-signaali katoaa ajon aikana
  voiceVolume: 1, // varoitusten voimakkuus suhteessa puhelimen äänenvoimakkuuteen
  northUp: false, // kartta pohjoinen ylös (muuten kulkusuunta ylös)
  restTypes: { rest: true, services: true, fuel: true, camp: true },
  signal: true, // liikennevalokamerat (OSM enforcement=traffic_signals)
  haptics: true, // värinäpalaute (vain sovelluksessa)
  meIcon: 'arrow', // oman sijainnin merkki: arrow | car | dot
  voiceMsg: true, // kuljettajien ääniviestit: ilmoitus ja merkit kartalla (Pekka 19.12., prototyyppi)
};
export const prefs = { ...DEFAULT_PREFS, ...ls.get('prefs', {}) };
prefs.restTypes = { ...DEFAULT_PREFS.restTypes, ...(prefs.restTypes || {}) };
const savePrefs = () => ls.set('prefs', prefs);
// Varoitetaanko lajista: onnettomuus ja häiriö samalla kytkimellä, levähdys- ja huoltoalue samalla.
// Pekka 26.12.: palvelukohteet (levähdys, huolto, leirintä) eivät hälytä; ne löytyvät yläreunan pilleririviltä.
// Kamerat, onnettomuudet, tietyöt, ruuhkat ja ajokeli varoittavat edelleen.
const QUIET_KINDS = new Set(['rest', 'services', 'fuel', 'camp', 'caravan']);
const enabledKind = (k) => (QUIET_KINDS.has(k) ? false : k === 'disruption' ? prefs.accident : k === 'services' ? prefs.rest : !!prefs[k]);
// Leirintä- ja matkailuvaunualueet yhdellä kytkimellä (Pekka 15.12.).
const shownKind = (k) => (k === 'caravan' ? prefs.restTypes.camp : k === 'rest' || k === 'services' || k === 'fuel' || k === 'camp' ? prefs.restTypes[k] : true);
const fixedDistance = () => prefs.warnDist || null;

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
  roadLimit: null, // tien rajoitus km/h (OSM), jos tiedossa
  over: false, // ylinopeus (rajoitus + marginaali)
  lastBeep: 0,
  lowVol: null, // puhelimen äänenvoimakkuus %, jos alle 25 %
  goodFixAt: 0, // viimeisin riittävän tarkka sijainti
  gpsLost: false,
  mode: ls.get('mode', 'js'), // 'js' | 'native': kumpi moottori puhuu (kehitysversion vertailu)
};
let engine = createEngine([], { fixedDistance });
let alerts = createAlerts();
const track = [];
let mapView = null;
let nav = null;
const stable = createStabilizer();
let alertTimer = null;
const nextTracker = createNext();

export const testPoints = () => ls.get('testPoints', []);
export const isDriving = () => ls.get('driving', false);
export const isStopped = () => !isDriving() || !S.lastLoc || (S.lastLoc.speedEst ?? 0) < 5 / 3.6;

function setAllItems() {
  const rest = S.places.filter((p) => shownKind(p.kind));
  // Sääalueet eivät ole pistevaroituksia (ei puhetta); ne näkyvät kartalla ja ajossa vaaramerkkinä (updateHazard).
  alerts.setItems([...rest, ...S.live.filter((x) => x.kind !== 'weather')]);
  // Pilleri valittuna (Pekka 26.12.): sen lajista kartalla vain valitut kohteet, ei takana olevia.
  const cf = S.catFilter;
  const vis = (x) => !cf || !cf.kinds.has(x.kind) || cf.keys.has(x.key);
  mapView?.setItems([...[...(prefs.camera ? S.camItems : []), ...rest, ...S.live].filter(vis), ...vm.items()]);
}

// Navigoinnin aikana kamerat vain reitin varrelta (Pekka 19.12.: kamera tuli toiselta tieltä).
const navOk = (p) => !nav || nav.state() !== 'drive' || nav.onRoute(p[0], p[1], 50);
// Kameran rajoitus nyt: talvella talvirajoitus, jos OSM:ssä on sellainen (maxspeed:conditional "80 @ winter").
const camLimit = (c) => (c.winter != null && isWinter(new Date()) ? c.winter : c.limit ?? null);

// Omat kamerat: käyttäjän merkitsemät puuttuvat kamerat (Edessä > Merkitse kamera tähän), vain tässä puhelimessa.
export const userCams = () => ls.get('userCams', []);
const allCams = () => [...(prefs.signal ? S.cameras : S.cameras.filter((c) => c.type !== 'signal')), ...userCams()];

function setCameras(all) {
  S.cameras = all;
  const cams = prefs.signal ? all : all.filter((c) => c.type !== 'signal');
  S.camItems = [...cams, ...userCams()].map((c) => ({
    key: `cam:${c.id}`,
    kind: 'camera',
    pts: [[c.lat, c.lon]],
    bearing: c.dir ?? null,
    limit: camLimit(c),
    camType: c.user ? 'user' : c.type === 'signal' ? 'signal' : 'speed',
    road: c.road ?? null,
    summer: c.limit ?? null,
    winter: c.winter ?? null,
    title: c.user ? 'Ilmoitettu kamera (oma merkintä)' : c.type === 'signal' ? 'Liikennevalokamera' : 'Nopeuskamera',
    user: !!c.user,
    text: camLimit(c) ? `Rajoitus ${camLimit(c)} km/h${c.winter != null ? ` (kesällä ${c.limit}, talvella ${c.winter})` : ''}` : '',
    source: c.user ? 'Oma merkintä' : 'OpenStreetMap',
  }));
  engine.setCameras([...cams, ...userCams(), ...testPoints()]);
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
  engine = createEngine([...allCams(), ...testPoints()], { warned: same ? ds.cams : [], fixedDistance });
  alerts = createAlerts({ state: same ? ds.alerts : {} });
  setAllItems();
  ls.set('driving', true);
  S.stillSince = null;
  S.lastFixAt = Date.now();
  S.gpsLost = false;
  S.over = false;
  S.top = null;
  nextTracker.reset();
  if (!resumed) S.lastLoc = null;
  await openLog(driveId);
  log(resumed ? 'drive-resume' : 'drive-start', { mode: S.mode, cams: S.cameras.length, build: BUILD });
  await Koe.start({ driveId, mode: S.mode, testPoints: testPoints(), warnDist: prefs.warnDist }).catch((e) => log('err', { where: 'Koe.start', msg: String(e) }));
  if (native) {
    S.watcherId = await BG.addWatcher(
      { backgroundTitle: 'Autokartta', backgroundMessage: 'Varoitukset ovat päällä', requestPermissions: true, stale: false, distanceFilter: 0 },
      onLocation,
    );
  } else if (navigator.geolocation) {
    S.watcherId = navigator.geolocation.watchPosition(
      (g) => onLocation({ latitude: g.coords.latitude, longitude: g.coords.longitude, speed: g.coords.speed, bearing: g.coords.heading, accuracy: g.coords.accuracy, time: g.timestamp }),
      (e) => onLocation(null, e),
      { enableHighAccuracy: true },
    );
  }
  render();
  setTimeout(checkVolume, 3000);
}

const STOP_AFTER_MS = 10 * 60000;
/** Ajo päättyy itsestään (Pekka 9.12.2026: ei Lopeta ajo -nappia): 10 min paikallaan tai 10 min ilman sijaintia. */
function checkAutoStop(now = Date.now()) {
  if (!isDriving()) return;
  const still = S.stillSince != null && now - S.stillSince > STOP_AFTER_MS;
  const silent = S.lastFixAt != null && now - S.lastFixAt > STOP_AFTER_MS;
  if (still || silent) stopDrive({ auto: true, why: still ? 'still' : 'no-fix' });
}

export async function stopDrive({ auto = false, why = null } = {}) {
  log('drive-stop', { auto, why });
  S.stillSince = null;
  S.lastFixAt = null;
  ls.set('driving', false);
  if (S.watcherId != null) {
    if (native) await BG.removeWatcher({ id: S.watcherId }).catch(() => {});
    else navigator.geolocation.clearWatch(S.watcherId);
  }
  S.watcherId = null;
  await Koe.stop().catch(() => {});
  if (auto) flash('Ajo päättyi: auto on seissyt 10 minuuttia. Uusi ajo alkaa, kun avaat sovelluksen tai lähdet ajamaan.');
  render();
}

function onLocation(loc, err) {
  if (err) {
    log('loc-err', { code: err.code, msg: err.message });
    if (err.code === 'NOT_AUTHORIZED') flash('Sijaintilupa puuttuu. Salli sijainti "Aina" iPhonen asetuksista: Asetukset > Autokartta Dev > Sijainti.');
    return;
  }
  const now = Date.now();
  // Tienumero edellisestä paikasta (Pekka 17.12.: varoitukset vain omalta tieltä).
  const r = engine.update({ ...loc, road: S.road ?? null });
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
  if (loc.accuracy == null || loc.accuracy <= GPS_BAD_ACC) S.goodFixAt = now;
  if (S.gpsLost && now - S.goodFixAt < 1000) gpsBack(now);

  // Tien nopeusrajoitus ja ylinopeuden äänimerkki.
  const kmh = Math.round((r.speed ?? 0) * 3.6);
  updateLimit({ lat: loc.latitude, lon: loc.longitude, heading: r.heading, kmh, now });
  updateTrain({ lat, lon, kmh, now });
  const road = roadAt({ lat, lon, heading: r.heading, now });
  if (road !== S.road) log('road', { road });
  S.road = road;
  renderRoad(now);
  nav?.onLocation({ lat, lon });
  vm.onLocation({ lat, lon, speed: r.speed, heading: r.heading ?? trackHeading(track), road: S.road ?? null, now });

  // Kamerat (kirjataan aina 'warn'-riveinä, jotta natiivivertailu pysyy vertailukelpoisena).
  for (const w of r.warnings) {
    if (!w.cam.test && !navOk([w.cam.lat, w.cam.lon])) {
      log('warn-skip', { cam: w.cam.id, d: Math.round(w.d), why: 'ei-reitilla' });
      continue;
    }
    const text = phrase(w.cam, w.d);
    const say = S.mode === 'js' && (prefs.camera || w.cam.test);
    // Ääni vain ylinopeudella: jos rajoitus tiedetään ja nopeus on sen sisällä, kortti näytetään ilman ääntä.
    // Kameran oma rajoitus ensin, muuten tien rajoitus.
    // Pienempi kameran (OSM) ja tien hetkellisestä rajoituksesta: ääni mieluummin kerran liikaa kuin liian vähän.
    const lims = [w.cam.test ? null : camLimit(w.cam), S.roadLimit].filter((x) => x != null);
    const lim = lims.length ? Math.min(...lims) : null;
    const quiet = prefs.onlySpeeding && !w.cam.test && lim != null && kmh <= lim;
    log('warn', { cam: w.cam.id, d: Math.round(w.d), text, spoke: say && prefs.sound && !quiet, kmh, limit: camLimit(w.cam), road: S.roadLimit, tie: S.road ?? null, camTie: w.cam.road ?? null });
    if (say) announce(text, { key: `cam:${w.cam.id}`, kind: 'camera', title: w.cam.test ? 'Testipiste' : w.cam.type === 'signal' ? 'Liikennevalokamera' : 'Nopeuskamera', limit: w.cam.test ? null : camLimit(w.cam) }, w.d, w.cam.id, { quiet });
  }

  // Muut kohteet
  pushTrack(track, lat, lon);
  const farHeading = trackHeading(track);
  const res = alerts.update({ lat, lon, speed: r.speed, heading: r.heading, farHeading, now, road: S.road ?? null, enabled: enabledKind, shown: shownKind });
  for (const w of res.warnings) {
    log('alert', { key: w.item.key, kind: w.item.kind, stage: w.stage, d: Math.round(w.d), text: w.text, dir: w.item.dirInfo ?? null, title: w.item.title, info: w.item.info ?? null });
    if (S.mode === 'js') announce(w.text, w.item, w.d, w.item.key);
  }
  if (res.warnings.length || r.warnings.length) saveDriveState();

  // Edessä-lista: kamerat + muut, lähin ensin.
  const hd = r.heading ?? farHeading;
  // Kaukaiset kamerat jäljen suunnalla (tasaisempi kaarteissa), lähellä olevat hetkellisellä suunnalla.
  const cams = prefs.camera
    ? S.camItems
        .filter((c) => Math.abs(c.pts[0][0] - lat) < 0.3 && Math.abs(c.pts[0][1] - lon) < 0.6)
        .map((c) => {
          const near = Math.abs(c.pts[0][0] - lat) < 0.03 && Math.abs(c.pts[0][1] - lon) < 0.06;
          return { item: c, d: aheadOf(c, lat, lon, near ? hd : farHeading ?? hd, S.road ?? null).ahead?.d };
        })
        .filter((x) => x.d != null && x.d <= LIST_M && navOk(x.item.pts[0]))
    : [];
  // Pekka 20.12.: kotona paikallaan vilahteli kohteita (esim. huoltoasema 20 km) GPS:n suuntaheilunnasta. Edessä-kohteet
  // vasta, kun on ajettu (yli 15 km/h viimeisen 3 min aikana); pysähdyksissä (valot) lista pysyy ennallaan.
  const v = r.speed ?? 0;
  // Ajo tunnistetaan kolmesta peräkkäisestä yli 14 km/h sijainnista (yksittäinen GPS-hyppy kotona ei riitä).
  // Toimii myös pyörällä ja mopolla; junassa varoitukset tauottaa junan tunnistus (trainState).
  S.fastN = v >= 4 ? (S.fastN || 0) + 1 : 0;
  if (S.fastN >= 3) S.movedAt = now;
  const recent = S.movedAt != null && now - S.movedAt < 180000;
  if (!recent) {
    S.lastAhead = [];
    S.top = null;
  } else if (v >= 2) {
    S.lastAhead = [...cams, ...res.ahead].sort((a, b) => a.d - b.d);
    const wanted = S.lastAhead.filter((x) => x.item.kind === 'camera' || enabledKind(x.item.kind));
    S.top = nextTracker.update({ list: wanted, lat, lon, now });
  }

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

  // Automaattinen lopetus: seissyt (tai kävellyt, alle 1,5 m/s) 10 min. Tarkistetaan myös ajastimella (checkAutoStop),
  // koska paikallaan ollessa sijainteja ei välttämättä tule lainkaan.
  S.lastFixAt = now;
  if ((r.speed ?? 0) < 1.5) S.stillSince ??= now;
  else S.stillSince = null;
  checkAutoStop(now);

  const shownMe = stable.update({ lat, lon, acc: loc.accuracy, speed: r.speed, heading: r.heading, now, snap: nav?.snap(lat, lon) ?? null });
  mapView?.setMe({ ...shownMe, speed: (r.speed ?? 0) < 2 ? 0 : r.speed });
  renderSpeedo(kmh);
  updateHazard(lat, lon);
  mapView?.setHeading(hd);
  renderNext();
  if (sheetMode === 'ahead') renderAhead();
}

// ---------- Nopeusrajoitus ----------
const BEEP_REPEAT_MS = 15000;
// Junassa ei varoiteta (Pekka 10.12.2026). Tunnistus OSM:n teistä ja radoista (limits-pure.js trainState).
function updateTrain({ lat, lon, kmh, now }) {
  const rr = roadRailAt(lat, lon);
  if (!rr) return;
  const st = trainState(S.trainSt, { ...rr, kmh, now });
  if (st.on !== !!S.trainSt?.on) {
    log('train', { on: st.on, road: Math.round(Math.min(rr.road, 999)), rail: Math.round(Math.min(rr.rail, 999)), kmh });
  }
  S.trainSt = st;
  S.train = st.on;
}

// Pekka 26.12.: kameran rajoitus ei enää näy karttamerkissä, joten kameraa lähestyttäessä (alle 1,5 km) sen rajoitus
// näytetään nopeusnäytössä, jos tien omaa rajoitusta ei tiedetä.
const CAM_LIMIT_M = 1500;
function camLimitAhead() {
  const t = S.top;
  return t && t.item?.kind === 'camera' && t.item.limit != null && t.d != null && t.d <= CAM_LIMIT_M ? t.item.limit : null;
}
function updateLimit({ lat, lon, heading, kmh, now }) {
  const limit = limitAt({ lat, lon, heading, now }) ?? camLimitAhead();
  if (limit !== S.roadLimit) log('limit', { limit, kmh });
  S.roadLimit = limit;
  const over = overspeed(S.over, kmh, limit, prefs.margin);
  if (over && !S.over) log('over', { kmh, limit, margin: prefs.margin });
  S.over = over;
  if (over && !S.train && prefs.sound && prefs.limitBeep && now - S.lastBeep > BEEP_REPEAT_MS) {
    S.lastBeep = now;
    Koe.beep({ reason: `${kmh}/${limit}` }).catch((e) => log('err', { where: 'beep', msg: String(e) }));
  }
  if (!over) S.lastBeep = 0; // uusi ylitys piippaa heti
}

// ---------- Vaaramerkki ruudulla (Pekka 11.12.) ----------
// Ajettaessa Ilmatieteen laitoksen huonon ajokelin alueella nopeusmittarin yläpuolella näkyy Liukas ajorata
// -varoitusmerkki. Alueelle tultaessa syy liukuu tekstinä esiin kolmion takaa (Pekka 12.12.) ja painuu takaisin 8 s päästä.
const HAZARD_SVG = `<svg viewBox="0 0 100 88" aria-hidden="true"><path d="M50 7 L94 82 L6 82 Z" fill="#FFD200" stroke="#E30613" stroke-width="10" stroke-linejoin="round"/><path transform="translate(50 63) scale(.083) translate(${-A13_CX} ${-A13_CY})" d="${A13_PATH}" fill="#111" fill-rule="evenodd"/></svg>`;
const HAZ_OPEN_MS = 8000;
let hazTimer = 0;
function hazardOpen(on) {
  clearTimeout(hazTimer);
  $('hazard').classList.toggle('open', on);
  if (on) hazTimer = setTimeout(() => $('hazard').classList.remove('open'), HAZ_OPEN_MS);
}
function updateHazard(lat, lon) {
  const w = isDriving() && lat != null ? weatherAt(S.live, lat, lon) : null;
  const key = w?.key || null;
  const changed = key !== (S.hazard?.key || null);
  if (changed) {
    if (w) log('weather-in', { key: w.key, level: w.level, causes: w.causes.join(',') });
    else if (S.hazard) log('weather-out', { key: S.hazard.key });
  }
  S.hazard = w;
  const el = $('hazard');
  if (!w) {
    // Pois alueelta (Pekka 12.12.): ensin teksti piiloon, sitten kolmio liukuu vasemmalle pois.
    if (!el.hidden && changed) {
      const wasOpen = el.classList.contains('open');
      hazardOpen(false);
      clearTimeout(el.t);
      el.t = setTimeout(() => {
        el.classList.remove('in');
        el.t = setTimeout(() => (el.hidden = true), 450);
      }, wasOpen ? 350 : 0);
    } else if (!el.classList.contains('in')) el.hidden = true;
    return;
  }
  if (changed) {
    // Alueelle tultaessa kolmio liukuu vasemmalta esiin ja sen jälkeen teksti kolmion takaa.
    clearTimeout(el.t);
    const wasIn = el.classList.contains('in') && !el.hidden;
    el.hidden = false;
    if (!wasIn) requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('in')));
    const cause = (w.summary.split(': ')[1] || '').trim();
    $('hazTitle').textContent = w.title;
    $('hazSub').textContent = cause ? cause.charAt(0).toUpperCase() + cause.slice(1) : '';
    $('hazSub').hidden = !cause;
    $('hazTri').setAttribute('aria-label', w.summary);
    el.t = setTimeout(() => hazardOpen(true), wasIn ? 60 : 450);
  }
}

const MOVING_MS = 5 * 60000;
function renderSpeedo(kmh) {
  if (document.hidden) return;
  // Pekka 26.12.: nopeus näkyy vain, kun ajo on tunnistettu (yli 14 km/h viimeisen 5 min aikana) tai navigoidaan;
  // pelkkä sovelluksen avaaminen ei näytä sitä. Liikennevaloissa näyttö pysyy (5 min).
  const moving = S.movedAt != null && Date.now() - S.movedAt < MOVING_MS;
  const on = isDriving() && !!S.lastLoc && (moving || nav?.state() === 'drive');
  $('speedo').hidden = !on;
  if (!on) return;
  $('speedNow').textContent = String(kmh ?? Math.round((S.lastLoc.speedEst ?? 0) * 3.6));
  $('limitSign').hidden = S.roadLimit == null;
  $('limitSign').textContent = S.roadLimit ?? '';
  $('limitSign').classList.toggle('n3', (S.roadLimit ?? 0) > 99);
  $('speedo').classList.toggle('over', S.over);
}

// ---------- GPS-signaali ----------
const GPS_LOST_MS = 15000;
const GPS_BAD_ACC = 100;
function checkGps() {
  if (!isDriving() || !S.lastLoc || S.gpsLost) return;
  const now = Date.now();
  // Vain ajossa (yli 18 km/h viimeksi): pysäköitynä signaalin heikkous ei haittaa.
  if ((S.lastLoc.speedEst ?? 0) < MIN_SPEED) return;
  if (now - S.lastLoc.recv < GPS_LOST_MS && now - S.goodFixAt < GPS_LOST_MS) return;
  S.gpsLost = now;
  log('gps-lost', { sinceFix: now - S.goodFixAt, sinceLoc: now - S.lastLoc.recv, acc: Math.round(S.lastLoc.accuracy ?? -1) });
  if (prefs.gpsWarn && prefs.sound) Koe.speak({ text: 'GPS-signaali katosi. Varoitukset ovat tauolla.', by: 'js', cam: 'gps' }).catch(() => {});
  renderNext();
}
function gpsBack(now) {
  log('gps-back', { lostMs: now - S.gpsLost });
  S.gpsLost = false;
  if (prefs.gpsWarn) flash('GPS-signaali palasi.', 4000, 'gps');
  renderNext();
}

function applyKeepAwake() {
  if (!native) return;
  (prefs.keepAwake ? KeepAwake.keepAwake() : KeepAwake.allowSleep()).catch(() => {});
}

function announce(text, item, d, id, { quiet = false } = {}) {
  if (S.train) return log('train-skip', { id: String(id) });
  if (prefs.sound && !quiet) {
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

// ---------- Äänenvoimakkuus ----------
let lastVolWarn = 0;
export async function checkVolume() {
  if (!isDriving() || !prefs.sound) return;
  try {
    const { volume, route } = await Koe.volume();
    log('volume', { v: Math.round(volume * 100), route });
    // Pekka 12.12.: hiljainen ääni näkyy myös Äänet-napissa (keltainen "Hiljaa 5 %"), kunnes ääntä nostetaan.
    const low = volume < 0.25 ? Math.round(volume * 100) : null;
    if (low !== S.lowVol) {
      S.lowVol = low;
      renderSound();
    }
    if (volume < 0.25 && Date.now() - lastVolWarn > 10 * 60000) {
      lastVolWarn = Date.now();
      flash(`Äänenvoimakkuus on pieni (${Math.round(volume * 100)}\u00a0%). Nosta ääntä, jotta varoitukset kuuluvat.`, 15000, 'volume');
    }
  } catch {
    /* ei tukea */
  }
}

// ---------- Näkymä ----------
// Ilmoitus (Pekka 12.12.): ei enää laatikkoa alhaalla nopeusmittarin päällä, vaan lasikortti liukuu yläkortin alta
// alas ja palaa takaisin. Pieni kuvake kertoo aiheen. Napautus sulkee.
const FLASH_ICO = {
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.6v.1"/>',
  volume: '<path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z" fill="currentColor" stroke="none"/><path d="M15.5 9.5a3.5 3.5 0 0 1 0 5"/>',
  gps: '<path d="M20 4 4 11l7 2 2 7z"/>',
  camera: '<rect x="3.5" y="7" width="12" height="10" rx="2"/><path d="m15.5 11 5-3v8l-5-3"/>',
  phone: '<path d="M6 3.8h3l1.5 4-2 1.3a10 10 0 0 0 6.4 6.4l1.3-2 4 1.5v3a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 3.8 6 2 2 0 0 1 6 3.8z"/>',
  ok: '<circle cx="12" cy="12" r="9"/><path d="m8 12.3 2.7 2.7L16.2 9.5"/>',
};
export function flash(msg, ms = 7000, icon = 'info') {
  const el = $('flash');
  el.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${FLASH_ICO[icon] || FLASH_ICO.info}</svg><span></span>`;
  el.querySelector('span').textContent = msg;
  // Yläkorttia ei enää ole: ilmoitus ylälaitaan, navigoidessa ohjebannerin alle.
  const top = document.body.dataset.nav === 'drive' ? $('navBanner').getBoundingClientRect().bottom + 8 : null;
  el.style.top = top == null ? '' : `${Math.round(top)}px`;
  el.hidden = false;
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('show')));
  clearTimeout(flash.t);
  flash.t = setTimeout(hideFlash, ms);
}
function hideFlash() {
  const el = $('flash');
  clearTimeout(flash.t);
  el.classList.remove('show');
  flash.t = setTimeout(() => (el.hidden = true), 350);
}

// Alapalkin nykyinen tie (Pekka 19.12.): tienumeron kilpi ja nimi, kun ne tiedetään (OSM, limits.js).
let roadKey = '';
function renderRoad(now = Date.now()) {
  const r = roadInfo(now);
  const key = r ? `${r.ref ?? ''}|${r.name ?? ''}` : '';
  if (key === roadKey) return;
  roadKey = key;
  const el = $('hbRoad');
  el.innerHTML = r ? (r.ref ? shieldHtml(String(r.ref)) : '') + (r.name ? `<span>${esc(r.name)}</span>` : r.ref ? `<span>Tie ${r.ref}</span>` : '') : '';
  document.body.classList.toggle('has-road', !!r);
}

// Kuplan nimiteksti auki TAG_MS ajan.
const TAG_MS = 7000;
let tagShownFor = null;
let tagOpenUntil = 0;
let tagTimer = 0;
function openTag() {
  tagOpenUntil = Date.now() + TAG_MS;
  clearTimeout(tagTimer);
  tagTimer = setTimeout(renderNext, TAG_MS + 50);
  $('next').classList.add('open');
}

function renderNext() {
  const card = $('next');
  const top = S.top; // pysyy samana, kunnes ohitettu (next-pure.js)
  // Kortti pienenee takaisin 10 s kuluttua tai kun kohde on ohitettu.
  const still = S.next && S.lastAhead.some((x) => x.item.key === S.next.item.key);
  // Kohde näkyy kuplana vasemmalla alhaalla myös ilman navigointia (Pekka 19.12.). Kupla pysyy keltaisena
  // varoituksesta siihen asti, kun kohde on ohitettu.
  const navDrive = true;
  const alerting = S.next && ((navDrive && still && S.next.alertUntil > Date.now() - 30 * 60000) || (S.next.alertUntil > Date.now() && (still || Date.now() < S.next.alertUntil - 7000)));
  card.classList.toggle('alert', !!alerting);
  const it = alerting ? S.next.item : top?.item;
  // Varoituksen aikana etäisyys päivittyy, jos kohde on yhä edessä.
  const d = alerting ? S.lastAhead.find((x) => x.item.key === S.next.item.key)?.d ?? null : top?.d;
  card.classList.toggle('gps', isDriving() && S.gpsLost && prefs.gpsWarn);
  // Navigoidessa kortti on nopeusmittarin vieressä ja näkyy vain, kun edessä on jotain (Pekka 19.12.).
  if (!it) delete card.dataset.key;
  $('nextTag').textContent = '';
  card.classList.toggle('empty', !(isDriving() && S.gpsLost && prefs.gpsWarn) && (!isDriving() || S.train || !it));

  if (isDriving() && S.gpsLost && prefs.gpsWarn) {
    $('nextIcon').innerHTML = '';
    $('nextTitle').textContent = 'GPS-signaali puuttuu';
    $('nextSub').textContent = 'Varoitukset jatkuvat, kun sijainti löytyy';
    $('nextDist').textContent = '';
    return;
  }
  if (!isDriving()) {
    $('nextIcon').innerHTML = '';
    $('nextTitle').textContent = 'Ajo ei ole käynnissä';
    $('nextSub').textContent = 'Alkaa, kun lähdet ajamaan';
    $('nextDist').textContent = '';
    return;
  }
  if (S.train) {
    $('nextIcon').innerHTML = '';
    $('nextTitle').textContent = 'Etsitään tietä…';
    $('nextSub').textContent = '';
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
  // Kamera, jonka rajoitus tiedetään: iso rajoitusmerkki kuvakkeena (Pekka 17.12.), muuten suomalainen kameramerkki.
  // Navigoinnin alapalkissa kamera = suomalainen keltainen kameramerkki, ettei sekoitu rajoitusmerkkiin (Pekka 19.12.).
  if (navDrive && it.kind === 'camera') $('nextIcon').innerHTML = iconHtml('camera', { camType: it.camType });
  else $('nextIcon').innerHTML = it.kind === 'camera' && it.limit ? `<span class="limit-big${it.limit > 99 ? ' n3' : ''}">${it.limit}</span>` : iconHtml(it.kind);
  // Navigoinnin alapalkissa tila on pieni: "Kamera" (rajoitus näkyy merkissä).
  $('nextTitle').textContent = it.kind === 'camera' ? (it.camType === 'signal' ? 'Valokamera' : it.camType === 'user' ? 'Oma kamera' : document.body.dataset.nav === 'drive' ? 'Kamera' : 'Nopeuskamera') : ['rest', 'services', 'fuel', 'camp', 'caravan'].includes(it.kind) ? it.title : KIND_STYLE[it.kind]?.label || it.title;
  const place = ['rest', 'services', 'fuel', 'camp', 'caravan'].includes(it.kind);
  // Kamera: pieni liikennemerkki + "valvottu rajoitus", jotta ei sekoitu tien nykyiseen rajoitukseen (Pekka 10.12.).
  if (it.kind === 'camera') $('nextSub').textContent = [it.limit ? (navDrive ? `${it.limit} km/h` : `Valvottu ${it.limit} km/h`) : '', roadTxt(it)].filter(Boolean).join(' · ');
  else $('nextSub').textContent = [roadTxt(it), it.kind === 'camera' ? '' : place ? '' : it.title].filter(Boolean).join(' · ');
  $('nextDist').textContent = d != null ? showDist(d) : '';
  // Pekka 19.12. (2.): muissa kuin kameroissa kupla laajenee varoituksen tullessa oikealle ja nimi liukuu esiin
  // ("Onnettomuus"), hetken päästä kupla pienenee takaisin kuvakkeeseen ja matkaan. Napautus näyttää nimen uudelleen.
  $('nextTag').textContent = it.kind === 'camera' ? '' : KIND_STYLE[it.kind]?.label || '';
  card.dataset.key = it.key;
  card.classList.toggle('is-cam', it.kind === 'camera');
  if (alerting && it.kind !== 'camera' && tagShownFor !== it.key) {
    tagShownFor = it.key;
    openTag();
  }
  card.classList.toggle('open', Date.now() < tagOpenUntil && it.kind !== 'camera');
}


function renderSound() {
  $('btnSound').setAttribute('aria-pressed', String(prefs.sound));
  const low = prefs.sound && S.lowVol != null;
  const b = $('btnSound');
  b.classList.toggle('low', low);
  // Kaiutin: päällä kaksi aaltoa, hiljainen ääni keltaisena yhdellä aallolla, mykistetty punaisena ruksilla.
  const waves = !prefs.sound ? '<path d="m16 9.5 5 5M21 9.5l-5 5"/>' : low ? '<path d="M15.5 9.5a3.5 3.5 0 0 1 0 5"/>' : '<path d="M15.5 9.5a3.5 3.5 0 0 1 0 5"/><path d="M18 7a7 7 0 0 1 0 10"/>';
  b.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 9.5h3.5L11.5 6v12L7 14.5H3.5z" fill="currentColor"/>${waves}</svg>`;
  b.setAttribute('aria-label', !prefs.sound ? 'Äänet pois' : low ? `Äänet päällä, puhelimen ääni ${S.lowVol}\u00a0%` : 'Äänet päällä');
}

export function render() {
  renderSound();
  renderNext();
  renderSpeedo();
  updateHazard();
  if (sheetMode === 'menu') renderMenu();
}

// ---------- Alaikkuna ----------
let sheetMode = null;
const FULL_SHEETS = new Set(['menu', 'usercams', 'about', 'dev', 'saved']);
const stack = [];
function openSheet(mode, title, html, { back = false } = {}) {
  if (!back) stack.length = 0;
  else if (sheetMode) stack.push(sheetMode);
  sheetMode = mode;
  $('sheet').dataset.mode = mode;
  // Valikko ja sen alasivut täysikokoisina kuten Revontulessa (Pekka 15.12.): koko pysyy, vaikka sisältöä on vähän.
  $('sheet').classList.toggle('full', FULL_SHEETS.has(mode));
  $('sheetTitle').textContent = title;
  $('sheetSave').hidden = true;
  $('sheetBody').innerHTML = html;
  $('sheetBack').hidden = !stack.length;
  $('sheet').hidden = false;
}
function closeSheet() {
  if (pinShown) {
    pinShown = null;
    mapView?.setPin(null);
  }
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
          ({ item, d }) => `<div class="row" data-key="${esc(item.key)}">${iconHtml(item.kind, item)}<div class="grow"><b>${esc(
            item.kind === 'camera' ? 'Nopeuskamera' : ['rest', 'services', 'fuel', 'camp', 'caravan'].includes(item.kind) ? item.title : KIND_STYLE[item.kind]?.label,
          )}</b><small>${esc([roadTxt(item), ['camera', 'rest', 'services', 'fuel', 'camp', 'caravan'].includes(item.kind) ? item.text.split('\n')[0] : item.title].filter(Boolean).join(' · '))}</small></div><span class="dist">${showDist(d)}</span></div>`,
        )
        .join('')}</div><p class="hint">Kohteet samassa suunnassa ${LIST_M / 1000} km:n matkalla. Napauta riviä, kun auto on pysähtynyt.</p>`
    : `<p class="empty">${isDriving() ? (S.lastLoc ? 'Ei kohteita edessä 30 km:n matkalla.' : 'Odotetaan sijaintia…') : 'Ajo ei ole käynnissä.'}</p>`;
  if (sheetMode === 'ahead' && !force && $('aheadList')) {
    $('aheadList').innerHTML = html;
    return;
  }
  // Painike pysyy paikallaan, vaikka lista päivittyy ajaessa (matkustaja voi painaa sen kameran kohdalla).
  const mark = '';
  openSheet('ahead', 'Edessä', `${mark}<div id="aheadList">${html}</div>`);
}

// ---------- Omat kamerat ----------
function markCam() {
  const l = S.lastLoc;
  if (!isDriving() || !l || Date.now() - l.recv > 15000) return flash('Sijainti puuttuu, kameraa ei voitu merkitä.', 7000, 'gps');
  const lat = l.latitude;
  const lon = l.longitude;
  const near = allCams().find((c) => Math.abs(c.lat - lat) < 0.001 && Math.abs(c.lon - lon) < 0.002 && distance(lat, lon, c.lat, c.lon) < 60);
  if (near) return flash(near.user ? 'Olet jo merkinnyt kameran tähän.' : 'Tässä on jo kamera tiedoissa.', 7000, 'camera');
  // Suuntaa ei tallenneta: kamera varoittaa molempiin suuntiin, koska ei tiedetä, kumpaan suuntaan se valvoo.
  const cam = { id: `oma/${Date.now()}`, lat: +lat.toFixed(6), lon: +lon.toFixed(6), dir: null, limit: S.roadLimit ?? null, winter: null, user: true, at: Date.now() };
  ls.set('userCams', [...userCams(), cam]);
  log('user-cam', { add: cam.id, lat: cam.lat, lon: cam.lon, limit: cam.limit, kmh: Math.round((l.speedEst ?? 0) * 3.6), hd: l.heading == null ? null : Math.round(l.heading) });
  setCameras(S.cameras);
  setAllItems();
  // Vahinkopainalluksen varalta: Kumoa-painike 8 sekunnin ajan.
  flash('Kamera merkitty. Siitä varoitetaan ensi kerralla.', 8000, 'ok');
  const u = document.createElement('button');
  u.className = 'btn';
  u.textContent = 'Kumoa';
  u.style.marginLeft = '10px';
  u.onclick = () => {
    ls.set('userCams', userCams().filter((c) => c.id !== cam.id));
    log('user-cam', { undo: cam.id });
    setCameras(S.cameras);
    setAllItems();
    flash('Merkintä kumottu.', 3000, 'ok');
  };
  $('flash').appendChild(u);
}

function renderUserCams() {
  const list = userCams();
  const fmt = (t) => new Date(t).toLocaleString('fi-FI', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  openSheet(
    'usercams',
    'Omat kamerat',
    list.length
      ? `<div class="rows">${list
          .map(
            (c) => `<div class="row">${iconHtml('camera')}<div class="grow"><b>Merkitty ${esc(fmt(c.at))}</b><small>${esc([c.limit ? `Rajoitus ${c.limit}` : '', `${c.lat.toFixed(5)}, ${c.lon.toFixed(5)}`].filter(Boolean).join(' · '))}</small></div><button class="btn" data-delcam="${esc(c.id)}">Poista</button></div>`,
          )
          .join('')}</div><p class="hint">Omat kamerat ovat vain tässä puhelimessa. Ne varoittavat kumpaankin suuntaan.</p>`
      : '<p class="empty">Ei omia kameroita. Merkitse puuttuva kamera ajon aikana alapalkin painikkeella (📷 Merkitse kamera).</p>',
    { back: true },
  );
}

// ---------- Paikan tietoikkuna Googlen asettelulla (Pekka 19.12.) ----------
// Nimi, tallennus ja sulku samalla rivillä, ajoaika, laji, aukiolo ("Suljettu · Avataan klo 9.00") ja napit
// Reittiohjeet / Aloita. Ketjua ei näytetä. Aukiolo OSM:n opening_hours-merkinnästä (hours-pure.js); jos merkintää ei
// voi tulkita varmasti, näytetään alkuperäinen teksti eikä väitetä auki/kiinni.
const PLACE_KINDS = new Set(['rest', 'services', 'fuel', 'camp', 'caravan']);
const BOOKMARK = (on) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="${on ? '#fff' : 'none'}" stroke="#fff" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 3.5h11v17l-5.5-4-5.5 4z"/></svg>`;
const CAR_SVG = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M5.2 6.6A2 2 0 0 1 7.1 5.3h9.8a2 2 0 0 1 1.9 1.3L20.5 11v7.5a1 1 0 0 1-1 1h-1.3a1 1 0 0 1-1-1V17H6.8v1.5a1 1 0 0 1-1 1H4.5a1 1 0 0 1-1-1V11zM6.4 10.5h11.2l-1.2-3.4H7.6zM6.8 14.6a1.3 1.3 0 1 0 0-2.6 1.3 1.3 0 0 0 0 2.6zm10.4 0a1.3 1.3 0 1 0 0-2.6 1.3 1.3 0 0 0 0 2.6z"/></svg>';
export const savedPlaces = () => ls.get('savedPlaces', []);
const driveCache = {};
function placeOf(it) {
  const [lat, lon] = it.pts[0];
  return { id: it.key, name: it.title || KIND_STYLE[it.kind]?.label || 'Kohde', sub: KIND_STYLE[it.kind]?.label || '', lat, lon };
}
function renderSave(pl) {
  const on = savedPlaces().some((p) => p.id === pl.id);
  const b = $('sheetSave');
  b.hidden = false;
  b.innerHTML = BOOKMARK(on);
  b.setAttribute('aria-label', on ? 'Poista tallennetuista' : 'Tallenna');
  b.onclick = () => {
    const list = savedPlaces();
    const { id, name, sub, lat, lon } = pl;
    ls.set('savedPlaces', on ? list.filter((p) => p.id !== id) : [{ id, name, sub, lat, lon }, ...list].slice(0, 50));
    haptic.selection();
    renderSave(pl);
  };
}
function renderPlace(it) {
  const m = detailModel(it, {});
  const label = KIND_STYLE[it.kind]?.label || '';
  const st = it.hours ? hoursStatus(it.hours) : null;
  const hours = st
    ? `<p class="pl-hours"><span class="${st.open ? 'pl-open' : 'pl-closed'}">${esc(st.text.split(' · ')[0])}</span>${st.text.includes(' · ') ? ` · ${esc(st.text.split(' · ')[1])}` : ''}</p>`
    : it.hours ? `<p class="pl-hours">Aukiolo: ${esc(it.hours)}</p>` : '';
  placeSheet(placeOf(it), {
    lines: `${m.title !== label ? `<p class="pl-type">${esc(label)}</p>` : ''}${hours}`,
    after: m.chips.length ? `<div class="dt-chips">${m.chips.map((c) => `<span class="dt-chip k-${it.kind}">${esc(c)}</span>`).join('')}</div>` : '',
  });
}

/** Yhteinen paikkaikkuna: nimi + tallennus + sulku, ajoaika ja matka, rivit, Reittiohjeet / Aloita. */
function placeSheet(p, { lines = '', after = '' } = {}) {
  const loc = S.lastLoc;
  openSheet(
    'details',
    p.name,
    `${loc ? `<p class="pl-drive">${CAR_SVG}<span id="plDrive">…</span></p>` : ''}
     ${lines}
     <div class="pl-actions"><button class="pl-btn pl-route" id="plRoute"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 2.5 21.5 12 12 21.5 2.5 12z" fill="#0B1630"/><path d="M9 14.5V12a1.5 1.5 0 0 1 1.5-1.5H15m-2-2 2 2-2 2" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>Reittiohjeet</button><button class="pl-btn pl-go" id="plGo"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 3 19.5 20 12 16.2 4.5 20z" fill="currentColor"/></svg>Aloita</button></div>
     ${after}`,
  );
  renderSave(p);
  $('plRoute').onclick = () => { closeSheet(); nav.routeTo(p); };
  $('plGo').onclick = () => { closeSheet(); nav.routeTo(p, { start: true }); };
  if (!loc) return;
  const c = driveCache[p.id];
  const show = (r) => {
    if (!$('plDrive')) return;
    const air = distance(loc.latitude, loc.longitude, p.lat, p.lon);
    $('plDrive').textContent = r ? `${fmtDur(r.dur)} · ${showDist(r.dist)}` : showDist(air);
  };
  if (c && Date.now() - c.at < 120000 && distance(c.lat, c.lon, loc.latitude, loc.longitude) < 300) return show(c.r);
  fetchDriveTime({ lat: loc.latitude, lon: loc.longitude }, { lat: p.lat, lon: p.lon })
    .then((r) => {
      driveCache[p.id] = { r, at: Date.now(), lat: loc.latitude, lon: loc.longitude };
      show(r);
    })
    .catch((e) => {
      log('nav-err', { what: 'drivetime', msg: String(e?.message || e) });
      show(null);
    });
}

// ---------- Merkitty kohta: pitkä painallus kartalla (Pekka 20.12.) ----------
const coordTxt = (lat, lon) => `(${lat.toFixed(5)}, ${lon.toFixed(5)})`;
let pinShown = null;
function openPin(p) {
  pinShown = p;
  mapView.setPin(p);
  const lines = () => `${p.sub ? `<p class="pl-type">${esc(p.sub)}</p>` : ''}<p class="pl-type pl-coord">${coordTxt(p.lat, p.lon)}</p>`;
  placeSheet(p, { lines: lines() });
  if (p.resolved) return;
  reverseGeocode(p.lat, p.lon)
    .then((a) => {
      if (!a || pinShown !== p) return;
      p.name = a.name;
      p.sub = a.sub;
      p.resolved = true;
      placeSheet(p, { lines: lines() });
    })
    .catch((e) => log('nav-err', { what: 'reverse', msg: String(e?.message || e) }));
}
function pinAt({ lat, lon }) {
  haptic.selection();
  openPin({ id: `pin:${lat.toFixed(5)},${lon.toFixed(5)}`, name: 'Merkitty kohta', sub: '', lat, lon });
}

// ---------- Tallennetut paikat (Pekka 20.12.): alapalkin kirjanmerkkinappi ----------
function renderSaved() {
  const list = savedPlaces();
  const loc = S.lastLoc;
  openSheet(
    'saved',
    'Tallennetut',
    list.length
      ? `<div class="rows" id="savedList">${list
          .map((p, i) => `<button class="row sv-row" data-i="${i}"><span class="ns-pin"><svg viewBox="0 0 24 24"><path d="M6.5 3.5h11v17l-5.5-4-5.5 4z" fill="currentColor"/></svg></span><span class="grow"><b>${esc(p.name)}</b><small>${esc(p.sub || '')}</small></span>${loc ? `<span class="dist">${showDist(distance(loc.latitude, loc.longitude, p.lat, p.lon))}</span>` : ''}</button>`)
          .join('')}</div>`
      : '<p class="empty">Ei tallennettuja paikkoja. Tallenna paikka sen tietoikkunan kirjanmerkkinapista. Paikan voi merkitä painamalla karttaa pitkään.</p>',
  );
  const el = $('savedList');
  if (el)
    el.onclick = (e) => {
      const b = e.target.closest('.sv-row');
      if (!b) return;
      const p = list[Number(b.dataset.i)];
      mapView.unfollow();
      mapView.map.easeTo({ center: [p.lon, p.lat], zoom: Math.max(mapView.map.getZoom(), 14), duration: 500 });
      const it = [...S.places, ...S.camItems].find((x) => x.key === p.id);
      if (it) renderDetails(it.key);
      else openPin({ ...p, resolved: true });
    };
}

// Pilleririvi yläreunassa (Pekka 26.12., Googlen tapaan): kohdelaji kuvakkeella ja nimellä, napautus listaa lähimmät.
const CATS = [
  { id: 'fuel', label: 'Huoltoasemat', kinds: ['fuel'] },
  { id: 'rest', label: 'Levähdysalueet', kinds: ['rest'] },
  { id: 'services', label: 'Huoltoalueet', kinds: ['services'] },
  { id: 'camp', label: 'Leirintäalueet', kinds: ['camp', 'caravan'] },
  { id: 'roadwork', label: 'Tietyöt', kinds: ['roadwork'] },
  { id: 'accident', label: 'Onnettomuudet', kinds: ['accident', 'disruption'] },
  { id: 'jam', label: 'Ruuhkat', kinds: ['jam'] },
];
let catOn = null;
function renderCats() {
  $('cats').innerHTML = CATS.map((c) => `<button class="cat" data-cat="${c.id}">${iconHtml(c.kinds[0])}<span>${c.label}</span></button>`).join('');
  $('cats').onclick = (e) => {
    const b = e.target.closest('.cat');
    if (!b) return;
    haptic.selection();
    if (catOn === b.dataset.cat) return clearCat();
    renderCat(b.dataset.cat);
  };
}
function setCatOn(id) {
  catOn = id;
  for (const b of $('cats').querySelectorAll('.cat')) b.classList.toggle('on', b.dataset.cat === id);
}
// Pekka 26.12.: listan sijaan kohteet kartalle ajoajan kanssa. Navigoidessa reitin varrelta (+lisäaika), ajaessa
// edestä samalta suunnalta 1 km:n käytävältä, paikallaan lähimmät. Kohteen napautus avaa kortin alareunaan.
let catMarkers = [];
let catSeq = 0;
function clearCatMarkers() {
  for (const m of catMarkers) m.remove();
  catMarkers = [];
}
function renderCat(id) {
  const c = CATS.find((x) => x.id === id);
  const seq = ++catSeq;
  closeSheet();
  clearCatMarkers();
  setCatOn(id);
  const loc = S.lastLoc ? { lat: S.lastLoc.latitude, lon: S.lastLoc.longitude } : (({ lng, lat }) => ({ lat, lon: lng }))(mapView.map.getCenter());
  const route = nav.routeState();
  const moving = S.lastLoc && (S.lastLoc.speedEst ?? 0) >= 4;
  const heading = moving ? trackHeading(track) ?? S.lastLoc.heading ?? null : null;
  const pool = [...S.places, ...S.live].filter((it) => c.kinds.includes(it.kind) && it.pts?.length);
  const list = pickAlong(pool, [loc.lat, loc.lon], { route, heading });
  S.catFilter = { kinds: new Set(c.kinds), keys: new Set(list.map(({ it }) => it.key)) };
  setAllItems();
  log('cat', { id, n: list.length, mode: route ? 'route' : heading != null ? 'ahead' : 'near' });
  if (!list.length) return flash(`Ei ${c.label.toLowerCase()} ${route ? 'reitin varrella' : heading != null ? 'edessä' : 'lähellä'}.`);
  const tags = list.map(({ it }) => {
    const el = document.createElement('button');
    el.className = 'cat-tag';
    el.innerHTML = '<b>…</b>';
    el.onclick = (e) => {
      e.stopPropagation();
      haptic.selection();
      openCatPlace(it);
    };
    const m = new maplibregl.Marker({ element: el, anchor: 'left', offset: [16, -24] }).setLngLat([it.pts[0][1], it.pts[0][0]]).addTo(mapView.map);
    catMarkers.push(m);
    return el;
  });
  // Kartta loitontaa näyttämään kohteet ja oman sijainnin.
  const lons = [loc.lon, ...list.map(({ it }) => it.pts[0][1])], lats = [loc.lat, ...list.map(({ it }) => it.pts[0][0])];
  mapView.unfollow(); // navigoidessa sijaintinappi palauttaa seurannan
  mapView.map.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { padding: { top: route ? 190 : 80, bottom: 140, left: 40, right: 140 }, maxZoom: 14, duration: 700 });
  // Ajoajat yhdellä kyselyllä; navigoidessa lisäaika "+3 min".
  const dest = route?.dest ? { lat: route.dest.lat, lon: route.dest.lon } : null;
  fetchDriveTimes(loc, list.map(({ it }) => ({ lat: it.pts[0][0], lon: it.pts[0][1] })), dest)
    .then((rs) => {
      if (seq !== catSeq) return;
      rs.forEach((r, k) => {
        const b = tags[k].querySelector('b');
        b.textContent = !r ? showDist(list[k].d) : dest && r.extra != null ? fmtTag(Math.max(0, r.extra), true) : fmtTag(r.dur);
        list[k].r = r;
      });
    })
    .catch((e) => {
      log('nav-err', { what: 'cat-times', msg: String(e?.message || e) });
      if (seq === catSeq) tags.forEach((t, k) => (t.querySelector('b').textContent = showDist(list[k].d)));
    });
}
function clearCat() {
  catSeq++;
  if (S.catFilter) {
    S.catFilter = null;
    setAllItems();
  }
  clearCatMarkers();
  setCatOn(null);
}
// Kohteen kortti: navigoidessa "Lisää pysähdys", muuten tavallinen paikkaikkuna (Reittiohjeet / Aloita).
function openCatPlace(it) {
  renderDetails(it.key);
  if (!nav.routeState() || !$('plRoute')) return;
  const pl = placeOf(it);
  $('plRoute').remove();
  const go = $('plGo');
  go.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>Lisää pysähdys';
  go.onclick = async () => {
    go.disabled = true;
    const ok = await nav.addStop(pl);
    closeSheet();
    if (ok) {
      clearCat();
      flash(`Pysähdys lisätty: ${pl.name}`);
    } else flash('Pysähdystä ei voitu lisätä.');
  };
}

function renderDetails(key) {
  if (String(key).startsWith('voice:')) {
    const html = vm.detailHtml(key, iconHtml);
    return html && openSheet('details', '', html);
  }
  const all = [...S.camItems, ...S.places, ...S.live];
  const it = all.find((x) => x.key === key);
  if (!it) return;
  if (PLACE_KINDS.has(it.kind)) return renderPlace(it);
  const d = S.lastAhead.find((x) => x.item.key === key)?.d;
  const here = it.kind === 'weather' && S.lastLoc ? areaAt(it, S.lastLoc.latitude, S.lastLoc.longitude) : null;
  const m = detailModel(it, { distTxt: d != null ? showDist(d) : '', here });
  const phases = (m.more?.phases || [])
    .map((ph, i) => `<p class="hint">Työvaihe ${i + 1}: ${esc(rangeFi(ph.from && Date.parse(ph.from + 'Z'), ph.to && Date.parse(ph.to + 'Z')))}</p>`)
    .join('');
  openSheet(
    'details',
    '',
    `<div class="dt-head">${iconHtml(it.kind, it)}<div class="grow"><b>${esc(m.title)}</b>${m.sub ? `<small>${esc(m.sub)}</small>` : ''}</div></div>
     ${m.key ? `<p class="dt-key">${esc(m.key)}</p>` : ''}
     ${m.chips.length ? `<div class="dt-chips">${m.chips.map((c) => `<span class="dt-chip k-${it.kind}">${esc(c)}</span>`).join('')}</div>` : ''}
     ${m.rows.length ? `<table class="dt-table">${m.rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${typeof v === 'object' ? `<span class="dt-short">${esc(v.short)}</span><span class="dt-full" hidden>${esc(v.full)}</span> <button class="dt-toggle" data-more>Näytä lisää</button>` : esc(v)}</td></tr>`).join('')}</table>` : ''}
     ${m.more ? `<details class="dt-more"><summary>${esc(m.more.label || `Alkuperäinen tiedote${phases ? ' ja työvaiheet' : ''}`)}</summary>${m.more.text ? `<p class="text">${esc(m.more.text)}</p>` : ''}${phases}</details>` : ''}`,
    // Pekka 11.12.: ei takaisin-nappia kohteesta toiseen; lähteet vain Valikko > Tietoja ja lähteet.
    { back: sheetMode === 'ahead' },
  );
}

const sw = (id, on, label, sub = '') =>
  `<button class="row" role="switch" aria-checked="${on}" data-sw="${id}"><span class="grow"><b>${label}</b>${sub ? `<small>${sub}</small>` : ''}</span><span class="sw-track"><span class="sw-knob"></span></span></button>`;

// Valikko iOS-asetusten tapaan (Pekan hyväksymä ehdotus 9.12.2026): välilehdet kuten Eräkartoissa, ryhmät
// laatikoina, yksi asetus riviä kohti (nimi vasemmalla, arvo tai kytkin oikealla), valinnat ponnahdusvalikossa.
const MENU_TABS = [
  ['warn', 'Varoitukset'],
  ['sound', 'Ääni'],
  ['map', 'Kartta'],
  ['more', 'Muut'],
];
const PICKS = {
  dist: { pref: 'warnDist', opts: [[0, 'Automaattinen'], [250, '250 m'], [500, '500 m'], [750, '750 m'], [1000, '1 km']], short: (v) => (v ? (v >= 1000 ? '1 km' : `${v} m`) : 'Auto') },
  margin: { pref: 'margin', opts: [[0, 'Tarkka'], [3, '+3 km/h'], [5, '+5 km/h']] },
  me: { pref: 'meIcon', opts: [['arrow', 'Nuoli'], ['car', 'Auto'], ['dot', 'Piste']] },
  colors: { pref: 'mapColors', opts: [['auto', 'Automaattinen'], ['light', 'Vaalea'], ['dark', 'Tumma'], ['app', 'Sovelluksen värit']], short: (v) => ({ auto: 'Auto', light: 'Vaalea', dark: 'Tumma', app: 'Sovellus' })[v] || 'Auto' },
  north: { pref: 'northUp', opts: [[false, 'Ajosuunta, 3D'], [true, 'Pohjoinen ylös']] },
};
let menuTab = ls.get('menuTab', 'warn');
const grp = (title, rows, foot = '') => `${title ? `<div class="grp-h">${title}</div>` : ''}<div class="grp">${rows}</div>${foot ? `<p class="grp-foot">${foot}</p>` : ''}`;
const pickRow = (id, label) => {
  const pk = PICKS[id];
  const v = prefs[pk.pref];
  const txt = pk.short ? pk.short(v) : pk.opts.find(([x]) => x === v)?.[1] ?? '';
  return `<button class="row pick" data-pick="${id}"><span class="grow"><b>${label}</b></span><span class="val">${txt}</span><span class="chev">›</span></button>`;
};
const navRow = (act, label, val = '') => `<button class="row" data-act="${act}"><span class="grow"><b>${label}</b></span>${val !== '' ? `<span class="val">${val}</span>` : ''}<span class="chev">›</span></button>`;

function menuTabHtml(tab) {
  if (tab === 'warn')
    return (
      grp('Kamerat', sw('camera', prefs.camera, 'Nopeuskamerat') + sw('signal', prefs.signal, 'Liikennevalokamerat') + pickRow('dist', 'Varoitusetäisyys') + sw('onlySpeeding', prefs.onlySpeeding, 'Ääni vain ylinopeudella')) +
      grp('Nopeusrajoitus', sw('limitBeep', prefs.limitBeep, 'Piippaa ylinopeudesta') + pickRow('margin', 'Sallittu ylitys')) +
      grp('Muut varoitukset', sw('accident', prefs.accident, 'Onnettomuudet ja häiriöt') + sw('jam', prefs.jam, 'Ruuhkat') + sw('roadwork', prefs.roadwork, 'Tietyöt')) +
      grp('Kuljettajien ääniviestit', sw('voiceMsg', prefs.voiceMsg, 'Ilmoita ääniviesteistä', 'Noin 15 min ennen paikkaa'), 'Ilmoituksessa on Toista-nappi; viestiä ei soiteta itsestään. Puhekuplanapilla voit nauhoittaa muille viestin (enintään 10 s), esim. "poroja tiellä". Viesti on voimassa 30 min.')
    );
  if (tab === 'sound')
    return (
      grp(
        'Ääni',
        `<div class="row"><span class="grow"><b>Voimakkuus</b></span><input type="range" id="volRange" min="20" max="100" step="10" value="${Math.round(prefs.voiceVolume * 100)}" aria-label="Varoitusten voimakkuus" /></div>` +
          `<button class="row" data-act="soundTest"><span class="grow"><b class="accent">Testaa ääni</b></span></button>` +
          (hapticsSupported ? sw('haptics', prefs.haptics, 'Värinäpalaute') : ''),
        'Puhelun aikana varoitukset ovat hiljaa.',
      ) +
      grp('Ajo', sw('autoStart', prefs.autoStart, 'Käynnisty automaattisesti') + sw('keepAwake', prefs.keepAwake, 'Näyttö pysyy päällä') + sw('gpsWarn', prefs.gpsWarn, 'GPS-katkovaroitus'), 'Ajo alkaa itsestään, kun auto liikkuu, ja päättyy 10 minuutin pysähdyksen jälkeen.')
    );
  if (tab === 'map')
    return grp('Kartta', pickRow('colors', 'Karttavärit') + pickRow('north', 'Kartan suunta') + pickRow('me', 'Oma sijainti'), 'Automaattinen: vaalea päivällä, tumma kun on pimeää (auringon mukaan).') + grp('Näytä kartalla', sw('rt-rest', prefs.restTypes.rest, 'Levähdysalueet') + sw('rt-services', prefs.restTypes.services, 'Huoltoalueet') + sw('rt-fuel', prefs.restTypes.fuel, 'Huoltoasemat') + sw('rt-camp', prefs.restTypes.camp, 'Leirintä- ja matkailuvaunualueet'));
  return grp('', navRow('usercams', 'Omat kamerat', userCams().length) + navRow('about', 'Tietoja ja lähteet') + navRow('dev', 'Kehittäjä'));
}

function renderMenu(force) {
  const html = `
    <div class="tabs menu-tabs" role="tablist">${MENU_TABS.map(([id, t]) => `<button type="button" role="tab" data-tab="${id}" aria-selected="${id === menuTab}">${t}</button>`).join('')}<span class="tab-ind" aria-hidden="true"></span></div>
    <div class="menu-pane">${menuTabHtml(menuTab)}</div>`;
  if (sheetMode === 'menu' && !force) $('sheetBody').innerHTML = html;
  else openSheet('menu', 'Asetukset', html);
  placeInd(false);
}
function placeInd(animate) {
  requestAnimationFrame(() => window.SuniUI?.placeTabInd(document.querySelector('.menu-tabs .tab-ind'), document.querySelector('.menu-tabs [aria-selected="true"]'), animate));
}

/** Ponnahdusvalikko rivin alle (varoitusetäisyys, sallittu ylitys, kartan suunta). */
function openPick(row) {
  closePick();
  const id = row.dataset.pick;
  const pk = PICKS[id];
  const body = $('sheetBody');
  const pop = document.createElement('div');
  pop.className = 'pick-pop';
  pop.innerHTML = pk.opts.map(([v, t], i) => `<button class="row" data-opt="${i}"><span class="grow"><b>${t}</b></span>${prefs[pk.pref] === v ? '<span class="chk">✓</span>' : ''}</button>`).join('');
  pop.dataset.pick = id;
  const rb = row.getBoundingClientRect();
  const bb = body.getBoundingClientRect();
  pop.style.top = `${rb.bottom - bb.top + body.scrollTop - 6}px`;
  body.append(pop);
  // Ei ruudun alareunan yli: nosta rivin yläpuolelle, jos ei mahdu.
  if (pop.getBoundingClientRect().bottom > bb.bottom) pop.style.top = `${rb.top - bb.top + body.scrollTop - pop.offsetHeight + 6}px`;
}
function closePick() {
  document.querySelector('.pick-pop')?.remove();
}
// Karttavärit (Pekka 20.12.): automaattinen vaihto auringon mukaan tarkistetaan minuutin välein.
function applyTheme() {
  const loc = S.lastLoc;
  mapView?.setTheme(resolveTheme(prefs.mapColors, new Date(), loc?.latitude, loc?.longitude));
}
setInterval(applyTheme, 60000);

function choosePick(id, v) {
  const pk = PICKS[id];
  if (id === 'north') setNorthUp(v);
  else if (id === 'me') {
    prefs.meIcon = v;
    savePrefs();
    mapView?.setMeIcon(v);
    log('prefs', { meIcon: v });
  }
  else {
    prefs[pk.pref] = v;
    savePrefs();
    log('prefs', { [pk.pref]: v });
    if (id === 'colors') applyTheme();
  }
  if (id === 'dist' && isDriving()) Koe.start({ driveId: ls.get('driveId'), mode: S.mode, testPoints: testPoints(), warnDist: prefs.warnDist }).catch(() => {});
  haptic.selection();
  closePick();
  renderMenu();
}

function renderAbout() {
  openSheet(
    'about',
    'Tietoja ja lähteet',
    `<p class="text">Autokartta kertoo äänellä edessä olevista nopeuskameroista, onnettomuuksista, häiriöistä, ruuhkista, tietöistä ja levähdysalueista Suomessa.</p>
     <h3>Lähteet</h3>
     <p class="hint">${esc(FI_ATTR)}. Liikennetiedotteet, tietyöt ja LAM-mittaukset (ruuhka = keskinopeus alle puolet tavallisesta).</p>
     <p class="hint">Ilmatieteen laitos (CC BY 4.0): liikennesäävaroitukset (huono ajokeli).</p>
     <p class="hint"><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a> (ODbL): nopeuskamerat, levähdys- ja huoltoalueet sekä pohjakartta (Protomaps).</p>
     <p class="hint">${esc(S.placesInfo)}</p>
     <h3>Tietosuoja</h3>
     <p class="hint">Sijainti käsitellään vain puhelimessa. Liikennetiedot haetaan Digitrafficista noin 55 km:n alueelta ja säävaroitukset Ilmatieteen laitokselta koko Suomesta, eikä ajohistoriaa lähetetä minnekään. Kehitysversio tallentaa ajolokin puhelimeen (Tiedostot > Autokartta Dev).</p>
     <p class="hint">Versio ${esc(BUILD.slice(0, 7))}</p>`,
    { back: true },
  );
}

function setRadio(attr, el) {
  for (const b of document.querySelectorAll(`[${attr}]`)) b.setAttribute('aria-checked', String(b === el));
}

async function soundTest() {
  const { volume, route } = await Koe.volume().catch(() => ({ volume: null, route: '' }));
  const { inCall } = await Koe.callState().catch(() => ({ inCall: false }));
  log('sound-test', { v: volume == null ? null : Math.round(volume * 100), route, own: prefs.voiceVolume, inCall });
  if (inCall) return flash('Puhelu on käynnissä: varoitukset ovat hiljaa puhelun ajan.', 7000, 'phone');
  await Koe.speak({ text: 'Nopeuskamera 500 metrin päässä.', by: 'js', cam: 'test' }).catch(() => {});
  setTimeout(() => Koe.beep({ reason: 'test' }).catch(() => {}), 3500);
  if (volume != null) flash(`Puhelimen äänenvoimakkuus ${Math.round(volume * 100)} %, varoitukset ${Math.round(prefs.voiceVolume * 100)} % siitä. Lopuksi kuuluu ylinopeuden äänimerkki.`, 9000, 'volume');
}

function onSheetClick(e) {
  const vmPlay = e.target.closest('[data-vm-play]');
  if (vmPlay) return vm.playMessage(vmPlay.dataset.vmPlay);
  const vmOk = e.target.closest('[data-vm-confirm]');
  if (vmOk) {
    vmOk.remove();
    return vm.confirmMessage(vmOk.dataset.vmConfirm);
  }
  const tog = e.target.closest('.dt-toggle');
  if (tog) {
    // Pitkä rivi (esim. ajokelin maakunnat) auki ja kiinni paikallaan.
    const td = tog.closest('td');
    const open = td.querySelector('.dt-full').hidden;
    td.querySelector('.dt-full').hidden = !open;
    td.querySelector('.dt-short').hidden = open;
    tog.textContent = open ? 'Näytä vähemmän' : 'Näytä lisää';
    return;
  }
  const optEl = e.target.closest('.pick-pop [data-opt]');
  if (optEl) {
    const id = optEl.closest('.pick-pop').dataset.pick;
    return choosePick(id, PICKS[id].opts[Number(optEl.dataset.opt)][0]);
  }
  const pickEl = e.target.closest('[data-pick]');
  if (pickEl && !pickEl.classList.contains('pick-pop')) {
    if (document.querySelector('.pick-pop')?.dataset.pick === pickEl.dataset.pick) return closePick();
    return openPick(pickEl);
  }
  if (document.querySelector('.pick-pop')) return closePick();
  const tabEl = e.target.closest('[data-tab]');
  if (tabEl) {
    if (tabEl.dataset.tab === menuTab) return;
    menuTab = tabEl.dataset.tab;
    ls.set('menuTab', menuTab);
    for (const b of document.querySelectorAll('.menu-tabs [data-tab]')) b.setAttribute('aria-selected', String(b === tabEl));
    document.querySelector('.menu-pane').innerHTML = menuTabHtml(menuTab);
    placeInd(true);
    haptic.selection();
    return;
  }
  const swEl = e.target.closest('[data-sw]');
  if (swEl) {
    const id = swEl.dataset.sw;
    if (id.startsWith('rt-')) prefs.restTypes[id.slice(3)] = !prefs.restTypes[id.slice(3)];
    else prefs[id] = !prefs[id];
    savePrefs();
    swEl.setAttribute('aria-checked', String(id.startsWith('rt-') ? prefs.restTypes[id.slice(3)] : prefs[id]));
    log('prefs', { [id]: swEl.getAttribute('aria-checked') });
    if (id === 'autoStart') Koe.setAutoStart({ enabled: prefs.autoStart }).catch(() => {});
    if (id === 'keepAwake') applyKeepAwake();
    if (id === 'gpsWarn') renderNext();
    if (id === 'signal') {
      setCameras(S.cameras);
      engine?.setCameras([...allCams(), ...testPoints()]);
    }
    setAllItems();
    return;
  }
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'stop') stopDrive().then(() => renderMenu());
  else if (act === 'start') startDrive().then(() => closeSheet());
  else if (act === 'about') renderAbout();
  else if (act === 'soundTest') soundTest();
  else if (act === 'markCam') markCam();
  else if (act === 'usercams') renderUserCams();
  const delEl = e.target.closest('[data-delcam]');
  if (delEl) {
    ls.set('userCams', userCams().filter((c) => c.id !== delEl.dataset.delcam));
    log('user-cam', { del: delEl.dataset.delcam });
    setCameras(S.cameras);
    setAllItems();
    renderUserCams();
    return;
  }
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
  initHaptics();
  // Painallus näkyy: nappi kasvaa (suni-ui installPress, kuten Revontulessa). Pekka 11.12.: napit eivät reagoineet.
  window.SuniUI?.installPress?.({ sel: '.gbtn, .gbtn-sm, .big, .btn' });
  $('btnSound').onclick = () => {
    prefs.sound = !prefs.sound;
    savePrefs();
    log('prefs', { sound: prefs.sound });
    renderSound();
  };
  // Merkitse kamera: sama kameramerkki kuin varoituksissa + plus kulmassa (Pekka 19.12.).
  // Pekka 19.12. (2.): yleinen kamerakuvake, koska napilla voi merkitä myös liikennevalo- ym. kameroita.
  $('btnMark').innerHTML = `<span class="mark-ico"><svg class="cam-gen" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5a2 2 0 0 1 2-2h2.6l1.6-2.3h5.6l1.6 2.3H19a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="3.8"/></svg><svg class="mark-plus" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.5v9M1.5 6h9" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg></span>`;
  $('btnMark').onclick = markCam;
  vm.initVoiceMsg({
    button: $('btnVoice'),
    Koe,
    prefs,
    flash,
    log,
    haptic: (k) => (k === 'success' ? haptic.selection() : haptic.impact()),
    speak: (text) => prefs.sound && Koe.speak({ text, by: 'js', cam: 'vm' }).catch(() => {}),
    announce: (text, item, d, id) => announce(text, item, d, id),
    getLoc: () => S.lastLoc,
    getRoad: () => S.road ?? null,
    onRoute: () => (nav && nav.state() === 'drive' ? (la, lo) => nav.onRoute(la, lo, 150) : null),
    onChange: () => setAllItems(),
    isDriving,
  });
  $('flash').onclick = hideFlash;
  $('hazTri').innerHTML = HAZARD_SVG;
  $('hazTri').onclick = () => S.hazard && ($('hazard').classList.contains('open') ? renderDetails(S.hazard.key) : hazardOpen(true));
  $('hazPill').onclick = () => S.hazard && renderDetails(S.hazard.key);
  $('btnMenu').onclick = () => {
    sheetMode === 'menu' ? closeSheet() : renderMenu(true);
  };
  $('sheetClose').onclick = closeSheet;
  $('sheetBack').onclick = sheetBack;
  $('sheetBody').addEventListener('click', onSheetClick);
  $('sheetBody').addEventListener('input', (e) => {
    if (e.target.id !== 'volRange') return;
    prefs.voiceVolume = Number(e.target.value) / 100;
    haptic.tick();
  });
  $('sheetBody').addEventListener('change', (e) => {
    if (e.target.id !== 'volRange') return;
    haptic.end();
    savePrefs();
    Koe.setAudio({ volume: prefs.voiceVolume }).catch(() => {});
    log('prefs', { voiceVolume: prefs.voiceVolume });
  });
  // Sijaintinappi kuten Google Mapsissa: kun kartta ei seuraa, nappi keskittää omaan sijaintiin.
  // Kun kartta jo seuraa, nappi on kompassi ja vaihtaa tasaisen pohjoinen ylös -näkymän ja 3D-ajosuuntanäkymän välillä.
  $('recenter').onclick = () => {
    if (!mapView) return;
    if (!mapView.isFollowing()) {
      mapView.recenter();
      log('map', { follow: true });
      return;
    }
    setNorthUp(!prefs.northUp);
  };
  document.addEventListener('visibilitychange', () => log('vis', { state: document.visibilityState }));
  App.addListener('appStateChange', ({ isActive }) => {
    log('app', { active: isActive });
    if (isActive) {
      checkVolume();
      applyKeepAwake();
      // Ei Aloita ajo -nappia: sovelluksen avaaminen aloittaa ajon, jos edellinen on päättynyt.
      if (!isDriving() && ls.get('onboarded')) startDrive();
    }
  }).catch(() => {});
  setInterval(checkVolume, 2 * 60000);
  setInterval(checkGps, 2000);
  setInterval(() => checkAutoStop(), 30000);
  applyKeepAwake();
  Koe.setAudio({ volume: prefs.voiceVolume }).catch(() => {});
  // Automaattinen käynnistys: natiivi seuraa merkittäviä sijaintimuutoksia ja ilmoittaa, kun auto liikkuu.
  Koe.setAutoStart({ enabled: prefs.autoStart }).catch(() => {});
  Promise.resolve(
    Koe.addListener('driveDetected', (ev) => {
      log('drive-detected', { speed: ev?.speed ?? null, app: ev?.app ?? null, driving: isDriving() });
      if (!prefs.autoStart || isDriving() || !ls.get('onboarded')) return;
      startDrive().then(() => prefs.sound && Koe.speak({ text: 'Autokartta käynnistyi.', by: 'js', cam: 'auto' }).catch(() => {}));
    }),
  ).catch(() => {});
  setInterval(() => isDriving() && log('tick', { vis: document.visibilityState }), 10000);
  setInterval(() => !document.hidden && renderNext(), 5000);

  mapView = createMap($('map'), {
    onPick: (key) => {
      // Ääniviestin voi toistaa myös ajossa (Pekka 19.12.), muut tiedot vasta pysähtyneenä.
      if (!isStopped() && !String(key).startsWith('voice:')) return;
      renderDetails(key);
    },
    onFollow: setFollowBtn,
    onLongPress: (p) => document.body.dataset.nav !== 'drive' && document.body.dataset.nav !== 'search' && pinAt(p),
    northUp: prefs.northUp,
    meIcon: prefs.meIcon,
  });
  setFollowBtn(true);
  // Navigointi (Pekka 19.12.): haku, reittivaihtoehdot ja ajo-ohjeet Googlen asettelun mukaan.
  nav = createNav({
    map: mapView.map,
    getLoc: () => (S.lastLoc ? { lat: S.lastLoc.latitude, lon: S.lastLoc.longitude } : null),
    unfollow: mapView.unfollow,
    recenter: mapView.recenter,
    flash,
    log,
    saved: () => savedPlaces(),
    haptic: () => haptic.impact(),
    speak: (text) => prefs.sound && Koe.speak({ text, by: 'js', cam: 'nav' }).catch(() => {}),
    onState: (st) => {
      closeSheet();
      renderNext();
      // Oma sijainti alapalkin ja kamerakuplan yläpuolelle (Pekka 19.12.: jäi palkin taakse).
      // Pekka 19.12. (2.): oma sijainti samaan kohtaan kuin Googlella, noin 74 % ruudun korkeudesta -> ei lisäsiirtoa.
      mapView.setBottomInset(0);
      mapView.setNavArrow(st === 'drive');
    },
  });
  // Kuplan napautus näyttää kohteen nimen uudelleen (Pekka 19.12.); tiedot avautuvat kartan merkistä.
  $('next').onclick = () => {
    if ($('next').dataset.key && !$('next').classList.contains('empty') && $('nextTag').textContent) openTag();
  };
  // Mikrofoni hakupalkissa (Pekka 19.12.): avaa haun ja alkaa kuunnella heti.
  $('hbSearch').onclick = (e) => nav.open({ voice: !!e.target.closest('#hbMic') });
  $('hbMic').hidden = !(voiceSupported() || window.__voiceDemo);
  $('hbSaved').onclick = () => renderSaved();
  renderCats();
  // Nopeuspalkin leveys yhdistettyä palkkia varten (navigoinnin alapalkki, Pekka 19.12.).
  new ResizeObserver(() => document.body.style.setProperty('--speedo-w', `${Math.round($('speedo').getBoundingClientRect().width)}px`)).observe($('speedo'));
  if (import.meta.env.DEV) window.__nav = nav;
  if (import.meta.env.DEV) window.__mapView = mapView; // kuvakaappauksia varten
  if (import.meta.env.DEV) Object.assign(window, { __S: S, __renderNext: renderNext, __renderDetails: renderDetails, __setAll: setAllItems, __hazard: updateHazard, __flash: flash });
  // Kompassin neula osoittaa pohjoiseen kartan kääntyessä.
  mapView.map.on('rotate', () => {
    $('recenter').style.setProperty('--bearing', `${-mapView.map.getBearing()}deg`);
  });
  if (!mapView.hasBasemap) $('creditTxt').textContent = 'Pohjakartta puuttuu · © OpenStreetMap · Fintraffic · Ilmatieteen laitos';
  // Lähdemerkintä OSMF:n ohjeen mukaan: näkyvissä 5 s käynnistyksessä tai kunnes karttaa liikutetaan. Pekka 19.12.:
  // sen jälkeen kokonaan pois (ei i-nappia); lisenssit ja lähteet Valikko > Muut > Tietoja ja lähteet (ohje sallii).
  const credit = $('credit');
  const collapseCredit = () => {
    clearTimeout(credit.t);
    credit.classList.add('collapsed');
  };
  const showCredit = () => {
    credit.classList.remove('collapsed');
    clearTimeout(credit.t);
    credit.t = setTimeout(collapseCredit, 5000);
  };
  credit.onclick = () => renderAbout();
  showCredit();
  for (const ev of ['dragstart', 'zoomstart', 'rotatestart']) mapView.map.on(ev, (e) => e.originalEvent && collapseCredit());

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
    engine.setCameras([...allCams(), ...list]);
    Koe.start({ driveId: ls.get('driveId'), mode: S.mode, testPoints: list }).catch(() => {});
  },
  speakTest(text) {
    announce(text, { kind: 'camera', title: 'Testivaroitus' }, 0, 'ajastin');
  },
  liveStatus,
  limitsStatus,
  minSpeed: MIN_SPEED,
  kinds: KINDS,
};

function setFollowBtn(following) {
  const b = $('recenter');
  b.classList.toggle('following', following);
  b.setAttribute('aria-label', following ? (prefs.northUp ? 'Ajosuunta ylös, 3D' : 'Pohjoinen ylös') : 'Seuraa sijaintia');
}

function setNorthUp(v) {
  prefs.northUp = v;
  savePrefs();
  mapView?.setNorthUp(v);
  setFollowBtn(mapView?.isFollowing() ?? true);
  log('prefs', { northUp: v });
}
