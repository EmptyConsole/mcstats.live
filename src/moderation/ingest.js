// What the mod sends for Moderation (mod 2.26.0, dev.mcserverstats.rewind):
//
//   POST /api/ingest/moderation { events: [ … ] }        in the server's Tenant (src/core/api.js)
//     { t: 'start', id, at, kind, player: { uuid, name }, by?: { uuid, name }, source, source_name, check, detail, vl,
//       reason, dimension, origin: [x, y, z], ctx: { … } }        someone was flagged, or staff record them; a recording began
//     { t: 'flag', id, at, source, source_name, check, detail, vl, by?, n }   another flag while it runs (n: how many like it)
//     { t: 'end', id, start, end, ok, why? }                      it's all been sent (ok), or why there's no recording
//     { t: 'groups', groups: [ … ] }                             what each LuckPerms group may do (groups.js; mod 2.28.0)
//     -> { ok: true, refused: [ids] }                             refused: this side won't keep these; stop sending them
//   POST /api/ingest/rewind/part?id=&n=      a piece of the recording, bytes      (the next three: in the Worker, straight to
//   POST /api/ingest/rewind/needs { id, names }   which assets it's drawn with -> { missing: [names] }    the RewindStore)
//   POST /api/ingest/rewind/asset?name=      one of those, bytes
//
// kind: 'anticheat', 'player' (/mcstats flag), 'staff' (the same, by a mod or admin) or 'record' (/mcstats record, or
// the button on the Moderation page). Times are unix ms. start and end are where the recording begins and ends.
import { json, UUID_RE } from '../core/util.js';
import { planOf, settingsOf, SOURCE_RE } from './plan.js';
import { cleanGroups, groupOf, keepGroupPerms } from './groups.js';
import { ASSET_NAME, MAX_ASSET, MAX_ASSETS, MAX_PART, MAX_PARTS, REWIND_ID, rewindStore } from './store.js';

