// Admin → Moderation: the server's rewinds (3D recordings of the moment someone was flagged for cheating), reviewed by
// its mods and admins. The page is public/js/dashboard/moderation.js, the player public/js/dashboard/rewind.js.
//
// Who may: an account with the "moderation" permission (Admin → Roles: owners, admins and mods have it), or one
// connected to a player who is staff by name (src/moderation/staff.js). Settings and deleting are for those with the
// admin page, and staff who are admins by name (canRun).
//
//   GET  /api/moderation                       { plan, settings, mod, rows: [every rewind, in short], … }
//   GET  /api/moderation/rewind/<id>           one rewind: its flags, what was known at the time, the player, the chat then
//   POST /api/moderation/rewind/<id>           any of { verdict: 'cheating' | 'clean' | 'unsure' | null, note, saved } or { delete: true }
//   POST /api/moderation/settings              { on, before, after, coords_hidden, flag_who, tell, off, patterns } (plan.js)
//   POST /api/moderation/record                { player, minutes } or { stop: <player> }: partners only
//   GET  /api/moderation/part/<id>/<n>         a piece of the recording     (these two are answered in the Worker,
//   GET  /api/moderation/assets/<name>         what it's drawn with          src/index.js HERE, from the RewindStore)
//
// Coordinates: a recording's own are measured from a point near where it was made. Where that point is in the world is
// only ever sent when the server doesn't hide coordinates (settings.coords_hidden, on unless switched off), so while
// they're hidden there is nothing on the page to find them in.
import { json } from '../core/util.js';
import { MOD } from '../mod/modinfo.gen.js';
import { compareVersions } from '../mod/modupdate.js';
import { linkStatus, recordPlayer, tellModeration } from '../live/link.js';
import { GROUPS_MOD, groupOf, groupsAround, groupsNow, permissionsOf, tagger } from './groups.js';
import { changeSettings, planOf, settingsOf } from './plan.js';
import { dropRewinds, makeRoom } from './ingest.js';
import { bodyOf, playerName } from './staff.js';
import { isSuper } from '../accounts/roles.js';
import { ASSET_NAME, REWIND_ID, rewindStore } from './store.js';

export const MODERATION_MOD = '2.26.0'; // the first mod that records
const VERDICTS = ['cheating', 'clean', 'unsure'];
const MAX_NOTE = 1000;
const CHAT_AROUND_MS = 30_000;

// Who recorded or flagged someone, when that's a player's name. Staff without one are 'a mod' or 'an admin' to the server
// (record, below), which the page says in its own language: null here.
const named = (by) => (by && !by.includes(' ') ? by : null);

export const canModerate = (perms) => !!(perms?.super || perms?.moderation || perms?.staff);
export const canRun = (perms) => !!(perms?.super || perms?.admin || perms?.staff === 'admin');

async function state(env, who) {
  const plan = planOf(env);
  const [rows, link, sources, now, tag, checks] = await Promise.all([
    env.DB.prepare(
      `SELECT id, at_ms AS at, uuid, name, kind, source, source_name, check_name, reason, by_name, backend, status, start_ms, end_ms, flags, vl, verdict, verdict_by IS NOT NULL AS reviewed, saved,
              note IS NOT NULL AS noted, json_extract(ctx, '$.groups') AS groups FROM rewinds ORDER BY at_ms DESC LIMIT ${plan.cap + 50}`
    ).all().then((r) => r.results),
    linkStatus(env),
    env.DB.prepare('SELECT source AS id, MAX(source_name) AS name, SUM(n) AS n FROM flags GROUP BY source ORDER BY n DESC LIMIT 40').all().then((r) => r.results),
    groupsNow(env), tagger(env),
    // everything each was flagged for: another flag while one is being recorded can be for something else
    env.DB.prepare('SELECT DISTINCT rewind, check_name FROM flags WHERE check_name IS NOT NULL ORDER BY rewind').raw(),
  ]);
  const flaggedFor = new Map();
  for (const [id, check] of checks) (flaggedFor.get(id) || flaggedFor.set(id, []).get(id)).push(check);
  const version = link?.version ?? link?.last_version ?? null;
  return json({
    plan: { partner: plan.partner, max: plan.max, split: plan.split, record_max: plan.record_max, keep_days: plan.keep_days, cap: plan.cap },
    settings: settingsOf(env),
    can: { run: canRun(who.perms) },
    mod: {
      linked: !!link?.linked, version, needs: MODERATION_MOD, latest: MOD.version,
      supported: version ? (compareVersions(version, MODERATION_MOD) ?? -1) >= 0 : null,
      // the anticheats it found on the server: [{ id, name }], or null until it has said
      anticheats: link?.moderation?.anticheats ?? null, recording: link?.moderation?.recording ?? [],
    },
    sources,
    rows: rows.map((r) => ({
      id: r.id, at: r.at, uuid: r.uuid, name: r.name, kind: r.kind, source: r.source, source_name: r.source_name, check: r.check_name, checks: flaggedFor.get(r.id) ?? (r.check_name ? [r.check_name] : []), reason: r.reason, by: named(r.by_name),
      ...(r.backend && { backend: r.backend }), status: r.status, secs: r.end_ms ? Math.round((r.end_ms - r.start_ms) / 1000) : null, flags: r.flags, vl: r.vl,
      verdict: r.verdict, saved: !!r.saved, noted: !!r.noted,
      // their LuckPerms groups then, or for a rewind from before those were kept, the one they're in now
      groups: (r.groups ? JSON.parse(r.groups) : [now.get(r.uuid)].filter(Boolean)).map(tag),
    })),
  });
}

