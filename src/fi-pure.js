// Suomen maa-adapteri (puhdas): Digitrafficin liikennetiedotteet, tietyöt ja LAM-mittaukset yhteiseen kohdemalliin
// (ks. alerts-pure.js). Lähde: Fintraffic / digitraffic.fi, CC 4.0 BY.
//
// Rajapinnat (v2, v1 poistuu 13.4.2027):
//   /api/traffic-message/v2/traffic-announcements?xMin&yMin&xMax&yMax  (onnettomuudet ja häiriöt)
//   /api/traffic-message/v2/roadworks?xMin&yMin&xMax&yMax              (tietyöt)
//   /api/tms/v1/stations, /api/tms/v1/stations/sensor-constants, /api/tms/v1/stations/{id}/data
// v2:n luetteloarvot ovat muotoa "road work" (v1: ROAD_WORK), joten arvot vertaillaan normalisoituina.
// Tiedotteen tarkkaa kenttärakennetta ei ole dokumentoitu skeemana, joten jäsennys sietää puuttuvia kenttiä.

export const DT = 'https://tie.digitraffic.fi';
export const ATTRIBUTION = 'Lähde: Fintraffic / digitraffic.fi, CC 4.0 BY';

/** "ROAD_WORK", "road work", "RoadWork" -> "roadwork". */
export const norm = (v) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Hakualue sijainnin ympäriltä: noin ±55 km. */
export function bboxAround(lat, lon, km = 55) {
  const dLat = km / 111;
  const dLon = km / (111 * Math.cos((lat * Math.PI) / 180));
  const r = (x) => +x.toFixed(3);
  return { xMin: r(lon - dLon), yMin: r(lat - dLat), xMax: r(lon + dLon), yMax: r(lat + dLat) };
}

export const bboxQuery = (b) => `xMin=${b.xMin}&yMin=${b.yMin}&xMax=${b.xMax}&yMax=${b.yMax}`;

/** Geometrian pisteet [lat, lon] -listana, enintään max pistettä tasaisesti harvennettuna. */
export function geomPoints(g, max = 40) {
  const out = [];
  const walk = (c) => {
    if (!Array.isArray(c)) return;
    if (typeof c[0] === 'number' && typeof c[1] === 'number') {
      if (Number.isFinite(c[0]) && Number.isFinite(c[1])) out.push([c[1], c[0]]);
      return;
    }
    for (const x of c) walk(x);
  };
  if (g?.type === 'GeometryCollection') for (const x of g.geometries || []) walk(x.coordinates);
  else walk(g?.coordinates);
  if (out.length <= max) return out;
  const step = (out.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => out[Math.round(i * step)]);
}

const time = (s) => {
  const t = Date.parse(s ?? '');
  return Number.isFinite(t) ? t : null;
};

function pickAnnouncement(p) {
  const list = Array.isArray(p?.announcements) ? p.announcements : [];
  return list.find((a) => norm(a.language) === 'fi') || list[0] || {};
}

function roadOf(a) {
  const rl = a?.locationDetails?.roadAddressLocation;
  const pp = rl?.primaryPoint || {};
  const n = Number(pp.roadAddress?.road ?? pp.roadNumber ?? pp.road ?? rl?.roadNumber);
  return Number.isFinite(n) && n > 0 ? n : null;
}

const IMPACT_RE = /(suljettu|pysäyt|ohjataan|kiertotie|kapea|kaista|liikennevalo|odotus|jono|vuorottai|nopeusrajoitus|hidast)/i;

/** Haittaako tietyö liikennettä (v1-määrittely: tietyöstä varoitetaan vain silloin). */
export function roadworkImpacts(a, text) {
  for (const ph of a?.roadWorkPhases || []) {
    const sev = norm(ph.severity);
    if (sev === 'high' || sev === 'highest') return true;
    if (Array.isArray(ph.restrictions) && ph.restrictions.length) return true;
  }
  const names = (a?.features || []).map((f) => f?.name || '').join(' ');
  return IMPACT_RE.test(`${names} ${text}`);
}

/** Tiedotteen tekstit näytettäväksi (otsikko, sijainti, kommentti, ominaisuudet). */
function textOf(a) {
  const parts = [a.location?.description, a.comment, a.additionalInformation];
  const feats = (a.features || []).map((f) => [f?.name, f?.quantity != null ? `${f.quantity} ${f.unit || ''}`.trim() : ''].filter(Boolean).join(' '));
  if (feats.length) parts.push(feats.join(', '));
  return parts.filter((x) => typeof x === 'string' && x.trim()).join('\n');
}

/**
 * Liikennetiedotteet ja tietyöt (GeoJSON FeatureCollection) -> kohteet.
 * Lopetetut ja perutut tiedotteet ohitetaan. Onnettomuus tunnistetaan tiedotetyypistä tai otsikosta.
 */
