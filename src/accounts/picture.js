// Account pictures: what stands for an account in the top bar and on /account. One of
//
//   minecraft  the face of a Minecraft player the account is on some server (connected in game with /mcstats connect,
//              or given its email on Admin → Players), from the player's skin (/api/discord/head/<uuid>.png)
//   google     the profile picture of the Google account it signs in with (src/accounts/google.js), fetched by the Worker
//   upload     a picture the account uploaded (made square and small in the browser first)
//   letter     the first letter of its email, as before
//
// The account chooses (accounts.picture). Automatic (NULL) is: the Minecraft head (on a server's own page, the
// player it is on that server; elsewhere the player it was linked to most recently), else Google's picture, else
// the letter. Only the account itself sees its picture; nothing here is shown to anyone else.
//
// Which player an account is on each server lives in that server's own object; account_players in the directory is
// a copy, refreshed whenever the account opens that server's Chat log or connects a player there (notePlayer), and
// cleared when a player is disconnected (forgetPlayer).
//
//   GET  /api/account/picture           { picture, choice, options: [...] } for /account
//   POST /api/account/picture           { choice: 'auto' | 'letter' | 'google' | 'upload' | 'minecraft:<uuid>' }
//   POST /api/account/picture/upload    the image itself (Content-Type image/png, image/webp or image/jpeg, 200 KB at most)
//   POST /api/account/picture/remove    the uploaded picture goes
//   GET  /api/account/picture/upload    the uploaded picture (the account's own only)
//   GET  /api/account/picture/google    its Google picture, through the Worker
import { cleanPicture, googleReady } from './google.js';
import { connectedPlayer } from './connect.js';
import { limit, tooMany } from '../core/limiter.js';
import { json } from '../core/util.js';

export const MAX_UPLOAD = 200 * 1024;
const now = () => Math.floor(Date.now() / 1000);
const UUID32 = /^[0-9a-f]{32}$/;
const NAME_RE = /^[A-Za-z0-9_.]{1,20}$/;

// ---- what the picture is ----

const headUrl = (p) => `/api/discord/head/${p.uuid}.png?${new URLSearchParams({ n: p.name })}`;
// a few characters that change with the address, so a new Google picture isn't the old one from the browser's cache
const stamp = (s) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
};

async function load(env, accountId) {
  const [acct, players] = await env.DIRECTORY.batch([
    env.DIRECTORY.prepare(
      `SELECT a.email, a.picture AS choice, (a.pw_hash IS NOT NULL) AS has_password, l.picture AS google, l.email AS google_email, (l.subject IS NOT NULL) AS has_google, p.updated_at AS uploaded
       FROM accounts a
       LEFT JOIN account_logins l ON l.account_id = a.id AND l.provider = 'google'
       LEFT JOIN account_pictures p ON p.account_id = a.id
       WHERE a.id = ?`
    ).bind(accountId),
    env.DIRECTORY.prepare(
      `SELECT ap.server_id, ap.uuid, ap.name, ap.updated_at, s.name AS server, s.slug
       FROM account_players ap JOIN servers s ON s.id = ap.server_id
       WHERE ap.account_id = ? ORDER BY ap.updated_at DESC, s.name`
    ).bind(accountId),
  ]);
  return { a: acct.results[0] ?? null, players: players.results };
}

const letterOf = (email) => ({ kind: 'letter', letter: (String(email || '').trim().charAt(0) || '?').toUpperCase() });
const minecraftOf = (p) => ({ kind: 'minecraft', url: headUrl(p), name: p.name, uuid: p.uuid });
const googleOf = (a) => ({ kind: 'google', url: `/api/account/picture/google?v=${stamp(a.google)}` });
const uploadOf = (a) => ({ kind: 'upload', url: `/api/account/picture/upload?v=${a.uploaded}` });

// The picture as the pages draw it: { kind, url?, letter?, name? }. serverId: the server whose page this is, if any.
function resolve({ a, players }, serverId = null) {
  if (!a) return null;
  const c = a.choice || '';
  if (c.startsWith('minecraft:')) {
    const p = players.find((x) => x.uuid === c.slice(10));
    if (p) return minecraftOf(p);
  }
  if (c === 'google' && a.google) return googleOf(a);
  if (c === 'upload' && a.uploaded) return uploadOf(a);
  if (c === 'letter') return letterOf(a.email);
  // automatic
  const here = serverId ? players.find((x) => x.server_id === serverId) : null;
  if (here || players[0]) return minecraftOf(here || players[0]);
  if (a.google) return googleOf(a);
  if (a.uploaded) return uploadOf(a);
  return letterOf(a.email);
}

export async function pictureOf(env, accountId, serverId = null) {
  try {
    return resolve(await load(env, accountId), serverId);
  } catch (err) {
    console.error('picture:', err.message);
    return null; // a database from before 0010: the letter, as before
  }
}

