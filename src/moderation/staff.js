// A server's staff by Minecraft name (Admin → Roles): its mods and admins as the game knows them.
//
// It gives two things. In game, /mcstats flag without the hour's wait and /mcstats record (the mod is sent the list:
// src/live/link.js). On the website, the Moderation page, for an mcstats account that's connected to that player.
// Never more than that, for either level: no Liveview, no commands, nothing else of the admin page, since a name is
// easier to come by than an account an owner picked on Roles. An admin here can also delete rewinds and change
// Moderation's settings; a mod reviews.
//
// Players are kept by uuid when one with that name has been on the server, so a player who changes their name stays
// staff and whoever takes the old name doesn't.
//
// On a cracked server a name proves nothing by itself (anyone can join as anyone, unless a login plugin stops them), so
// there it only counts in game, and the Moderation page needs the tick on Roles.
//
//   GET  /api/admin/staff                      { staff: [{ name, uuid, level, account }], cracked }
//   POST /api/admin/staff { name, level }      level 'mod' or 'admin'; null takes them off. Owners and admins only
import { canManage } from '../accounts/roles.js';
import { accountMode } from '../stats/cracked.js';
import { json } from '../core/util.js';

export const LEVELS = ['mod', 'admin'];
const NAME_RE = /^[A-Za-z0-9_.]{1,20}$/;
const MAX_STAFF = 100;

export async function staffList(db) {
  try {
    return (await db.prepare(
      `SELECT COALESCE((SELECT p.name FROM players p WHERE p.uuid = s.uuid), s.name) AS name, s.uuid, s.level, s.added_by, s.added_at
       FROM staff s ORDER BY s.level, lower(s.name)`
    ).all()).results;
  } catch (err) {
    console.error('staff:', err.message);
    return [];
  }
}

// 'mod', 'admin' or null: what being staff in game gives this email on the website (its confirmed player, from
// /mcstats connect). A player an admin linked on Admin → Players counts too: they chose who that is.
export async function staffLevel(env, email) {
  try {
    const any = await env.DB.prepare('SELECT COUNT(*) AS n FROM staff').first();
    if (!any?.n) return null;
    const row = await env.DB.prepare(
      `SELECT s.level FROM staff s WHERE EXISTS (
         SELECT 1 FROM player_accounts a WHERE a.email = ?1 AND a.confirmed_at IS NOT NULL AND (a.uuid = s.uuid OR (s.uuid IS NULL AND lower(a.name) = lower(s.name))))
       OR EXISTS (SELECT 1 FROM roster_email e WHERE e.email = ?1 AND lower(e.ign) = lower(s.name))
       ORDER BY s.level LIMIT 1` // 'admin' sorts before 'mod'
    ).bind(email).first();
    if (!row) return null;
    return (await accountMode(env.DB)) === 'cracked' ? null : row.level;
  } catch (err) {
    console.error('staff level:', err.message);
    return null;
  }
}

// What someone is called to the rest of the staff and in game: the player their account is, or null. Never their email
// or the name on their account, which not everyone who moderates here may know.
export async function playerName(env, email) {
  if (!email) return null;
  const row = await env.DB.prepare(
    `SELECT COALESCE((SELECT p.name FROM players p WHERE p.uuid = a.uuid), a.name) AS name FROM player_accounts a WHERE a.email = ?1 AND a.confirmed_at IS NOT NULL
     UNION ALL SELECT e.ign FROM roster_email e WHERE e.email = ?1 AND e.ign NOT LIKE '@%' LIMIT 1`
  ).bind(email.toLowerCase()).first().catch((err) => { console.error('staff name:', err.message); return null; });
  return row?.name ?? null;
}

async function state(env) {
  const [staff, accounts, mode] = await Promise.all([
    staffList(env.DB),
    env.DB.prepare('SELECT uuid, lower(name) AS name FROM player_accounts WHERE confirmed_at IS NOT NULL').all().then((r) => r.results).catch(() => []),
    accountMode(env.DB).catch(() => null),
  ]);
  return {
    // account: whether an mcstats account is connected to them, which is how they open the Moderation page (never whose)
    staff: staff.map((s) => ({ name: s.name, uuid: s.uuid, level: s.level, account: accounts.some((a) => a.uuid === s.uuid || a.name === s.name.toLowerCase()) })),
    cracked: mode === 'cracked',
  };
}

// changed: called after the list changed, to tell the mod.
export async function handleStaff(request, env, url, who, changed) {
  if (!canManage(who.perms)) return json({ error: 'forbidden' }, 403);
  if (request.method === 'GET') return json(await state(env));
  if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  const { bad, b } = await bodyOf(request, url);
  if (bad) return bad;
  const name = typeof b?.name === 'string' ? b.name.trim() : '';
  if (!NAME_RE.test(name)) return json({ error: 'That isn’t a Minecraft name.' }, 400);
  if (b.level !== null && !LEVELS.includes(b.level)) return json({ error: 'They’re a mod or an admin.' }, 400);
  const db = env.DB;
  const known = await db.prepare(
    `SELECT p.uuid, p.name FROM players p WHERE p.name = ? COLLATE NOCASE
     ORDER BY (SELECT MAX(s.end_ts) FROM sessions s WHERE s.uuid = p.uuid) DESC LIMIT 1`
  ).bind(name).first();
  const key = known?.uuid ?? null;
  const had = await db.prepare('SELECT name FROM staff WHERE lower(name) = lower(?1) OR (uuid IS NOT NULL AND uuid = ?2)').bind(name, key).first();
  if (b.level === null) {
    await db.prepare('DELETE FROM staff WHERE lower(name) = lower(?1) OR (uuid IS NOT NULL AND uuid = ?2)').bind(name, key).run();
  } else {
    if (!had && (await db.prepare('SELECT COUNT(*) AS n FROM staff').first()).n >= MAX_STAFF) return json({ error: `A server can have ${MAX_STAFF} mods and admins.` }, 409);
    await db.batch([
      db.prepare('DELETE FROM staff WHERE lower(name) = lower(?1) OR (uuid IS NOT NULL AND uuid = ?2)').bind(name, key),
      db.prepare('INSERT INTO staff (name, uuid, level, added_by, added_at) VALUES (?, ?, ?, ?, ?)')
        .bind(known?.name ?? name, key, b.level, who.email, Math.floor(Date.now() / 1000)),
    ]);
  }
  console.log(`staff: ${who.email} ${b.level ? `made ${name} ${b.level}` : `took ${name} off`} on ${env.TENANT?.slug ?? 'this server'}`);
  await changed();
  return json(await state(env));
}

// A JSON body from this site's own page: { b }, or { bad: Response }.
export async function bodyOf(request, url, max = 8192) {
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return { bad: json({ error: 'wrong origin' }, 403) };
  if (!(request.headers.get('Content-Type') || '').startsWith('application/json')) return { bad: json({ error: 'expected JSON' }, 415) };
  try {
    const raw = await request.text();
    if (raw.length > max) return { bad: json({ error: 'too large' }, 413) };
    const b = JSON.parse(raw);
    return b && typeof b === 'object' ? { b } : { bad: json({ error: 'bad json' }, 400) };
  } catch {
    return { bad: json({ error: 'bad json' }, 400) };
  }
}
