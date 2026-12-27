// Who may see the site's internal pages (/internal, src/site/internal.js), and what of them. Nobody else is told more than that
// they aren't allowed.
//
// Super admins (the SUPER_ADMIN_EMAIL secret) see and change everything, and are the only ones who change Roles. There they let other
// accounts in (internal_access in the DIRECTORY): to which pages, and whether they may change servers' tiers and limits.
import { accountOf } from '../accounts/account.js';
import { isSuper } from '../accounts/roles.js';
import { json } from '../core/util.js';

// The pages an account can be given, in the order of their tabs. Changelog and Roles come after them, for everyone who's in at
// all; only super admins change anything on Roles (changeRole in src/site/internal.js).
export const GRANTS = ['analytics', 'github', 'servers'];
const FOR_ALL = ['changelog', 'roles'];
export const cleanPages = (v) => GRANTS.filter((p) => (Array.isArray(v) ? v : String(v || '').split(',')).includes(p));

export const local = (url) => url.hostname === 'localhost' || url.hostname === '127.0.0.1';

// Who's asking, if they may see any of it: { email, super, pages, edit }. Null for everyone else.
export async function insider(request, env, url) {
  let email = (await accountOf(request, env))?.email ?? null;
  // a developer's own machine with DEV_NO_AUTH: whoever DEV_EMAIL is, as everywhere else on the site
  if (!email && env.DEV_NO_AUTH === '1' && local(url) && env.DEV_EMAIL) email = env.DEV_EMAIL.toLowerCase();
  if (!email) return null;
  if (isSuper(env, { email })) return { email, super: true, pages: [...GRANTS, ...FOR_ALL], edit: true };
  const row = await env.DIRECTORY.prepare('SELECT pages, edit FROM internal_access WHERE email = ?').bind(email).first();
  const pages = cleanPages(row?.pages);
  return pages.length ? { email, super: false, pages: [...pages, ...FOR_ALL], edit: !!row.edit && pages.includes('servers') } : null;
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
