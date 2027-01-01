// "Your servers": each mcstats account's own list of servers (the account_servers table,
// directory-migrations/0004_my_servers.sql), shown at /servers, the one it last went into first (opened_at,
// directory-migrations/0011_closing_servers.sql).
//
// What goes on it:
//   by itself   a server the account makes (src/site/site.js), joins with its password while signed in (src/site/site.js),
//               or opens as a member (src/index.js, when the stats page is served). Never one it took off.
//   asked for   "Add to my servers" on any server's page it can see (POST /<server>/api/mine, src/index.js)
//
//   GET  /api/site/mine                    { servers: [...], closing: [...] }: the list, each with the account's role
//                                          there and who's on, and the servers it closed that aren't deleted yet
//   POST /api/site/mine/remove { server: slug, close? }   leaves the server (src/accounts/closing.js): the account's role
//                                          there goes, and it comes off the list. The last one on it is answered
//                                          { confirm: 'close' } and asked again with close: true, which closes it.
//   POST /api/site/mine/reopen { server: slug }           undoes closing it, while it's not deleted yet
//   POST /<server>/api/mine  { saved: true | false }    on or off the list, from the server's own page (only the list)
//
// Being on the list gives nothing: what an account may see or do on a server is still that server's own
// business (src/core/tenant.js access(), src/accounts/roles.js). Each row's role and online players come from the server's
// own object (card()), which only tells an account that may see the server.
import { expiryOf, expiryPolicy, expiryShown } from './expiry.js';
import { closingFor, leaveServer, reopenServer } from './closing.js';
import { passwordStamp } from './session.js';
import { tenantStub } from '../core/tenantenv.js';
import { json } from '../core/util.js';

export const MAX_LISTED = 60;
// the /new wizard's steps (src/site/site.js STEPS): reaching the last one means setup is done
const SETUP_STEPS = 5;
// players named per server; the rest are a count
const NAMED = 8;
const now = () => Math.floor(Date.now() / 1000);

const listedCount = async (env, accountId) => (await env.DIRECTORY.prepare(
  'SELECT COUNT(*) AS n FROM account_servers WHERE account_id = ? AND removed_at IS NULL'
).bind(accountId).first('n')) ?? 0;

// The next place at the end of the account's list, as SQL (?1 is the account).
const END = '(SELECT COALESCE(MAX(position), 0) + 1 FROM account_servers WHERE account_id = ?1)';

// A signed-in account was let in to a server: joined it with its password (view: { stamp, until }, from the
// viewer cookie), or opened it as a member or its owner. auto: whether that's enough to put it on the list by
// itself; it never puts back a server the account took off. Each time is noted (opened_at), for the list's
// order. Returns whether it's on the list now.
export async function noteServer(env, accountId, serverId, { auto = false, view = null } = {}) {
  const db = env.DIRECTORY;
  const t = now();
  const row = await db.prepare('SELECT removed_at, view_stamp, view_until, opened_at FROM account_servers WHERE account_id = ? AND server_id = ?')
    .bind(accountId, serverId).first();
  if (!row) {
    if (!auto || (await listedCount(env, accountId)) >= MAX_LISTED) return false;
    await db.prepare(
      `INSERT INTO account_servers (account_id, server_id, position, added_at, opened_at, view_stamp, view_until) VALUES (?1, ?2, ${END}, ?3, ?3, ?4, ?5)
       ON CONFLICT(account_id, server_id) DO NOTHING`
    ).bind(accountId, serverId, t, view?.stamp ?? null, view?.until ?? null).run();
    return true;
  }
  // a later join (a new cookie, or after a new password) is remembered, on the list or not; and when it was
  // opened, at most once a minute (a page reloaded over and over is one visit)
  const joined = view && (row.view_stamp !== view.stamp || row.view_until !== view.until);
  const opened = !row.opened_at || t - row.opened_at >= 60;
  if (joined || opened) {
    await db.prepare(
      `UPDATE account_servers SET view_stamp = ?1, view_until = ?2, opened_at = CASE WHEN ?3 THEN ?4 ELSE opened_at END
       WHERE account_id = ?5 AND server_id = ?6`
    ).bind(joined ? view.stamp : row.view_stamp, joined ? view.until : row.view_until, opened ? 1 : 0, t, accountId, serverId).run();
  }
  return row.removed_at == null;
}

