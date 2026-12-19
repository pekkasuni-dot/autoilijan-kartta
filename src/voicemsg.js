// Kuljettajien ääniviestit (Pekka 19.12.2026, prototyyppi).
//
// Lähetys: mikrofoninappi -> nauhoitus (enintään 15 s, toinen napautus lopettaa) -> Applen puheentunnistus tarkistaa,
// että viestissä on puhetta eikä kirosanoja -> lähtee 5 s kuluttua, ellei nappia napauteta (peru).
// Paikka on se, jossa nauhoitus aloitettiin.
// Vastaanotto: palvelimelta haetaan minuutin välein viestit noin 45 km säteeltä (alue pyöristetty 0,25° ruutuihin,
// joten tarkkaa sijaintia ei lähetetä). Kun viesti on edessä ja noin 15 min päässä keskinopeudella, sovellus sanoo
// lyhyesti "Kuljettajan ääniviesti noin 12 minuutin päässä" ja näyttää ylhäällä ilmoituksen, jossa on viestin teksti
// ja Toista-nappi. Viestiä ei soiteta itsestään (Pekka 20.12.: voisi ärsyttää). Kartalla violetti mikrofonimerkki,
// josta viestin voi toistaa myös myöhemmin (myös ajossa).
// Palvelin: worker/ (Cloudflare Worker + D1). Osoite käännöksessä (VITE_VIESTIT_URL) tai Kehittäjä-näkymästä.
import { Capacitor } from '@capacitor/core';
import { getJson, postJson } from './http.js';
import { createInbox, createAvgSpeed, bboxAround, moderate, REJECT_FI, sayEta, ageFi, MAX_REC_MS, TTL_MS } from './voicemsg-pure.js';

const native = Capacitor.isNativePlatform();
const POLL_MS = 60000;
const SEND_DELAY_MS = 5000;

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

export const serverUrl = () => String(ls.get('viestitUrl', '') || import.meta.env.VITE_VIESTIT_URL || '').replace(/\/+$/, '');
export const setServerUrl = (u) => ls.set('viestitUrl', String(u || '').trim());

