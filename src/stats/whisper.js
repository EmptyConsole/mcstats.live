// Whispers (/w, /msg, /tell) to and from people on the dashboard.
//
// Typed on the website: "/w Name message" goes to Name in game through the server mod (src/live/link.js),
// shown to them as "[Web] Sender whispers to you: message". If Name isn't in game but has the
// dashboard open, it goes to their page instead. Typed in game to a player who's only on the website
// (mod 1.8.0 or newer), the mod hands it to the dashboard rather than saying no one was found.
//
// Who has the dashboard open comes from the live connection every open page keeps (src/live/presence.js),
// which also carries whispers to the pages of the two people in one the moment it's sent. Each is kept
// in the whispers table, so a page opened later still shows them; only those two can read it back.
//
// A server's admins can switch each half off (Admin → Chat and deaths → Web chat): sending them from the website, getting them
// there, or all of it. Off altogether, none is passed on or kept, and the ones kept before aren't shown (they come
// back if it's switched on again).
//
// Whispers between two players in game are the game's own, and mcstats never sees them, unless the server's admins switch
// on seeing every whisper (off by default). Then the mod (2.29.0) sends those too, and all of them show in the Chat log of
// everyone with the admin permission. Only the ones from while it's on: each is kept with whether admins may see it, since
// the people in the ones before were told nobody else could.
import { tellPresence } from '../live/presence.js';
import { json, UUID_RE } from '../core/util.js';
import { marks, playerGroup } from './aliases.js';
import { likeArg } from './chat.js';

export const WHISPER_COMMANDS = ['w', 'msg', 'tell']; // the game's own names for it
const COMMAND_RE = /^\/(\S*)/;
const IGN_RE = /^[A-Za-z0-9_.]{1,20}$/;
export const ADMIN_SENDER = '@admin';
const HISTORY = 200;
const HISTORY_ALL = 500; // for admins who see everyone's
const HELD_MS = 24 * 3600_000; // how old one from the mod may be

// The setting (WHISPERS): what's switched off, of 'all', 'send' and 'receive', and 'admins' when admins see every whisper,
// separated by commas; '' for nothing.
const PARTS = ['all', 'send', 'receive', 'admins'];
export function whisperRules(raw) {
  const off = String(raw || '').split(',');
  const on = !off.includes('all');
  return { on, send: !off.includes('send'), receive: !off.includes('receive'), admins: off.includes('admins') };
}
// From { on, send, receive, admins? } (true or false) to what's stored, or null when it isn't one.
export function cleanWhispers(v) {
  if (!v || typeof v !== 'object' || ['on', 'send', 'receive'].some((k) => typeof v[k] !== 'boolean')) return null;
  return PARTS.filter((k) => (k === 'admins' ? v.admins === true : !v[k === 'all' ? 'on' : k])).join(',');
}
export const isWhispers = (v) => v === '' || v.split(',').every((k) => PARTS.includes(k));
// What people may do now: nothing while the Chat log is switched off, since that's where they're read. (Read from the database: the server's web chat connection has no settings in its env.)
export async function mayWhisper(db) {
  const { results } = await db.prepare("SELECT key, value FROM settings WHERE key IN ('WHISPERS', 'CHAT_LOG_OFF')").all();
  const set = Object.fromEntries(results.map((x) => [x.key, x.value]));
  const r = set.CHAT_LOG_OFF === '1' ? {} : whisperRules(set.WHISPERS);
  return { send: !!(r.on && r.send), receive: !!(r.on && r.receive), on: !!r.on, admins: !!(r.on && r.admins) };
}

// A message typed on the website: null when it isn't a command (plain chat), { target, text } for a
// whisper, { to, text } for a message to one backend of a network (/to <backend> <message>; src/stats/backends.js),
// or { error } for anything else starting with "/". backends: the network's backends' ids (none on a single server).
export function parseCommand(text, backends = []) {
  const cmd = text.match(COMMAND_RE);
  if (!cmd) return null;
  if (cmd[1].toLowerCase() === 'to' && backends.length > 1) {
    const m = text.match(/^\/\S+\s+(\S+)\s+(\S[\s\S]*)$/);
    if (!m) return { error: 'To send to one server of the network, type /to <server> <message>.' };
    const to = backends.find((b) => b === m[1].toLowerCase());
    if (to == null) return { error: `There's no server called ${m[1].slice(0, 32)} in this network. They are: ${backends.filter(Boolean).join(', ')}.` };
    return { to, text: m[2].trim() };
  }
  if (!WHISPER_COMMANDS.includes(cmd[1].toLowerCase())) {
    return { error: backends.length > 1 ? 'Only /w, /msg, /tell and /to work from here, as /w <player> <message> or /to <server> <message>.' : `Only /w, /msg and /tell work from here, as /w <player> <message>.` };
  }
  const m = text.match(/^\/\S+\s+(\S+)\s+(\S[\s\S]*)$/);
  if (!m) return { error: `To whisper, type /${cmd[1].toLowerCase()} <player> <message>.` };
  if (!IGN_RE.test(m[1])) return { error: `There's no player called ${m[1].slice(0, 32)}.` };
  return { target: m[1], text: m[2].trim() };
}

