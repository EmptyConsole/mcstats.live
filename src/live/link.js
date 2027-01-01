// Chat from the dashboard into the game.
//
// The server mod keeps one WebSocket open to /api/ingest/link (with its CHAT_INGEST_TOKEN and the
// Access service token). That socket lives in a Durable Object, ServerLink, so every Worker request
// reaches the same one. A signed-in player whose login email is on the roster can POST
// /api/chat/send; the message goes down the socket, the mod shows it in game chat as
// "[Web] <name> text" and logs it like any other chat (marked via = 'web'), so it comes back to
// the chat log a few seconds later. Admins (the roster file's "admins" emails) send without a
// player name: a yellow [Admin] tag stands in for it (via = 'admin'). Nothing is queued: if the server isn't connected, sending
// fails right away rather than turning up in game later. If the mod doesn't answer in time the reply
// is 202 { unsure: true }: the message may or may not have been shown, and the log will tell.
//
// Whispers (/w, /msg, /tell) typed on the dashboard come here too (src/stats/whisper.js): to the player in game
// through the mod (1.8.0), or to their page if they're only on the website. The mod sends whispers typed
// in game to someone who's only on the website, and is sent who that is whenever it changes.
//
// Liveview (src/live/liveview.js) borrows this connection for its handshake (mod 2.0.0): the mod says here
// whether Liveview is on and which keys exist, a key typed on the dashboard is sent down for the mod to
// check, and the mod is asked here to open its Liveview connection when someone wants to watch. The
// view itself goes over that other connection, not this one. From mod 2.8.0 the mod opens this connection
// whenever Liveview is on, even with web_chat=false; it then says X-MCS-Web-Chat: off when it connects, and
// chat (messages, whispers to players in game) is refused with reason 'off' while Liveview works as usual.
//
// The mod is told here when a newer version is out ({ type: 'update' }, src/mod/modupdate.js), and, only on a server whose
// owners switched it on (Admin → Mod, MOD_AUTO_UPDATE), the jar it may put in place of itself (mod 2.14.0): updating
// itself is opt-in. Switching it either way re-sends that message to a connected mod at once.
//
// The mod is also told here which /mcstats commands the server's admins switched off (src/mod/commands.js, mod
// 2.4.0): in the hello each time it connects (commands_off), and with { type: 'commands', off } when that changes.
//
// Moderation (src/moderation/, mod 2.26.0): the mod is sent what to record, for how long and who the staff are, when it
// connects and when any of it changes ({ type: 'moderation' }, src/moderation/plan.js forMod); it says which anticheats
// it found ({ type: 'moderation_info' }); and it's asked here to record a player ({ type: 'rewind_record' }).
//
// The socket hibernates while idle, so an idle link costs next to nothing. The mod's pings (every 30
// seconds) are answered by this object itself, not by Cloudflare's automatic reply: after a deploy
// the automatic reply could keep answering for a connection this object no longer holds, so the mod
// thought it was connected while the dashboard said it wasn't. Answered here, a connection the object
// doesn't hold goes quiet, and the mod reconnects by itself within about 75 seconds.

import { DurableObject } from 'cloudflare:workers';
import { siblingEnv, tenantStub } from '../core/tenantenv.js';
import { currentSeason } from '../stats/seasons.js';
import { json, ingestDenied } from '../core/util.js';
import { presence, tellPresence } from './presence.js';
import { ADMIN_SENDER, deliverWhisper, keepPlayersWhisper, mayWhisper, parseCommand } from '../stats/whisper.js';
import { editionFromAgent, modUpdateMessage } from '../mod/modupdate.js';
import { MOD } from '../mod/modinfo.gen.js';
import { broadcastAsk } from './broadcast.js';
import { backendIds, EVERYWHERE, linkName, noteBroadcast, shownBackends } from '../stats/backends.js';

// What the mod may say about updating itself (mod 2.14.0): see the 'update_state' message below.
const AUTO_STATES = ['off', 'downloading', 'staged', 'live', 'failed', 'manual'];
import { uploadOrigin } from '../site/site.js';
import { accountRequest, connectedPlayer, pendingFor } from '../accounts/connect.js';
import { notePlayer, playerOfEmail } from '../accounts/picture.js';
import { leftOutByGroup, noteLink, playerElsewhere, readChatLink } from '../accounts/chatlink.js';
import { cleanCommandsOff, commandsOff } from '../mod/commands.js';

export const MAX_WEB_CHAT = 256; // the game's own limit for a chat message
const IGN_RE = /^[A-Za-z0-9_.]{1,20}$/;
const ACK_MS = 5_000;
// per player: at most one message every 1.5 seconds, and 8 in any 30 seconds
const GAP_MS = 1_500;
const BURST = 8;
const BURST_MS = 30_000;

// The mod pings every 30 seconds; a connection not heard from for this long is dead, whatever it looks like.
const QUIET_MS = 100_000;
// A backend's web chat connection: the request's own backend (a mod's upload, or a backend's own objects), or one
// named. On a single server there's just the unnamed one, 'server', as there always was.
const link = (env, backend = env.BACKEND || '') => env.LINK.get(env.LINK.idFromName(linkName(backend)));
// Two connections replacing each other this often (one every few minutes or less) are two servers sending as one
// backend: a network whose servers don't say which they are (Admin → Network warns).
const SWAP_MS = 120_000, SWAP_WINDOW_MS = 10 * 60_000;

// Every backend a network has, connected or not, the unnamed one first (src/stats/backends.js); [''] on a single server.
async function linkIds(env) {
  try {
    return await backendIds(env.DB);
  } catch {
    return [''];
  }
}

// The server's admin switched web chat off in the mod's config (web_chat=false), and the mod said so in an
// upload within the last few minutes (mod 2.7.0; src/core/tenant.js noteWebChat). Before 2.8.0 the mod then never
// opens the web chat connection, so without this the dashboard could only say the server isn't connected,
// though its chat and stats are still arriving. A 2.8.0 mod connects anyway and says so itself (chat_off).
const WEB_CHAT_OFF_FRESH = 300;
export function webChatOff(env) {
  const at = Number(env.WEB_CHAT_OFF) || 0;
  return at > 0 && Date.now() / 1000 - at < WEB_CHAT_OFF_FRESH;
}
export const WEB_CHAT_OFF_TEXT = 'The server’s admin has turned web chat off (web_chat=false in the mod’s config), so messages from here can’t reach the game.';

// A refusal from ServerLink because the mod isn't connected, said as what it is when web chat was turned off:
// { status, body } with reason 'off' instead of 'offline'.
function offInstead(env, status, body) {
  if (body?.reason !== 'offline' || !webChatOff(env)) return { status, body };
  return { status: 503, body: { error: WEB_CHAT_OFF_TEXT, reason: 'off' } };
}

// A round trip to the mod (Admin → Connection's test): the backend asked for, or on a network every connected one,
// the first that answers.
export async function linkProbe(env, backend = env.BACKEND) {
  const ids = backend != null ? [backend] : await linkIds(env);
  let last = { ok: false, why: 'not connected' };
  for (const b of ids) {
    try {
      const r = await (await link(env, b).fetch('https://link/probe')).json();
      if (r.ok) return { ...r, ...(ids.length > 1 && { backend: b }) };
      if (b === '' || last.why === 'not connected') last = r;
    } catch (err) {
      last = { ok: false, why: err.message };
    }
  }
  return last;
}