const deviceId = () => {
  let id = ls.get('vmDevice');
  if (!id) {
    id = crypto.randomUUID?.() || `d-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    ls.set('vmDevice', id);
  }
  return id;
};
// Omat viestit (ei ilmoiteta itselle), poistuvat vanhetessaan.
const mineList = () => ls.get('vmMine', []).filter((m) => m.exp > Date.now());
const mineIds = () => (ls.get('vmOwn', false) ? [] : mineList().map((m) => m.id));

let ctx = null; // { Koe, flash, log, haptic, getLoc, getRoad, onRoute, onChange, announce, prefs, isDriving }
const inbox = createInbox({ notified: ls.get('vmNotified', []) });
const avg = createAvgSpeed();
const audioCache = new Map();
let lastPoll = 0;
let polling = false;
export const status = { lastOk: 0, errors: 0, sent: 0, lastError: '' };

// ---------- Nappi ----------
const MIC_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/></svg>';
let btn = null;
let rec = null; // { phase: 'rec'|'check'|'pending'|'sending', at, loc, timer, tick, result }

function renderBtn() {
  if (!btn) return;
  const ph = rec?.phase || 'idle';
  btn.dataset.phase = ph;
  let label = 'Nauhoita ääniviesti muille kuljettajille';
  let inner = MIC_SVG;
  if (ph === 'rec') {
    const left = Math.max(0, Math.ceil((MAX_REC_MS - (Date.now() - rec.at)) / 1000));
    inner = `<span class="vm-count">${left}</span>`;
    label = 'Lopeta nauhoitus';
  } else if (ph === 'check' || ph === 'sending') {
    inner = '<span class="vm-spin"></span>';
    label = ph === 'check' ? 'Tarkistetaan' : 'Lähetetään';
  } else if (ph === 'pending') {
    const left = Math.max(0, Math.ceil((SEND_DELAY_MS - (Date.now() - rec.at)) / 1000));
    inner = `<span class="vm-x">✕</span><span class="vm-count small">${left}</span>`;
    label = 'Peru lähetys';
  }
  btn.innerHTML = inner;
  btn.setAttribute('aria-label', label);
}

async function onBtn() {
  if (!rec) return startRec();
  if (rec.phase === 'rec') return stopRec();
  if (rec.phase === 'pending') {
    clearTimeout(rec.timer);
    clearInterval(rec.tick);
    rec = null;
    renderBtn();
    ctx.log('vm', { act: 'cancel' });
    ctx.flash('Ääniviesti peruttu.', 3000, 'ok');
  }
}

async function startRec() {
  if (!serverUrl()) return ctx.flash('Ääniviestit eivät ole vielä käytössä: palvelinta ei ole asetettu.', 6000);
  const l = ctx.getLoc();
  if (!l || Date.now() - l.recv > 20000) return ctx.flash('Sijainti puuttuu, joten viestiä ei voi paikantaa.', 6000, 'gps');
  rec = { phase: 'rec', at: Date.now(), loc: { lat: l.latitude, lon: l.longitude, heading: l.heading ?? null, road: ctx.getRoad() ?? null } };
  renderBtn();
  try {
    await recorder.start();
  } catch (e) {
    rec = null;
    renderBtn();
    ctx.log('vm', { act: 'rec-err', msg: String(e?.message || e), code: e?.code });
    return ctx.flash(e?.code === 'denied' ? 'Mikrofonin lupa puuttuu. Salli se iPhonen asetuksista: Asetukset > Autokartta Dev > Mikrofoni.' : 'Nauhoitus ei käynnistynyt.', 8000);
  }
  ctx.haptic?.('start');
  rec.tick = setInterval(renderBtn, 250);
  rec.timer = setTimeout(stopRec, MAX_REC_MS);
}

async function stopRec() {
  if (rec?.phase !== 'rec') return;
  clearTimeout(rec.timer);
  clearInterval(rec.tick);
  rec.phase = 'check';
  renderBtn();
  let res;
  try {
    res = await recorder.stop();
  } catch (e) {
    rec = null;
    renderBtn();
    return ctx.flash('Nauhoitus epäonnistui.', 5000);
  }
  const why = res.recognized === false ? 'unverified' : moderate({ transcript: res.transcript, durationMs: res.durationMs });
  ctx.log('vm', { act: 'recorded', ms: res.durationMs, peakDb: res.peakDb, text: res.transcript, why });
  if (why) {
    rec = null;
    renderBtn();
    const msg = why === 'unverified' ? 'Puhetta ei voitu tarkistaa (puheentunnistus ei vastannut), joten viestiä ei lähetetty.' : REJECT_FI[why];
    ctx.speak(msg);
    return ctx.flash(msg, 8000);
  }
  rec.result = res;
  rec.phase = 'pending';
  rec.at = Date.now();
  rec.tick = setInterval(renderBtn, 250);
  rec.timer = setTimeout(send, SEND_DELAY_MS);
  renderBtn();
  ctx.flash(`Lähtee 5 s kuluttua: "${res.transcript}". Peru napauttamalla mikrofoninappia.`, SEND_DELAY_MS, 'info');
}

async function send() {
  if (rec?.phase !== 'pending') return;
  clearInterval(rec.tick);
  rec.phase = 'sending';
  renderBtn();
  const { loc, result } = rec;
  try {
    const r = await postJson(`${serverUrl()}/v1/messages`, { ...loc, transcript: result.transcript, durationMs: result.durationMs, audio: result.audio, mime: result.mime, device: deviceId() }, { timeout: 30000 });
    ls.set('vmMine', [...mineList(), { id: r.id, exp: r.expiresAt }]);
    audioCache.set(r.id, { audio: result.audio, mime: result.mime });
    status.sent++;
    // Näkyy omalla kartalla heti.
    inbox.setMessages([...inbox.messages(), { id: r.id, ...loc, transcript: result.transcript, durationMs: result.durationMs, createdAt: Date.now(), expiresAt: r.expiresAt }]);
    ctx.onChange();
    ctx.haptic?.('success');
    ctx.log('vm', { act: 'sent', id: r.id });
    ctx.flash('Ääniviesti lähetetty. Se kuuluu kohti ajaville 30 minuutin ajan.', 6000, 'ok');
  } catch (e) {
    const code = (String(e?.message || e).match(/HTTP (\d+): (\S+)/) || [])[2];
    ctx.log('vm', { act: 'send-err', msg: String(e?.message || e) });
    ctx.flash(REJECT_FI[code] || 'Ääniviestin lähetys epäonnistui (ei yhteyttä palvelimeen).', 7000);
  }
  rec = null;
  renderBtn();
}

// ---------- Nauhoitus ja toisto: natiivi (KoePlugin) tai selain (kehitys) ----------
let web = null;
const recorder = {
  async start() {
    if (native) return ctx.Koe.recStart({ maxMs: MAX_REC_MS });
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mr = new MediaRecorder(stream);
    const chunks = [];
    mr.ondataavailable = (e) => chunks.push(e.data);
    mr.start();
    web = { mr, chunks, stream, t0: Date.now() };
  },
  async stop() {
    if (native) return ctx.Koe.recStop();
    const { mr, chunks, stream, t0 } = web;
    await new Promise((r) => {
      mr.onstop = r;
      mr.stop();
    });
    stream.getTracks().forEach((t) => t.stop());
    const blob = new Blob(chunks, { type: mr.mimeType });
    const audio = await new Promise((r) => {
      const fr = new FileReader();
      fr.onload = () => r(String(fr.result).split(',')[1]);
      fr.readAsDataURL(blob);
    });
    web = null;
    // Selaimessa ei puheentunnistusta: kehityskäyttöön teksti kysytään Kehittäjä-näkymän kentästä.
    return { audio, mime: (mr.mimeType || 'audio/webm').split(';')[0], durationMs: Date.now() - t0, transcript: ls.get('vmWebText', 'testiviesti selaimesta'), recognized: true, peakDb: 0 };
  },
};

async function playAudio(id, a) {
  // Aikaraja, ettei jono jää jumiin (esim. puhelu keskeyttää toiston).
  if (native) return Promise.race([ctx.Koe.playClip({ audio: a.audio, id }), new Promise((r) => setTimeout(r, MAX_REC_MS + 25000))]);
  const el = new Audio(`data:${a.mime || 'audio/mp4'};base64,${a.audio}`);
  el.volume = ctx.prefs.voiceVolume ?? 1;
  await new Promise((resolve) => {
    el.onended = el.onerror = resolve;
    setTimeout(resolve, MAX_REC_MS + 3000);
    el.play().catch(resolve);
  });
}

async function fetchAudio(id) {
  if (audioCache.has(id)) return audioCache.get(id);
  const r = await getJson(`${serverUrl()}/v1/messages/${id}`, { timeout: 20000 });
  const a = { audio: r.audio, mime: r.mime };
  audioCache.set(id, a);
  return a;
}

/** Toisto napista (tietoikkuna). */
export function playMessage(id) {
  return enqueue([id]);
}

// ---------- Vastaanotto ----------
async function poll(lat, lon, now) {
  if (polling || !serverUrl() || now - lastPoll < POLL_MS) return;
  polling = true;
  lastPoll = now;
  try {
    const bb = bboxAround(lat, lon);
    const r = await getJson(`${serverUrl()}/v1/messages?bbox=${bb.join(',')}`, { timeout: 15000 });
    inbox.setMessages(r.messages || [], Date.now());
    ls.set('vmNotified', inbox.notifiedIds());
    status.lastOk = Date.now();
    ctx.onChange();
  } catch (e) {
    status.errors++;
    status.lastError = String(e?.message || e);
    ctx.log('err', { where: 'vm-poll', msg: status.lastError });
  } finally {
    polling = false;
  }
}

/** Kutsutaan jokaisella sijainnilla (main.js onLocation). */
export function onLocation({ lat, lon, speed, heading, road, now = Date.now() }) {
  if (!ctx) return;
  avg.push(speed, now);
  if (!ctx.prefs.voiceMsg) return;
  if (ctx.isDriving()) poll(lat, lon, now);
  const hits = inbox.update({ lat, lon, heading, speed, avgSpeed: avg.value(), road, onRoute: ctx.onRoute(), mine: mineIds(), now });
  if (!hits.length) return;
  ls.set('vmNotified', inbox.notifiedIds());
  notify(hits.sort((a, b) => a.d - b.d));
}

// Ilmoitus: lyhyt puhe + ponnahdusilmoitus Toista-napilla. Ääni haetaan valmiiksi, jotta toisto alkaa heti.
// Toistot jonossa: useampi viesti soitetaan peräkkäin, lähin ensin.
let queue = Promise.resolve();
const POP_MS = 90000;
let pop = null; // { ids, timer }
function notify(hits) {
  const { msg, d } = hits[0];
  const eta = sayEta(d, avg.value());
  const text = hits.length === 1 ? `Kuljettajan ääniviesti ${eta}.` : `${hits.length} kuljettajan ääniviestiä edessä, lähin ${eta}.`;
  ctx.log('vm', { act: 'notify', ids: hits.map((h) => h.msg.id), d: Math.round(d), text });
  ctx.announce(text, itemOf(msg), d, `vm:${msg.id}`);
  for (const h of hits) fetchAudio(h.msg.id).catch(() => {});
  showPop(hits.map((h) => h.msg), eta);
}

function enqueue(ids) {
  for (const id of ids) {
    queue = queue.then(async () => {
      try {
        ctx.log('vm', { act: 'play', id });
        await playAudio(id, await fetchAudio(id));
      } catch (e) {
        ctx.log('vm', { act: 'play-err', id, msg: String(e?.message || e) });
        ctx.flash('Viestiä ei voitu toistaa (vanhentunut tai ei yhteyttä).', 5000);
      }
    });
  }
  return queue;
}

function showPop(msgs, eta) {
  const el = document.getElementById('vmPop');
  if (!el) return;
  clearTimeout(pop?.timer);
  const many = msgs.length > 1;
  el.innerHTML = `<span class="vm-pop-ico">${MIC_SVG}</span>
    <span class="vm-pop-txt"><b>${many ? `${msgs.length} kuljettajan ääniviestiä` : 'Kuljettajan ääniviesti'}</b><small>${esc(eta)}</small>${msgs.map((m) => `<span class="vm-pop-q">"${esc(m.transcript)}"</span>`).slice(0, 3).join('')}</span>
    <button class="vm-pop-play" data-pop="play" aria-label="Toista viesti">▶</button>
    <button class="vm-pop-close" data-pop="close" aria-label="Sulje">✕</button>`;
  el.hidden = false;
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('show')));
  pop = { ids: msgs.map((m) => m.id), timer: setTimeout(hidePop, POP_MS) };
}

function hidePop() {
  const el = document.getElementById('vmPop');
  clearTimeout(pop?.timer);
  pop = null;
  if (!el) return;
  el.classList.remove('show');
  setTimeout(() => !pop && (el.hidden = true), 350);
}

function onPopClick(e) {
  const a = e.target.closest('[data-pop]')?.dataset.pop;
  if (!a || !pop) return;
  ctx.haptic?.('tap');
  const ids = pop.ids;
  hidePop();
  if (a === 'play') enqueue(ids);
  else ctx.log('vm', { act: 'dismiss', ids });
}

// ---------- Kartta ja tietoikkuna ----------
function itemOf(m) {
  return {
    key: `voice:${m.id}`,
    kind: 'voice',
    pts: [[m.lat, m.lon]],
    title: 'Kuljettajan ääniviesti',
    text: m.transcript,
    road: m.road ?? null,
    vm: m,
  };
}
export const items = () => (ctx?.prefs.voiceMsg ? inbox.messages().map(itemOf) : []);

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export function detailHtml(key, iconHtml) {
  const m = inbox.messages().find((x) => `voice:${x.id}` === key);
  if (!m) return null;
  const left = Math.max(0, Math.round((m.expiresAt - Date.now()) / 60000));
  const own = mineList().some((x) => x.id === m.id);
  return `<div class="dt-head">${iconHtml('voice', null)}<div class="grow"><b>Kuljettajan ääniviesti</b><small>${esc(ageFi(m.createdAt))}${m.road ? ` · Tie ${esc(m.road)}` : ''}${own ? ' · oma viesti' : ''}</small></div></div>
    <p class="dt-key">"${esc(m.transcript)}"</p>
    <button class="btn primary vm-play" data-vm-play="${esc(m.id)}">▶ Toista viesti</button>
    <p class="hint">Voimassa vielä ${left} min. Tekstin on tunnistanut puhelin, joten siinä voi olla virheitä.</p>`;
}

// ---------- Käynnistys ----------
export function initVoiceMsg(options) {
  ctx = options;
  btn = options.button;
  if (btn) {
    btn.onclick = onBtn;
    renderBtn();
  }
  const p = document.getElementById('vmPop');
  if (p) p.onclick = onPopClick;
}

export const voiceDebug = () => ({ url: serverUrl(), messages: inbox.messages().length, mine: mineList().length, avgKmh: Math.round(avg.value() * 3.6), ...status, ttlMin: TTL_MS / 60000 });