export const KINDS = ['anticheat', 'player', 'staff', 'record'];
const NAME_RE = /^[A-Za-z0-9_.]{1,20}$/;
const MAX_EVENTS = 200;
const MAX_FLAGS = 400; // rows kept for one rewind; past it they're only counted
const DAY_MS = 86_400_000;
const text = (v, max) => (typeof v === 'string' ? v.replace(/§./g, '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) || null : null);
const number = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
const CTX_NUM = ['ping', 'health', 'max_health', 'food', 'mspt', 'online', 'client_view'];
const CTX_TEXT = ['mode', 'held', 'brand'];

function cleanCtx(c) {
  const out = {};
  for (const k of CTX_NUM) if (number(c?.[k]) != null) out[k] = number(c[k]);
  for (const k of CTX_TEXT) if (text(c?.[k], 80)) out[k] = text(c[k], 80);
  return out;
}

export async function ingestModeration(request, env) {
  let b;
  try {
    const raw = await request.text();
    if (raw.length > 256 * 1024) return json({ error: 'too large' }, 413);
    b = JSON.parse(raw);
  } catch {
    return json({ error: 'bad json' }, 400);
  }
  const events = Array.isArray(b?.events) ? b.events.slice(0, MAX_EVENTS) : null;
  if (!events) return json({ error: 'expected { events }' }, 400);
  const refused = new Set();
  const on = settingsOf(env).on;
  for (const e of events) {
    if (e?.t === 'groups') { await keepGroupPerms(env, e); continue; }
    const id = typeof e?.id === 'string' && REWIND_ID.test(e.id) ? e.id : null;
    if (!id) continue;
    if (e.t === 'start') { if (!on || !(await start(env, id, e))) refused.add(id); }
    else if (e.t === 'flag') await flag(env, id, e);
    else if (e.t === 'end') await end(env, id, e);
  }
  await makeRoom(env);
  return json({ ok: true, refused: [...refused] });
}

const when = (v) => { const now = Date.now(); return Number.isFinite(v) && Math.abs(v - now) < DAY_MS ? Math.round(v) : now; };

async function start(env, id, e) {
  const uuid = typeof e.player?.uuid === 'string' && UUID_RE.test(e.player.uuid) ? e.player.uuid.toLowerCase() : null;
  const name = typeof e.player?.name === 'string' && NAME_RE.test(e.player.name) ? e.player.name : null;
  if (!uuid || !name || !KINDS.includes(e.kind)) return false;
  if (e.kind === 'record' && !planOf(env).record_max) return false;
  // past its limit for the week (src/usage/), nothing new is recorded; one that's begun already goes on
  const meter = env.TENANT_SELF?.meter;
  if (meter?.over('rewinds') && !(await env.DB.prepare('SELECT 1 AS x FROM rewinds WHERE id = ?').bind(id).first())) return false;
  const source = typeof e.source === 'string' && SOURCE_RE.test(e.source) ? e.source : e.kind;
  const at = when(e.at);
  const by = { uuid: typeof e.by?.uuid === 'string' && UUID_RE.test(e.by.uuid) ? e.by.uuid.toLowerCase() : null, name: text(e.by?.name, 60) };
  const place = Array.isArray(e.origin) && e.origin.length === 3 && e.origin.every(Number.isFinite) ? e.origin : [null, null, null];
  // their LuckPerms groups as they are at this moment: an older mod doesn't say them here, only the main one with who's online
  const ctx = cleanCtx(e.ctx), groups = cleanGroups(e.ctx?.groups);
  if (!groups.length) groups.push(...[await groupOf(env, uuid)].filter(Boolean));
  if (groups.length) ctx.groups = groups;
  const row = await env.DB.prepare(
    `INSERT INTO rewinds (id, at_ms, uuid, name, kind, source, source_name, check_name, detail, reason, by_uuid, by_name, backend, dimension, x, y, z, ctx, status, flags, vl, touched_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, 'recording', 0, ?19, ?20) ON CONFLICT(id) DO NOTHING RETURNING id`
  ).bind(id, at, uuid, name, e.kind, source, text(e.source_name, 40), text(e.check, 80), text(e.detail, 300), text(e.reason, 200), by.uuid, by.name, env.BACKEND || '',
    text(e.dimension, 120), ...place, JSON.stringify(ctx), number(e.vl), Date.now()).first();
  if (row) meter?.add('rewinds');
  // (sent again after an answer that got lost: it's here already, and its first flag with it)
  if (row && e.kind !== 'record') await flag(env, id, { ...e, at });
  return true;
}

async function flag(env, id, e) {
  const source = typeof e.source === 'string' && SOURCE_RE.test(e.source) ? e.source : null;
  if (!source) return;
  const n = Number.isInteger(e.n) && e.n > 0 ? Math.min(e.n, 10_000) : 1;
  const vl = number(e.vl);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO flags (rewind, at_ms, source, source_name, check_name, detail, vl, by_name, n)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9 WHERE EXISTS (SELECT 1 FROM rewinds WHERE id = ?1) AND (SELECT COUNT(*) FROM flags WHERE rewind = ?1) < ${MAX_FLAGS}`
    ).bind(id, when(e.at), source, text(e.source_name, 40), text(e.check, 80), text(e.detail ?? e.reason, 300), vl, text(e.by?.name, 60), n),
    env.DB.prepare('UPDATE rewinds SET flags = flags + ?2, vl = CASE WHEN ?3 IS NULL THEN vl WHEN vl IS NULL OR ?3 > vl THEN ?3 ELSE vl END, touched_at = ?4 WHERE id = ?1').bind(id, n, vl, Date.now()),
  ]);
}

async function end(env, id, e) {
  const row = await env.DB.prepare('SELECT parts, at_ms FROM rewinds WHERE id = ?').bind(id).first();
  if (!row) return;
  const ok = e.ok === true && row.parts > 0 && Number.isFinite(e.start) && Number.isFinite(e.end) && e.end > e.start && e.end - e.start < 20 * 60_000;
  await env.DB.prepare('UPDATE rewinds SET status = ?2, why = ?3, start_ms = ?4, end_ms = ?5, touched_at = ?6 WHERE id = ?1')
    .bind(id, ok ? 'ready' : 'none', ok ? null : text(e.why, 200) || 'The recording didn’t arrive.', ok ? Math.round(e.start) : null, ok ? Math.round(e.end) : null, Date.now()).run();
}

// Rewinds past their time, those past the most a server keeps (the oldest first), and recordings that stopped coming.
// Saved ones stay. Run after every upload and once an hour (src/core/tenant.js alarm).
const STUCK_MS = 30 * 60_000;
export async function makeRoom(env, now = Date.now()) {
  const plan = planOf(env);
  await env.DB.prepare(`UPDATE rewinds SET status = 'none', why = 'The server stopped before the recording was sent.', touched_at = ?1 WHERE status = 'recording' AND touched_at < ?2`)
    .bind(now, now - STUCK_MS).run();
  const { results } = await env.DB.prepare(
    `SELECT id FROM rewinds WHERE saved = 0 AND at_ms < ?1
     UNION SELECT id FROM (SELECT id FROM rewinds WHERE saved = 0 ORDER BY at_ms DESC LIMIT -1 OFFSET MAX(0, ?2 - (SELECT COUNT(*) FROM rewinds WHERE saved = 1)))`
  ).bind(now - plan.keep_days * DAY_MS, plan.cap).all();
  if (results.length) await dropRewinds(env, results.map((r) => r.id));
  return results.length;
}

export async function dropRewinds(env, ids) {
  for (let i = 0; i < ids.length; i += 50) {
    const part = ids.slice(i, i + 50), marks = part.map(() => '?').join(', ');
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM flags WHERE rewind IN (${marks})`).bind(...part),
      env.DB.prepare(`DELETE FROM rewinds WHERE id IN (${marks})`).bind(...part),
    ]);
  }
  if (env.REWINDS) await rewindStore(env).drop(ids);
}

