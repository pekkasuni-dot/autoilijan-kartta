// Kehittäjä-näkymä (kehitysversio, päätös 7.12.2026): ajon yhteenveto (selainosan katkot ja vertailu natiiviin),
// lokien jako, kumpi moottori puhuu, testivaroitukset ja datan tila. Koeversion työkalut siirretty tänne.
import { Capacitor } from '@capacitor/core';
import { Share } from '@capacitor/share';
import { summarize } from './summary-pure.js';
import { log, onLine, recent, readRows, uriOf, DIR } from './log.js';
import { S, ls, devApi, testPoints, flash, BUILD } from './main.js';
import { PMTILES_URL } from './map.js';
import { PLACES_URL } from './places.js';
import { serverUrl, setServerUrl, voiceDebug } from './voicemsg.js';

const native = Capacitor.isNativePlatform();
let host = null;
let testTimer = null;

const fmtTime = (t) => (t ? new Date(t).toLocaleTimeString('fi-FI') : '–');

export function renderDev(el) {
  host = el;
  const st = devApi.liveStatus();
  el.innerHTML = `
    <h3>Kuka puhuu</h3>
    <div class="seg" role="radiogroup">
      <button role="radio" data-mode="js" aria-checked="${S.mode === 'js'}">Selainosa</button>
      <button role="radio" data-mode="native" aria-checked="${S.mode === 'native'}">Natiivi (vain kamerat)</button>
    </div>
    <p class="hint">Molemmat laskevat kameravaroitukset ja kirjaavat ne lokiin. Valittu antaa äänen. Natiivi on varasuunnitelma, eikä se varoita muista kohteista.</p>

    <h3>Ajon jälkeen</h3>
    <div class="btnrow"><button class="btn" data-dev="sum">Näytä yhteenveto</button><button class="btn" data-dev="share">Jaa lokit</button></div>
    <div id="devSummary"></div>

    <h3>Testit</h3>
    <div class="btnrow">
      <button class="btn" data-dev="t30">Testivaroitus 30 s päästä</button>
      <button class="btn" data-dev="tpoint">Testipiste tähän</button>
      <button class="btn" data-dev="tclear">Poista testipisteet (${testPoints().length})</button>
    </div>

    <h3>Data</h3>
    <table>
      <tr><td>Kiinteä data</td><td>${S.placesInfo || '–'}</td></tr>
      <tr><td>Liikennetiedot</td><td>${S.live.length} kohdetta, viimeksi ${fmtTime(st.lastOk)}${st.errors ? `, virheitä ${st.errors}` : ''}</td></tr>
      <tr><td>Pohjakartta</td><td>${localStorage.getItem('pmtilesUrl') || PMTILES_URL ? 'asetettu' : 'puuttuu'}</td></tr>
      <tr><td>Datan osoite</td><td>${PLACES_URL.replace(/^https:\/\//, '')}</td></tr>
      <tr><td>Versio</td><td>${BUILD.slice(0, 7)}</td></tr>
    </table>

    <h3>Ääniviestit (prototyyppi)</h3>
    <table>
      <tr><td>Palvelin</td><td>${serverUrl() ? serverUrl().replace(/^https:\/\//, '') : 'ei asetettu'}</td></tr>
      <tr><td>Tila</td><td>${(() => { const v = voiceDebug(); return `${v.messages} viestiä lähellä, omia ${v.mine}, lähetetty ${v.sent}, viimeksi ${fmtTime(v.lastOk)}${v.errors ? `, virheitä ${v.errors} (${v.lastError})` : ''}, keskinopeus ${v.avgKmh} km/h`; })()}</td></tr>
    </table>
    <label class="hint">Palvelimen osoite (tyhjä = käännöksen oletus)<input id="vmUrl" type="url" value="${localStorage.getItem('viestitUrl') ? serverUrl() : ''}" placeholder="https://…workers.dev" style="width:100%"></label>
    <label class="hint"><input type="checkbox" id="vmOwn" ${ls.get('vmOwn', false) ? 'checked' : ''}/> Ilmoita myös omista viesteistä (testaus yksin)</label>

    <h3>Loki <label class="hint"><input type="checkbox" id="showPos" /> sijainnit</label></h3>
    <div id="log"></div>`;
  el.onclick = onClick;
  el.querySelector('#vmUrl').onchange = (e) => {
    setServerUrl(e.target.value);
    flash(serverUrl() ? 'Ääniviestien palvelin asetettu.' : 'Ääniviestien palvelin: käännöksen oletus.', 3000, 'ok');
  };
  el.querySelector('#vmOwn').onchange = (e) => ls.set('vmOwn', e.target.checked);
  const box = el.querySelector('#log');
  for (const row of recent().slice(-60)) addLine(box, row);
}