async function one(env, who, id) {
  const r = await env.DB.prepare('SELECT * FROM rewinds WHERE id = ?').bind(id).first();
  if (!r) return json({ error: 'That rewind is gone: it was deleted, or its time was up.' }, 404);
  const s = settingsOf(env), plan = planOf(env);
  const from = (r.start_ms ?? r.at_ms) - CHAT_AROUND_MS, to = (r.end_ms ?? r.at_ms) + CHAT_AROUND_MS;
  const [flags, seen, played, earlier, chat] = await env.DB.batch([
    env.DB.prepare('SELECT at_ms AS at, source, source_name, check_name AS "check", detail, vl, by_name AS "by", n FROM flags WHERE rewind = ? ORDER BY at_ms, id').bind(id),
    env.DB.prepare('SELECT first_seen FROM players WHERE uuid = ?').bind(r.uuid),
    env.DB.prepare('SELECT SUM(end_ts - start_ts + 60) AS secs, COUNT(*) AS n FROM sessions WHERE uuid = ?').bind(r.uuid),
    env.DB.prepare('SELECT id, at_ms AS at, source_name, check_name AS "check", kind, flags, verdict FROM rewinds WHERE uuid = ? AND id != ? ORDER BY at_ms DESC LIMIT 12').bind(r.uuid, id),
    env.DB.prepare("SELECT ts_ms AS at, name, text FROM chat WHERE ts_ms BETWEEN ? AND ? AND hidden = 0 AND kind IN ('chat', 'say', 'emote') ORDER BY ts_ms LIMIT 60").bind(from, to),
  ]).then((all) => all.map((x) => x.results));
  let ctx = {};
  try { ctx = JSON.parse(r.ctx || '{}'); } catch { /* nothing known */ }
  const now = ctx.groups ? null : await groupOf(env, r.uuid), ids = ctx.groups ?? (now ? [now] : []);
  const tag = await tagger(env);
  const [around, perms] = await Promise.all([groupsAround(env, Math.floor((r.start_ms ?? r.at_ms) / 1000), Math.ceil((r.end_ms ?? r.at_ms) / 1000)), permissionsOf(env, r.backend, ids, tag)]);
  const version = ids.length && !perms ? await linkStatus(env).then((l) => l?.version ?? l?.last_version ?? null) : null;
  return json({
    // LuckPerms: the player's groups (then: as they were when flagged), everyone else's main one, and what the player's may do
    groups: ids.map(tag), groups_then: !!ctx.groups, around: Object.fromEntries(Object.entries(around).map(([uuid, id]) => [uuid, tag(id)])),
    perms, ...(!perms && ids.length && { perms_need: version && compareVersions(version, GROUPS_MOD) >= 0 ? null : GROUPS_MOD }),
    id: r.id, at: r.at_ms, uuid: r.uuid, name: r.name, kind: r.kind, source: r.source, source_name: r.source_name, check: r.check_name, detail: r.detail, reason: r.reason,
    by: named(r.by_name), backend: r.backend || null, status: r.status, why: r.why, start: r.start_ms, end: r.end_ms, parts: r.status === 'ready' ? r.parts : 0, bytes: r.bytes,
    flags: r.flags, vl: r.vl, list: flags, ctx, verdict: r.verdict, verdict_by: r.verdict_by && ((await playerName(env, r.verdict_by)) ?? (r.verdict_by === who.email || (canRun(who.perms) && !isSuper(env, { email: r.verdict_by })) ? r.verdict_by : null)) /* (a site operator's email isn't told) */, verdict_at: r.verdict_at, note: r.note, saved: !!r.saved,
    expires: r.saved ? null : r.at_ms + plan.keep_days * 86_400_000,
    player: { first_seen: seen[0]?.first_seen ?? null, secs: played[0]?.secs ?? 0, sessions: played[0]?.n ?? 0 },
    earlier, chat,
    // which dimension is no secret (the sky says); where in it is
    dimension: r.dimension, coords_hidden: s.coords_hidden,
    ...(!s.coords_hidden && r.x != null && { origin: [r.x, r.y, r.z] }),
    can: { run: canRun(who.perms) },
  });
}