export function parseMessages(fc, now = Date.now()) {
  const out = [];
  for (const f of fc?.features || []) {
    const p = f?.properties || {};
    const a = pickAnnouncement(p);
    const sType = norm(p.situationType);
    const aType = norm(p.trafficAnnouncementType);
    if (aType === 'ended' || aType === 'retracted' || aType === 'cancelled') continue;
    const pts = geomPoints(f.geometry);
    if (!pts.length) continue;
    const title = String(a.title || '').trim();
    const text = textOf(a);
    let kind;
    if (sType.includes('roadwork')) {
      if (!roadworkImpacts(a, `${title} ${text}`)) continue;
      kind = 'roadwork';
    } else if (sType.includes('weight') || sType.includes('exempted')) {
      continue;
    } else {
      kind = aType.includes('accident') || /onnettomuu/i.test(title) ? 'accident' : 'disruption';
    }
    const tad = a.timeAndDuration || {};
    const start = time(tad.startTime);
    const end = time(tad.endTime);
    if (end != null && end < now) continue;
    out.push({
      key: `fi:${p.situationId || f.id || `${pts[0][0]},${pts[0][1]}`}`,
      kind,
      pts,
      bearing: null, // Tiedotteen ajosuunta (roadAddressLocation.direction) ei kerro ilmansuuntaa: varoitetaan molempiin.
      dirInfo: norm(a.locationDetails?.roadAddressLocation?.direction) || null,
      road: roadOf(a),
      title: title || (kind === 'roadwork' ? 'Tietyö' : 'Liikennetiedote'),
      text,
      start,
      end,
      source: 'Fintraffic',
    });
  }
  return out;
}

// ---------- LAM-mittaukset ja ruuhka ----------

/** Asemat: [{ id, lat, lon, road, name }] (vain keräävät). */
export function parseStations(fc) {
  const out = [];
  for (const f of fc?.features || []) {
    const p = f?.properties || {};
    const c = f?.geometry?.coordinates;
    if (!Array.isArray(c) || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
    const status = norm(p.collectionStatus);
    if (status && status !== 'gathering') continue;
    const road = Number(p.roadAddress?.roadNumber ?? p.roadNumber);
    out.push({
      id: p.id ?? f.id,
      lat: +c[1].toFixed(5),
      lon: +c[0].toFixed(5),
      road: Number.isFinite(road) && road > 0 ? road : null,
      name: p.name || '',
    });
  }
  return out;
}

/** Tien suunta (°) suuntaan 1 (tieosoitteen kasvusuunta) asemittain: { [id]: deg }. */
export function parseDirections(json) {
  const out = {};
  const list = Array.isArray(json) ? json : json?.stations || [];
  for (const s of list) {
    for (const v of s?.sensorConstantValues || []) {
      if (v?.name === 'Tien_suunta') {
        const d = Number(v.value);
        if (Number.isFinite(d) && d >= 0 && d <= 360) out[s.id] = d % 360;
      }
    }
  }
  return out;
}

export const JAM_PCT = 50; // nopeus alle puolet vapaasta nopeudesta (v1-määrittely)
export const JAM_MIN_FLOW = 60; // ajoneuvoa tunnissa; ilman liikennettä prosentti ei kerro mitään
export const JAM_HOLD_MS = 3 * 60000; // tila kestää vähintään 3 min

/**
 * Aseman mittaukset suunnittain: { 1: { pct, pctFixed, flow }, 2: {...} }.
 * pct = 5 min liukuva keskinopeus % vapaasta nopeudesta, pctFixed = kiinteä 5 min, flow = ohitukset/h.
 */
export function parseStationData(json) {
  const v = {};
  for (const s of json?.sensorValues || []) v[s?.name] = Number(s?.value);
  const dir = (n) => ({
    pct: v[`KESKINOPEUS_5MIN_LIUKUVA_SUUNTA${n}_VVAPAAS${n}`],
    pctFixed: v[`KESKINOPEUS_5MIN_KIINTEA_SUUNTA${n}_VVAPAAS${n}`],
    flow: v[`OHITUKSET_5MIN_LIUKUVA_SUUNTA${n}`],
    kmh: v[`KESKINOPEUS_5MIN_LIUKUVA_SUUNTA${n}`],
  });
  return { 1: dir(1), 2: dir(2) };
}

const fin = (x) => Number.isFinite(x);

/**
 * Päivittää ruuhkaseurannan yhden aseman mittauksilla ja palauttaa sen ruuhkakohteet.
 * Ruuhka = liukuva JA kiinteä 5 min keskinopeus alle JAM_PCT % (yhdessä ne kattavat yli 5 min), tai jos kiinteää
 * ei ole, liukuva on ollut alle rajan JAM_HOLD_MS ajan. tracker = { [key]: since } säilyy kutsujalla.
 */
export function jamsAt(station, dirDeg, data, tracker, now = Date.now()) {
  const out = [];
  for (const n of [1, 2]) {
    const m = data[n];
    const key = `fi:lam:${station.id}:${n}`;
    const slow = fin(m.pct) && m.pct < JAM_PCT && fin(m.flow) && m.flow >= JAM_MIN_FLOW;
    if (!slow) {
      delete tracker[key];
      continue;
    }
    if (tracker[key] == null) tracker[key] = now;
    const sustained = fin(m.pctFixed) ? m.pctFixed < JAM_PCT : now - tracker[key] >= JAM_HOLD_MS;
    if (!sustained) continue;
    const brg = dirDeg == null ? null : (dirDeg + (n === 2 ? 180 : 0)) % 360;
    out.push({
      key,
      kind: 'jam',
      pts: [[station.lat, station.lon]],
      bearing: brg,
      road: station.road,
      title: 'Ruuhka',
      text: `${station.name}: keskinopeus ${fin(m.kmh) ? `${Math.round(m.kmh)} km/h, ` : ''}${Math.round(m.pct)} % tavallisesta.`,
      start: null,
      end: null,
      source: 'Fintraffic LAM',
    });
  }
  return out;
}
