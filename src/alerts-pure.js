// Muiden kuin kameroiden varoitukset (puhdas, ei riippuvuuksia): onnettomuudet, häiriöt, ruuhkat, tietyöt ja
// levähdysalueet. Kamerat hoitaa engine-pure.js (sama logiikka kuin natiivissa vertailumoottorissa).
//
// Kohde (yhteinen kohdemalli, v1-määrittely "Maakohtainen datakerros"):
//   { key, kind, pts: [[lat, lon], ...], bearing: ° | null, road: number | null, name, title, text,
//     start: ms | null, end: ms | null, source }
//   kind: 'accident' | 'disruption' | 'jam' | 'roadwork' | 'rest' | 'services' | 'fuel'
//   bearing = sen liikenteen kulkusuunta, jota kohde koskee (null = molemmat tai tuntematon -> varoitetaan aina).
//
// Kohde on edessä, kun jokin sen pisteistä on kulkusuunnan ±AHEAD_DEG sektorilla (tai alle NEAR_M päässä),
// sen suunta (jos tiedossa) on enintään DIR_DEG poikki omasta ja se on voimassa nyt. Jokainen kohde varoitetaan
// enintään kahdesti: ennakkovaroitus (advance) ja tarvittaessa muistutus (remind). Tila palautuu, kun kohde on
// kaukana (advance + REARM_EXTRA_M), joten paluumatkalla varoitus tulee uudelleen.
import { distance, bearing, angleDiff, MIN_SPEED } from './engine-pure.js';

export const AHEAD_DEG = 30;
export const DIR_DEG = 90;
export const NEAR_M = 60;
// Sivuttaisetäisyys kulkusuunnan linjasta: kaukana oleva kohde 30°:n sektorilla voi olla satojen metrien päässä
// sivussa toisella tiellä. Sallitaan max(80 m, 15 % etäisyydestä), jolloin myös kaarteen takana oleva löytyy lähempänä.
export function inCorridor(d, angle, frac = 0.15) {
  if (angle > AHEAD_DEG) return false;
  return d * Math.sin((angle * Math.PI) / 180) <= Math.max(80, frac * d);
}
// Pekka 19.12.: kohde samalla tiellä (tienumerot samat) pysyy edessä, vaikka tie kaartaa eikä kulkusuunta osoita
// kohteeseen, kunnes se on ohitettu (etäisyys alkaa kasvaa) tai tie vaihtuu. HOLD_BACK_M = sallittu kasvu ennen
// kuin kohde katsotaan ohitetuksi (GPS-heilunta, mutkat).
export const HOLD_BACK_M = 400;
// Kohde, jonka tienumeroa ei tiedetä, kun itse ajetaan numeroidulla tiellä: kapeampi käytävä, ettei sivutien
// kohde tule varoitukseksi.
export const SIDE_FRAC = 0.06;
export const REARM_EXTRA_M = 5000;
export const LIST_M = 30000; // Edessä-lista

// Etäisyydet ja järjestys v1-määrittelyn mukaan (prio: pienempi kerrotaan ensin; kamera on 0).
export const KINDS = {
  accident: { advance: 20000, remind: 2000, prio: 1, label: 'Onnettomuus' },
  disruption: { advance: 20000, remind: 2000, prio: 1, label: 'Liikennehäiriö' },
  jam: { advance: 10000, remind: 0, prio: 2, label: 'Ruuhka' },
  roadwork: { advance: 2000, remind: 0, prio: 3, label: 'Tietyö' },
  rest: { advance: 10000, remind: 1000, prio: 4, label: 'Levähdysalue' },
  services: { advance: 10000, remind: 1000, prio: 4, label: 'Huoltoalue' },
  fuel: { advance: 5000, remind: 0, prio: 5, label: 'Huoltoasema' },
  camp: { advance: 5000, remind: 0, prio: 6, label: 'Leirintäalue' },
  caravan: { advance: 5000, remind: 0, prio: 6, label: 'Matkailuvaunualue' },
};

