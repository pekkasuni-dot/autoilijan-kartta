// Kuljettajien ääniviestit (Pekka 19.12.2026, prototyyppi).
//
// Lähetys (Pekka 26.12.): puhekuplanappi -> nauhoitus (enintään 10 s, napautus lopettaa) -> Applen puheentunnistus
// tarkistaa, että viestissä on puhetta eikä kirosanoja -> napin viereen valikko: Kuuntele, Uudelleen, Lähetä, Peru.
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
const inbox = createInbox({ notified: ls.get('vmNotified', []), asked: ls.get('vmAsked', []) });
const avg = createAvgSpeed();
const audioCache = new Map();
let lastPoll = 0;
let polling = false;
export const status = { lastOk: 0, errors: 0, sent: 0, lastError: '' };

// ---------- Nappi ja valikko ----------
// Pekka 26.12.: napin kuvake puhekupla ääniaalloilla (sama kupla kartalla). Yksi napautus aloittaa, nauhoitus
// loppuu itsestään 10 s kohdalla tai napautuksella (nappi = punainen stop, ympärillä kiertävä aikarengas).
// Sitten napin vasemmalle aukeaa pieni valikko: Kuuntele, Uudelleen, Lähetä, Peru. Viesti lähtee vasta Lähetä-napista;
// paikaksi tallentuu kohta, jossa ensimmäinen nauhoitus aloitettiin. Ilman valintaa viesti hylätään minuutissa.
export const BUBBLE_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 3.5h11a2.5 2.5 0 0 1 2.5 2.5v7.5a2.5 2.5 0 0 1-2.5 2.5H11.5L7 20v-4H6.5A2.5 2.5 0 0 1 4 13.5V6a2.5 2.5 0 0 1 2.5-2.5z"/><path d="M8.6 8.6v2.8M10.9 7.2v5.6M13.2 8v4M15.5 9.1v1.8"/></svg>';
const MIC_SVG = BUBBLE_SVG;
const REVIEW_MS = 60000;
let btn = null;
let panel = null;
let rec = null; // { phase: 'rec'|'check'|'review'|'sending', at, loc, timer, result, why, playing }

function renderBtn() {
  if (!btn) return;
  const ph = rec?.phase || 'idle';
  btn.dataset.phase = ph;
  if (ph === 'rec') {
    btn.innerHTML = `<svg class="vm-ring" viewBox="0 0 60 60" aria-hidden="true"><circle cx="30" cy="30" r="27" style="animation-duration:${MAX_REC_MS}ms"/></svg><span class="vm-stop"></span>`;
    btn.setAttribute('aria-label', 'Lopeta nauhoitus');
  } else if (ph === 'check' || ph === 'sending') {
    btn.innerHTML = '<span class="vm-spin"></span>';
    btn.setAttribute('aria-label', ph === 'check' ? 'Tarkistetaan' : 'Lähetetään');
  } else {
    btn.innerHTML = BUBBLE_SVG;
    btn.setAttribute('aria-label', ph === 'review' ? 'Ääniviesti valmis' : 'Nauhoita ääniviesti muille kuljettajille');
  }
  renderPanel();
}

const PB = {
  play: ['<path d="M8 5.5v13l10.5-6.5z" fill="currentColor" stroke="none"/>', 'Kuuntele'],
  stop: ['<rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor" stroke="none"/>', 'Lopeta'],
  redo: ['<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4v4.5H9"/>', 'Uudelleen'],
  send: ['<path d="m5 12.5 4.5 4.5L19 7.5"/>', 'Lähetä'],
  cancel: ['<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>', 'Peru'],
};
const pbtn = (act, cls = '') => `<button class="vm-pb ${cls}" data-vm="${act}" aria-label="${PB[act][1]}"><span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PB[act][0]}</svg></span><small>${PB[act][1]}</small></button>`;

function renderPanel() {
  if (!panel) return;
  if (rec?.phase !== 'review') {
    panel.classList.remove('show');
    panel.hidden = true;
    return;
  }
  const t = rec.result?.transcript;
  panel.innerHTML = `<p class="vm-panel-txt${rec.why ? ' bad' : ''}">${rec.why ? esc(rec.whyText) : t ? `"${esc(t)}"` : ''}</p>
    <div class="vm-panel-row">${pbtn(rec.playing ? 'stop' : 'play')}${pbtn('redo')}${rec.why ? '' : pbtn('send', 'ok')}${pbtn('cancel')}</div>`;
  panel.hidden = false;
  requestAnimationFrame(() => panel.classList.add('show'));
}