// Keeps a whisper and sends it to the open pages of the two people in it, and tells admins' pages there's one if they see
// them all. w: { sender, target, text, via, ts? }. via: 'web', 'game' (to someone on the website) or 'players' (between two
// players in game: only for admins, as the game shows it to the two of them).
export async function deliverWhisper(env, w) {
  const ts = w.ts ?? Date.now();
  const admins = (await mayWhisper(env.DB)).admins ? 1 : 0;
  const res = await env.DB.prepare('INSERT INTO whispers (ts_ms, sender, target, text, via, admins) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(ts, w.sender, w.target, w.text, w.via, admins).run();
  const row = { id: res.meta.last_row_id, ts, sender: w.sender, target: w.target, text: w.text, via: w.via, admins };
  await tellPresence(env, '/whisper', { whisper: row });
  return row;
}

// A whisper between two players in game, from the mod while admins see them all: { from, to, ts }, and its text, already
// cleaned (src/live/link.js). False when it isn't kept (switched off meanwhile, or not a whisper).
export async function keepPlayersWhisper(env, m, text) {
  const name = (v) => (typeof v === 'string' && IGN_RE.test(v) ? v : null);
  const sender = name(m.from), target = name(m.to);
  if (!sender || !target || !text || !(await mayWhisper(env.DB)).admins) return false;
  const now = Date.now(); // (the mod says when, for the ones it held on to while it wasn't connected)
  const ts = Number.isFinite(m.ts) && m.ts <= now && m.ts > now - HELD_MS ? Math.round(m.ts) : now;
  await deliverWhisper(env, { sender, target, text, via: 'players', ts });
  return true;
}

// GET /api/chat/whispers?since_id=&from=&to= — the signed-in person's whispers (sent and received) in the season's span,
// oldest first, the latest HISTORY of them. me is the sender name they'd use. all: they're an admin of the server, who
// gets everyone's when that's switched on; from and to (ms) are then the stretch of the log their page is showing.
export async function readWhispers(env, url, me, season, all = false) {
  const may = await mayWhisper(env.DB);
  const every = all && may.admins;
  if (!(me || every) || !may.on) return json({ whispers: [] });
  const num = (k) => Math.max(0, Number(url.searchParams.get(k)) || 0);
  const lo = Math.max(season.lo * 1000, num('from')), hi = Math.min(season.hi * 1000, num('to') || Infinity);
  const { results } = await env.DB.prepare(
    `SELECT id, ts_ms AS ts, sender, target, text, via, admins FROM whispers
     WHERE (((sender = ?1 OR target = ?1) AND via != 'players')${every ? ' OR admins = 1' : ''}) AND id > ?2 AND ts_ms >= ?3 AND ts_ms < ?4 ORDER BY ts_ms DESC, id DESC LIMIT ?5`
  ).bind(me ?? '', num('since_id'), lo, hi, every ? HISTORY_ALL : HISTORY).all();
  return json({ whispers: results.reverse(), more: results.length === (every ? HISTORY_ALL : HISTORY) });
}

// GET /api/chat/search?kind=whisper — the Chat log's search, among the whispers this person can read (the same ones as
// readWhispers), newest first. q, in, from (who sent it), before and limit are as in src/stats/chat.js searchChat.
export async function searchWhispers(env, url, me, season, all = false) {
  const may = await mayWhisper(env.DB);
  const every = all && may.admins;
  if (!(me || every) || !may.on) return json({ results: [], more: false });
  const q = url.searchParams;
  const limit = Math.min(100, Math.max(1, Math.floor(Number(q.get('limit'))) || 30));
  const where = [`(((sender = ? OR target = ?) AND via != 'players')${every ? ' OR admins = 1' : ''})`, 'ts_ms >= ?', 'ts_ms < ?'];
  const args = [me ?? '', me ?? '', season.lo * 1000, season.hi * 1000];
  const text = (q.get('q') || '').trim().slice(0, 100);
  if (text) {
    const cols = { text: ['text'], name: ['sender', 'target'] }[q.get('in')] ?? ['text', 'sender', 'target'];
    where.push(`(${cols.map((c) => `${c} LIKE ? ESCAPE '\\'`).join(' OR ')})`);
    args.push(...cols.map(() => likeArg(text)));
  }
  const from = q.get('from');
  if (from) {
    if (!UUID_RE.test(from)) return json({ error: 'bad uuid' }, 400);
    // whispers are kept by name: every name of all of their accounts (src/stats/aliases.js)
    const uuids = (await playerGroup(env.DB, { uuid: from.toLowerCase() }))?.uuids || [from.toLowerCase()];
    where.push(`lower(sender) IN (SELECT lower(name) FROM players WHERE uuid IN (${marks(uuids)}))`);
    args.push(...uuids);
  }
  const before = /^(\d+):(\d+)$/.exec(q.get('before') || '');
  if (before) {
    where.push('(ts_ms < ? OR (ts_ms = ? AND id < ?))');
    args.push(Number(before[1]), Number(before[1]), Number(before[2]));
  }
  const { results } = await env.DB.prepare(
    `SELECT id, ts_ms AS ts, 'whisper' AS kind, sender, target, text, via, admins FROM whispers WHERE ${where.join(' AND ')} ORDER BY ts_ms DESC, id DESC LIMIT ?`
  ).bind(...args, limit + 1).all();
  return json({ results: results.slice(0, limit), more: results.length > limit });
}
