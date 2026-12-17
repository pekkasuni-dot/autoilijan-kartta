// Kiinteä data: kamerat ja levähdysalueet. Järjestys: laitteelle tallennettu tuorein kopio -> sovelluksen mukana
// tuleva (public/kohteet.geojson, haettu käännöksessä). Kerran viikossa haetaan uusi suni-datasta (sopimus
// suni.autokartta.kohteet/1), kun osoite on asetettu (VITE_PLACES_URL).
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Capacitor } from '@capacitor/core';
import { getJson } from './http.js';
import { parsePlaces, isValidPlaces, MAX_AGE_MS } from './places-pure.js';
import { log } from './log.js';

export const PLACES_URL = import.meta.env.VITE_PLACES_URL || 'https://autokartta-data.suniapps.com/v1/kohteet.geojson';
const FILE = 'kohteet.geojson';
const native = Capacitor.isNativePlatform();

async function readCached() {
  if (!native) return null;
  try {
    const r = await Filesystem.readFile({ path: FILE, directory: Directory.Data, encoding: Encoding.UTF8 });
    const fc = JSON.parse(r.data);
    return isValidPlaces(fc) ? fc : null;
  } catch {
    return null;
  }
}

async function readBundled() {
  try {
    const fc = await (await fetch('./kohteet.geojson')).json();
    return fc?.features ? fc : null;
  } catch {
    return null;
  }
}

/** Palauttaa { cameras, places, generated, from }. */
export async function loadPlaces() {
  const cached = await readCached();
  const bundled = await readBundled();
  const newer = [cached, bundled].filter(Boolean).sort((a, b) => String(b.generated).localeCompare(String(a.generated)))[0];
  if (!newer) return { cameras: [], places: [], generated: null, from: 'ei dataa' };
  return { ...parsePlaces(newer), from: newer === cached ? 'päivitetty' : 'sovelluksen mukana' };
}

/** Hakee uuden datan, jos nykyinen on yli viikon vanha. Palauttaa uuden datan tai null. */
export async function refreshPlaces(current) {
  const age = current?.generated ? Date.now() - Date.parse(current.generated) : Infinity;
  if (age < MAX_AGE_MS || !PLACES_URL) return null;
  try {
    const fc = await getJson(PLACES_URL, { timeout: 30000 });
    if (!isValidPlaces(fc)) throw new Error('ei kelpaa sopimukseen');
    if (current?.generated && String(fc.generated) <= String(current.generated)) return null;
    if (native) await Filesystem.writeFile({ path: FILE, data: JSON.stringify(fc), directory: Directory.Data, encoding: Encoding.UTF8 });
    log('places-updated', { n: fc.features.length, generated: fc.generated });
    return { ...parsePlaces(fc), from: 'päivitetty' };
  } catch (e) {
    log('places-err', { msg: String(e?.message || e) });
    return null;
  }
}
