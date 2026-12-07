// Ajon loki laitteelle: Documents/koe/js-<ajo>.jsonl (natiivi kirjoittaa samaan kansioon native-<ajo>.jsonl).
// Jokainen rivi kirjoitetaan heti, jotta selainosan katkeaminen ei hävitä puskuroituja rivejä.
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';

export const DIR = 'koe';
const native = Capacitor.isNativePlatform();
let file = null;
let chain = Promise.resolve();
const tail = [];
const listeners = new Set();

export const onLine = (fn) => listeners.add(fn);
export const recent = () => tail.slice();

export async function openLog(driveId) {
  file = `${DIR}/js-${driveId}.jsonl`;
  if (native) {
    await Filesystem.mkdir({ path: DIR, directory: Directory.Documents, recursive: true }).catch(() => {});
  }
}

export function log(type, data = {}) {
  const row = { t: Date.now(), type, ...data };
  tail.push(row);
  if (tail.length > 200) tail.shift();
  for (const fn of listeners) fn(row);
  if (!file) return;
  const line = JSON.stringify(row) + '\n';
  if (!native) return console.log(line.trim());
  const f = file;
  chain = chain
    .then(() => Filesystem.appendFile({ path: f, data: line, directory: Directory.Documents, encoding: Encoding.UTF8 }))
    .catch(async () => {
      await Filesystem.writeFile({ path: f, data: line, directory: Directory.Documents, encoding: Encoding.UTF8, recursive: true }).catch(() => {});
    });
}

export async function readRows(path) {
  try {
    const r = await Filesystem.readFile({ path, directory: Directory.Documents, encoding: Encoding.UTF8 });
    return String(r.data)
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

export async function uriOf(path) {
  return (await Filesystem.getUri({ path, directory: Directory.Documents })).uri;
}
