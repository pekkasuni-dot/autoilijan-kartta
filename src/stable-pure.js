// Oman sijainnin vakautus kartalla (Pekka 19.12.2026: liikennevaloissa merkki vapisi ja muuttui ympyräksi,
// heikolla GPS:llä se ei saa heitellä tieltä toiselle). Vain näyttö: varoitukset käyttävät raakaa sijaintia.
//  - Paikallaan (alle 2 m/s): merkki pysyy paikallaan, kunnes uusi sijainti on selvästi kauempana kuin GPS:n tarkkuus.
//  - Liikkeessä: epätarkka sijainti (iso accuracy) siirtää merkkiä vain osittain.
//  - Navigoidessa: lähellä reittiä (alle 35 m) merkki napsautetaan reittiviivalle kuten Googlella.
//  - Suunta säilyy pysähdyksissä 10 minuuttia, joten nuoli ei vaihdu ympyräksi valoissa.
const M = 111320;
const dist = (a, b) => Math.hypot((a.lat - b.lat) * M, (a.lon - b.lon) * M * Math.cos((a.lat * Math.PI) / 180));

export function createStabilizer({ holdHeadingMs = 10 * 60 * 1000 } = {}) {
  let pos = null;
  let head = null;
  let headAt = 0;
  return {
    /** fix: { lat, lon, acc (m), speed (m/s), heading, now, snap ({lat, lon, off} | null) } -> { lat, lon, heading } */
    update({ lat, lon, acc = 10, speed = 0, heading = null, now = Date.now(), snap = null }) {
      const a = Math.max(5, acc ?? 10);
      let p = { lat, lon };
      if (snap && snap.off <= 35) p = { lat: snap.lat, lon: snap.lon };
      if (!pos) pos = p;
      else if ((speed ?? 0) < 2) {
        // Seistessä vain selvä siirtymä liikuttaa merkkiä.
        if (dist(pos, p) > Math.max(12, 1.5 * a)) pos = p;
      } else {
        const k = Math.min(1, Math.max(0.2, 20 / a));
        pos = { lat: pos.lat + (p.lat - pos.lat) * k, lon: pos.lon + (p.lon - pos.lon) * k };
      }
      if (heading != null && (speed ?? 0) >= 2) {
        head = heading;
        headAt = now;
      }
      const h = heading != null && (speed ?? 0) >= 2 ? heading : head != null && now - headAt < holdHeadingMs ? head : heading;
      return { lat: pos.lat, lon: pos.lon, heading: h };
    },
    reset() {
      pos = null;
    },
  };
}
