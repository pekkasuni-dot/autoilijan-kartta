// Reaaliaikainen data Digitrafficista ajon aikana: liikennetiedotteet ja tietyöt noin 55 km:n säteeltä minuutin
// välein (tietyöt 5 min), ruuhkat lähimmiltä LAM-asemilta kulkusuunnassa minuutin välein. Asemaluettelo ja
// tien suunnat haetaan kerran vuorokaudessa ja pidetään laitteella (localStorage).
import { getJson, getText } from './http.js';
import { FMI_FEED, parseWeather } from './weather-pure.js';
import { DT, bboxAround, bboxQuery, parseMessages, parseStations, parseDirections, parseStationData, jamsAt } from './fi-pure.js';
import { distance, bearing, angleDiff } from './engine-pure.js';
import { log } from './log.js';

const DAY = 24 * 3600 * 1000;
const LAM_RADIUS_M = 15000;
const LAM_MAX = 8;

const state = {
  announcements: [],
  roadworks: [],
  jams: [],
  weather: [],
  lastWx: 0,
  tracker: {},
  lastAnn: 0,
  lastRw: 0,
  lastLam: 0,
  stations: null,
  dirs: null,
  errors: 0,
  lastOk: 0,
};

function cacheGet(k) {
  try {
    const v = JSON.parse(localStorage.getItem(k));
    return v && Date.now() - v.t < DAY ? v.data : null;
  } catch {
    return null;
  }
}
const cacheSet = (k, data) => {
  try {
    localStorage.setItem(k, JSON.stringify({ t: Date.now(), data }));
  } catch {
    /* täynnä */
  }
};

async function ensureStations() {
  if (state.stations && state.dirs) return;
  state.stations = cacheGet('lamStations');
  state.dirs = cacheGet('lamDirs');
  if (!state.stations) {
    state.stations = parseStations(await getJson(`${DT}/api/tms/v1/stations`, { timeout: 30000 }));
    cacheSet('lamStations', state.stations);
    log('lam-stations', { n: state.stations.length });
  }
  if (!state.dirs) {
    state.dirs = parseDirections(await getJson(`${DT}/api/tms/v1/stations/sensor-constants`, { timeout: 30000 }));
    cacheSet('lamDirs', state.dirs);
    log('lam-dirs', { n: Object.keys(state.dirs).length });
  }
}

/** Asemat, joiden mittauksia tarvitaan: lähellä ja kulkusuunnassa (tai aivan vieressä). */
function nearbyStations(lat, lon, heading) {
  return (state.stations || [])
    .filter((s) => Math.abs(s.lat - lat) < 0.15 && Math.abs(s.lon - lon) < 0.3)
    .map((s) => ({ s, d: distance(lat, lon, s.lat, s.lon) }))
    .filter(({ s, d }) => d <= LAM_RADIUS_M && (d < 2000 || heading == null || angleDiff(bearing(lat, lon, s.lat, s.lon), heading) <= 60))
    .sort((a, b) => a.d - b.d)
    .slice(0, LAM_MAX)
    .map((x) => x.s);
}

async function pollLam(lat, lon, heading, now) {
  await ensureStations();
  const list = nearbyStations(lat, lon, heading);
  const jams = [];
  const seen = new Set();
  await Promise.all(
    list.map(async (s) => {
      try {
        const data = parseStationData(await getJson(`${DT}/api/tms/v1/stations/${s.id}/data`));
        seen.add(s.id);
        jams.push(...jamsAt(s, state.dirs?.[s.id] ?? null, data, state.tracker, now));
      } catch (e) {
        log('lam-err', { id: s.id, msg: String(e?.message || e) });
      }
    }),
  );
  // Ruuhka pysyy listalla, kunnes asema on ohitettu kauas (sitä ei enää haeta) tai tila päättyy.
  const keep = state.jams.filter((j) => !seen.has(Number(j.key.split(':')[2])) && distance(lat, lon, j.pts[0][0], j.pts[0][1]) < 25000);
  state.jams = [...keep, ...jams];
}

/**
 * Kutsutaan sijainnin päivittyessä. Hakee tarvittaessa (aikavälein) ja palauttaa kaikki reaaliaikaiset kohteet,
 * kun jotain uutta tuli, muuten null.
 */
export async function poll({ lat, lon, heading, now = Date.now(), force = false }) {
  const jobs = [];
  const box = bboxQuery(bboxAround(lat, lon));
  if (force || now - state.lastAnn > 60000) {
    state.lastAnn = now;
    jobs.push(
      getJson(`${DT}/api/traffic-message/v2/traffic-announcements?${box}`).then((fc) => {
        state.announcements = parseMessages(fc, now);
        return ['ann', state.announcements.length, fc?.features?.length ?? 0];
      }),
    );
  }
  if (force || now - state.lastRw > 5 * 60000) {
    state.lastRw = now;
    jobs.push(
      getJson(`${DT}/api/traffic-message/v2/roadworks?${box}`).then((fc) => {
        const skipped = {};
        state.roadworks = parseMessages(fc, now, skipped);
        log('roadworks', { used: state.roadworks.length, all: fc?.features?.length ?? 0, skipped });
        return ['rw', state.roadworks.length, fc?.features?.length ?? 0];
      }),
    );
  }
  if (force || now - state.lastLam > 60000) {
    state.lastLam = now;
    jobs.push(pollLam(lat, lon, heading, now).then(() => ['lam', state.jams.length, 0]));
  }
  // Ilmatieteen laitoksen liikennesäävaroitukset (koko Suomi, yksi syöte) 10 min välein.
  if (force || now - state.lastWx > 10 * 60000) {
    state.lastWx = now;
    jobs.push(
      getText(FMI_FEED, { timeout: 30000 }).then((xml) => {
        state.weather = parseWeather(xml, now);
        log('weather', { n: state.weather.length, bytes: xml.length, levels: state.weather.map((w) => w.level).join(',') });
        return ['wx', state.weather.length, 0];
      }),
    );
  }
  if (!jobs.length) return null;
  const res = await Promise.allSettled(jobs);
  const stats = {};
  for (const r of res) {
    if (r.status === 'fulfilled') {
      const [k, used, all] = r.value;
      stats[k] = all ? `${used}/${all}` : used;
    } else {
      state.errors++;
      stats.err = String(r.reason?.message || r.reason).slice(0, 120);
    }
  }
  if (!stats.err) state.lastOk = now;
  log('live', stats);
  return items();
}

export const items = () => [...state.announcements, ...state.roadworks, ...state.jams, ...state.weather.filter((w) => !w.end || w.end > Date.now())];
export const liveStatus = () => ({ lastOk: state.lastOk, errors: state.errors });
