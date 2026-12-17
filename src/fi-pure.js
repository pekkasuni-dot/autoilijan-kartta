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

// Viivojen osat erikseen (Pekka 17.12.: tietyön viiva ei seurannut tietä vaan sahasi osien välillä, kun kaikki
// MultiLineStringin osat yhdistettiin yhdeksi viivaksi ja harvennettiin 40 pisteeseen). Osa harvennetaan ~15 m:n
// välein, ja osa, jonka kaikki pisteet ovat jo piirretyn osan päällä (esim. toinen ajosuunta), jätetään pois.
const mDist = (a, b) => {
  const kx = 111320 * Math.cos((a[0] * Math.PI) / 180);
  return Math.hypot((a[1] - b[1]) * kx, (a[0] - b[0]) * 110540);
};
function segDistM(p, a, b) {
  const kx = 111320 * Math.cos((p[0] * Math.PI) / 180), ky = 110540;
  const ax = (a[1] - p[1]) * kx, ay = (a[0] - p[0]) * ky, bx = (b[1] - p[1]) * kx, by = (b[0] - p[0]) * ky;
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}
const nearLine = (p, line, m) => {
  for (let i = 1; i < line.length; i++) if (segDistM(p, line[i - 1], line[i]) <= m) return true;
  return line.length === 1 && mDist(p, line[0]) <= m;
};
/** Päällekkäinen osa: vähintään 90 % pisteistä jonkin jo hyväksytyn osan päällä (25 m). */
export function overlaps(part, kept, m = 25) {
  if (!kept.length) return false;
  let on = 0;
  for (const p of part) if (kept.some((k) => nearLine(p, k, m))) on++;
  return on >= 0.9 * part.length;
}
/** GeoJSON-geometria -> viivan osat [[lat, lon], ...] (pisteet ja polygonit ohitetaan). */
export function geomLines(g, stepM = 15, maxPts = 400) {
  const parts = [];
  const add = (line) => {
    const out = [];
    let last = null;
    for (const c of line || []) {
      if (!Array.isArray(c) || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) continue;
      last = [c[1], c[0]];
      if (!out.length || mDist(out[out.length - 1], last) >= stepM) out.push(last);
    }
    if (last && out[out.length - 1] !== last) out.push(last); // loppupiste aina mukaan
    if (out.length >= 2) parts.push(out);
  };
  const walk = (x) => {
    if (!x) return;
    if (x.type === 'LineString') add(x.coordinates);
    else if (x.type === 'MultiLineString') for (const l of x.coordinates || []) add(l);
    else if (x.type === 'GeometryCollection') for (const y of x.geometries || []) walk(y);
  };
  walk(g);
  parts.sort((a, b) => b.length - a.length);
  const kept = [];
  let n = 0;
  for (const p of parts) {
    if (n + p.length > maxPts || overlaps(p, kept)) continue;
    kept.push(p);
    n += p.length;
  }
  return kept;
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

// Tekstistä tunnistettava haitta. Pelkkä nopeusrajoitus ei riitä: lähes jokaisessa tietyössä on alennettu rajoitus,
// myös silloin, kun työmaalla ei tehdä mitään (koeajo 9.12.2026: lähes kaikki varoitetut tietyöt olivat tyhjiä).
const IMPACT_RE = /(suljettu|pysäyt|ohjataan|kiertotie|kapea|kaista|liikennevalo|odotus|jono|vuorottai)/i;
// Rajoitukset, jotka eivät yksin tee tietyöstä varoitettavaa (nopeus- ja mittarajoitukset).
const MINOR_RESTRICTION = /^(speed_?limit|speedlimit|weight|height|width|length|axle|max_?)/;

// Talvikausi 15.10.–15.4. (Pekka 15.12.: kesätyömaat ovat talvella tauolla, vaikka ilmoitus on auki; saattoajo,
// kiertotie ym. vaativat ihmisiä eivätkä ole silloin käytössä). Ennen talvikautta alkanut työvaihe näytetään talvella
// vain, jos tie tai kaista on fyysisesti suljettu tai liikennevalot ohjaavat (rakenteet jäävät paikalleen).
// Talvikaudella alkanut vaihe on oikea talvityö -> tavalliset säännöt.
const PHYS_TYPE = /(closed|closure|traffic_?light|signal)/;
const PHYS_RE = /(suljettu|liikennevalo)/i;
const helsinkiMD = (now) => {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Helsinki', year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date(now));
  const g = (t) => Number(parts.find((p) => p.type === t)?.value);
  return { y: g('year'), m: g('month'), d: g('day') };
};
export function isWinter(now) {
  const { m, d } = helsinkiMD(now);
  return m > 10 || m < 4 || (m === 10 && d >= 15) || (m === 4 && d < 15);
}
/** Kuluvan talvikauden alku (15.10.) millisekunteina, tai null kesällä. */
export function winterStart(now) {
  if (!isWinter(now)) return null;
  const { y, m } = helsinkiMD(now);
  return Date.UTC(m >= 10 ? y : y - 1, 9, 14, 21); // 15.10. klo 0 Suomen aikaa
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
/** Suomen aika: { day: 0–6 (su = 0), min: minuutit vuorokauden alusta }. */
export function helsinkiNow(now) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Helsinki', weekday: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(now));
  const get = (t) => parts.find((p) => p.type === t)?.value || '';
  return { day: WEEKDAYS.indexOf(get('weekday').toLowerCase()), min: Number(get('hour')) * 60 + Number(get('minute')) };
}
const hm = (t) => {
  const m = String(t || '').match(/(\d{1,2}):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** Onko vaiheen työaika nyt (workingHours: [{ weekday, startTime, endTime }]). Ei työaikoja -> true. */
export function inWorkingHours(hours, now) {
  if (!Array.isArray(hours) || !hours.length) return true;
  const { day, min } = helsinkiNow(now);
  let parsed = false;
  for (const h of hours) {
    const wd = WEEKDAYS.indexOf(norm(h?.weekday).replace(/[^a-z]/g, ''));
    const a = hm(h?.startTime);
    const b = hm(h?.endTime);
    if (wd < 0 || a == null || b == null) continue;
    parsed = true;
    if (a < b ? wd === day && min >= a && min < b : (wd === day && min >= a) || (wd === (day + 6) % 7 && min < b)) return true;
  }
  return !parsed; // tuntematon muoto -> ei suodateta
}

const activeAt = (tad, now) => {
  const a = time(tad?.startTime);
  const b = time(tad?.endTime);
  return (a == null || a <= now) && (b == null || b >= now);
};

/**
 * Haittaako tietyö liikennettä juuri nyt (v1-määrittely: tietyöstä varoitetaan vain silloin).
 * Palauttaa true tai syyn, miksi ohitetaan ('ei-vaihetta-nyt', 'ei-tyoaikaa', 'ei-haittaa', 'talvi-tauko').
 */
export function roadworkImpacts(a, text, now = Date.now()) {
  const ws = winterStart(now);
  const phases = Array.isArray(a?.roadWorkPhases) ? a.roadWorkPhases : [];
  if (phases.length) {
    const inTime = phases.filter((ph) => activeAt(ph?.timeAndDuration, now));
    if (!inTime.length) return 'ei-vaihetta-nyt';
    const working = inTime.filter((ph) => inWorkingHours(ph?.workingHours, now));
    if (!working.length) return 'ei-tyoaikaa';
    let known = false;
    let paused = false;
    for (const ph of working) {
      // Kesältä jatkuva vaihe (alkanut ennen talvikautta tai alku tuntematon) on talvella tauolla.
      const st = time(ph?.timeAndDuration?.startTime);
      const old = ws != null && (st == null || st < ws);
      const sev = norm(ph?.severity);
      if (sev) known = true;
      let impact = !old && (sev === 'high' || sev === 'highest');
      for (const r of Array.isArray(ph?.restrictions) ? ph.restrictions : []) {
        known = true;
        const t = norm(r?.type).replace(/ /g, '_');
        const name = r?.restriction?.name || '';
        if (old) {
          if ((t && PHYS_TYPE.test(t)) || PHYS_RE.test(name)) return true;
          if ((t && !MINOR_RESTRICTION.test(t)) || (!t && IMPACT_RE.test(name))) paused = true;
          continue;
        }
        if (t && !MINOR_RESTRICTION.test(t)) impact = true;
        if (!t && IMPACT_RE.test(name)) impact = true;
      }
      if (old && (sev === 'high' || sev === 'highest')) paused = true;
      if (impact) return true;
    }
    if (paused) return PHYS_RE.test(text) ? true : 'talvi-tauko';
    if (known) return 'ei-haittaa';
  }
  const names = `${(a?.features || []).map((f) => f?.name || '').join(' ')} ${text}`;
  if (!IMPACT_RE.test(names)) return 'ei-haittaa';
  // Ilman vaiheita: ilmoituksen oma alku ratkaisee (vanha ilmoitus talvella vain fyysisellä sululla).
  const st = time(a?.timeAndDuration?.startTime);
  const old = ws != null && (st == null || st < ws);
  return old && !PHYS_RE.test(names) ? 'talvi-tauko' : true;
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
export function parseMessages(fc, now = Date.now(), skipped = {}) {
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
      const why = roadworkImpacts(a, `${title} ${text}`, now);
      if (why !== true) {
        skipped[why] = (skipped[why] || 0) + 1;
        continue;
      }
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
    // Tuleva tietyö (alkaa myöhemmin) ei ole vielä tiellä.
    if (kind === 'roadwork' && start != null && start > now) {
      skipped['tuleva'] = (skipped['tuleva'] || 0) + 1;
      continue;
    }
    const lines = geomLines(f.geometry);
    out.push({
      key: `fi:${p.situationId || f.id || `${pts[0][0]},${pts[0][1]}`}`,
      kind,
      pts,
      lines,
      bearing: null, // Tiedotteen ajosuunta (roadAddressLocation.direction) ei kerro ilmansuuntaa: varoitetaan molempiin.
      dirInfo: norm(a.locationDetails?.roadAddressLocation?.direction) || null,
      road: roadOf(a),
      title: title || (kind === 'roadwork' ? 'Tietyö' : 'Liikennetiedote'),
      text,
      start,
      end,
      source: 'Fintraffic',
      // Lokia varten (koeajo 9.12.2026: tyhjät tietyöt): tiedotteen ja vaiheiden voimassaolo, työajat, haitat.
      info: kind === 'roadwork' ? roadworkInfo(p, a) : undefined,
      detail: detailOf(a, now),
    });
  }
  return out;
}

// Tietoikkunan rakenteiset kentät (details-pure.js): paikkakuvaus, ominaisuudet (esim. nopeusrajoitus 50 km/h),
// voimassa olevien työvaiheiden rajoitustyypit ja työajat.
function detailOf(a, now) {
  const phases = (Array.isArray(a?.roadWorkPhases) ? a.roadWorkPhases : []).filter((ph) => activeAt(ph?.timeAndDuration, now));
  return {
    desc: typeof a?.location?.description === 'string' ? a.location.description : '',
    feats: (a?.features || []).map((f) => ({ name: String(f?.name || ''), q: f?.quantity ?? null, unit: f?.unit || '' })).filter((f) => f.name),
    restr: [...new Set(phases.flatMap((ph) => (ph?.restrictions || []).map((r) => r?.type).filter(Boolean)))],
    hours: phases.flatMap((ph) => (Array.isArray(ph?.workingHours) ? ph.workingHours : [])),
    extra: [a?.comment, a?.additionalInformation].filter((x) => typeof x === 'string' && x.trim()).join('\n'),
  };
}

function roadworkInfo(p, a) {
  const iso = (t) => (time(t) != null ? new Date(time(t)).toISOString().slice(0, 16) : null);
  return {
    id: p.situationId || null,
    ver: p.version ?? null,
    rel: p.releaseTime || null,
    from: iso(a.timeAndDuration?.startTime),
    to: iso(a.timeAndDuration?.endTime),
    phases: (a.roadWorkPhases || []).slice(0, 6).map((ph) => ({
      from: iso(ph?.timeAndDuration?.startTime),
      to: iso(ph?.timeAndDuration?.endTime),
      sev: ph?.severity ?? null,
      hours: (ph?.workingHours || []).length,
      restr: (ph?.restrictions || []).map((r) => r?.type).filter(Boolean).slice(0, 4),
    })),
  };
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
