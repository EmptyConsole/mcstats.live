// Who may see the site's internal pages (/internal, src/site/internal.js), and what of them. Nobody else is told more than that
// they aren't allowed.
//
// Super admins (the SUPER_ADMIN_EMAIL secret) see and change everything, and are the only ones who see Roles. There they let other
// accounts in (internal_access in the DIRECTORY): to which pages, and whether they may change servers' tiers and limits.
//
// They can also make a temporary link (/internal/link/<token>), for 15 minutes to 48 hours. Whoever opens it while it works, signed in
// or not, sees every page but Roles until it runs out, and changes nothing. The link is a signed token (src/accounts/session.js) that says when it
// ends, and opening it keeps that token in a cookie, so nothing is stored here. It also stops if whoever made it is no longer a super admin.
import { accountOf } from '../accounts/account.js';
import { isSuper } from '../accounts/roles.js';
import { cookie, emailTag, parseCookies, signToken, verifyToken } from '../accounts/session.js';
import { json } from '../core/util.js';

// The pages an account can be given, in the order of their tabs; Roles comes after them, for super admins.
export const GRANTS = ['analytics', 'performance', 'github', 'servers', 'changelog'];
export const cleanPages = (v) => GRANTS.filter((p) => (Array.isArray(v) ? v : String(v || '').split(',')).includes(p));

export const local = (url) => url.hostname === 'localhost' || url.hostname === '127.0.0.1';

export const LINK_MINUTES = [15, 60, 180, 360, 720, 1440, 2880];
const LINK_COOKIE = '__Host-mcs-internal';
const now = () => Math.floor(Date.now() / 1000);
const supersOf = (env) => String(env.SUPER_ADMIN_EMAIL || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);

// A new link's token, and when it ends (unix seconds). Its maker is in it as a tag, since whoever has the link can read what's in it.
export async function newLink(env, email, minutes) {
  const until = now() + minutes * 60;
  return { token: await signToken(env, { k: 'internal', s: 'link', x: until, by: await emailTag(env, email) }), until };
}

// When a link's token ends, or null if it doesn't work (any more).
async function linkUntil(env, token) {
  const p = token ? await verifyToken(env, token, 'internal', 'link') : null;
  if (!p) return null;
  const tags = await Promise.all(supersOf(env).map((e) => emailTag(env, e)));
  return tags.includes(p.by) ? p.x : null;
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
  if (!email) return null;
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