function endRec(msg) {
  clearTimeout(rec?.timer);
  if (rec?.playing) stopLocalPlay();
  rec = null;
  renderBtn();
  if (msg) ctx.flash(msg, 3000, 'ok');
}

function onBtn() {
  if (!rec) return startRec();
  if (rec.phase === 'rec') return stopRec();
}

function onPanel(e) {
  const a = e.target.closest('[data-vm]')?.dataset.vm;
  if (!a || rec?.phase !== 'review') return;
  ctx.haptic?.('tap');
  ctx.log('vm', { act: a });
  armReviewTimeout();
  if (a === 'play') return playLocal();
  if (a === 'stop') return stopLocalPlay();
  if (a === 'redo') return startRec({ again: true });
  if (a === 'send') return send();
  if (a === 'cancel') return endRec('Ääniviesti peruttu.');
}

function armReviewTimeout() {
  clearTimeout(rec.timer);
  rec.timer = setTimeout(() => rec?.phase === 'review' && endRec('Ääniviesti hylättiin, koska sitä ei lähetetty minuutissa.'), REVIEW_MS);
}

async function startRec({ again = false } = {}) {
  if (!serverUrl()) return ctx.flash('Ääniviestit eivät ole vielä käytössä: palvelinta ei ole asetettu.', 6000);
  let loc = again ? rec?.loc : null;
  if (!loc) {
    const l = ctx.getLoc();
    if (!l || Date.now() - l.recv > 20000) return ctx.flash('Sijainti puuttuu, joten viestiä ei voi paikantaa.', 6000, 'gps');
    loc = { lat: l.latitude, lon: l.longitude, heading: l.heading ?? null, road: ctx.getRoad() ?? null };
  }
  if (rec?.playing) await stopLocalPlay();
  clearTimeout(rec?.timer);
  rec = { phase: 'rec', at: Date.now(), loc };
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
  rec.timer = setTimeout(stopRec, MAX_REC_MS);
}

async function stopRec() {
  if (rec?.phase !== 'rec') return;
  clearTimeout(rec.timer);
  rec.phase = 'check';
  renderBtn();
  let res;
  try {
    res = await recorder.stop();
  } catch {
    rec = null;
    renderBtn();
    return ctx.flash('Nauhoitus epäonnistui.', 5000);
  }
  const why = res.recognized === false ? 'unverified' : moderate({ transcript: res.transcript, durationMs: res.durationMs });
  ctx.log('vm', { act: 'recorded', ms: res.durationMs, peakDb: res.peakDb, text: res.transcript, why });
  // Hylätynkin voi kuunnella ja nauhoittaa uudelleen, mutta ei lähettää.
  rec.result = res;
  rec.why = why;
  rec.whyText = why === 'unverified' ? 'Puhetta ei voitu tarkistaa. Nauhoita uudelleen.' : why ? `${REJECT_FI[why].replace(/, joten sitä ei lähetetty\.$/, '.')} Nauhoita uudelleen.` : '';
  rec.phase = 'review';
  armReviewTimeout();
  renderBtn();
}

let localPlay = null;
async function playLocal() {
  const r = rec;
  r.playing = true;
  renderPanel();
  const p = (localPlay = playAudio('oma', { audio: r.result.audio, mime: r.result.mime }));
  await p.catch(() => {});
  if (rec === r && localPlay === p) {
    r.playing = false;
    renderPanel();
  }
}
async function stopLocalPlay() {
  localPlay = null;
  if (rec) rec.playing = false;
  if (native) await ctx.Koe.stopClip().catch(() => {});
  else webAudio?.pause();
  renderPanel();
}

async function send() {
  if (rec?.phase !== 'review' || rec.why) return;
  clearTimeout(rec.timer);
  if (rec.playing) await stopLocalPlay();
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
    ctx.flash('Ääniviesti lähetetty. Se näkyy kohti ajaville 30 minuutin ajan.', 6000, 'ok');
  } catch (e) {
    const code = (String(e?.message || e).match(/HTTP (\d+): (\S+)/) || [])[2];
    ctx.log('vm', { act: 'send-err', msg: String(e?.message || e) });
    ctx.flash(REJECT_FI[code] || 'Lähetys epäonnistui (ei yhteyttä palvelimeen). Voit yrittää uudelleen.', 7000);
    // Valikko jää auki, jotta Lähetä-nappia voi painaa uudelleen (ei silloin, kun palvelin hylkäsi viestin).
    if (!REJECT_FI[code] && rec) {
      rec.phase = 'review';
      armReviewTimeout();
      renderBtn();
      return;
    }
  }
  rec = null;
  renderBtn();
}