/** Puhuttava etäisyys: alle 1 km sadoissa metreissä, sitten kilometreinä. */
export function sayDist(m) {
  if (m >= 1500) return `${Math.round(m / 1000)} kilometrin`;
  if (m >= 950) return '1 kilometrin';
  return `${Math.max(100, Math.round(m / 100) * 100)} metrin`;
}

/** Näytettävä etäisyys: "600 m", "1,2 km", "12 km". */
export function showDist(m) {
  if (m < 950) return `${Math.max(10, Math.round(m / 10) * 10)} m`;
  if (m < 9950) return `${(m / 1000).toFixed(1).replace('.', ',')} km`;
  return `${Math.round(m / 1000)} km`;
}

/** Lyhyt puhelause (enintään noin 8 sanaa). */
export function phraseFor(item, d) {
  const km = sayDist(d);
  const road = item.road ? `, tie ${item.road}` : '';
  switch (item.kind) {
    case 'accident':
      return `Onnettomuus edessä ${km} päässä${road}.`;
    case 'disruption':
      return `Liikennehäiriö edessä ${km} päässä${road}.`;
    case 'jam':
      return `Ruuhkaa ${km} päässä.`;
    case 'roadwork':
      return `Tietyö ${km} päässä.`;
    case 'rest':
    case 'services': {
      const what = item.kind === 'rest' ? 'Levähdysalue' : 'Huoltoalue';
      return `${what} ${km} päässä${item.name ? `, ${item.name}` : ''}.`;
    }
    case 'camp':
    case 'caravan':
      return `${item.kind === 'camp' ? 'Leirintäalue' : 'Matkailuvaunualue'} ${km} päässä${item.name ? `, ${item.name}` : ''}.`;
    case 'fuel':
      return `Huoltoasema ${km} päässä${item.name ? `, ${item.name}` : ''}.`;
    default:
      return `${item.title || 'Kohde'} ${km} päässä.`;
  }
}

export const isValid = (item, now) => (item.start == null || item.start <= now) && (item.end == null || item.end >= now);

/**
 * Lähin edessä oleva piste: { d, raw } tai null. raw = lähin piste suunnasta riippumatta (palautukseen).
 * heading = kulkusuunta (°) tai null.
 */
export function aheadOf(item, lat, lon, heading, road = null) {
  let best = null;
  let raw = Infinity;
  // Pekka 17.12.: tietyö tuli toiselta tieltä (ajettiin vt 4, ilmoitus tieltä 847). Kun molempien tienumerot tiedetään
  // ja ne eroavat, kohde ei ole edessä.
  // Pekka 19.12.: numeroidulla tiellä (vt 4) varoitti katukamerasta, jolla ei ole tienumeroa. Numeroidulla tiellä
  // kamera ilman numeroa ei ole edessä (omat merkinnät poikkeus).
  const noRoadCam = road != null && item.kind === 'camera' && !item.user && item.road == null;
  const otherRoad = noRoadCam || (road != null && item.road != null && item.road !== road);
  const dirOk = !otherRoad && (item.bearing == null || heading == null || angleDiff(item.bearing, heading) <= DIR_DEG);
  const frac = road != null && item.road == null && !item.user ? SIDE_FRAC : 0.15;
  for (const [plat, plon] of item.pts) {
    const d = distance(lat, lon, plat, plon);
    if (d < raw) raw = d;
    if (heading == null || !dirOk) continue;
    if (d < NEAR_M || inCorridor(d, angleDiff(bearing(lat, lon, plat, plon), heading), frac)) {
      if (!best || d < best.d) best = { d };
    }
  }
  return { ahead: best, raw };
}

/**
 * Kulkusuunta jäljestä: suunta noin 300–1500 m takana olevasta pisteestä nykyiseen. Tasaisempi kuin GPS:n hetkellinen
 * suunta kaarteissa, joten se sopii kaukana oleviin kohteisiin. track = [{ lat, lon }] vanhimmasta uusimpaan.
 */
