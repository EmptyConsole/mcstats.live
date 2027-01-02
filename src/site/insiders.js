// Who may see the site's internal pages (/internals, src/site/internal.js), and what of them. Nobody else is told more than that
// they aren't allowed.
//
// Super admins (the SUPER_ADMIN_EMAIL secret) see and change everything, and are the only ones who see Roles. There they let other
// accounts in (internal_access in the DIRECTORY): to which pages, and whether they may change servers' tiers and limits.
//
// They can also make a temporary link (/internals/link/<token>), for 5 minutes to 48 hours. Whoever opens it while it works, signed in
// or not, sees every page but Roles until it runs out or is revoked there, and changes nothing. The link is a random token, kept here only as its
// hash (internal_links in the DIRECTORY), and opening it leaves the token in a cookie. It also stops if whoever made it is no longer a super admin.
import { accountOf } from '../accounts/account.js';
import { isSuper } from '../accounts/roles.js';
import { b64url, cookie, parseCookies, sha256Hex } from '../accounts/session.js';
import { json } from '../core/util.js';

// The pages an account can be given, in the order of their tabs; Roles comes after them, for super admins.
export const GRANTS = ['analytics', 'performance', 'github', 'servers', 'changelog'];
export const cleanPages = (v) => GRANTS.filter((p) => (Array.isArray(v) ? v : String(v || '').split(',')).includes(p));

export const local = (url) => url.hostname === 'localhost' || url.hostname === '127.0.0.1';

export const LINK_MINUTES = [5, 15, 60, 180, 360, 720, 1440, 2880];
const LINK_COOKIE = '__Host-mcs-internal';
const now = () => Math.floor(Date.now() / 1000);
const MAX_LINKS = 50;

// The links that work now, the newest first: { id, by, made_at, until }. The id is only good for revoking one; the link itself isn't kept.
export async function links(env) {
  const { results } = await env.DIRECTORY.prepare('SELECT id, email, made_at, until_at FROM internal_links WHERE until_at > ? ORDER BY made_at DESC, id').bind(now()).all();
  return results.filter((r) => isSuper(env, r)).map((r) => ({ id: r.id, by: r.email, made_at: r.made_at, until: r.until_at }));
}

// A new link's token, and when it ends (unix seconds). Null when there are too many already.
export async function newLink(env, email, minutes) {
  const at = now(), until = at + minutes * 60, token = b64url(crypto.getRandomValues(new Uint8Array(32)));
  await env.DIRECTORY.prepare('DELETE FROM internal_links WHERE until_at <= ?').bind(at).run();
  if ((await links(env)).length >= MAX_LINKS) return null;
  await env.DIRECTORY.prepare('INSERT INTO internal_links (id, email, made_at, until_at) VALUES (?, ?, ?, ?)').bind(await sha256Hex(token), email, at, until).run();
  return { token, until };
}

export const revokeLink = (env, id) => env.DIRECTORY.prepare('DELETE FROM internal_links WHERE id = ?').bind(id).run();

// When a link's token ends, or null if it doesn't work (any more).
async function linkUntil(env, token) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token || '')) return null;
  const r = await env.DIRECTORY.prepare('SELECT email, until_at FROM internal_links WHERE id = ? AND until_at > ?').bind(await sha256Hex(token), now()).first();
  return r && isSuper(env, r) ? r.until_at : null;
}

// The cookie that opening a link leaves, gone when the link is; null for a link that doesn't work.
export async function linkCookie(env, token) {
  const until = await linkUntil(env, token);
  return until && cookie(LINK_COOKIE, token, { path: '/', maxAge: Math.max(1, until - now()) });
}

// Who's asking, if they may see any of it: { email, super, pages, edit, own, until }. `own` is the pages their account was given, without a link. Null for everyone else. email is null for someone who
// isn't signed in and came by a temporary link; until is when that link ends, if it's what shows them some of the pages.
export async function insider(request, env, url) {
  const own = await byAccount(request, env, url);
  if (own?.super) return own;
  const until = await linkUntil(env, parseCookies(request)[LINK_COOKIE]);
  if (!until || own?.pages.length === GRANTS.length) return own;
  return { email: own?.email ?? null, super: false, pages: [...GRANTS], edit: !!own?.edit, own: own?.pages ?? [], until };
}

async function byAccount(request, env, url) {
  let email = (await accountOf(request, env))?.email ?? null;
  // a developer's own machine with DEV_NO_AUTH: whoever DEV_EMAIL is, as everywhere else on the site
  if (!email && env.DEV_NO_AUTH === '1' && local(url) && env.DEV_EMAIL) email = env.DEV_EMAIL.toLowerCase();
  return email ? granted(env, email) : null;
}

// What an account may see of them, by its email: null when that's nothing.
export async function granted(env, email) {
  if (isSuper(env, { email })) return { email, super: true, pages: [...GRANTS, 'roles'], edit: true };
  const row = await env.DIRECTORY.prepare('SELECT pages, edit FROM internal_access WHERE email = ?').bind(email).first();
  const pages = cleanPages(row?.pages);
  return pages.length ? { email, super: false, pages, edit: !!row.edit && pages.includes('servers') } : null;
}

// A POST's JSON body, from this site's own pages only: { b }, or a Response when it isn't one.
export async function postBody(request, url, max = 2048) {
  if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return json({ error: 'wrong origin' }, 403);
  const site = request.headers.get('Sec-Fetch-Site');
  if (site && site !== 'same-origin' && site !== 'none') return json({ error: 'wrong origin' }, 403);
  if (!(request.headers.get('Content-Type') || '').startsWith('application/json')) return json({ error: 'expected JSON' }, 415);
  try {
    const raw = await request.text();
    if (raw.length > max) return json({ error: 'too large' }, 413);
    const b = JSON.parse(raw || '{}');
    return b && typeof b === 'object' && !Array.isArray(b) ? { b } : json({ error: 'bad json' }, 400);
  } catch {
    return json({ error: 'bad json' }, 400);
  }
}
