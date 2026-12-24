// Players linking their own Minecraft account to chat from the website: Admin → Server, "Players linking themselves".
//
// Off as it comes: only an admin says who chats as whom (Admin → Players). On, a player types /mcstats connect in game
// and says yes on the Chat log (src/accounts/connect.js), which also makes their account a member here if it wasn't one.
//
// The setting (CHAT_LINK, JSON):
//   on       players can link themselves
//   who      'here' (as it comes): players who have been on this server, since the command is typed on it. 'any': also
//            anyone whose account is linked on another server that has mcstats, as the player they are there
//   groups   for 'here': only players whose LuckPerms group is one of these may chat. Empty: everyone who linked
//   cracked  for 'any': links made where the player's name wasn't checked with Mojang count too
//
// What's kept where. A link made on this server is a row in its own player_accounts, and proves they were on it. The
// directory's player_links is a copy of those, one per account and server, so that a server that chose 'any' can look one
// up. A link from elsewhere is never written into this server's player_accounts: that table also makes someone staff
// (src/moderation/staff.js), which another server's word must never do. It's read each time instead, so ending it there
// ends it here. And it only gives the chat log: no whispers, theirs or new ones, since those are private and another
// server's word is all there is for who they are.
import { cleanEmail } from './session.js';
import { accountMode } from '../stats/cracked.js';

export const WHO = ['here', 'any'];
const MAX_GROUPS = 40;
const GROUP_RE = /^[^\u0000-\u001f]{1,60}$/;
const now = () => Math.floor(Date.now() / 1000);
const directoryOf = (env) => env.RAW?.DIRECTORY ?? env.DIRECTORY;

// The setting as an object, whatever is stored. raw: the JSON, or null.
export function chatLinkOf(raw) {
  let v = null;
  try { v = JSON.parse(raw || 'null'); } catch { /* as it comes */ }
  return {
    on: v?.on === true,
    who: WHO.includes(v?.who) ? v.who : 'here',
    groups: Array.isArray(v?.groups) ? v.groups.filter((g) => typeof g === 'string') : [],
    cracked: v?.cracked === true,
  };
}

// What an admin sent, checked: the JSON to store, or null when it isn't one.
export function cleanChatLink(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  if (v.who !== undefined && !WHO.includes(v.who)) return null;
  const groups = v.groups ?? [];
  if (!Array.isArray(groups) || groups.length > MAX_GROUPS || groups.some((g) => typeof g !== 'string' || !GROUP_RE.test(g))) return null;
  return JSON.stringify({ on: v.on === true, who: v.who ?? 'here', groups: [...new Set(groups)], cracked: v.cracked === true });
}

// Read from the database, not env: the server's own objects (its web chat connection) have no settings in theirs.
export async function readChatLink(db) {
  const row = await db.prepare("SELECT value FROM settings WHERE key = 'CHAT_LINK'").first();
  return chatLinkOf(row?.value);
}

// Whether this player may link themselves. With it off, the server's staff by name still may: their link is what opens the
// Moderation page for them (src/moderation/staff.js). Links already made carry on either way.
export async function mayLink(db, uuid, name) {
  if ((await readChatLink(db)).on) return true;
  const row = await db.prepare(
    'SELECT EXISTS (SELECT 1 FROM staff WHERE uuid = ?1 OR (uuid IS NULL AND lower(name) = lower(?2))) AS ok'
  ).bind(uuid, name).first();
  return !!row?.ok;
}

// Whether the groups this server chose leave a player who linked themselves out of the chat.
export async function leftOutByGroup(db, set, uuid) {
  if (!set.on || set.who !== 'here' || !set.groups.length) return false;
  const row = await db.prepare('SELECT grp FROM player_groups WHERE uuid = ? AND grp IS NOT NULL ORDER BY ts DESC LIMIT 1').bind(uuid).first();
  return !row || !set.groups.includes(row.grp);
}

// ---- the directory's copy of the links made in game ----

const BEDROCK = /^00000000-0000-0000-/; // through Geyser and Floodgate: Xbox vouches for those
// Whether nobody vouched for the name: a made-up id, or a server that lets such players on.
async function uncheckedName(db, uuid) {
  if (uuid[14] !== '4' && !BEDROCK.test(uuid)) return true;
  return (await accountMode(db).catch(() => null)) === 'cracked';
}

