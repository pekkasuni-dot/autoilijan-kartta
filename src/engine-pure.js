// Varoitusmoottori (puhdas, ei riippuvuuksia). Sama logiikka on natiivina tiedostossa
// ios/App/App/KoePlugin.swift (WarnEngine), jotta lokit ovat vertailukelpoisia.
//
// Kamera on "edessä", kun
//   - auto liikkuu (nopeus >= MIN_SPEED) ja kulkusuunta tiedetään,
//   - kamera on enintään warnDistance(nopeus) päässä (Auto tai Pekan valitsema kiinteä etäisyys),
//   - suunta autosta kameraan poikkeaa kulkusuunnasta enintään AHEAD_DEG astetta,
//   - kameran valvoma kulkusuunta (dir, jos tiedossa) poikkeaa omasta enintään DIR_MAX astetta (vastasuunta pois).
// Kukin kamera varoitetaan kerran; varoitus palautuu, kun kamera on yli REARM_M päässä.

export const MIN_SPEED = 5; // m/s (18 km/h)
export const AHEAD_DEG = 30;
export const REARM_M = 1500;

const R = 6371008.8;
const rad = (d) => (d * Math.PI) / 180;

export function distance(lat1, lon1, lat2, lon2) {
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function bearing(lat1, lon1, lat2, lon2) {
  const y = Math.sin(rad(lon2 - lon1)) * Math.cos(rad(lat2));
  const x = Math.cos(rad(lat1)) * Math.sin(rad(lat2)) - Math.sin(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(rad(lon2 - lon1));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export const angleDiff = (a, b) => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

/**
 * Varoitusetäisyys. fixed = Pekan valinta (250/500/750/1000 m) tai null = Auto: noin 22 s ajomatka, 300–1000 m
 * (50 km/h 300 m, 80 km/h 490 m, 100 km/h 610 m, 120 km/h 730 m).
 */
export const DIR_MAX = 90; // kameran valvoma kulkusuunta saa poiketa omasta enintään näin paljon
export function warnDistance(speed, fixed = null) {
  if (fixed) return fixed;
  return Math.max(300, Math.min(1000, Math.round(speed * 22)));
}

/** Puhuttava etäisyys pyöristettynä 100 metriin. */
export function sayDistance(m) {
  const r = Math.max(100, Math.round(m / 100) * 100);
  return r >= 1000 ? '1 kilometrin' : `${r} metrin`;
}

export function phrase(cam, d) {
  const what = cam.test ? 'Testipiste' : cam.type === 'signal' ? 'Liikennevalokamera' : 'Nopeuskamera';
  return `${what} ${sayDistance(d)} päässä.`;
}

/**
 * Luo moottorin. cameras = [{ id, lat, lon, dir?, limit?, test? }]. fixedDistance() -> m | null (Auto).
 * update(loc) -> { warnings: [{ cam, d }], nearest: { cam, d, ahead } | null, heading }
 * loc = { latitude, longitude, speed (m/s|null), bearing (°|null), accuracy }
 */
export function createEngine(cameras, { warned: initial = [], fixedDistance = () => null } = {}) {
  let cams = cameras.slice();
  // Varoitetut kamerat voidaan palauttaa (selainosan uudelleenkäynnistys kesken ajon), jotta sama ei toistu.
  const warned = new Set(initial);
  let prev = null;

  function heading(loc) {
    if (loc.bearing != null && loc.bearing >= 0 && (loc.speed ?? 0) >= MIN_SPEED) return loc.bearing;
    if (prev && distance(prev.latitude, prev.longitude, loc.latitude, loc.longitude) > 15) {
      return bearing(prev.latitude, prev.longitude, loc.latitude, loc.longitude);
    }
    return null;
  }

  function speedOf(loc) {
    if (loc.speed != null && loc.speed >= 0) return loc.speed;
    if (prev && loc.time && prev.time && loc.time > prev.time) {
      return distance(prev.latitude, prev.longitude, loc.latitude, loc.longitude) / ((loc.time - prev.time) / 1000);
    }
    return 0;
  }

  return {
    setCameras(list) {
      cams = list.slice();
    },
    warnedIds: () => [...warned],
    update(loc) {
      const hd = heading(loc);
      const sp = speedOf(loc);
      const limit = warnDistance(sp, fixedDistance());
      const warnings = [];
      let nearest = null;
      // Karkea esirajaus: 0,02° leveyttä ~ 2,2 km.
      for (const c of cams) {
        if (Math.abs(c.lat - loc.latitude) > 0.02 || Math.abs(c.lon - loc.longitude) > 0.05) {
          continue;
        }
        const d = distance(loc.latitude, loc.longitude, c.lat, c.lon);
        if (d > REARM_M) {
          warned.delete(c.id);
          continue;
        }
        // Pekka 17.12.: kameravaroitus toiselta tieltä. Eri tienumero -> ei edessä; kaukaa sivuttaisetäisyys rajattu.
        const otherRoad = loc.road != null && ((c.road != null && c.road !== loc.road) || (c.road == null && !c.user && !c.test));
        const sameDir = !otherRoad && (c.dir == null || hd == null || angleDiff(c.dir, hd) <= DIR_MAX);
        const ang = hd == null ? 180 : angleDiff(bearing(loc.latitude, loc.longitude, c.lat, c.lon), hd);
        const ahead = hd != null && sameDir && (d < 40 || (ang <= AHEAD_DEG && d * Math.sin((ang * Math.PI) / 180) <= Math.max(80, 0.15 * d)));
        if (ahead && (!nearest || d < nearest.d)) nearest = { cam: c, d, ahead };
        if (sp >= MIN_SPEED && ahead && d <= limit && d >= 40 && !warned.has(c.id)) {
          warned.add(c.id);
          warnings.push({ cam: c, d });
        }
      }
      // Kauempana olevat varoitetut palautuvat vasta, kun ne ovat REARM_M päässä (esirajaus ohittaa ne).
      for (const id of warned) {
        const c = cams.find((x) => x.id === id);
        if (c && (Math.abs(c.lat - loc.latitude) > 0.02 || Math.abs(c.lon - loc.longitude) > 0.05)) warned.delete(id);
      }
      prev = loc;
      return { warnings, nearest, heading: hd, speed: sp };
    },
  };
}