// What the web chat connection is doing, for the logs and the admin page: { linked, sockets, version,
// connected_ago, heard_ago, started_ago (this object), log: recent connects and closes, off: the server's admin
// turned web chat off (connected for Liveview only, from mod 2.8.0, or not connected at all with older mods) }.
// backend: that backend's connection. Without one (a page's request), a network's are taken together: linked when
// any is, and the rest from the one connected (the unnamed one first), with each one's in backends.
export async function linkStatus(env, backend = env.BACKEND) {
  if (!env.LINK) return null;
  const one = async (b) => {
    const s = await (await link(env, b).fetch('https://link/status')).json();
    return { ...s, off: !!s.chat_off || (!s.linked && webChatOff(env)) };
  };
  try {
    if (backend != null) return await one(backend);
    const ids = await linkIds(env);
    if (ids.length === 1) return await one(ids[0]);
    const all = await Promise.all(ids.map((b) => one(b).then((s) => ({ ...s, backend: b })).catch(() => null)));
    const got = all.filter(Boolean);
    const chat = got.filter((s) => s.linked && !s.chat_off);
    const main = chat[0] || got.find((s) => s.linked) || got.find((s) => s.backend === '' && s.last_version) || got.find((s) => s.last_version) || got[0];
    if (!main) return null;
    return {
      ...main, linked: got.some((s) => s.linked), chat_off: !chat.length && got.some((s) => s.linked),
      off: !chat.length && (got.some((s) => s.chat_off) || webChatOff(env)),
      backends: got.map((s) => ({ id: s.backend, linked: !!s.linked, chat_off: !!s.chat_off, version: s.version ?? s.last_version ?? null })),
    };
  } catch (err) {
    console.error('link status:', err.message);
    return null;
  }
}

// The /mcstats commands switched off changed (Admin → Mod and commands): tell the mod now, if it's connected.
// It hears the list again each time it connects, so nothing is lost when it isn't. Returns whether it was told.
export async function tellCommands(env, off) {
  if (!env.LINK) return false;
  // every backend of a network has the same commands
  const told = await Promise.all((await linkIds(env)).map(async (b) => {
    try {
      const res = await link(env, b).fetch('https://link/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ off }) });
      return !!(await res.json()).told;
    } catch (err) {
      console.error('link commands:', err.message);
      return false;
    }
  }));
  return told.some(Boolean);
}

// Moderation's settings, or the staff, changed (Admin → Moderation and Roles): every connected mod reads them again. It gets
// them each time it connects, so nothing is lost when it isn't. Returns whether any was told.
export async function tellModeration(env) {
  if (!env.LINK) return false;
  const told = await Promise.all((await linkIds(env)).map(async (b) => {
    try {
      return !!(await (await link(env, b).fetch('https://link/moderation', { method: 'POST' })).json()).told;
    } catch (err) {
      console.error('link moderation:', err.message);
      return false;
    }
  }));
  return told.some(Boolean);
}

// Asks the mod to record a player (minutes 0: to stop), on the backend of a network they're on. -> { status, body }
export async function recordPlayer(env, { player, minutes, who }) {
  let where = '';
  try {
    const st = await (await presence(env).fetch('https://presence/state')).json();
    const name = [...(st.game || []), ...(st.vanished || [])].find((n) => n.toLowerCase() === player.toLowerCase());
    if (name && st.where?.[name] != null) where = st.where[name];
  } catch { /* the unnamed one */ }
  const res = await link(env, where).fetch('https://link/record', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ player, minutes, who }) });
  return { status: res.status, body: await res.json().catch(() => ({ error: 'Something went wrong.' })) };
}

// The settings for whispers changed (Admin → Chat and deaths): every connected mod hears who can be whispered to on the
// website, and whether to send the ones between players in game.
export async function tellWhispers(env) {
  if (!env.LINK) return;
  await Promise.all((await linkIds(env)).map((b) => link(env, b).fetch('https://link/whispers', { method: 'POST' })
    .catch((err) => console.error('link whispers:', err.message))));
}

// Whether the mod may update itself changed (Admin → Mod): send a connected mod the update message again, with or
// without the jar to put in place of itself. It hears it again each time it connects, so nothing is lost when it
// isn't connected. Switched off, a download already under way still finishes. Returns whether it was told.
export async function tellSelfUpdate(env, on) {
  if (!env.LINK) return false;
  const told = await Promise.all((await linkIds(env)).map(async (b) => {
    try {
      const res = await link(env, b).fetch('https://link/self-update', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: !!on }) });
      return !!(await res.json()).told;
    } catch (err) {
      console.error('link self-update:', err.message);
      return false;
    }
  }));
  return told.some(Boolean);
}

// A message to the game: to one backend (to), or to every backend of a network that's connected. Only one of them
// logs it (log: false to the rest; mods before 2.18.0 log their own copy anyway), so the chat log has it once, as a line
// from the whole network (noteBroadcast). The answer is the first backend's that showed it, else the best of the refusals. -> Response from ServerLink.
async function sendToGame(env, body, to = null) {
  const ids = to != null ? [to] : await linkIds(env);
  if (ids.length === 1) return link(env, ids[0]).fetch('https://link/send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  // the ones connected, so the log goes to one that will show it
  const up = (await Promise.all(ids.map(async (b) => {
    try { return (await (await link(env, b).fetch('https://link/status')).json()).linked ? b : null; } catch { return null; }
  }))).filter((b) => b != null);
  if (!up.length) return json({ error: "The server isn't connected right now, so messages can't reach the game.", reason: 'offline' }, 503);
  if (up.length > 1) noteBroadcast(env.TENANT_SELF, { via: body.admin ? 'admin' : body.via || 'web', name: body.name, text: body.text });
  const answers = await Promise.all(up.map((b, i) => link(env, b).fetch('https://link/send', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, ...(i > 0 && { log: false }) }),
  }).then(async (res) => ({ res, status: res.status, body: await res.json().catch(() => ({})) }))));
  const pick = answers.find((a) => a.status === 200) || answers.find((a) => a.status === 202) || answers[0];
  return json(pick.body, pick.status);
}

// A message from Discord (/say, src/discord/commands.js), sent on into game chat the way the dashboard's are:
// { name, guest, key (who to rate-limit), text } -> { status, body } as ServerLink answered.
export async function sendFromDiscord(env, { name, guest = false, key, text }) {
  // (to every backend of a network, as the dashboard's are)
  const res = await sendToGame(env, { name: guest ? name : await gameName(env, name), key, text: cleanWebText(text), via: 'discord', guest });
  return offInstead(env, res.status, await res.json().catch(() => ({})));
}

// One line of plain text: no control characters or § formatting codes.
export const cleanWebText = (s) => String(s).replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/§.?/gs, '').trim().slice(0, MAX_WEB_CHAT);

// GET /api/ingest/link (WebSocket) from the server mod.
export async function connectLink(request, env) {
  // the mod's key for this server was checked before the request got here (src/core/tenant.js)
  const denied = ingestDenied(env);
  if (denied) return denied;
  if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return json({ error: 'expected a WebSocket' }, 426);
  // where this server's pages are, for the mod's /mcstats links (mod 2.2.0): https://<site>/<slug>/. The slash
  // on the end stays (the mod only takes an address that ends in one); the site sends /<slug>/ on to /<slug>.
  const slug = env.TENANT?.slug;
  const page = slug ? `${uploadOrigin(env, new URL(request.url))}/${encodeURIComponent(slug)}/` : '';
  // and the /mcstats commands this server's admins switched off (mod 2.4.0; src/mod/commands.js)
  const off = commandsOff(env).join(',');
  // and whether its owners let the mod update itself (Admin → Mod; off unless switched on)
  const auto = env.MOD_AUTO_UPDATE === '1' ? '&auto=1' : '';
  return link(env).fetch(new Request(`https://link/connect?page=${encodeURIComponent(page)}&off=${encodeURIComponent(off)}${auto}`, request));
}

