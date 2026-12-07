// JSON-haku. Puhelimessa natiivin HTTP:n kautta (CapacitorHttp): ei CORS-rajoituksia, toimii myös taustalla.
import { Capacitor, CapacitorHttp } from '@capacitor/core';

const native = Capacitor.isNativePlatform();
// Digitraffic pyytää tunnistamaan sovelluksen otsakkeella Digitraffic-User.
const HEADERS = { Accept: 'application/json', 'Digitraffic-User': 'Autokartta/1.0' };

export async function getJson(url, { timeout = 20000 } = {}) {
  if (native) {
    const r = await CapacitorHttp.get({ url, headers: HEADERS, connectTimeout: timeout, readTimeout: timeout, responseType: 'json' });
    if (r.status < 200 || r.status >= 300) throw new Error(`HTTP ${r.status}`);
    return typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
  }
  const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(timeout) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
