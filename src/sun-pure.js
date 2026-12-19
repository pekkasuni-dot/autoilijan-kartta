// Auringon korkeus (asteina) likiarvona NOAA:n kaavoilla. Karttavärien automaattinen vaihto päivä/yö (Pekka 20.12.):
// tumma, kun aurinko on alle 3° horisontin alla (hämärä), muuten vaalea.
const rad = Math.PI / 180;

export function sunElevation(date, lat, lon) {
  const d = date.getTime() / 86400000 + 2440587.5 - 2451545.0; // päivät J2000:sta
  const g = (357.529 + 0.98560028 * d) * rad; // keskianomalia
  const q = 280.459 + 0.98564736 * d; // keskipituus
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad; // ekliptikaalinen pituus
  const e = (23.439 - 0.00000036 * d) * rad;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = (18.697374558 + 24.06570982441908 * d) % 24;
  const ha = ((gmst * 15 + lon) * rad - ra);
  const el = Math.asin(Math.sin(lat * rad) * Math.sin(dec) + Math.cos(lat * rad) * Math.cos(dec) * Math.cos(ha));
  return el / rad;
}

/** Onko pimeää (aurinko alle -3°)? */
export const isDark = (date, lat, lon) => sunElevation(date, lat, lon) < -3;

/** Karttavärien asetus -> teema. pref: 'auto' | 'light' | 'dark' | 'app'. */
export function themeFor(pref, date, lat = 65, lon = 25.5) {
  if (pref === 'light') return 'day';
  if (pref === 'app') return 'app';
  if (pref === 'dark') return 'night';
  return isDark(date, lat, lon) ? 'night' : 'day';
}