const noted = new Map(); // what was last written, per server and email

// The player this email linked itself to here ({ uuid, name }), or null for nobody: the directory's copy, brought up to
// date. Never throws.
export async function noteLink(env, email, own) {
  const dir = directoryOf(env);
  const server = env.TENANT?.id;
  const e = cleanEmail(email);
  if (!dir || !server || !e) return;
  const key = `${server}\u0000${e}`;
  const want = own ? `${own.uuid}:${own.name}` : '';
  if (noted.get(key) === want) return;
  try {
    if (own) {
      await dir.prepare(
        `INSERT INTO player_links (account_id, server_id, uuid, name, cracked, linked_at) SELECT id, ?1, ?2, ?3, ?4, ?5 FROM accounts WHERE email = ?6
         ON CONFLICT(account_id, server_id) DO UPDATE SET uuid = excluded.uuid, name = excluded.name, cracked = excluded.cracked`
      ).bind(server, own.uuid, own.name, (await uncheckedName(env.DB, own.uuid)) ? 1 : 0, now(), e).run();
    } else {
      await dir.prepare('DELETE FROM player_links WHERE server_id = ? AND account_id = (SELECT id FROM accounts WHERE email = ?)').bind(server, e).run();
    }
    noted.set(key, want);
    if (noted.size > 2000) noted.delete(noted.keys().next().value);
  } catch (err) {
    console.error('chat link: noting:', err.message);
  }
}

// A player's link on this server ended, in game or by an admin.
export async function forgetLink(env, uuid) {
  const dir = directoryOf(env);
  const server = env.TENANT?.id;
  const u = String(uuid || '').toLowerCase();
  if (!dir || !server || !u) return;
  try {
    await dir.prepare('DELETE FROM player_links WHERE server_id = ? AND uuid = ?').bind(server, u).run();
    for (const [k, v] of noted) if (k.startsWith(`${server}\u0000`) && v.startsWith(`${u}:`)) noted.delete(k);
  } catch (err) {
    console.error('chat link: forgetting:', err.message);
  }
}

// Who these emails are by their links on other servers, as this server's setting allows: email -> { uuid, name }. A
// player who's someone else here already is left out: linked to another account (in game or by an admin), one of
// the staff, or with the name of a different player who has been here. They link on this server instead.
export async function playersElsewhere(env, emails, set) {
  const out = new Map();
  if (!set.on || set.who !== 'any' || !emails.length) return out;
  const dir = directoryOf(env);
  for (let i = 0; i < emails.length; i += 50) {
    const part = emails.slice(i, i + 50).map(cleanEmail);
    const { results } = await dir.prepare(
      `SELECT a.email, l.uuid, l.name FROM player_links l JOIN accounts a ON a.id = l.account_id JOIN servers s ON s.id = l.server_id
       WHERE l.server_id != ? AND s.closed_at IS NULL AND (l.cracked = 0 OR ?) AND a.email IN (${part.map(() => '?').join(', ')})
       ORDER BY l.cracked, l.linked_at DESC`
    ).bind(env.TENANT.id, set.cracked ? 1 : 0, ...part).all();
    if (!results.length) continue;
    const taken = await env.DB.batch(results.map((r) => env.DB.prepare(
      `SELECT EXISTS (SELECT 1 FROM player_accounts WHERE confirmed_at IS NOT NULL AND email != ?3 AND (uuid = ?1 OR lower(name) = lower(?2)))
           OR EXISTS (SELECT 1 FROM roster_email WHERE lower(ign) = lower(?2) AND lower(email) != ?3)
           OR EXISTS (SELECT 1 FROM staff WHERE uuid = ?1 OR lower(name) = lower(?2))
           OR EXISTS (SELECT 1 FROM players WHERE name = ?2 COLLATE NOCASE AND uuid != ?1) AS n`
    ).bind(r.uuid, r.name, r.email)));
    results.forEach((r, k) => { if (!taken[k].results[0].n && !out.has(r.email)) out.set(r.email, { uuid: r.uuid, name: r.name }); });
  }
  return out;
}

export const playerElsewhere = async (env, email, set) => (email ? (await playersElsewhere(env, [email], set)).get(cleanEmail(email)) ?? null : null);
