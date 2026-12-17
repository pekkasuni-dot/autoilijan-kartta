// Yläpalkin "seuraava kohde": pysyy samana, kunnes se on ohitettu (koeajo 9.12.2026: etäisyys pomppi, koska
// kaarteissa kohteet putosivat hetkeksi suuntasektorin ulkopuolelle ja palkki vaihtoi kohdetta).
// Näytetty etäisyys ei myöskään hypi ylöspäin pienen GPS-heilunnan takia.
import { distance } from './engine-pure.js';

export const KEEP_MS = 30000; // kadonnut kohde pidetään näin kauan, jos se on yhä lähestymässä
export const PASSED_M = 150; // ohitettu, kun etäisyys on kasvanut näin paljon pienimmästä
export const SWITCH_M = 300; // uusi kohde ohittaa nykyisen vain, jos se on selvästi lähempänä
export const UP_JITTER_M = 300; // tätä pienempää etäisyyden kasvua ei näytetä

const nearestRaw = (item, lat, lon) => {
  let d = Infinity;
  for (const [a, b] of item.pts) d = Math.min(d, distance(lat, lon, a, b));
  return d;
};

/**
 * update({ list: [{ item, d }] lähin ensin (jo suodatettu), lat, lon, now }) -> { item, d } | null
 */
export function createNext() {
  let cur = null; // { item, minRaw, lastSeen, shownD }
  return {
    reset() {
      cur = null;
    },
    update({ list, lat, lon, now }) {
      const top = list[0] || null;
      if (cur) {
        const raw = nearestRaw(cur.item, lat, lon);
        cur.minRaw = Math.min(cur.minRaw, raw);
        const inList = list.find((x) => x.item.key === cur.item.key);
        if (inList) cur.lastSeen = now;
        const passed = raw > cur.minRaw + PASSED_M;
        const lost = !inList && now - cur.lastSeen > KEEP_MS;
        const better = top && top.item.key !== cur.item.key && top.d < (inList ? inList.d : raw) - SWITCH_M;
        if (passed || lost || better) cur = null;
        else {
          const d = inList ? inList.d : raw;
          // Etäisyys saa pienentyä vapaasti; pieni kasvu (heilunta) jätetään näyttämättä.
          if (d < cur.shownD || d - cur.shownD > UP_JITTER_M) cur.shownD = d;
          return { item: cur.item, d: cur.shownD };
        }
      }
      if (!top) return null;
      cur = { item: top.item, minRaw: nearestRaw(top.item, lat, lon), lastSeen: now, shownD: top.d };
      return { item: top.item, d: top.d };
    },
  };
}