export function trackHeading(track) {
  if (track.length < 2) return null;
  const last = track[track.length - 1];
  for (let i = track.length - 2; i >= 0; i--) {
    const d = distance(track[i].lat, track[i].lon, last.lat, last.lon);
    if (d >= 300) return d <= 1500 ? bearing(track[i].lat, track[i].lon, last.lat, last.lon) : null;
  }
  return null;
}

/** Pitää jäljen enintään ~2 km:n mittaisena (pisteet vähintään 25 m välein). */
export function pushTrack(track, lat, lon) {
  const last = track[track.length - 1];
  if (last && distance(last.lat, last.lon, lat, lon) < 25) return track;
  track.push({ lat, lon });
  while (track.length > 80) track.shift();
  return track;
}

/**
 * Luo varoitusmoottorin. state = { [key]: 1 | 2 } (palautettava, jotta sama kohde ei toistu uudelleenkäynnistyksessä).
 * update({ lat, lon, speed, heading, farHeading, now, enabled }) ->
 *   { warnings: [{ item, d, stage, text }], ahead: [{ item, d }] }
 * enabled(kind) -> boolean: varoitetaanko lajista (asetukset). Edessä-lista näyttää myös lajit, joista ei varoiteta.
 */
export function createAlerts({ state = {} } = {}) {
  let items = [];
  const st = { ...state };
  const held = {}; // key -> lähin etäisyys, kun kohde on samalla tiellä edessä (Pekka 19.12.)
  return {
    setItems(list) {
      items = list;
    },
    items: () => items,
    state: () => ({ ...st }),
    update({ lat, lon, speed, heading, farHeading, now, road = null, enabled = () => true, shown = () => true }) {
      const warnings = [];
      const ahead = [];
      for (const it of items) {
        const k = KINDS[it.kind];
        if (!k) continue;
        // Kaukaiset kohteet tasaisemmalla jäljen suunnalla, lähellä hetkellisellä.
        const quick = Math.abs(it.pts[0][0] - lat) < 0.03 && Math.abs(it.pts[0][1] - lon) < 0.06;
        const hd = quick ? heading ?? farHeading : farHeading ?? heading;
        let { ahead: a, raw } = aheadOf(it, lat, lon, hd, road);
        const sameRoad = road != null && it.road != null && it.road === road;
        if (a && sameRoad) held[it.key] = Math.min(held[it.key] ?? Infinity, a.d);
        else if (!sameRoad || raw > held[it.key] * 1.1 + HOLD_BACK_M) delete held[it.key];
        else if (held[it.key] != null) {
          held[it.key] = Math.min(held[it.key], raw);
          a = { d: raw };
        }
        if (raw > k.advance + REARM_EXTRA_M) delete st[it.key];
        if (!isValid(it, now)) continue;
        if (a && a.d <= LIST_M && shown(it.kind)) ahead.push({ item: it, d: a.d });
        if (!a || speed < MIN_SPEED || !enabled(it.kind)) continue;
        const s = st[it.key] || 0;
        if (s < 1 && a.d <= k.advance) {
          // Ensimmäinen varoitus jo muistutusetäisyydellä: muistutusta ei enää tarvita.
          st[it.key] = k.remind && a.d <= k.remind * 1.5 ? 2 : 1;
          warnings.push({ item: it, d: a.d, stage: 1, text: phraseFor(it, a.d) });
        } else if (s === 1 && k.remind && a.d <= k.remind) {
          st[it.key] = 2;
          warnings.push({ item: it, d: a.d, stage: 2, text: phraseFor(it, a.d) });
        }
      }
      warnings.sort((x, y) => KINDS[x.item.kind].prio - KINDS[y.item.kind].prio || x.d - y.d);
      ahead.sort((x, y) => x.d - y.d);
      return { warnings, ahead };
    },
  };
}
