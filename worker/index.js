// Kuljettajien ääniviestien palvelin (Cloudflare Worker + D1, ilmaistaso, ei kiinteitä maksuja).
//
// POST /v1/messages          { lat, lon, heading?, road?, transcript, durationMs, audio (base64 m4a), device }
//                            -> 201 { id, expiresAt } | 422 { error: 'no-speech'|'swear'|'too-long'|'too-big' } | 429 { error: 'rate' }
// GET  /v1/messages?bbox=minLon,minLat,maxLon,maxLat
//                            -> { messages: [{ id, lat, lon, heading, road, transcript, durationMs, createdAt, expiresAt }] }
// GET  /v1/messages/:id      -> { id, ..., audio (base64), mime }
// POST /v1/messages/:id/confirm { device } -> { expiresAt, confirms }  (ohi ajava: "yhä ajankohtainen")
// GET  /v1/health            -> { ok: true }
//
// Viesti on voimassa 30 min. Vanhentuneet poistetaan jokaisen lähetyksen yhteydessä.
// Tarkistus (puhe, kirosanat) on sama kuin sovelluksessa: src/voicemsg-pure.js.
import { moderate, confirmedExpiry, TTL_MS, MAX_AUDIO_BYTES, RATE_PER_HOUR } from '../src/voicemsg-pure.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Digitraffic-User',
};
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...CORS } });

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS msg (
    id TEXT PRIMARY KEY, lat REAL NOT NULL, lon REAL NOT NULL, heading REAL, road TEXT,
    transcript TEXT NOT NULL, duration_ms INTEGER, mime TEXT, audio BLOB NOT NULL,
    device TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, confirms INTEGER NOT NULL DEFAULT 0)`,
  'CREATE TABLE IF NOT EXISTS confirm (id TEXT NOT NULL, device TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (id, device))',
  'CREATE INDEX IF NOT EXISTS msg_exp ON msg (expires_at)',
  'CREATE INDEX IF NOT EXISTS msg_dev ON msg (device, created_at)',
];
let ready = false;
async function ensureSchema(db) {
  if (ready) return;
  await db.batch(SCHEMA.map((s) => db.prepare(s)));
  ready = true;
}

const num = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null);

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToB64(buf) {
  const u = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

export async function postMessage(db, body, now = Date.now()) {
  const lat = num(body?.lat, 50, 75); // Pohjoismaat ja vähän ympärille
  const lon = num(body?.lon, -30, 45);
  const device = typeof body?.device === 'string' && /^[a-z0-9-]{8,64}$/i.test(body.device) ? body.device : null;
  if (lat == null || lon == null || !device || typeof body.audio !== 'string') return json({ error: 'bad-request' }, 400);
  const transcript = String(body.transcript ?? '').slice(0, 400);
  const durationMs = num(body.durationMs, 0, 60000) ?? 0;
  const why = moderate({ transcript, durationMs });
  if (why) return json({ error: why }, 422);
  let audio;
  try {
    audio = b64ToBytes(body.audio);
  } catch {
    return json({ error: 'bad-request' }, 400);
  }
  if (audio.length > MAX_AUDIO_BYTES || audio.length < 500) return json({ error: 'too-big' }, 422);
  const { n } = await db.prepare('SELECT COUNT(*) AS n FROM msg WHERE device = ? AND created_at > ?').bind(device, now - 3600000).first();
  if (n >= RATE_PER_HOUR) return json({ error: 'rate' }, 429);
  const id = crypto.randomUUID();
  const expiresAt = now + TTL_MS;
  const mime = typeof body.mime === 'string' && /^audio\/[a-z0-9.+-]+$/i.test(body.mime) ? body.mime : 'audio/mp4';
  await db.batch([
    db.prepare('DELETE FROM msg WHERE expires_at < ?').bind(now),
    db.prepare('DELETE FROM confirm WHERE at < ?').bind(now - 6 * 3600000),
    db
      .prepare('INSERT INTO msg (id, lat, lon, heading, road, transcript, duration_ms, mime, audio, device, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, lat, lon, num(body.heading, 0, 360), body.road == null ? null : String(body.road).slice(0, 20), transcript, durationMs, mime, audio, device, now, expiresAt),
  ]);
  return json({ id, expiresAt }, 201);
}

const PUBLIC = 'id, lat, lon, heading, road, transcript, duration_ms AS durationMs, created_at AS createdAt, expires_at AS expiresAt, confirms';

// Vahvistus: kukin puhelin kerran per viesti, ei omaa viestiä.
export async function confirmMessage(db, id, body, now = Date.now()) {
  const device = typeof body?.device === 'string' && /^[a-z0-9-]{8,64}$/i.test(body.device) ? body.device : null;
  if (!device) return json({ error: 'bad-request' }, 400);
  const m = await db.prepare('SELECT created_at AS createdAt, expires_at AS expiresAt, device, confirms FROM msg WHERE id = ? AND expires_at > ?').bind(id, now).first();
  if (!m) return json({ error: 'not-found' }, 404);
  if (m.device === device) return json({ error: 'own' }, 409);
  const ins = await db.prepare('INSERT OR IGNORE INTO confirm (id, device, at) VALUES (?, ?, ?)').bind(id, device, now).run();
  if (!ins.meta.changes) return json({ expiresAt: m.expiresAt, confirms: m.confirms, already: true });
  const expiresAt = confirmedExpiry(m, now);
  await db.prepare('UPDATE msg SET expires_at = ?, confirms = confirms + 1 WHERE id = ?').bind(expiresAt, id).run();
  return json({ expiresAt, confirms: m.confirms + 1 });
}

export async function listMessages(db, bboxStr, now = Date.now()) {
  const b = String(bboxStr ?? '').split(',').map(Number);
  if (b.length !== 4 || b.some((x) => !Number.isFinite(x)) || b[2] - b[0] > 4 || b[3] - b[1] > 2) return json({ error: 'bad-bbox' }, 400);
  const { results } = await db
    .prepare(`SELECT ${PUBLIC} FROM msg WHERE expires_at > ? AND lon BETWEEN ? AND ? AND lat BETWEEN ? AND ? ORDER BY created_at DESC LIMIT 200`)
    .bind(now, b[0], b[2], b[1], b[3])
    .all();
  return json({ messages: results });
}

export async function getMessage(db, id, now = Date.now()) {
  const row = await db.prepare(`SELECT ${PUBLIC}, mime, audio FROM msg WHERE id = ? AND expires_at > ?`).bind(id, now).first();
  if (!row) return json({ error: 'not-found' }, 404);
  return json({ ...row, audio: bytesToB64(row.audio) });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    try {
      if (url.pathname === '/v1/health') return json({ ok: true });
      await ensureSchema(env.DB);
      if (url.pathname === '/v1/messages' && req.method === 'POST') {
        const len = Number(req.headers.get('content-length') || 0);
        if (len > MAX_AUDIO_BYTES * 1.5) return json({ error: 'too-big' }, 413);
        return await postMessage(env.DB, await req.json().catch(() => null));
      }
      if (url.pathname === '/v1/messages' && req.method === 'GET') return await listMessages(env.DB, url.searchParams.get('bbox'));
      const m = url.pathname.match(/^\/v1\/messages\/([0-9a-f-]{36})$/);
      if (m && req.method === 'GET') return await getMessage(env.DB, m[1]);
      const c = url.pathname.match(/^\/v1\/messages\/([0-9a-f-]{36})\/confirm$/);
      if (c && req.method === 'POST') return await confirmMessage(env.DB, c[1], await req.json().catch(() => null));
      return json({ error: 'not-found' }, 404);
    } catch (e) {
      console.error(e);
      return json({ error: 'server' }, 500);
    }
  },
};
