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
// back if it's switched on again). Whispers between two players in game are the game's own: mcstats never sees them.
import { tellPresence } from '../live/presence.js';
import { json } from '../core/util.js';

export const WHISPER_COMMANDS = ['w', 'msg', 'tell']; // the game's own names for it
const COMMAND_RE = /^\/(\S*)/;
const IGN_RE = /^[A-Za-z0-9_.]{1,20}$/;
export const ADMIN_SENDER = '@admin';
const HISTORY = 200;

// The setting (WHISPERS): what's switched off, of 'all', 'send' and 'receive', separated by commas; '' for nothing.
const PARTS = ['all', 'send', 'receive'];
export function whisperRules(raw) {
  const off = String(raw || '').split(',');
  const on = !off.includes('all');
  return { on, send: !off.includes('send'), receive: !off.includes('receive') };
}
// From { on, send, receive } (true or false) to what's stored, or null when it isn't one.
export function cleanWhispers(v) {
  if (!v || typeof v !== 'object' || ['on', 'send', 'receive'].some((k) => typeof v[k] !== 'boolean')) return null;
  return PARTS.filter((k) => !v[k === 'all' ? 'on' : k]).join(',');
}
export const isWhispers = (v) => v === '' || v.split(',').every((k) => PARTS.includes(k));
// What people may do now. (Read from the database: the server's web chat connection has no settings in its env.)
export async function mayWhisper(db) {
  const row = await db.prepare("SELECT value FROM settings WHERE key = 'WHISPERS'").first();
  const r = whisperRules(row?.value);
  return { send: r.on && r.send, receive: r.on && r.receive, on: r.on };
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

// Keeps a whisper and sends it to the open pages of the two people in it. w: { sender, target, text, via }.
export async function deliverWhisper(env, w) {
  const ts = Date.now();
  const res = await env.DB.prepare('INSERT INTO whispers (ts_ms, sender, target, text, via) VALUES (?, ?, ?, ?, ?)')
    .bind(ts, w.sender, w.target, w.text, w.via).run();
  const row = { id: res.meta.last_row_id, ts, sender: w.sender, target: w.target, text: w.text, via: w.via };
  await tellPresence(env, '/whisper', { whisper: row });
  return row;
}

// GET /api/chat/whispers?since_id= — the signed-in person's whispers (sent and received) in the
// season's span, oldest first, the latest HISTORY of them. me is the sender name they'd use.
export async function readWhispers(env, url, me, season) {
  if (!me || !(await mayWhisper(env.DB)).on) return json({ whispers: [] });
  const since = Math.max(0, Number(url.searchParams.get('since_id')) || 0);
  const lo = season.lo * 1000, hi = season.hi * 1000;
  const { results } = await env.DB.prepare(
    `SELECT id, ts_ms AS ts, sender, target, text, via FROM whispers
     WHERE (sender = ?1 OR target = ?1) AND id > ?2 AND ts_ms >= ?3 AND ts_ms < ?4 ORDER BY id DESC LIMIT ?5`
  ).bind(me, since, lo, hi, HISTORY).all();
  return json({ whispers: results.reverse() });
}