async function change(request, env, url, who, id) {
  const { bad, b } = await bodyOf(request, url);
  if (bad) return bad;
  const r = await env.DB.prepare('SELECT id, name, saved FROM rewinds WHERE id = ?').bind(id).first();
  if (!r) return json({ error: 'That rewind is gone: it was deleted, or its time was up.' }, 404);
  if (b.delete === true) {
    if (!canRun(who.perms)) return json({ error: 'Only admins can delete a rewind.' }, 403);
    await dropRewinds(env, [id]);
    console.log(`moderation: ${who.email} deleted a rewind of ${r.name} on ${env.TENANT?.slug ?? 'this server'}`);
    return json({ ok: true, deleted: true });
  }
  const set = [], args = [];
  if (b.verdict !== undefined) {
    if (b.verdict !== null && !VERDICTS.includes(b.verdict)) return json({ error: 'Cheating, clean or unsure.' }, 400);
    set.push('verdict = ?', 'verdict_by = ?', 'verdict_at = ?');
    args.push(b.verdict, b.verdict ? who.email : null, b.verdict ? Date.now() : null);
  }
  if (b.note !== undefined) {
    const note = typeof b.note === 'string' ? b.note.trim() : '';
    if (note.length > MAX_NOTE) return json({ error: `A note is at most ${MAX_NOTE} characters.` }, 400);
    set.push('note = ?');
    args.push(note || null);
  }
  if (b.saved !== undefined) {
    if (typeof b.saved !== 'boolean') return json({ error: 'expected saved: true or false' }, 400);
    const cap = planOf(env).saved_cap;
    if (b.saved && !r.saved && (await env.DB.prepare('SELECT COUNT(*) AS n FROM rewinds WHERE saved = 1').first()).n >= cap) {
      return json({ error: `${cap} rewinds are saved already, the most this server can. Let one go first.` }, 409);
    }
    set.push('saved = ?');
    args.push(b.saved ? 1 : 0);
  }
  if (!set.length) return json({ error: 'nothing to change' }, 400);
  await env.DB.prepare(`UPDATE rewinds SET ${set.join(', ')} WHERE id = ?`).bind(...args, id).run();
  return one(env, who, id);
}

// t: the server's Tenant object, for what's kept in its settings (null when asked from anywhere else).
export async function handleModeration(request, env, url, who, t = null) {
  if (!canModerate(who.perms)) return json({ error: 'forbidden' }, 403);
  const path = url.pathname.slice('/api/moderation'.length);
  const get = request.method === 'GET', post = request.method === 'POST';
  if (!get && !post) return json({ error: 'method not allowed' }, 405);

  if (path === '' && get) return state(env, who);
  const m = /^\/rewind\/([0-9a-f]{16})$/.exec(path);
  if (m) return get ? one(env, who, m[1]) : change(request, env, url, who, m[1]);

  const piece = /^\/part\/([0-9a-f]{16})\/(\d{1,3})$/.exec(path);
  const asset = /^\/assets\/([^/]+)$/.exec(path);
  if (get && (piece || asset) && env.REWINDS) return bytes(env, piece, asset?.[1]);

  if (path === '/settings' && post) {
    if (!canRun(who.perms)) return json({ error: 'Only admins can change these.' }, 403);
    const { bad, b } = await bodyOf(request, url);
    if (bad) return bad;
    const next = changeSettings(env, b);
    if (next.error) return json({ error: next.error }, 400);
    if (!t) return json({ error: 'not here' }, 503);
    const now = t.setModeration(next.settings);
    const told = await tellModeration(now);
    console.log(`moderation: ${who.email} changed the settings on ${env.TENANT?.slug ?? 'this server'}${told ? '' : ' (the mod isn’t connected)'}`);
    return json({ ok: true, settings: settingsOf(now), told });
  }

  if (path === '/record' && post) {
    const { bad, b } = await bodyOf(request, url);
    if (bad) return bad;
    const max = planOf(env).record_max;
    if (!max) return json({ error: 'Recording a player is for partner servers.', reason: 'plan' }, 403);
    const player = typeof (b.stop ?? b.player) === 'string' ? (b.stop ?? b.player).trim() : '';
    if (!/^[A-Za-z0-9_.]{1,20}$/.test(player)) return json({ error: 'That isn’t a Minecraft name.' }, 400);
    if (b.stop === undefined && (!Number.isInteger(b.minutes) || b.minutes < 1 || b.minutes > max)) return json({ error: `Record for 1 to ${max} minutes.` }, 400);
    const r = await recordPlayer(env, { player, minutes: b.stop === undefined ? b.minutes : 0, who: (await playerName(env, who.email)) ?? (canRun(who.perms) ? 'an admin' : 'a mod') });
    return json(r.body, r.status);
  }
  return json({ error: 'not found' }, 404);
}

// Pieces of a recording and what it's drawn with never change under their names, so a browser asks for each once.
async function bytes(env, piece, name) {
  const store = rewindStore(env);
  let data = null, type = 'application/octet-stream';
  if (piece) {
    if (!REWIND_ID.test(piece[1])) return json({ error: 'not found' }, 404);
    data = await store.part(piece[1], Number(piece[2]));
  } else if (ASSET_NAME.test(name)) {
    data = await store.asset(name);
    type = name.endsWith('.png') ? 'image/png' : 'application/json';
  }
  if (!data) return json({ error: 'not found' }, 404);
  return new Response(data, { headers: { 'Content-Type': type, 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' } });
}

export { makeRoom };