// "Add to my servers": on the list, at the top (it's being opened as this happens). { ok } or { error }.
export async function saveServer(env, accountId, serverId, view = null) {
  const db = env.DIRECTORY;
  const had = await db.prepare('SELECT removed_at FROM account_servers WHERE account_id = ? AND server_id = ?').bind(accountId, serverId).first();
  if (had && had.removed_at == null) return { ok: true };
  if ((await listedCount(env, accountId)) >= MAX_LISTED) return { error: `Your list can have up to ${MAX_LISTED} servers. Remove one first.` };
  await db.prepare(
    `INSERT INTO account_servers (account_id, server_id, position, added_at, opened_at, view_stamp, view_until) VALUES (?1, ?2, ${END}, ?3, ?3, ?4, ?5)
     ON CONFLICT(account_id, server_id) DO UPDATE SET position = excluded.position, added_at = excluded.added_at, opened_at = excluded.opened_at, removed_at = NULL,
       view_stamp = COALESCE(excluded.view_stamp, view_stamp), view_until = COALESCE(excluded.view_until, view_until)`
  ).bind(accountId, serverId, now(), view?.stamp ?? null, view?.until ?? null).run();
  return { ok: true };
}

// Off the list. The row stays (removed_at), so opening the server again doesn't put it back.
export async function unsaveServer(env, accountId, serverId) {
  await env.DIRECTORY.prepare('UPDATE account_servers SET removed_at = ? WHERE account_id = ? AND server_id = ? AND removed_at IS NULL')
    .bind(now(), accountId, serverId).run();
}

// The account's list, the one it went into last first: what /servers draws. A closed server isn't on anyone's.
async function listed(env, account) {
  const { results } = await env.DIRECTORY.prepare(
    `SELECT s.id, s.slug, s.name, s.join_hash, s.owner_email, s.created_at, w.step, a.view_stamp, a.view_until, COALESCE(a.opened_at, a.added_at) AS opened_at
     FROM account_servers a JOIN servers s ON s.id = a.server_id LEFT JOIN wizard w ON w.server_id = s.id
     WHERE a.account_id = ? AND a.removed_at IS NULL AND s.closed_at IS NULL
     ORDER BY COALESCE(a.opened_at, a.added_at) DESC, a.position DESC, s.id LIMIT ?`
  ).bind(account.id, MAX_LISTED).all();
  const t = now(), policy = await expiryPolicy(env);
  // every server is asked at once; one that doesn't answer is shown without its details rather than holding up the rest
  const cards = await Promise.all(results.map((r) => tenantStub(env, r.id)
    .card({ email: account.email, viewer: !!r.view_stamp && r.view_stamp === passwordStamp(r) && r.view_until > t })
    .catch((err) => { console.error(`my servers: ${r.slug}:`, err.message); return null; })));
  return results.map((r, i) => {
    const c = cards[i];
    const base = { slug: r.slug, name: r.name, opened_at: r.opened_at, owner: r.owner_email === account.email, step: r.owner_email === account.email ? Math.min(SETUP_STEPS, r.step ?? SETUP_STEPS) : null };
    if (!c) return { ...base, access: null };
    const players = c.access ? c.players || [] : [];
    return {
      ...base,
      // whether a Minecraft server is linked to it, and for its admins, when it's deleted if that's where it's heading
      linked: c.linked, expiry: c.expiry ? expiryShown(expiryOf(c.expiry, r.created_at, policy)) : null,
      role: c.role, viewer: c.viewer, public: c.public, access: c.access,
      linking: !!c.linking, player: c.player ?? null, // players can link themselves there, and who this account is (/account)
      ...(c.access ? { status: c.status, online: c.online, max: c.max, players: players.slice(0, NAMED), more: Math.max(0, c.online - Math.min(players.length, NAMED)) } : {}),
    };
  });
}

// Under /api/site/mine (src/site/site.js has checked the body and that an account is signed in). b: the POST's body.
export async function handleMine(request, env, path, account, b) {
  if (path === '/mine') {
    if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405);
    const [servers, closing] = await Promise.all([listed(env, account), closingFor(env, account)]);
    return json({ servers, closing, max: MAX_LISTED });
  }
  if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  if (path === '/mine/remove') {
    const slug = typeof b.server === 'string' ? b.server : '';
    const row = await env.DIRECTORY.prepare('SELECT id, slug, name, owner_email FROM servers WHERE slug = ? AND closed_at IS NULL').bind(slug).first();
    if (!row) return json({ ok: true });
    const out = await leaveServer(env, account, row, b);
    // refused, or waiting for the last one to confirm: it stays on the list as it was
    if (out.body.ok === true) await unsaveServer(env, account.id, row.id);
    return json(out.body, out.status);
  }

  if (path === '/mine/reopen') return reopenServer(env, account, b.server);

  return json({ error: 'not found' }, 404);
}