const ADMIN = '@admin'; // roster_email's stand-in IGN for an admin (scripts/legacy/roster-sql.mjs)

// Who a login email sends as this season, by what the admin page says:
//   { ign, team }    the player Admin → Players gave this email to (team is null when they have none yet), or
//                    else the player who connected it from in game (/mcstats connect), with connected: true (and
//                    left_out: true when the server lets only some LuckPerms groups chat and they're in none)
//   { ign, team, elsewhere: true }  the player they are on another server, where that's let in (chatlink.js). Only with perms
//   { admin: true }  someone Admin → Roles set to chat as Admin (user_perms.chat_admin), the roster file's
//                    "admins" (@admin), or an owner or admin (Roles) with no player of their own
//   null             nobody: a member whose email isn't linked to a player
// perms: what Roles gives the account (src/accounts/roles.js loadPerms), when known.
export async function playerFor(env, email, perms = null) {
  if (!email) return null;
  const [forced, linked] = await env.DB.batch([
    env.DB.prepare('SELECT chat_admin FROM user_perms WHERE email = ?').bind(email.toLowerCase()),
    env.DB.prepare(
      `SELECT e.ign, r.team FROM roster_email e LEFT JOIN roster r ON r.season = e.season AND r.ign = e.ign
       WHERE e.season = ? AND e.email = ?`
    ).bind(currentSeason(env), email),
  ]);
  const row = linked.results[0];
  if (forced.results[0]?.chat_admin || row?.ign === ADMIN) return { admin: true };
  if (row) return { ign: row.ign, team: row.team ?? null };
  // the player who connected this account from in game (/mcstats connect, src/accounts/connect.js)
  const own = await connectedPlayer(env.DB, email);
  if (own) {
    const t = await env.DB.prepare('SELECT team FROM roster WHERE season = ? AND ign = ? COLLATE NOCASE').bind(currentSeason(env), own.name).first();
    const staff = perms && (perms.role === 'owner' || perms.role === 'admin');
    const leftOut = !staff && (await leftOutByGroup(env.DB, await readChatLink(env.DB), own.uuid));
    return { ign: own.name, team: t?.team ?? null, connected: true, ...(leftOut && { left_out: true }) };
  }
  if (perms && (perms.role === 'owner' || perms.role === 'admin')) return { admin: true };
  if (perms) {
    const p = await playerElsewhere(env, email, await readChatLink(env.DB)).catch((err) => { console.error('player elsewhere:', err.message); return null; });
    if (p) return { ign: p.name, team: null, elsewhere: true };
  }
  return null;
}

// A player's name the way the game spells it (the roster's capitals can differ). The game looks up a
// name's team exactly, so a message sent as "Mar9904" for the player "mar9904" lost its team color.
async function gameName(env, ign) {
  try {
    // with more than one spelling on record, the one most recently on the server
    const row = await env.DB.prepare(
      `SELECT p.name FROM players p WHERE p.name = ? COLLATE NOCASE
       ORDER BY (SELECT MAX(s.end_ts) FROM sessions s WHERE s.uuid = p.uuid) DESC LIMIT 1`
    ).bind(ign).first();
    return row?.name || ign;
  } catch {
    return ign;
  }
}

// Why this account can't send chat from the dashboard, or null if nothing stops it here:
//   'signed_out'  no account (only the server's password, or a public server)
//   'not_member'  signed in, but the account isn't one of this server's members
//   'blocked'     a member whose permissions leave chat off (Admin → Roles, src/accounts/roles.js)
export function chatRefusal(who) {
  if (!who.perms || who.perms.chat) return null;
  if (!who.email) return who.account ? 'not_member' : 'signed_out';
  return who.perms.role ? 'blocked' : 'not_member';
}
const LEFT_OUT = 'Only some of the server’s groups can chat from the website, and your player isn’t in one of them.';
const REFUSALS = {
  signed_out: 'Sign in to send messages.',
  not_member: (email) => `${email} isn’t a member of this server, so it can’t send messages.`,
  blocked: 'This account isn’t allowed to send messages from the dashboard. An admin can change that on Admin → Roles.',
};

// GET /api/chat/me: who you'd be sending as, and whether messages can reach the game (linked), or web chat is
// turned off on the server (off; linked is then false, even when the mod is connected for Liveview).
export async function webChatMe(env, who) {
  // someone who can't chat here is told why, rather than "not on the roster"
  let refused = chatRefusal(who);
  let player = refused ? null : await playerFor(env, who.email, who.perms);
  if (player?.left_out) { refused = 'group'; player = null; }
  const blocked = !!refused;
  // the connection itself, whoever is asking (it was only looked up for players, so everyone else was told
  // "not connected" whatever the truth)
  const status = blocked ? null : await linkStatus(env);
  const linked = !!status?.linked && !status.chat_off;
  const off = !blocked && !linked && !!status?.off;
  // a player who asked in game to connect this account, waiting for its yes (src/accounts/connect.js)
  const account = who.email ?? who.account ?? null;
  const ask = account ? await pendingFor(env.DB, account) : null;
  // whether players can link themselves here, and the player a newcomer could chat as straight away (chatlink.js)
  const set = await readChatLink(env.DB);
  const elsewhere = refused === 'not_member' ? await playerElsewhere(env, account, set).catch(() => null) : null;
  // the account's picture can be its player's head (src/accounts/picture.js): the directory's copy of who it is here
  if (who.email) {
    await notePlayer(env, who.email, await playerOfEmail(env, who.email, currentSeason(env)).catch(() => null));
    await noteLink(env, who.email, await connectedPlayer(env.DB, who.email));
  }
  return json({
    email: who.email, account, ign: player?.ign ?? null, team: player?.team ?? null, admin: !!player?.admin, connected: !!player?.connected,
    linked, off, max: MAX_WEB_CHAT, blocked,
    // on a network, whether messages can reach each of its servers ({ id: true or false }), and whether this account may send to
    // all of them at once, which its admins may
    ...(status?.backends && { links: Object.fromEntries(status.backends.map((b) => [b.id, b.linked && !b.chat_off])) }),
    broadcast: !blocked && !!who.email && !!who.perms?.admin,
    // and whether they're asked first (src/live/broadcast.js)
    ...(status?.backends && who.perms?.admin && { broadcast_ask: await broadcastAsk(env, who.email) }),
    refused, connect: ask ? { name: ask.name, at: ask.requested_at } : null,
    // whether whispers can be sent and received here, whether the server's admins see them all, and whether that's this
    // account (src/stats/whisper.js)
    whispers: await mayWhisper(env.DB).then((w) => ({ ...w, all: w.admins && !!who.email && !!who.perms?.admin })),
    linking: set.on, elsewhere: elsewhere?.name ?? null,
  });
}

