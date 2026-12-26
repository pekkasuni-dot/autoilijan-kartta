// Navigointi (Pekka 19.12.2026): Googlen asettelun mukaan.
//  1) Haku: suurennuslasinappi -> hakukenttä ja ehdotukset kirjoittaessa.
//  2) Reittinäkymä: ylhäällä lähtö–kohde-kortti, kartalla reitit aikakuplineen (valittu kirkas, muut haaleat),
//     alhaalla kortti: kesto vihreänä, perillä-aika, matka, Nopein/Lyhin ja Aloita.
//  3) Ajo: ylhäällä ohjebanneri (nuoli, matka ohjeeseen, kadun nimi), alhaalla jäljellä oleva aika, perillä ja Poistu.
import * as maplibregl from 'maplibre-gl';
import { shieldColors } from './roads.js';
import { searchPlaces, fetchRoutes, navTestMode } from './nav.js';
import { listen, stopListening, voiceSupported } from './voice.js';

export const MIC_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>';
import { fmtDur, fmtDurShort, fmtDist, fmtClock, cumulative, progress, nearRoute, locate, turnArrow, bearing, ARROW_TURNS, splitRefs, stepTitle, stepLead, stepText } from './nav-pure.js';

const ROUTE_BLUE = '#4C6FFF';
const ROUTE_ALT = '#A9B8FF';

// Nuolet ohjebanneriin (valkoinen viiva 24x24).
const ARROW = {
  straight: 'M12 20V5M6 11l6-6 6 6',
  depart: 'M12 20V5M6 11l6-6 6 6',
  left: 'M17 20v-7a3 3 0 0 0-3-3H6M10 6l-4 4 4 4',
  right: 'M7 20v-7a3 3 0 0 1 3-3h8M14 6l4 4-4 4',
  'slight-left': 'M15 20v-6L8 7M8 13V7h6',
  'slight-right': 'M9 20v-6l7-7M16 13V7h-6',
  'sharp-left': 'M16 4v9l-8 7M8 14v6h6',
  'sharp-right': 'M8 4v9l8 7M16 14v6h-6',
  'keep-left': 'M12 20v-8L7 6M7 11V6h5',
  'keep-right': 'M12 20v-8l5-6M17 11V6h-5',
  uturn: 'M8 20V9a4 4 0 0 1 8 0v4M12 10l4 4 4-4',
  roundabout: 'M12 21v-6M12 15a3.5 3.5 0 1 0-3.5-3.5M12 8V3M9 6l3-3 3 3',
  arrive: 'M12 21s-6-5.6-6-10a6 6 0 0 1 12 0c0 4.4-6 10-6 10zM12 9.5v.01',
};
const arrowSvg = (t) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ARROW[t] || ARROW.straight}"/></svg>`;
// Kuplan paikka: reitin kohta, joka on kauimpana muista reiteistä (Googlen tapaan siinä, missä reitit eroavat).
function bubbleAt(r, all) {
  const others = all.filter((x) => x !== r).flatMap((x) => x.coords.filter((_, i) => i % Math.max(1, Math.floor(x.coords.length / 60)) === 0));
  const n = r.coords.length;
  let best = r.coords[Math.floor(n / 2)];
  let bestD = -1;
  for (let k = 1; k < 30; k++) {
    const p = r.coords[Math.floor((n * k) / 30)];
    let d = Infinity;
    for (const o of others) d = Math.min(d, (o[0] - p[0]) ** 2 + ((o[1] - p[1]) * Math.cos((p[0] * Math.PI) / 180)) ** 2);
    if (others.length && d > bestD) [best, bestD] = [p, d];
  }
  return best;
}
export function shieldHtml(r) {
  const c = r[0] === 'E' ? { bg: '#2E8B3E', fg: '#FFFFFF', border: '#FFFFFF' } : shieldColors(Number(r));
  return `<i class="nb-shield" style="background:${c.bg};color:${c.fg};border-color:${c.border}">${esc(r)}</i>`;
}
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const HTML = `
<div id="navSearch" class="nav-search" hidden>
  <div class="ns-bar">
    <button id="nsBack" class="ns-back" aria-label="Takaisin"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg></button>
    <input id="nsInput" type="search" placeholder="Hae osoitetta tai paikkaa" autocomplete="off" enterkeyhint="search">
    <button id="nsMic" class="ns-mic" aria-label="Puhu osoite" hidden>${MIC_SVG}</button>
  </div>
  <div id="nsList" class="ns-list"></div>
</div>
<div id="navTop" class="nav-top" hidden>
  <div class="nt-row"><span class="nt-dot me"></span><span class="nt-from">Oma sijaintisi</span></div>
  <div class="nt-sep"></div>
  <div class="nt-row"><span class="nt-dot pin"><svg viewBox="0 0 24 24"><path d="M12 22s-7-6.5-7-12a7 7 0 0 1 14 0c0 5.5-7 12-7 12z" fill="#E8304A"/><circle cx="12" cy="10" r="2.6" fill="#fff"/></svg></span><button id="ntTo" class="nt-to"></button></div>
</div>
<div id="navSheet" class="nav-sheet" hidden>
  <div class="nv-head"><b>Auto</b><span class="nv-seg" role="tablist"><button data-pref="fastest" class="on">Nopein</button><button data-pref="shortest">Lyhin</button></span><button id="nvClose" class="nv-x" aria-label="Sulje"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
  <div id="nvBody" class="nv-body"></div>
  <div class="nv-actions"><button id="nvGo" class="nv-go"><svg viewBox="0 0 24 24"><path d="M12 2 4.5 21 12 17l7.5 4z" fill="currentColor"/></svg>Aloita</button></div>
</div>
<div id="navBanner" class="nav-banner" hidden>
  <div class="nb-ico"><span id="nbArrow"></span><small id="nbDist"></small></div>
  <div class="nb-txt"><small id="nbLead"></small><b id="nbTitle"></b></div>
</div>
<div id="navBottom" class="nav-bottom" hidden>
  <div class="nbm-mid"><b id="nbmLeft"></b><small id="nbmEta"></small></div>
  <button id="nbmExit" class="nbm-exit">Poistu</button>
</div>`;

