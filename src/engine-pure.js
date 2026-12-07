// Varoitusmoottori (puhdas, ei riippuvuuksia). Sama logiikka on natiivina tiedostossa
// ios/App/App/KoePlugin.swift (WarnEngine), jotta lokit ovat vertailukelpoisia.
//
// Kamera on "edessä", kun
//   - auto liikkuu (nopeus >= MIN_SPEED) ja kulkusuunta tiedetään,
//   - kamera on enintään warnDistance(nopeus) päässä (600 m, hitaasti 300 m),
//   - suunta autosta kameraan poikkeaa kulkusuunnasta enintään AHEAD_DEG astetta.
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

/** Varoitusetäisyys (v1-määrittely): 600 m, alle 60 km/h ajaessa 300 m. */
export const SLOW_SPEED = 60 / 3.6;
export function warnDistance(speed) {
  return speed < SLOW_SPEED ? 300 : 600;
}

/** Puhuttava etäisyys pyöristettynä 100 metriin. */
export function sayDistance(m) {
  const r = Math.max(100, Math.round(m / 100) * 100);
  return r >= 1000 ? '1 kilometrin' : `${r} metrin`;
}

export function phrase(cam, d) {
  const what = cam.test ? 'Testipiste' : 'Nopeuskamera';
  return `${what} ${sayDistance(d)} päässä.`;
}

/**
 * Luo moottorin. cameras = [{ id, lat, lon, test? }].
 * update(loc) -> { warnings: [{ cam, d }], nearest: { cam, d, ahead } | null, heading }
 * loc = { latitude, longitude, speed (m/s|null), bearing (°|null), accuracy }
 */
export function createEngine(cameras, { warned: initial = [] } = {}) {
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
      const limit = warnDistance(sp);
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
        const ahead = hd != null && (d < 40 || angleDiff(bearing(loc.latitude, loc.longitude, c.lat, c.lon), hd) <= AHEAD_DEG);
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