// ---- which player the account is on a server (called from that server's own code: env is a server's env) ----

// The Minecraft player this email is on this server: the one Admin → Players gave it this season, else the one that
// connected it in game. As { uuid (32 hex), name }, or null (none, or one never seen on the server, with no face).
export async function playerOfEmail(env, email, season) {
  const db = env.DB;
  const row = await db.prepare("SELECT ign FROM roster_email WHERE season = ? AND email = ? AND ign != '@admin'").bind(season, email).first().catch(() => null);
  let name = row?.ign ?? null, uuid = null;
  if (!name) {
    const own = await connectedPlayer(db, email);
    if (own) ({ name, uuid } = own);
  }
  if (!name) return null;
  if (!uuid) {
    const p = await db.prepare(
      `SELECT p.uuid, p.name FROM players p WHERE p.name = ? COLLATE NOCASE
       ORDER BY (SELECT MAX(s.end_ts) FROM sessions s WHERE s.uuid = p.uuid) DESC LIMIT 1`
    ).bind(name).first().catch(() => null);
    if (!p) return null;
    ({ uuid, name } = p);
  }
  uuid = String(uuid).replace(/-/g, '').toLowerCase();
  return UUID32.test(uuid) && NAME_RE.test(name) ? { uuid, name } : null;
}

const directoryOf = (env) => env.RAW?.DIRECTORY ?? env.DIRECTORY;
// what was last written, per server and email, so opening the Chat log again doesn't write the same thing again
const noted = new Map();

// The directory's copy of who this email is on this server (env.TENANT), brought up to date. Never throws.
export async function notePlayer(env, email, player) {
  const db = directoryOf(env);
  const serverId = env.TENANT?.id;
  if (!db || !serverId || !email) return;
  const key = `${serverId}\u0000${email}`;
  const want = player ? `${player.uuid}:${player.name}` : '';
  if (noted.get(key) === want) return;
  try {
    if (player) {
      await db.prepare(
        `INSERT INTO account_players (account_id, server_id, uuid, name, updated_at)
         SELECT id, ?1, ?2, ?3, ?4 FROM accounts WHERE email = ?5
         ON CONFLICT(account_id, server_id) DO UPDATE SET uuid = excluded.uuid, name = excluded.name, updated_at = excluded.updated_at
         WHERE account_players.uuid != excluded.uuid OR account_players.name != excluded.name`
      ).bind(serverId, player.uuid, player.name, now(), email).run();
    } else {
      await db.prepare('DELETE FROM account_players WHERE server_id = ? AND account_id = (SELECT id FROM accounts WHERE email = ?)').bind(serverId, email).run();
    }
    noted.set(key, want);
    if (noted.size > 2000) noted.delete(noted.keys().next().value);
  } catch (err) {
    console.error('picture: noting a player:', err.message);
  }
}

// A player's connection ended on this server (in game, or an admin took it away): no account shows them from here.
export async function forgetPlayer(env, uuid) {
  const db = directoryOf(env);
  const serverId = env.TENANT?.id;
  const u = String(uuid || '').replace(/-/g, '').toLowerCase();
  if (!db || !serverId || !UUID32.test(u)) return;
  try {
    await db.prepare('DELETE FROM account_players WHERE server_id = ? AND uuid = ?').bind(serverId, u).run();
    for (const [k, v] of noted) if (k.startsWith(`${serverId}\u0000`) && v.startsWith(`${u}:`)) noted.delete(k);
  } catch (err) {
    console.error('picture: forgetting a player:', err.message);
  }
}

// ---- the API ----

// The image's type from its first bytes (never from what the browser said), or null.
export function imageType(bytes) {
  const b = bytes;
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 12 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP') return 'image/webp';
  return null;
}

const image = (body, type) => new Response(body, {
  headers: {
    'Content-Type': type, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox", 'Cross-Origin-Resource-Policy': 'same-origin',
  },
});
const notFound = () => new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });

// Every picture /account offers, and which is chosen.
async function options(env, me) {
  const data = await load(env, me.id);
  const { a, players } = data;
  if (!a) return json({ error: 'not found' }, 404);
  const seen = new Set();
  const heads = players.filter((p) => !seen.has(p.uuid) && seen.add(p.uuid)).map((p) => ({
    choice: `minecraft:${p.uuid}`, ...minecraftOf(p),
    servers: players.filter((x) => x.uuid === p.uuid).map((x) => x.server),
  }));
  return json({
    picture: resolve(data),
    choice: a.choice || 'auto',
    options: [
      ...heads,
      ...(a.google ? [{ choice: 'google', ...googleOf(a) }] : []),
      ...(a.uploaded ? [{ choice: 'upload', ...uploadOf(a) }] : []),
      { choice: 'letter', ...letterOf(a.email) },
    ],
    google: { ready: googleReady(env), linked: !!a.has_google, email: a.google_email ?? null, picture: !!a.google },
    // whether it can be signed in to with a password (an account made with Google has none until it sets one)
    password: !!a.has_password,
    max_upload: MAX_UPLOAD,
  });
}