// ---------- Nauhoitus ja toisto: natiivi (KoePlugin) tai selain (kehitys) ----------
let web = null;
let webAudio = null;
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
  const el = (webAudio = new Audio(`data:${a.mime || 'audio/mp4'};base64,${a.audio}`));
  el.volume = ctx.prefs.voiceVolume ?? 1;
  await new Promise((resolve) => {
    el.onended = el.onerror = el.onpause = resolve;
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
  // Ohi ajava: kysytään kerran, onko viesti yhä ajankohtainen (Pekka 26.12.). Ei omista viesteistä.
  const own = mineList().map((m) => m.id);
  for (const m of inbox.passed({ lat, lon, speed, mine: own, now })) {
    ls.set('vmAsked', inbox.askedIds());
    if (!confirmedIds().includes(m.id)) showAsk(m);
  }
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
  pop = { kind: 'notify', ids: msgs.map((m) => m.id), timer: setTimeout(hidePop, POP_MS) };
}

// Vahvistuskysymys samaan ilmoituspaikkaan, sulkeutuu 30 s jälkeen. Ei puhetta (ei turhaa juttua ohituksen jälkeen).
function showAsk(m) {
  const el = document.getElementById('vmPop');
  if (!el) return;
  clearTimeout(pop?.timer);
  el.innerHTML = `<span class="vm-pop-ico">${MIC_SVG}</span>
    <span class="vm-pop-txt"><b>Onko tämä yhä ajankohtainen?</b><span class="vm-pop-q">"${esc(m.transcript)}"</span><small>Kyllä = voimassa 30 min lisää</small></span>
    <button class="vm-pop-yes" data-pop="confirm" aria-label="Kyllä, yhä ajankohtainen">Kyllä</button>
    <button class="vm-pop-close" data-pop="close" aria-label="Sulje">✕</button>`;
  el.hidden = false;
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('show')));
  pop = { kind: 'ask', ids: [m.id], timer: setTimeout(hidePop, 30000) };
  ctx.log('vm', { act: 'ask', id: m.id });
}

const confirmedIds = () => ls.get('vmConfirmed', []).filter((x) => inbox.messages().some((m) => m.id === x));
export async function confirmMessage(id) {
  try {
    const r = await postJson(`${serverUrl()}/v1/messages/${id}/confirm`, { device: deviceId() }, { timeout: 15000 });
    ls.set('vmConfirmed', [...confirmedIds(), id]);
    const m = inbox.messages().find((x) => x.id === id);
    if (m) Object.assign(m, { expiresAt: r.expiresAt, confirms: r.confirms });
    ctx.onChange();
    ctx.log('vm', { act: 'confirmed', id, exp: r.expiresAt });
    ctx.flash('Kiitos! Viesti on voimassa vielä 30 minuuttia.', 4000, 'ok');
  } catch (e) {
    ctx.log('vm', { act: 'confirm-err', id, msg: String(e?.message || e) });
    ctx.flash(/HTTP 404/.test(String(e)) ? 'Viesti oli jo vanhentunut.' : 'Vahvistus ei mennyt perille (ei yhteyttä).', 5000);
  }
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
  else if (a === 'confirm') confirmMessage(ids[0]);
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
    ${own || confirmedIds().includes(m.id) ? '' : `<button class="btn vm-play" data-vm-confirm="${esc(m.id)}">👍 Yhä ajankohtainen</button>`}
    <p class="hint">Voimassa vielä ${left} min${m.confirms ? `, vahvistettu ${m.confirms} kertaa` : ''}. Tekstin on tunnistanut puhelin, joten siinä voi olla virheitä.</p>`;
}

// ---------- Käynnistys ----------
export function initVoiceMsg(options) {
  ctx = options;
  btn = options.button;
  panel = document.getElementById('vmPanel');
  if (panel) panel.onclick = onPanel;
  if (btn) {
    btn.onclick = onBtn;
    renderBtn();
  }
  const p = document.getElementById('vmPop');
  if (p) p.onclick = onPopClick;
}

export const voiceDebug = () => ({ url: serverUrl(), messages: inbox.messages().length, mine: mineList().length, avgKmh: Math.round(avg.value() * 3.6), ...status, ttlMin: TTL_MS / 60000 });