/**
 * hooks: { map (MapLibre), getLoc() -> {lat, lon} | null, unfollow(), recenter(), flash(msg), log(type, data),
 *          onState(state) ('idle' | 'search' | 'preview' | 'drive'), speak(text) }
 */
export function createNav(hooks) {
  document.body.insertAdjacentHTML('beforeend', HTML);
  const $ = (id) => document.getElementById(id);
  const map = hooks.map;
  let state = 'idle';
  let dest = null;
  let pref = 'fastest';
  let routes = [];
  let sel = 0;
  let bubbles = [];
  let drive = null; // { route, cum, hint, offCount, lastStepSaid }
  let searchSeq = 0;

  const setState = (s) => {
    state = s;
    document.body.dataset.nav = s;
    $('navSearch').hidden = s !== 'search';
    $('navTop').hidden = s !== 'preview';
    $('navSheet').hidden = s !== 'preview';
    $('navBanner').hidden = s !== 'drive';
    $('navBottom').hidden = s !== 'drive';
    hooks.onState?.(s);
  };

  // --- Kartan reittitasot ---
  const ensureLayers = () => {
    if (map.getSource('route')) return;
    map.addSource('route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    const before = map.getLayer('item-lines') ? 'item-lines' : undefined;
    map.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round', 'line-sort-key': ['get', 'sel'] },
      paint: { 'line-color': ['case', ['==', ['get', 'sel'], 1], '#1B2FA8', '#5B6BB0'], 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 6, 12, 10, 16, 16] } }, before);
    map.addLayer({ id: 'route-line', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round', 'line-sort-key': ['get', 'sel'] },
      paint: { 'line-color': ['case', ['==', ['get', 'sel'], 1], ROUTE_BLUE, ROUTE_ALT], 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 4, 12, 7, 16, 12] } }, before);
    // Lähtöpiste: valkoinen ympyrä, halkaisija hieman reittiviivaa leveämpi (Pekka 19.12.).
    map.addLayer({ id: 'route-start', type: 'circle', source: 'route', filter: ['==', ['geometry-type'], 'Point'],
      paint: { 'circle-color': '#FFFFFF', 'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, 4, 12, 6, 16, 9], 'circle-stroke-color': '#1B2FA8', 'circle-stroke-width': 1.5, 'circle-pitch-alignment': 'map' } }, before);
    // Seuraavan käännöksen valkoinen nuoli reittiviivan päällä (Pekka 19.12., Googlen tapaan).
    map.addSource('turn', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    if (!map.hasImage('turn-head')) map.addImage('turn-head', arrowHead(), { pixelRatio: 2 });
    const tw = (k) => ['interpolate', ['exponential', 1.6], ['zoom'], 12, 5 * k, 16, 12 * k, 19, 26 * k];
    map.addLayer({ id: 'turn-line', type: 'line', source: 'turn', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-join': 'round', 'line-cap': 'butt' },
      paint: { 'line-color': '#FFFFFF', 'line-width': tw(1) } }, before);
    map.addLayer({ id: 'turn-head', type: 'symbol', source: 'turn', filter: ['==', ['geometry-type'], 'Point'],
      layout: { 'icon-image': 'turn-head', 'icon-anchor': 'bottom', 'icon-rotate': ['get', 'rot'], 'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'map',
        'icon-offset': [0, 6], 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-size': ['interpolate', ['exponential', 1.6], ['zoom'], 12, 0.5, 16, 1.2, 19, 2.6] } }, before);
    // Tienumerot reittiviivan päälle (Pekka 19.12.: jäivät sinisen reitin alle).
    if (map.getLayer('fi_shields')) map.moveLayer('fi_shields', before);
    map.on('click', 'route-line', (e) => {
      if (state !== 'preview') return;
      const i = e.features?.[0]?.properties?.idx;
      if (i != null && i !== sel) choose(i);
    });
  };
  const drawRoutes = () => {
    ensureLayers();
    const shown = state === 'drive' ? [routes[sel]] : routes;
    map.getSource('route').setData({
      type: 'FeatureCollection',
      features: shown.map((r) => {
        const idx = routes.indexOf(r);
        return { type: 'Feature', properties: { idx, sel: idx === sel ? 1 : 0 }, geometry: { type: 'LineString', coordinates: r.coords.map(([a, b]) => [b, a]) } };
      }).concat(routes[sel] ? [{ type: 'Feature', properties: { idx: sel, sel: 1 }, geometry: { type: 'Point', coordinates: [routes[sel].coords[0][1], routes[sel].coords[0][0]] } }] : []),
    });
    for (const m of bubbles) m.remove();
    bubbles = [];
    if (state !== 'preview') return;
    // Aikakuplat Googlen tapaan: reitin kohtaan, jossa reitit eroavat (eri kohta kullekin).
    routes.forEach((r, idx) => {
      const p = bubbleAt(r, routes);
      const el = document.createElement('button');
      el.className = `rt-bubble${idx === sel ? ' sel' : ''}`;
      el.textContent = fmtDur(r.dur);
      el.onclick = (ev) => {
        ev.stopPropagation();
        choose(idx);
      };
      bubbles.push(new maplibregl.Marker({ element: el, anchor: idx % 2 ? 'bottom-left' : 'bottom-right' }).setLngLat([p[1], p[0]]).addTo(map));
    });
  };
  // Nuolen kärki: valkoinen kolmio, kärki ylöspäin, leveys noin 2,2 x varsi (Googlen mittasuhteet, Pekka 19.12.). Sama valkoinen kuin varressa, ei reunaviivaa;
  // icon-offset painaa kärjen alareunan varren päälle, jotta väliin ei jää rakoa (Pekka 19.12.).
  function arrowHead() {
    const W = 44, H = 46, c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    g.beginPath(); g.moveTo(W / 2, 1); g.lineTo(W - 1, H); g.lineTo(1, H); g.closePath();
    g.fillStyle = '#FFFFFF'; g.fill();
    return g.getImageData(0, 0, W, H);
  }
  const setTurn = (pts) => {
    const src = map.getSource('turn');
    if (!src) return;
    if (!pts) return src.setData({ type: 'FeatureCollection', features: [] });
    const ll = pts.map(([a, b]) => [b, a]);
    src.setData({ type: 'FeatureCollection', features: [
      { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: ll } },
      { type: 'Feature', properties: { rot: bearing(pts.at(-2), pts.at(-1)) }, geometry: { type: 'Point', coordinates: ll.at(-1) } },
    ] });
  };
  const clearRoutes = () => {
    setTurn(null);
    routes = [];
    if (map.getSource('route')) map.getSource('route').setData({ type: 'FeatureCollection', features: [] });
    for (const m of bubbles) m.remove();
    bubbles = [];
  };
  const fit = () => {
    const b = new maplibregl.LngLatBounds();
    for (const r of routes) for (const [a, c] of r.coords) b.extend([c, a]);
    const top = $('navTop').getBoundingClientRect().bottom + 30;
    const bottom = window.innerHeight - $('navSheet').getBoundingClientRect().top + 30;
    map.fitBounds(b, { padding: { top, bottom, left: 40, right: 70 }, pitch: 0, bearing: 0, duration: 600 });
  };

  // --- Haku ---
  const renderList = (list, note = '') => {
    $('nsList').innerHTML =
      (note ? `<p class="ns-note">${esc(note)}</p>` : '') +
      list.map((p, i) => `<button class="ns-item" data-i="${i}"><span class="ns-pin"><svg viewBox="0 0 24 24"><path d="M12 22s-7-6.5-7-12a7 7 0 0 1 14 0c0 5.5-7 12-7 12z" fill="currentColor"/><circle cx="12" cy="10" r="2.6" fill="#0B1630"/></svg></span><span><b>${esc(p.name)}</b><small>${esc(p.sub)}</small></span></button>`).join('');
    $('nsList').onclick = (e) => {
      const b = e.target.closest('.ns-item');
      if (b) pick(list[Number(b.dataset.i)]);
    };
  };
  let typeTimer = 0;
  $('nsInput').oninput = () => {
    clearTimeout(typeTimer);
    typeTimer = setTimeout(runSearch, 250);
  };
  async function runSearch() {
    const seq = ++searchSeq;
    if ($('nsInput').value.trim().length < 2) return showSaved();
    try {
      const list = await searchPlaces($('nsInput').value, hooks.getLoc());
      if (seq === searchSeq) renderList(list, navTestMode && $('nsInput').value.trim().length >= 2 ? 'Testitila: haku toimii, kun osoitehaun avain on lisätty.' : '');
    } catch (e) {
      if (seq === searchSeq) renderList([], 'Haku ei onnistunut. Tarkista verkkoyhteys.');
      hooks.log?.('nav-err', { what: 'search', msg: String(e?.message || e) });
    }
  }
  $('nsBack').onclick = () => { stopListening(); close(); };

  // --- Puhehaku ---
  const micBtn = $('nsMic');
  micBtn.hidden = !(voiceSupported() || window.__voiceDemo);
  const PH = $('nsInput').placeholder;
  async function voice() {
    $('nsInput').blur();
    try {
      const text = await listen({
        onState: (st) => {
          micBtn.classList.toggle('on', st === 'listening');
          $('nsInput').placeholder = st === 'listening' ? 'Puhu nyt…' : PH;
          if (st === 'listening') hooks.haptic?.();
        },
        onText: (t) => { $('nsInput').value = t; },
      });
      hooks.log?.('voice', { len: text.length });
      if (text) { $('nsInput').value = text; clearTimeout(typeTimer); runSearch(); }
    } catch (e) {
      micBtn.classList.remove('on');
      $('nsInput').placeholder = PH;
      const note = e?.code === 'denied'
        ? 'Puhehaku tarvitsee luvan: Asetukset > Autokartta Dev > Mikrofoni ja Puheentunnistus.'
        : 'Puheentunnistus ei ole nyt käytettävissä.';
      renderList([], note);
      hooks.log?.('nav-err', { what: 'voice', msg: String(e?.code || e?.message || e) });
    }
  }
  micBtn.onclick = voice;

  // --- Reittinäkymä ---
  const pick = async (place) => {
    dest = place;
    $('ntTo').textContent = place.name;
    $('nsInput').blur();
    setState('preview');
    $('nvBody').innerHTML = '<p class="nv-wait">Haetaan reittejä…</p>';
    await loadRoutes();
  };
  const loadRoutes = async () => {
    const from = hooks.getLoc();
    if (!from) {
      $('nvBody').innerHTML = '<p class="nv-wait">Odotetaan sijaintia…</p>';
      return;
    }
    try {
      routes = await fetchRoutes(from, dest, pref);
    } catch (e) {
      hooks.log?.('nav-err', { what: 'route', msg: String(e?.message || e) });
      $('nvBody').innerHTML = `<p class="nv-wait">Reittiä ei löytynyt.<br><small>${esc(String(e?.message || e))}</small></p>`;
      return;
    }
    if (!routes.length) {
      $('nvBody').innerHTML = '<p class="nv-wait">Reittiä ei löytynyt.</p>';
      return;
    }
    sel = 0;
    hooks.unfollow?.();
    renderSheet();
    drawRoutes();
    fit();
  };
  const renderSheet = () => {
    const r = routes[sel];
    const fastest = Math.min(...routes.map((x) => x.dur));
    const what = pref === 'shortest' ? 'Lyhin reitti' : r.dur <= fastest ? 'Nopein reitti' : `${fmtDur(r.dur - fastest)} hitaampi`;
    $('nvBody').innerHTML = `<b class="nv-time">${fmtDur(r.dur)}</b><p class="nv-eta"><b>Perillä ${fmtClock(Date.now() + r.dur * 1000)}</b> · ${what}</p><p class="nv-km">${fmtDist(r.dist)}${navTestMode ? ' · <span class="nv-test">testireitti</span>' : ''}</p>`;
    for (const b of document.querySelectorAll('.nv-seg button')) b.classList.toggle('on', b.dataset.pref === pref);
  };
  const choose = (i) => {
    sel = i;
    renderSheet();
    drawRoutes();
  };
  for (const b of document.querySelectorAll('.nv-seg button')) {
    b.onclick = async () => {
      if (pref === b.dataset.pref) return;
      pref = b.dataset.pref;
      renderSheet();
      $('nvBody').innerHTML = '<p class="nv-wait">Haetaan reittejä…</p>';
      await loadRoutes();
    };
  }
  $('ntTo').onclick = () => open();
  $('nvClose').onclick = () => close();

  // --- Ajo ---
  $('nvGo').onclick = () => {
    if (!routes.length) return;
    const route = routes[sel];
    drive = { route, cum: cumulative(route.coords), hint: 0, offCount: 0, said: {} };
    setState('drive');
    drawRoutes();
    hooks.recenter?.();
    hooks.log?.('nav-start', { to: dest?.name, dist: Math.round(route.dist), dur: Math.round(route.dur), pref, test: navTestMode });
    const loc = hooks.getLoc();
    if (loc) onLocation(loc);
  };
  $('nbmExit').onclick = () => {
    hooks.log?.('nav-stop', {});
    close();
  };

  /** Ajon aikana jokaisella sijainnilla. */
  function onLocation({ lat, lon }) {
    if (state !== 'drive' || !drive) return;
    const pr = progress(drive.route, drive.cum, [lat, lon], drive.hint);
    drive.hint = pr.i;
    if (pr.arrived) {
      hooks.speak?.('Olet perillä.');
      hooks.flash?.(`Olet perillä: ${dest?.name || ''}`);
      hooks.log?.('nav-arrive', {});
      return close();
    }
    // Reitiltä poikkeaminen: 4 peräkkäistä sijaintia yli 60 m reitiltä -> uusi reitti tästä.
    drive.offCount = pr.off > 60 ? drive.offCount + 1 : 0;
    if (drive.offCount >= 4 && !drive.rerouting) {
      drive.rerouting = true;
      hooks.log?.('nav-reroute', { off: Math.round(pr.off) });
      fetchRoutes({ lat, lon }, dest, pref)
        .then((rs) => {
          if (state !== 'drive' || !rs.length) return;
          routes = rs;
          sel = 0;
          drive = { route: rs[0], cum: cumulative(rs[0].coords), hint: 0, offCount: 0, said: {} };
          drawRoutes();
        })
        .catch(() => {})
        .finally(() => drive && (drive.rerouting = false));
    }
    // Pysähdys (Pekka 26.12.: pilleririviltä "Lisää pysähdys"): perillä 50 m:n päässä, reitti jatkuu määränpäähän.
    if (drive.stop && Math.hypot((drive.stop.lat - lat) * 110540, (drive.stop.lon - lon) * 111320 * Math.cos((lat * Math.PI) / 180)) < 50) {
      hooks.speak?.(`Olet pysähdyspaikalla: ${drive.stop.name || ''}.`);
      hooks.flash?.(`Pysähdys: ${drive.stop.name || ''}`);
      hooks.log?.('nav-stop-arrive', { name: drive.stop.name });
      drive.stop = null;
    }
    drive.lastPr = pr;
    const s = pr.step;
    const arrowAt = s && ARROW_TURNS.has(s.turn) ? s.at : -1;
    if (drive.arrowAt !== arrowAt) {
      drive.arrowAt = arrowAt;
      setTurn(arrowAt > 0 ? turnArrow(drive.route.coords, drive.cum, arrowAt, 40, 26) : null);
    }
    $('nbArrow').innerHTML = arrowSvg(s?.turn);
    // Googlen tapaan luku isolla ja yksikkö pienellä ("18 km").
    const dTxt = s && s.turn !== 'arrive' ? fmtDist(pr.toStep) : '';
    const dm = dTxt.match(/^(.*?)\s*(km|m)$/);
    $('nbDist').innerHTML = dm ? `${esc(dm[1])}<i>${dm[2]}</i>` : esc(dTxt);
    $('nbLead').textContent = stepLead(s);
    // Tienumerot kilpinä ennen nimeä (E-tie vihreä, valtatie punainen, kantatie keltainen, seututie valkoinen).
    const sr = splitRefs(s?.name);
    const title = sr.refs.length ? sr.name || '' : stepTitle(s);
    $('nbTitle').innerHTML = sr.refs.map(shieldHtml).join('') + `<span>${esc(title)}</span>`;
    $('nbmLeft').textContent = fmtDurShort(pr.leftDur);
    $('nbmEta').textContent = `klo ${fmtClock(Date.now() + pr.leftDur * 1000)} · ${fmtDist(pr.left)}`;
    // Puheohje kahdesti: noin 500 m ennen (taajamassa 200 m) ja juuri ennen käännöstä.
    if (s && s.turn !== 'depart' && s.turn !== 'straight') {
      const key = `${s.at}`;
      const said = drive.said[key] || 0;
      if (said < 1 && pr.toStep < 600 && pr.toStep > 150) {
        drive.said[key] = 1;
        hooks.speak?.(`${fmtDist(Math.round(pr.toStep / 100) * 100)} päästä: ${stepText(s)}.`);
      } else if (said < 2 && pr.toStep <= 60) {
        drive.said[key] = 2;
        hooks.speak?.(`${stepText(s)}.`);
      }
    }
  }

  // --- Avaus ja sulku ---
  // Tallennetut paikat (tietoikkunan kirjanmerkki, Pekka 19.12.) näkyvät haussa, kun kenttä on tyhjä.
  const showSaved = () => {
    const list = hooks.saved?.() || [];
    renderList(list, list.length ? 'Tallennetut' : '');
  };
  function open(opts = {}) {
    setState('search');
    $('nsInput').value = '';
    showSaved();
    if (opts.voice && !micBtn.hidden) voice();
    else setTimeout(() => $('nsInput').focus(), 50);
  }
  function close() {
    stopListening();
    drive = null;
    dest = null;
    clearRoutes();
    setState('idle');
    hooks.recenter?.();
  }

  /** Onko piste reitillä edessäpäin (enintään m metrin päässä reittiviivasta). */
  function onRoute(lat, lon, m = 50) {
    if (!drive) return true;
    return nearRoute(drive.route.coords, drive.hint, [lat, lon], m);
  }

  /** Lähin kohta reitillä ajon aikana -> { lat, lon, off } tai null. */
  function snap(lat, lon) {
    if (!drive) return null;
    const l = locate(drive.route.coords, drive.cum, [lat, lon], drive.hint);
    const a = drive.route.coords[l.i], b = drive.route.coords[l.i + 1] || a;
    const kx = Math.cos((lat * Math.PI) / 180);
    const dx = (b[1] - a[1]) * kx, dy = b[0] - a[0], l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((lon - a[1]) * kx * dx + (lat - a[0]) * dy) / l2)) : 0;
    return { lat: a[0] + t * (b[0] - a[0]), lon: a[1] + t * (b[1] - a[1]), off: l.off };
  }

  setState('idle');
  /** Reittinäkymä suoraan kohteeseen (tietoikkunan Reittiohjeet), start = aloita ajo heti (Aloita). */
  async function routeTo(place, { start = false } = {}) {
    await pick(place);
    if (start && routes.length) $('nvGo').click();
  }

  /** Ajon reitti pilleririville: { coords, cum, along, dest, leftDur } tai null. */
  function routeState() {
    if (state !== 'drive' || !drive) return null;
    const pr = drive.lastPr;
    return { coords: drive.route.coords, cum: drive.cum, along: pr ? drive.cum[pr.i] ?? 0 : 0, dest, leftDur: pr?.leftDur ?? drive.route.dur };
  }
  /** Lisää pysähdys ajon aikana: uusi reitti oma sijainti -> pysähdys -> määränpää. */
  async function addStop(place) {
    const from = hooks.getLoc();
    if (state !== 'drive' || !drive || !from || !dest) return false;
    try {
      const rs = await fetchRoutes(from, dest, pref, place);
      if (!rs.length || state !== 'drive') return false;
      routes = rs;
      sel = 0;
      drive = { route: rs[0], cum: cumulative(rs[0].coords), hint: 0, offCount: 0, said: {}, stop: place };
      drawRoutes();
      hooks.log?.('nav-add-stop', { name: place.name });
      onLocation(from);
      return true;
    } catch (e) {
      hooks.log?.('nav-err', { what: 'stop', msg: String(e?.message || e) });
      return false;
    }
  }
  return { open, close, onLocation, onRoute, snap, routeTo, routeState, addStop, state: () => state };
}
