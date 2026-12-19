// JSON-haku. Puhelimessa natiivin HTTP:n kautta (CapacitorHttp): ei CORS-rajoituksia, toimii myös taustalla.
import { Capacitor, CapacitorHttp } from '@capacitor/core';

const native = Capacitor.isNativePlatform();
// Digitraffic pyytää tunnistamaan sovelluksen otsakkeella Digitraffic-User.
const HEADERS = { Accept: 'application/json', 'Digitraffic-User': 'Autokartta/1.0' };

export async function getJson(url, { timeout = 20000, headers = {} } = {}) {
  const hd = { ...HEADERS, ...headers };
  if (native) {
    const r = await CapacitorHttp.get({ url, headers: hd, connectTimeout: timeout, readTimeout: timeout, responseType: 'json' });
    if (r.status < 200 || r.status >= 300) throw new Error(`HTTP ${r.status}`);
    return typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
  }
  const r = await fetch(url, { headers: hd, signal: AbortSignal.timeout(timeout) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

// Tekstihaku (XML, esim. Ilmatieteen laitoksen varoitukset).
export async function getText(url, { timeout = 20000 } = {}) {
  if (native) {
    const r = await CapacitorHttp.get({ url, headers: { Accept: 'application/atom+xml, application/xml, text/xml' }, connectTimeout: timeout, readTimeout: timeout, responseType: 'text' });
    if (r.status < 200 || r.status >= 300) throw new Error(`HTTP ${r.status}`);
    return typeof r.data === 'string' ? r.data : String(r.data ?? '');
  }
  const r = await fetch(url, { signal: AbortSignal.timeout(timeout) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}

// JSON POST (reitit, openrouteservice). Avain otsakkeessa, ei osoitteessa.
export async function postJson(url, body, { timeout = 20000, headers = {} } = {}) {
  const h = { ...HEADERS, 'Content-Type': 'application/json', ...headers };
  if (native) {
    const r = await CapacitorHttp.post({ url, headers: h, data: body, connectTimeout: timeout, readTimeout: timeout, responseType: 'json' });
    if (r.status < 200 || r.status >= 300) throw new Error(`HTTP ${r.status}${errText(r.data)}`);
    return typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
  }
  const r = await fetch(url, { method: 'POST', headers: h, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
  if (!r.ok) throw new Error(`HTTP ${r.status}${errText(await r.text().catch(() => ''))}`);
  return r.json();
}

// Palvelun virheviesti mukaan (esim. openrouteservice {error: {code, message}}), jotta vian syy näkyy lokissa ja ruudulla.
function errText(d) {
  try {
    const o = typeof d === 'string' ? JSON.parse(d) : d;
    const e = o?.error ?? o?.message;
    const m = typeof e === 'string' ? e : [e?.code, e?.message].filter(Boolean).join(' ');
    return m ? `: ${String(m).slice(0, 160)}` : '';
  } catch {
    return typeof d === 'string' && d ? `: ${d.slice(0, 160)}` : '';
  }
}