// The parts of /api/account/picture… that aren't JSON: the two images (GET) and the upload (an image body).
// Returns null for the JSON ones, which src/accounts/account.js handles with its usual checks.
export async function handlePictureRaw(request, env, url, path, me) {
  if (request.method === 'GET' && path === '/picture/upload') {
    if (!me) return notFound();
    const row = await env.DIRECTORY.prepare('SELECT type, data FROM account_pictures WHERE account_id = ?').bind(me.id).first();
    return row ? image(new Uint8Array(row.data), row.type) : notFound();
  }
  if (request.method === 'GET' && path === '/picture/google') {
    if (!me) return notFound();
    const row = await env.DIRECTORY.prepare("SELECT picture FROM account_logins WHERE provider = 'google' AND account_id = ?").bind(me.id).first();
    const src = cleanPicture(row?.picture);
    if (!src) return notFound();
    // Google's addresses end in a size ("=s96-c"); ask for one big enough to look sharp at 2x
    const sized = src.replace(/=s\d+(-c)?$/, '=s128-c');
    const res = await fetch(sized, { cf: { cacheTtl: 86400, cacheEverything: true } }).catch(() => null);
    const type = res?.ok ? (res.headers.get('Content-Type') || '').split(';')[0] : '';
    if (!/^image\/(png|jpeg|webp|gif)$/.test(type)) return notFound();
    return image(res.body, type);
  }
  if (request.method === 'POST' && path === '/picture/upload') {
    // from this site's own page: another site can't send an image body without asking first, and is refused here anyway
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) return json({ error: 'wrong origin' }, 403);
    const site = request.headers.get('Sec-Fetch-Site');
    if (site && site !== 'same-origin' && site !== 'none') return json({ error: 'wrong origin' }, 403);
    if (!me) return json({ error: 'Sign in first.', reason: 'signed_out' }, 401);
    if (!/^image\/(png|webp|jpeg)$/.test(request.headers.get('Content-Type') || '')) return json({ error: 'That isn’t a PNG, WebP or JPEG image.' }, 415);
    const lim = await limit(env, [[`picture:${me.id}`, 20, 3600]]);
    if (!lim.ok) return tooMany(lim.retry);
    if (Number(request.headers.get('Content-Length') || 0) > MAX_UPLOAD) return json({ error: 'That picture is too big (200 KB at most).' }, 413);
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.length > MAX_UPLOAD) return json({ error: 'That picture is too big (200 KB at most).' }, 413);
    const type = imageType(bytes);
    if (!type) return json({ error: 'That isn’t a PNG, WebP or JPEG image.' }, 415);
    const t = now();
    await env.DIRECTORY.batch([
      env.DIRECTORY.prepare(
        'INSERT INTO account_pictures (account_id, type, data, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(account_id) DO UPDATE SET type = ?2, data = ?3, updated_at = ?4'
      ).bind(me.id, type, bytes, t),
      // uploading one is choosing it
      env.DIRECTORY.prepare("UPDATE accounts SET picture = 'upload' WHERE id = ?").bind(me.id),
    ]);
    return options(env, me);
  }
  return null;
}

// GET /api/account/picture and the JSON POSTs (b: the body, already checked). me: signed in.
export async function handlePicture(request, env, path, me, b) {
  if (path === '/picture' && request.method === 'GET') return options(env, me);
  if (path === '/picture' && request.method === 'POST') {
    const c = typeof b.choice === 'string' ? b.choice : '';
    const ok = c === 'auto' || c === 'letter' || c === 'google' || c === 'upload' || /^minecraft:[0-9a-f]{32}$/.test(c);
    if (!ok) return json({ error: 'expected { choice }' }, 400);
    await env.DIRECTORY.prepare('UPDATE accounts SET picture = ? WHERE id = ?').bind(c === 'auto' ? null : c, me.id).run();
    return options(env, me);
  }
  if (path === '/picture/remove' && request.method === 'POST') {
    await env.DIRECTORY.batch([
      env.DIRECTORY.prepare('DELETE FROM account_pictures WHERE account_id = ?').bind(me.id),
      env.DIRECTORY.prepare("UPDATE accounts SET picture = NULL WHERE id = ? AND picture = 'upload'").bind(me.id),
    ]);
    return options(env, me);
  }
  return json({ error: 'not found' }, 404);
}