// POST /api/chat/send { text, backend? }
// backend: on a network, which of its servers it's for, or '*' for all of them at once, which only the server's admins may send.
export async function sendWebChat(request, env, url, who) {
  // Only this page may post here (a JSON body also can't be sent cross-site without CORS allowing it).
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return json({ error: 'wrong origin' }, 403);
  if (!(request.headers.get('Content-Type') || '').startsWith('application/json')) return json({ error: 'expected JSON' }, 415);

  const refused = chatRefusal(who);
  if (refused) {
    const why = REFUSALS[refused];
    return json({ error: typeof why === 'function' ? why(who.account) : why, reason: refused }, 403);
  }
  const player = await playerFor(env, who.email, who.perms);
  if (!player) {
    return json({ error: who.email ? `${who.email} isn’t linked to a player yet (connect it in game with /mcstats connect, or an admin links it on Admin → Players), so it can’t send chat` : 'not signed in with an email' }, 403);
  }
  if (player.left_out) return json({ error: LEFT_OUT, reason: 'group' }, 403);
  let text, where;
  try {
    const raw = await request.text();
    if (raw.length > 4096) return json({ error: 'too large' }, 413);
    ({ text, backend: where } = JSON.parse(raw));
  } catch {
    return json({ error: 'bad json' }, 400);
  }
  if (typeof text !== 'string') return json({ error: 'expected { text }' }, 400);
  text = cleanWebText(text);
  if (!text) return json({ error: 'empty message' }, 400);

  const sendAs = player.admin ? null : await gameName(env, player.ign);

  // "/w Name message" (or /msg, /tell): a whisper (src/stats/whisper.js); on a network, "/to survival message" is to one
  // of its servers only (src/stats/backends.js)
  const backends = (await shownBackends(env.DB).catch(() => [])).map((b) => b.id);
  const command = parseCommand(text, backends);
  if (command?.error) return json({ error: command.error, reason: 'command' }, 400);
  let to = command?.to ?? null;
  if (to != null) text = command.text;
  if (command && to == null) {
    if (!(await mayWhisper(env.DB)).send) return json({ error: 'Whispers from the website are switched off on this server.', reason: 'command' }, 403);
    if (player.elsewhere) return json({ error: 'Whispers need your player linked on this server. Type /mcstats connect in game here first.', reason: 'command' }, 400);
    const sender = player.admin ? ADMIN_SENDER : player.ign;
    if (command.target.toLowerCase() === sender.toLowerCase()) return json({ error: 'You can’t whisper to yourself.', reason: 'command' }, 400);
    // to the backend the player is on (a network's: src/live/presence.js says where), which looks for them on the website too
    let where = '';
    try {
      const st = await (await presence(env).fetch('https://presence/state')).json();
      const name = [...(st.game || []), ...(player.admin ? st.vanished || [] : [])].find((n) => n.toLowerCase() === command.target.toLowerCase());
      if (name && st.where?.[name] != null) where = st.where[name];
    } catch { /* the unnamed one */ }
    const res = await link(env, where).fetch('https://link/whisper', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: sendAs, admin: !!player.admin, key: player.admin ? who.email : player.ign, target: command.target, text: command.text }),
    });
    const r = await res.json().catch(() => ({ error: 'Something went wrong.' }));
    if (!res.ok) {
      const refused = offInstead(env, res.status, r);
      return json(refused.body, refused.status);
    }
    const whisper = await deliverWhisper(env, { sender, target: r.to, text: command.text, via: 'web' });
    return json({ ok: true, whisper, where: r.where, unsure: !!r.unsure });
  }

  // on a network, to the server picked on the Chat log; to all of them only from its admins
  if (backends.length > 1 && to == null) {
    if (where != null && where !== EVERYWHERE) {
      if (!backends.includes(where)) return json({ error: 'That isn’t one of this network’s servers.', reason: 'server' }, 400);
      to = where;
    } else if (!who.perms?.admin) return json({ error: 'Select a server to send chat in. Only admins can send to all of them.', reason: 'server' }, 403);
  }

  const began = Date.now();
  const res = await sendToGame(env, player.admin ? { admin: true, key: who.email, text } : { name: sendAs, key: player.ign, text }, to);
  console.log(`web chat send: HTTP ${res.status} after ${Date.now() - began}ms`);
  if (res.status === 503 && webChatOff(env)) {
    const refused = offInstead(env, res.status, await res.json().catch(() => ({})));
    return json(refused.body, refused.status);
  }
  return new Response(res.body, { status: res.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

export class ServerLink extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // one per server, named by its id; this.env is that server's (its database, its other objects)
    this.env = siblingEnv(env, ctx);
    this.pending = new Map(); // message id -> resolve, while a send waits for the mod's answer
    this.late = new Map(); // message id -> when it was sent, for the ones that got no answer in time
    this.sent = new Map(); // player -> times of their recent messages
    this.web = null; // roster players with the dashboard open (src/live/presence.js), for whispers typed in game
    this.keyTries = new Map(); // account -> times of its recent Liveview key tries
    this.access = null; // the server's list of accounts that may use Liveview (kept in storage)
    this.started = Date.now();
    this.log = null; // recent connects and closes, kept in storage: [{ at, what }]
    ctx.setWebSocketAutoResponse(); // no automatic reply: pings are answered in webSocketMessage
  }

  async liveAccess() {
    this.access ??= (await this.ctx.storage.get('liveview_access')) ?? {};
    return this.access;
  }

  async webList() {
    this.web ??= (await this.ctx.storage.get('web')) ?? [];
    return this.web;
  }
  // The ones someone in game can whisper to: nobody when the server's admins switched that off (src/stats/whisper.js).
  async whisperable() {
    const web = await this.webList();
    return web.length && (await mayWhisper(this.env.DB)).receive ? web : [];
  }
  // Tells the mod who that is, and whether to send whispers between players in game (mod 2.29.0; older ones never do).
  async sendWhispers(ws) {
    ws.send(JSON.stringify({ type: 'web', names: await this.whisperable() }));
    ws.send(JSON.stringify({ type: 'whispers', log: (await mayWhisper(this.env.DB)).admins }));
  }

  // At most one message every GAP_MS per sender, and BURST in any BURST_MS. A Response when it's too soon.
  limited(key) {
    const now = Date.now();
    const times = (this.sent.get(key) || []).filter((t) => now - t < BURST_MS);
    if (times.length && now - times[times.length - 1] < GAP_MS) return json({ error: 'Slow down a little.', reason: 'rate' }, 429);
    if (times.length >= BURST) return json({ error: 'Too many messages; wait a few seconds.', reason: 'rate' }, 429);
    times.push(now);
    this.sent.set(key, times);
    return null;
  }

  // Sends the mod a message that it answers with an ack: { ok, error } or { ok: false, unsure: true }.
  async ask(ws, message) {
    const id = crypto.randomUUID();
    const answer = new Promise((resolve) => {
      this.pending.set(id, resolve);
      setTimeout(() => resolve({ ok: false, unsure: true }), ACK_MS);
    });
    try {
      ws.send(JSON.stringify({ ...message, id }));
    } catch {
      this.pending.delete(id);
      return null; // not connected after all
    }
    const sent = Date.now();
    const r = await answer;
    this.pending.delete(id);
    if (r.unsure) {
      const a = ws.deserializeAttachment() || {};
      this.late.set(id, sent);
      if (this.late.size > 50) this.late.delete(this.late.keys().next().value);
      this.note(`no answer to a ${message.type} within ${ACK_MS / 1000}s (connection ${ws.readyState === WebSocket.OPEN ? 'open' : 'not open'}, `
        + `last heard ${Math.round((Date.now() - (a.heard || 0)) / 1000)}s ago, ${this.ctx.getWebSockets().length} socket(s))`);
    }
    return r;
  }

  // The mod's connection, if there's a live one. One that hasn't been heard from for QUIET_MS (no
  // ping, no answer) is dead even if it still looks open from here, so it's closed and doesn't count:
  // a message sent down it would just wait for an answer that never comes.
  socket() {
    const now = Date.now();
    let live = null;
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN) continue; // closing: a newer connection replaced it
      const a = ws.deserializeAttachment() || {};
      if (now - (a.heard || 0) > QUIET_MS) {
        this.note(`dropped a connection not heard from for ${Math.round((now - (a.heard || 0)) / 1000)}s`);
        try { ws.close(4001, 'went quiet'); } catch {}
        this.ctx.waitUntil(this.gone(ws));
        continue;
      }
      if (!live || (a.at || 0) >= (live.deserializeAttachment()?.at || 0)) live = ws;
    }
    return live;
  }

  // Heard from the mod on this connection just now.
  heard(ws) {
    const a = ws.deserializeAttachment() || {};
    ws.serializeAttachment({ ...a, heard: Date.now() });
  }

  note(what) {
    console.log(`web chat link: ${what}`);
    this.ctx.waitUntil((async () => {
      this.log ??= (await this.ctx.storage.get('log')) ?? [];
      this.log.push({ at: Date.now(), what });
      if (this.log.length > 30) this.log.splice(0, this.log.length - 30);
      await this.ctx.storage.put('log', this.log);
    })());
  }

  async fetch(request) {
    const reqUrl = new URL(request.url);
    const path = reqUrl.pathname;

    // the server closed (src/accounts/closing.js): the mod's connection ends, and its key no longer lets it back
    if (path === '/drop' && request.method === 'POST') {
      for (const ws of this.ctx.getWebSockets()) {
        try { ws.close(4003, 'the server was closed'); } catch {}
      }
      return new Response(null, { status: 204 });
    }

    if (path === '/connect') {
      const page = reqUrl.searchParams.get('page') || '';
      // One server at a time: a new connection (say, after a restart) replaces any old one. One replaced within
      // minutes of connecting, again and again, is two servers sending as one backend (Admin → Network warns).
      const nowMs = Date.now();
      for (const old of this.ctx.getWebSockets()) {
        const a = old.deserializeAttachment() || {};
        if (old.readyState === WebSocket.OPEN && nowMs - (a.at || 0) < SWAP_MS) {
          this.swaps = [...((this.swaps ??= (await this.ctx.storage.get('swaps')) ?? [])).filter((t) => nowMs - t < SWAP_WINDOW_MS), nowMs];
          this.ctx.waitUntil(this.ctx.storage.put('swaps', this.swaps));
        }
        try { old.close(4000, 'replaced by a newer connection'); } catch {}
      }
      const [client, server] = Object.values(new WebSocketPair());
      // the mod's version, from its User-Agent ("mcstats-chat/1.8.0"): whispers need 1.8.0
      const version = (request.headers.get('User-Agent') || '').match(/mcstats-chat\/(\d+)\.(\d+)/);
      const ua = (request.headers.get('User-Agent') || '').match(/mcstats-chat\/([\w.+-]{1,20})/);
      // and the game's ("mcstats-chat/2.3.0 (Minecraft 1.21.11)", from 2.3.0), for offering the right jar
      const mc = (request.headers.get('User-Agent') || '').match(/\(Minecraft ([\w.+-]{1,24})\)/);
      // and whether it's the Fabric mod, the Paper plugin or the Forge mod ("… (Minecraft 26.2) Paper"), for the same reason
      const edition = editionFromAgent(request.headers.get('User-Agent'));
      // whether chat may come over it: a 2.8.0 mod with web_chat=false connects for Liveview only and says 'off'
      const chat = request.headers.get('X-MCS-Web-Chat') !== 'off';
      server.serializeAttachment({
        chat, whispers: !!version && (Number(version[1]) > 1 || (Number(version[1]) === 1 && Number(version[2]) >= 8)),
        version: ua ? ua[1] : null, minecraft: mc ? mc[1] : null, edition, at: Date.now(), heard: Date.now(), page,
      });
      this.note(`${edition === 'paper' ? 'Paper plugin' : edition === 'forge' ? 'Forge mod' : 'mod'} ${ua ? ua[1] : '(unknown version)'} connected${mc ? ` (Minecraft ${mc[1]})` : ''}${chat ? '' : ', web chat off'}`);
      // kept for the admin page while the mod isn't connected (it still needs updating then)
      if (ua) this.ctx.waitUntil(this.ctx.storage.put('version', ua[1]));
      if (mc) this.ctx.waitUntil(this.ctx.storage.put('minecraft', mc[1]));
      // kept as 'edition_said': the old 'edition' key was overwritten with "fabric" by uploads, whose User-Agent
      // doesn't say (see /agent), so what it holds can't be trusted
      if (ua) this.ctx.waitUntil(this.ctx.storage.put('edition_said', edition));
      this.ctx.acceptWebSocket(server);
      // commands_off: the /mcstats commands this server's admins switched off (mod 2.4.0 takes them away; older ones ignore it)
      const off = (cleanCommandsOff(reqUrl.searchParams.get('off') || '') || '').split(',').filter(Boolean);
      server.send(JSON.stringify({ type: 'hello', max: MAX_WEB_CHAT, ...(page && { page }), commands_off: off }));
      // a newer mod than this one is out (src/mod/modupdate.js): 2.1.0 and newer tell operators in game; older ones ignore it.
      // The jar to update itself with comes only when the server's owners switched that on (auto=1).
      await this.offerUpdate(server, reqUrl.searchParams.get('auto') === '1');
      // For the dashboard's grace period (src/admin/admin.js updatingItself): the version that opened this connection, which
      // an update can come over.
      if (ua) this.ctx.waitUntil(this.ctx.storage.put('linked_version', ua[1]));
      await this.sendModeration(server); // what to record, and who the staff are (src/moderation/)
      await this.releaseSeen();
      await this.sendWhispers(server);
      // pages' message boxes: up only if messages can reach the game (a connection for Liveview only can't take them)
      this.ctx.waitUntil(tellPresence(this.env, '/link', { up: chat, backend: this.env.BACKEND || '' }));
      return new Response(null, { status: 101, webSocket: client });
    }

    // whether the mod may update itself changed (Admin → Mod, tellSelfUpdate): { on }
    if (path === '/self-update' && request.method === 'POST') {
      const { on } = await request.json();
      // what the mod said before is from before this switch (a jar already in place still is, so that stays); it says
      // again when it's offered the jar
      const said = await this.ctx.storage.get('auto_update');
      if (on && said && said.state !== 'staged' && said.state !== 'live') await this.ctx.storage.delete('auto_update');
      const ws = this.socket();
      let told = false;
      if (ws) try { await this.offerUpdate(ws, !!on); told = true; } catch {}
      else if (!on) await this.ctx.storage.delete('update_offered');
      return json({ ok: true, told });
    }

    // Moderation's settings or the staff changed: the mod gets them again (tellModeration)
    if (path === '/moderation' && request.method === 'POST') {
      const ws = this.socket();
      return json({ ok: true, told: !!ws && (await this.sendModeration(ws)) });
    }

    // a player to record, or to stop recording (minutes 0): { player, minutes, who }. The mod says whether it could
    if (path === '/record' && request.method === 'POST') {
      const { player, minutes, who } = await request.json();
      const ws = this.socket();
      if (!ws) return json({ error: 'The server isn’t connected right now.', reason: 'offline' }, 503);
      if (!ws.deserializeAttachment()?.moderation) return json({ error: 'The server’s mod can’t record yet. It needs 2.26.0 or newer.', reason: 'old' }, 409);
      const r = await this.ask(ws, { type: 'rewind_record', player, minutes, who });
      if (!r || r.unsure) return json({ error: 'The server didn’t answer. Try again in a moment.', reason: 'offline' }, 503);
      return r.ok ? json({ ok: true }) : json({ error: r.error || 'The server couldn’t record them.', reason: 'refused' }, 409);
    }

    // the /mcstats commands switched off changed (src/mod/commands.js): { off: [ids] }
    if (path === '/commands' && request.method === 'POST') {
      const { off } = await request.json();
      const list = (cleanCommandsOff(Array.isArray(off) ? off : []) || '').split(',').filter(Boolean);
      const ws = this.socket();
      let told = false;
      if (ws) try { ws.send(JSON.stringify({ type: 'commands', off: list })); told = true; } catch {}
      return json({ ok: true, told });
    }

    // who has the dashboard open changed (src/live/presence.js): { names }
    if (path === '/web' && request.method === 'POST') {
      const { names } = await request.json();
      this.web = Array.isArray(names) ? names.filter((n) => typeof n === 'string').slice(0, 500) : [];
      await this.ctx.storage.put('web', this.web);
      const ws = this.socket();
      if (ws) try { ws.send(JSON.stringify({ type: 'web', names: await this.whisperable() })); } catch {}
      return json({ ok: true });
    }

    // the settings for whispers changed (tellWhispers)
    if (path === '/whispers' && request.method === 'POST') {
      const ws = this.socket();
      if (ws) try { await this.sendWhispers(ws); } catch {}
      return json({ ok: true, told: !!ws });
    }

    // a whisper typed on the website: { name, admin, key, target, text }. To the player in game if
    // they're on, otherwise to their page if they have the dashboard open. The answer says where:
    // { to (their name as the server has it), where: 'game' | 'web' }.
    if (path === '/whisper' && request.method === 'POST') {
      const { name = null, admin = false, key, target, text } = await request.json();
      const slow = this.limited(key);
      if (slow) return slow;
      let state = { game: [], web: [] };
      try {
        state = await (await this.env.PRESENCE.get(this.env.PRESENCE.idFromName('server')).fetch('https://presence/state')).json();
      } catch (err) {
        console.error('whisper state:', err.message);
      }
      const find = (list) => (list || []).find((n) => n.toLowerCase() === target.toLowerCase());
      // (someone vanished can be whispered to by an admin; to anyone else they aren't there)
      const inGame = find(state.game) ?? (admin ? find(state.vanished) : null), onWeb = (await mayWhisper(this.env.DB)).receive ? find(state.web) : null;
      const ws = this.socket();
      const chatOff = !!ws && ws.deserializeAttachment()?.chat === false;
      if (inGame && chatOff && !onWeb) return json({ error: WEB_CHAT_OFF_TEXT, reason: 'off' }, 503);
      const canWhisper = !chatOff && !!ws?.deserializeAttachment()?.whispers;
      if (inGame && ws && !canWhisper && !onWeb) {
        return json({ error: `The server's mcstats-chat mod is too old to pass whispers on (it needs 1.8.0 or newer).`, reason: 'refused' }, 503);
      }
      if (inGame && ws && canWhisper) {
        const r = await this.ask(ws, admin ? { type: 'whisper', admin: true, to: inGame, text } : { type: 'whisper', name, to: inGame, text });
        if (r?.ok) return json({ ok: true, to: inGame, where: 'game' });
        if (r?.unsure) return json({ ok: true, to: inGame, where: 'game', unsure: true });
        if (!onWeb) return json({ error: r?.error || 'No player was found.', reason: 'refused' }, r ? 404 : 503);
      }
      if (onWeb) return json({ ok: true, to: onWeb, where: 'web' });
      if (inGame) return json({ error: `The server isn't connected right now, so this can't reach ${inGame} in game.`, reason: 'offline' }, 503);
      return json({ error: `No player was found called ${target}, in game or on the website.`, reason: 'refused' }, 404);
    }

    // Liveview: someone wants to watch, so the mod should open its Liveview connection. { ok } (false: not connected)
    if (path === '/liveview/open' && request.method === 'POST') {
      const ws = this.socket();
      if (!ws) return json({ ok: false });
      try { ws.send(JSON.stringify({ type: 'liveview_open' })); } catch { return json({ ok: false }); }
      return json({ ok: true });
    }

    // Liveview: a key typed on the dashboard, for the mod to check: { level, key, who }. Answers
    // { ok: true, key_id } or { ok: false, reason: 'wrong' | 'not_set' | 'limited' | 'off' | 'offline' }.
    if (path === '/liveview/verify' && request.method === 'POST') {
      const { level, key, who } = await request.json();
      const ws = this.socket();
      if (!ws) return json({ ok: false, reason: 'offline' });
      // wrong keys are counted by the mod too; this keeps one account from hammering it
      const now = Date.now();
      const tries = (this.keyTries.get(who) || []).filter((t) => now - t < 60_000);
      if (tries.length >= 8) return json({ ok: false, reason: 'limited' });
      tries.push(now);
      this.keyTries.set(who, tries);
      if (this.keyTries.size > 500) this.keyTries.delete(this.keyTries.keys().next().value);
      const r = await this.ask(ws, { type: 'liveview_key', level, key, who });
      if (!r || r.unsure) return json({ ok: false, reason: 'offline' });
      if (r.ok && r.key_id) return json({ ok: true, key_id: r.key_id });
      return json({ ok: false, reason: ['wrong', 'not_set', 'limited', 'off'].includes(r.error) ? r.error : 'off' });
    }

    // The mod's version, Minecraft version and edition from one of its uploads (src/core/tenant.js noteAgent): kept as the
    // last ones it said, as /connect does. A mod with web chat and Liveview both off never connects (mod 2.8.0), so
    // without this the admin page and site analytics would go on naming the version that connected last.
    if (path === '/agent' && request.method === 'POST') {
      const agent = request.headers.get('X-MCS-Agent') || '';
      const ua = agent.match(/mcstats-chat\/([\w.+-]{1,20})/);
      if (!ua) return json({ ok: false });
      const mc = agent.match(/\(Minecraft ([\w.+-]{1,24})\)/);
      const was = await this.ctx.storage.get('version');
      // Only an agent that names the game says the edition: the uploads' is just "mcstats-chat/2.9.3" whatever the
      // edition, and reading "fabric" into that told Paper and Forge servers to download the Fabric jar.
      await this.ctx.storage.put({ version: ua[1], ...(mc && { minecraft: mc[1], edition_said: editionFromAgent(agent) }) });
      const kind = !mc ? 'mod' : editionFromAgent(agent) === 'paper' ? 'Paper plugin' : editionFromAgent(agent) === 'forge' ? 'Forge mod' : 'mod';
      if (was !== ua[1]) this.note(`${kind} ${ua[1]} uploading${mc ? ` (Minecraft ${mc[1]})` : ''}`);
      return json({ ok: true });
    }

    if (path === '/status') {
      const ws = this.socket();
      const a = ws?.deserializeAttachment() || {};
      const now = Date.now();
      const ago = (t) => (t ? Math.round((now - t) / 1000) : null);
      this.log ??= (await this.ctx.storage.get('log')) ?? [];
      return json({
        linked: !!ws, sockets: this.ctx.getWebSockets().length, version: a.version ?? null,
        // connected, but for Liveview only: web_chat=false in the mod's config (mod 2.8.0)
        chat_off: !!ws && a.chat === false,
        // the version of the mod last connected, connected now or not
        last_version: a.version ?? (await this.ctx.storage.get('version')) ?? null,
        // the Minecraft version it last said it runs on (mods from 2.3.0 say), or null
        minecraft: a.minecraft ?? (await this.ctx.storage.get('minecraft')) ?? null,
        // 'fabric' (the mod), 'paper' (the plugin) or 'forge' (the Forge mod), as it last said when it connected; null
        // when it hasn't said since the edition began to be kept reliably (src/admin/admin.js modEdition then asks the ping)
        edition: a.edition ?? (await this.ctx.storage.get('edition_said')) ?? null,
        // how its update of itself is going (mod 2.14.0): { state, version, error, note, restart, at }, for the version it runs only
        auto_update: await (async () => {
          const u = await this.ctx.storage.get('auto_update');
          const runs = a.version ?? (await this.ctx.storage.get('version')) ?? null;
          return u && u.from && u.from === runs ? { state: u.state, version: u.version, error: u.error, note: u.note ?? null, restart: u.restart ?? null, at: u.at } : null;
        })(),
        // for the dashboard's grace period while a mod from 2.15.0 updates itself (src/admin/admin.js updatingItself): the
        // version last seen opening this connection, when the newest release was offered to the version it runs, when
        // the connection last closed, and when this object first knew of the newest release (a deploy)
        linked_version: (await this.ctx.storage.get('linked_version')) ?? null,
        update_offered: await (async () => {
          const o = await this.ctx.storage.get('update_offered');
          const runs = a.version ?? (await this.ctx.storage.get('version')) ?? null;
          return o && o.from === runs ? { version: o.version, at: o.at } : null;
        })(),
        closed_at: (await this.ctx.storage.get('closed_at')) ?? null,
        release_seen: await this.releaseSeen(),
        // what the mod said about Liveview: { enabled, control, viewer_key, control_key, access: { email: 'viewer' | 'control' } }
        liveview: a.live ? { ...a.live, access: await this.liveAccess() } : null,
        // which anticheats the mod found and who it's recording ('moderation_info'), or null before 2.26.0
        moderation: a.moderation ?? null,
        connected_ago: ago(a.at), heard_ago: ago(a.heard), started_ago: ago(this.started),
        log: this.log.slice(-12).map((e) => ({ ago: ago(e.at), what: e.what })),
        // how often a connection was replaced minutes after it came in, lately: two servers sending as one backend
        swaps: ((this.swaps ??= (await this.ctx.storage.get('swaps')) ?? [])).filter((t) => now - t < SWAP_WINDOW_MS).length,
      });
    }

    // A round trip to the mod that shows nothing in game: a message without a sender, which the mod
    // refuses with "bad message". { ok (it answered), ms, answer } or { ok: false, why }.
    if (path === '/probe') {
      const ws = this.socket();
      if (!ws) return json({ ok: false, why: 'not connected' });
      const began = Date.now();
      const r = await this.ask(ws, { type: 'say', name: '', text: 'connection test' });
      if (!r) return json({ ok: false, why: 'not connected' });
      if (r.unsure) return json({ ok: false, why: `no answer within ${ACK_MS / 1000}s`, ms: Date.now() - began });
      return json({ ok: true, ms: Date.now() - began, answer: r.error || 'ok' });
    }

    if (path === '/send' && request.method === 'POST') {
      // via 'discord': sent from Discord (src/discord/commands.js /say); guest: by someone on Discord who isn't
      // linked to a player (mod 2.4.0 shows those apart, so they can't pass for a player)
      // log: false for every backend but one when a network's servers are all sent the message (mod 2.18.0)
      const { name = null, admin = false, key, text, via = null, guest = false, log = true } = await request.json();
      const ws = this.socket();
      if (!ws) return json({ error: "The server isn't connected right now, so messages can't reach the game.", reason: 'offline' }, 503);
      if (ws.deserializeAttachment()?.chat === false) return json({ error: WEB_CHAT_OFF_TEXT, reason: 'off' }, 503);

      const slow = this.limited(key);
      if (slow) return slow;
      const began = Date.now();
      const extra = { ...(via === 'discord' ? { via } : {}), ...(guest ? { guest: true } : {}), ...(log === false ? { log: false } : {}) };
      const r = await this.ask(ws, admin ? { type: 'say', admin: true, text, ...extra } : { type: 'say', name, text, ...extra });
      if (!r) return json({ error: "The server isn't connected right now.", reason: 'offline' }, 503);
      const took = Date.now() - began;
      if (!r.ok && !r.unsure) this.note(`the mod refused a message after ${(took / 1000).toFixed(1)}s: "${String(r.error).slice(0, 60)}"`);
      else if (r.ok && took > 1500) this.note(`a message took ${(took / 1000).toFixed(1)}s to be shown`);
      if (/too busy/.test(r.error || '')) {
        return json({ error: 'The Minecraft server was too busy to show that message (it may be lagging). Nothing was sent; try again in a moment.', reason: 'refused' }, 502);
      }
      // No answer in time (or an older mod saying it's busy, which can still show the message a moment later)
      // isn't a no: the page keeps the message as sending and watches the log for it.
      if (r.unsure || r.error === 'the server is busy') return json({ ok: false, unsure: true, name, admin, text }, 202);
      return r.ok ? json({ ok: true, name, admin, text }) : json({ error: r.error || 'The server refused the message.', reason: 'refused' }, 502);
    }

    return json({ error: 'not found' }, 404);
  }

  // The mod answers each message: { type: 'ack', id, ok, error? }.
  async webSocketMessage(ws, message) {
    if (typeof message !== 'string') return;
    this.heard(ws);
    if (message === 'ping') {
      try { ws.send('pong'); } catch {}
      return;
    }
    let m;
    try {
      m = JSON.parse(message);
    } catch {
      return;
    }
    if (m?.type === 'ack' && typeof m.id === 'string') {
      if (this.late.has(m.id)) {
        this.note(`the answer came late, ${((Date.now() - this.late.get(m.id)) / 1000).toFixed(1)}s after sending (ok: ${m.ok === true}${m.error ? `, "${String(m.error).slice(0, 60)}"` : ''})`);
        this.late.delete(m.id);
      } else if (!this.pending.has(m.id)) {
        this.note(`an answer came for a message no longer waited on (ok: ${m.ok === true})`);
      }
      this.pending.get(m.id)?.({
        ok: m.ok === true, error: typeof m.error === 'string' ? m.error.slice(0, 200) : null,
        key_id: typeof m.key_id === 'string' && /^[0-9a-f]{8,32}$/.test(m.key_id) ? m.key_id : null, // a Liveview key check
      });
    }
    // Liveview on the server (mod 2.0.0): whether it's on, whether commands are allowed, and the ids of its
    // two keys. Sent when the mod connects and whenever any of it changes; kept with the connection. roles (mod
    // 2.22.0): it goes by the dashboard's permissions alone, so the keys and the list below don't matter there. demo (mod
    // 2.23.0): it knows how to show the home page's visitors round (src/live/demoseats.js). keeps (mod 2.25.0): it can leave
    // their terrain to the copy, and say what changes in it (src/live/demokeep.js). eyes (mod 2.27.0): wherever they look from.
    if (m?.type === 'liveview') {
      const id = (v) => (typeof v === 'string' && /^[0-9a-f]{8,32}$/.test(v) ? v : null);
      const a = ws.deserializeAttachment() || {};
      ws.serializeAttachment({
        ...a, live: { enabled: m.enabled === true, control: m.control === true, roles: m.roles === true, demo: m.demo === true, keeps: m.keeps === true, eyes: m.eyes === true, viewer_key: id(m.viewer_key), control_key: id(m.control_key) },
      });
      // The accounts the server lets in. It's the server's list: this side only keeps a copy (in storage,
      // as it can outgrow what a connection can carry) and never adds to it.
      const access = {};
      if (m.access && typeof m.access === 'object') {
        for (const [email, level] of Object.entries(m.access).slice(0, 500)) {
          if (typeof email === 'string' && email.length <= 120 && (level === 'viewer' || level === 'control')) access[email.toLowerCase()] = level;
        }
      }
      this.access = access;
      await this.ctx.storage.put('liveview_access', access);
      // and whether it's on, for the pages: with it off nobody has the Liveview tab (src/core/tenant.js pagesOff)
      const { RAW, TENANT, BACKEND } = this.env;
      if (TENANT?.id && RAW?.TENANT) await tenantStub(RAW, TENANT.id).noteLiveviewMod(m.enabled === true, BACKEND || '').catch((err) => console.error('link liveview:', err.message));
    }
    // Moderation (mod 2.26.0): the anticheats it listens to and who it's recording now for staff. Kept with the connection.
    if (m?.type === 'moderation_info') {
      const a = ws.deserializeAttachment() || {};
      const list = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);
      ws.serializeAttachment({ ...a, moderation: {
        anticheats: list(m.anticheats, 24).filter((x) => /^[a-z0-9_-]{1,32}$/.test(x?.id) && typeof x.name === 'string').map((x) => ({ id: x.id, name: cleanWebText(x.name).slice(0, 40) })),
        recording: list(m.recording, 8).filter((x) => IGN_RE.test(x?.name) && Number.isFinite(x.until)).map((x) => ({ name: x.name, until: Math.round(x.until) })),
      } });
      return;
    }
    // How the mod's update of itself went (mod 2.14.0, its AutoUpdater), after each { type: 'update' } it's sent:
    // { state: 'off' (auto_update=false) | 'downloading' | 'staged' (in place, starts at the next restart) | 'live'
    // (2.15.0: starting now, without a restart) | 'failed' | 'manual' (it can't replace its own jar here), version
    // (the one it's updating to), error?, note? (2.15.0: why a staged one waits for a restart), restart? ('when_empty':
    // it restarts the server itself once nobody's on) }. Kept with the version the mod runs, so it's forgotten once a
    // different version connects (the restart, or the take-over, that starts the new one).
    if (m?.type === 'update_state' && AUTO_STATES.includes(m.state)) {
      const a = ws.deserializeAttachment() || {};
      const state = {
        state: m.state,
        version: typeof m.version === 'string' && /^\d+\.\d+\.\d+$/.test(m.version) ? m.version : null,
        error: typeof m.error === 'string' ? cleanWebText(m.error).slice(0, 300) || null : null,
        note: typeof m.note === 'string' ? cleanWebText(m.note).slice(0, 300) || null : null,
        restart: m.restart === 'when_empty' ? 'when_empty' : null,
        from: a.version ?? null, at: Date.now(),
      };
      const was = await this.ctx.storage.get('auto_update');
      await this.ctx.storage.put('auto_update', state);
      if (was?.state !== state.state || was?.version !== state.version || was?.from !== state.from) {
        this.note({
          off: 'updating itself is off (auto_update=false)',
          downloading: `downloading ${state.version ?? 'the newer mod'} to update itself`,
          staged: `${state.version ?? 'the newer mod'} is downloaded and in place; it starts with the next restart`
            + `${state.note ? ` (${state.note})` : ''}${state.restart ? ', which it does by itself once nobody is on' : ''}`,
          live: `starting ${state.version ?? 'the newer mod'} now, without a restart`,
          failed: `couldn't update itself to ${state.version ?? 'the newer mod'}${state.error ? `: ${state.error}` : ''}`,
          manual: `can't update itself${state.error ? `: ${state.error}` : ''}`,
        }[state.state]);
      }
      return;
    }
    // a player connecting their mcstats account from in game (mod 2.3.0, src/accounts/connect.js): { id, action, uuid, name, email? }
    if (m?.type === 'account' && typeof m.id === 'string') {
      let a;
      try {
        a = await accountRequest(this.env, m, (ws.deserializeAttachment() || {}).page || '');
      } catch (err) {
        console.error('account from game:', err.message);
        a = { ok: false, error: "the website couldn't keep it" };
      }
      try { ws.send(JSON.stringify({ type: 'ack', id: m.id, ...a })); } catch {}
      return;
    }
    // between two players in game (mod 2.29.0), sent only while this server's admins see every whisper: { from, to, text, ts }
    if (m?.type === 'players_whisper') {
      try {
        await keepPlayersWhisper(this.env, m, typeof m.text === 'string' ? cleanWebText(m.text) : '');
      } catch (err) {
        console.error('whisper between players:', err.message);
      }
      return;
    }
    // typed in game to a player who's only on the website (mod 1.8.0): { id, from, to, text }
    if (m?.type === 'whisper' && typeof m.id === 'string') {
      const answer = (error) => { try { ws.send(JSON.stringify({ type: 'ack', id: m.id, ok: !error, ...(error ? { error } : {}) })); } catch {} };
      const from = typeof m.from === 'string' && IGN_RE.test(m.from) ? m.from : null;
      const text = typeof m.text === 'string' ? cleanWebText(m.text) : '';
      const to = typeof m.to === 'string' ? (await this.whisperable()).find((n) => n.toLowerCase() === m.to.toLowerCase()) : null;
      if (!from || !text) return answer('bad message');
      if (!to) return answer(`${m.to} isn't on the website any more`);
      try {
        await deliverWhisper(this.env, { sender: from, target: to, text, via: 'game' });
        answer(null);
      } catch (err) {
        console.error('whisper from game:', err.message);
        answer("the dashboard couldn't keep it");
      }
    }
  }

  // Tells the mod on `ws` about a newer version, if there is one (src/mod/modupdate.js), by what it said it runs when it
  // connected. selfUpdate: with the jar to put in place of itself (only when the server's owners switched that on).
  // When it is, the time it was first offered that jar is kept for the dashboard's grace period (src/admin/admin.js
  // updatingItself); it's forgotten when that's switched off, so switching it on again starts the grace afresh.
  async offerUpdate(ws, selfUpdate) {
    const a = ws.deserializeAttachment() || {};
    const update = a.version ? modUpdateMessage(a.version, 8, a.minecraft, a.edition, selfUpdate) : null;
    if (update) ws.send(JSON.stringify(update));
    if (update?.auto) {
      const was = await this.ctx.storage.get('update_offered');
      if (was?.version !== update.latest || was?.from !== a.version) await this.ctx.storage.put('update_offered', { version: update.latest, from: a.version, at: Date.now() });
    } else if (!selfUpdate) await this.ctx.storage.delete('update_offered');
  }

  // What the server's Tenant says the mod is to record and who its staff are. Older mods don't know the message and drop it.
  async sendModeration(ws) {
    try {
      const { RAW, TENANT } = this.env;
      if (!TENANT?.id || !RAW?.TENANT) return false;
      ws.send(JSON.stringify(await tenantStub(RAW, TENANT.id).moderationForMod()));
      return true;
    } catch (err) {
      console.error('link moderation:', err.message);
      return false;
    }
  }

  // When this object first knew of the newest mod release, { version, at }: after the deploy that brought it, at the
  // first connection or status check. A mod from 2.15.0 updates itself within minutes of it.
  async releaseSeen() {
    let r = await this.ctx.storage.get('release_seen');
    if (r?.version !== MOD.version) {
      r = { version: MOD.version, at: Date.now() };
      await this.ctx.storage.put('release_seen', r);
    }
    return r;
  }

  // The mod's connection is gone (unless a newer one replaced it): pages' message boxes say so.
  async gone(ws) {
    await this.ctx.storage.put('closed_at', Date.now());
    if (!this.ctx.getWebSockets().some((s) => s !== ws)) await tellPresence(this.env, '/link', { up: false, backend: this.env.BACKEND || '' });
  }

  async webSocketClose(ws, code, reason) {
    this.note(`connection closed (${code}${reason ? `: ${reason}` : ''})`);
    try { ws.close(code === 1005 || code === 1006 ? 1000 : code, 'closed'); } catch {}
    await this.gone(ws);
  }

  async webSocketError(ws, error) {
    this.note(`connection error (${String(error?.message || error).slice(0, 80)})`);
    try { ws.close(1011, 'error'); } catch {}
    await this.gone(ws);
  }
}