function addLine(box, row) {
  const time = new Date(row.t).toLocaleTimeString('fi-FI');
  const { t, type, ...rest } = row;
  if (type === 'pos' && !host?.querySelector('#showPos')?.checked) return;
  const div = document.createElement('div');
  div.textContent = `${time} ${type} ${JSON.stringify(rest)}`;
  box.prepend(div);
  while (box.childNodes.length > 80) box.lastChild.remove();
}

onLine((row) => {
  const box = host?.isConnected && host.querySelector('#log');
  if (box) addLine(box, row);
});

function onClick(e) {
  const m = e.target.closest('[data-mode]')?.dataset.mode;
  if (m) {
    devApi.setMode(m);
    for (const b of host.querySelectorAll('[data-mode]')) b.setAttribute('aria-checked', String(b.dataset.mode === m));
    return;
  }
  const a = e.target.closest('[data-dev]')?.dataset.dev;
  if (a === 'sum') showSummary();
  else if (a === 'share') shareLogs();
  else if (a === 't30') testWarningIn(30);
  else if (a === 'tpoint') addTestPoint();
  else if (a === 'tclear') {
    devApi.setTestPoints([]);
    renderDev(host);
  }
}

function testWarningIn(sec) {
  clearTimeout(testTimer);
  const due = Date.now() + sec * 1000;
  log('test-timer-set', { sec });
  testTimer = setTimeout(() => {
    const late = Date.now() - due;
    log('test-timer-fired', { late, vis: document.visibilityState });
    devApi.speakTest(`Testivaroitus. Ajastin myöhästyi ${Math.max(0, Math.round(late / 1000))} sekuntia.`);
  }, sec * 1000);
  flash(`Testivaroitus tulee ${sec} s kuluttua. Lukitse näyttö nyt.`);
}

function addTestPoint() {
  const l = S.lastLoc;
  if (!l) return flash('Sijaintia ei vielä ole.');
  const list = testPoints();
  const p = { id: `t${Date.now()}`, lat: +l.latitude.toFixed(6), lon: +l.longitude.toFixed(6), test: true };
  list.push(p);
  devApi.setTestPoints(list);
  log('test-point', p);
  flash('Testipiste lisätty. Aja yli 1,5 km pois ja palaa samaa tietä: varoitus tulee 300–600 m ennen pistettä.');
  renderDev(host);
}

async function showSummary() {
  const id = ls.get('driveId');
  const out = host.querySelector('#devSummary');
  if (!id) return (out.textContent = 'Ei ajoa vielä.');
  const js = await readRows(`${DIR}/js-${id}.jsonl`);
  const nat = await readRows(`${DIR}/native-${id}.jsonl`);
  const s = summarize(js, nat);
  const alerts = js.filter((r) => r.type === 'alert');
  out.innerHTML = `
    <p class="verdict">${s.verdict}</p>
    <table>
      <tr><td>Ajon kesto</td><td>${s.minutes} min</td></tr>
      <tr><td>Sijainteja: selainosa / natiivi</td><td>${s.jsPositions} / ${s.nativePositions}</td></tr>
      <tr><td>Selainosan katkot</td><td>${s.gaps.length} kpl, yht. ${s.gapSeconds} s, pisin ${s.longestGapSeconds} s</td></tr>
      <tr><td>Selainosan uudelleenkäynnistykset</td><td>${s.reloads}</td></tr>
      <tr><td>Kameravaroituksia natiivin mukaan</td><td>${s.nativeWarnings}</td></tr>
      <tr><td>Selainosa varoitti samoista</td><td>${s.matched}</td></tr>
      <tr><td>Puuttui selainosalta</td><td>${s.missed.length}</td></tr>
      <tr><td>Puhe aloitettu / valmis</td><td>${s.spoken} / ${s.spokenDone}</td></tr>
      <tr><td>Muut varoitukset</td><td>${alerts.length}</td></tr>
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
  await Share.share({ title: `Ajo ${id}`, files }).catch((e) => flash(String(e)));
}