/* ---------- bytes: in the Worker, so none of them pass through the server's own object ---------- */

// Up to `max` bytes of a body, or null when there's more (however long it said it was).
async function bytesOf(request, max) {
  if (Number(request.headers.get('Content-Length')) > max) return null;
  const buf = await request.arrayBuffer();
  return buf.byteLength > max ? null : new Uint8Array(buf);
}

export async function ingestRewind(request, env, url) {
  if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  if (!env.REWINDS) return json({ error: 'not set up' }, 503);
  const what = url.pathname.slice('/api/ingest/rewind/'.length);
  const store = rewindStore(env);

  if (what === 'part') {
    const id = url.searchParams.get('id') || '', n = Number(url.searchParams.get('n'));
    if (!REWIND_ID.test(id) || !Number.isInteger(n) || n < 0 || n >= MAX_PARTS) return json({ error: 'bad part' }, 400);
    const bytes = await bytesOf(request, MAX_PART);
    if (!bytes?.length) return json({ error: bytes ? 'empty' : 'too large' }, bytes ? 400 : 413);
    // counted first, so a recording can't outgrow what its plan gives it. The same part again (its answer was lost) isn't
    // counted twice: parts come in order, so one below the count is a repeat.
    const row = await env.DB.prepare(
      `UPDATE rewinds SET bytes = bytes + CASE WHEN ?2 >= parts THEN ?3 ELSE 0 END, parts = MAX(parts, ?2 + 1), touched_at = ?4
       WHERE id = ?1 AND status = 'recording' AND ?2 <= parts AND bytes + CASE WHEN ?2 >= parts THEN ?3 ELSE 0 END <= ?5 RETURNING parts`
    ).bind(id, n, bytes.length, Date.now(), planOf(env).bytes).first();
    if (!row) return json({ error: 'not wanted', refused: true }, 409);
    await store.putPart(id, n, bytes);
    return json({ ok: true });
  }

  if (what === 'needs') {
    const bytes = await bytesOf(request, 128 * 1024);
    let b;
    try { b = JSON.parse(new TextDecoder().decode(bytes)); } catch { return json({ error: 'bad json' }, 400); }
    const names = Array.isArray(b?.names) ? [...new Set(b.names)].filter((x) => typeof x === 'string' && ASSET_NAME.test(x)).slice(0, MAX_ASSETS) : null;
    if (!names || typeof b.id !== 'string' || !REWIND_ID.test(b.id)) return json({ error: 'expected { id, names }' }, 400);
    if (!(await env.DB.prepare('SELECT 1 AS x FROM rewinds WHERE id = ?').bind(b.id).first())) return json({ error: 'not wanted', refused: true }, 409);
    return json({ ok: true, missing: await store.needs(b.id, names) });
  }

  if (what === 'asset') {
    const name = url.searchParams.get('name') || '';
    if (!ASSET_NAME.test(name)) return json({ error: 'bad name' }, 400);
    const bytes = await bytesOf(request, MAX_ASSET);
    if (!bytes) return json({ error: 'too large' }, 413);
    // named by their hash, so what's kept under a name is always the same bytes
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((x) => x.toString(16).padStart(2, '0')).join('');
    if (!name.startsWith(hash)) return json({ error: 'the bytes aren’t what the name says' }, 400);
    return (await store.putAsset(name, bytes)) ? json({ ok: true }) : json({ error: 'not wanted' }, 409);
  }
  return json({ error: 'not found' }, 404);
}
