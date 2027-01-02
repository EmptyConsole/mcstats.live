// mcstats accounts: an email address and a password, signed in site-wide. Under /api/account/:
//
//   POST /api/account/code      { email, next? }            emails an 8-digit code (and a link carrying it) that
//                                                           proves the address. The answer is the same whether
//                                                           or not the address has an account.
//   POST /api/account/password  { email, code, password, confirm }  with that code: makes the account, or (if there is
//                                                           one) gives it a new password and signs it out
//                                                           everywhere else. Signs in.
//   POST /api/account/login     { email, password }         signs in
//   POST /api/account/logout                                signs this browser out
//   POST /api/account/logout-all                            signs the account out everywhere
//   POST /api/account/delete    { confirm?, close? }        deletes the account (src/accounts/deleting.js). Without confirm
//                                                           it only answers what that would do
//   POST /api/account/change    { current, password, confirm }  a new password; signed out everywhere else
//   GET  /api/account/me        { email, picture, google }  who's signed in (email: null if nobody), their picture
//                                                           (src/accounts/picture.js), and whether Google sign-in is set up
//   GET  /api/account/keys      { keys }                    the Liveview keys the account has changed (null: none)
//   POST /api/account/keys      { keys }                    keeps them: { action: [key or null, …] }; {} is the usual ones
//   POST /api/account/wide      { wide: true | false }      whether servers' pages start out in wide mode for it
//   GET  /api/account/reach     { closed }                  when it closed "Need something custom?" on a chat log (null: never)
//   POST /api/account/reach     { closed }                  keeps that: { n: times closed, due: when it's back, in ms }
//   GET  /api/account/google/…, POST /api/account/google/unlink   signing in with Google (src/accounts/google.js)
//   …/api/account/picture…                                  the account's picture (src/accounts/picture.js)
//
// An account is only ever made by someone who received a code at its address (or whose address Google says is
// verified, src/accounts/google.js): what a person may do on a server goes by their email (src/accounts/roles.js), so an unproven
// address would be someone else's access.
//
// How it's kept (directory-migrations/0003_accounts.sql):
//   accounts  the email and the password's hash (src/accounts/password.js). The password itself is never stored or logged.
//   sessions  the SHA-256 of each signed-in browser's token. The cookie (__Host-mcs: HttpOnly, Secure,
//             SameSite=Lax) holds the token and nothing else, so nothing about the account is in the browser
//             and a session can be ended from here: sign out, sign out everywhere, a new password. One ends by
//             itself 90 days after the last visit: each visit starts the 90 days again (withRenewal, below).
//
// Guessing is slowed three ways: every answer about a wrong email or password is the same and takes as long
// (a made-up hash is checked when there's no account); attempts are counted per address and email, per email
// and per address (src/core/limiter.js); and a code is 8 digits, allows five tries in all, and lasts ten minutes.
import {
  ACCOUNT_CODE_RE, b64url, cleanEmail, clearCookie, codeHash, CODE_MINUTES, CODE_TRIES, cookie, DAY, EMAIL_RE, newAccountCode, parseCookies,
  randomHex, sameString, SESSION_COOKIE, SESSION_DAYS, sessionReady, sha256Hex,
} from './session.js';
import { checkAccountPassword, hashAccountPassword, passwordProblem } from './password.js';
import { ipKey, limit, tooMany } from '../core/limiter.js';
import { accountCodeEmail, passwordChangedEmail, sendEmail, signInLink } from './email.js';
import { json } from '../core/util.js';
import { granted } from '../site/insiders.js';
import { noteAccountSeen } from '../site/sitecounts.js';
import { deleteAccount } from './deleting.js';
import { googleReady, handleGoogle, unlinkGoogle } from './google.js';
import { handlePicture, handlePictureRaw, pictureOf } from './picture.js';

export const LOGIN_FAILED = 'That email and password don’t match.';
// The pages ask for a new password twice and send both; when the second is sent, it has to be the first.
const MISMATCH = 'The two passwords aren’t the same.';
const confirmed = (b) => b.confirm === undefined || b.confirm === b.password;
const CODE_FAILED = 'That code isn’t right, or it has expired.';
const now = () => Math.floor(Date.now() / 1000);

// A page of this site to go back to after signing in: a path, never another site's address.
export const localPath = (v) => (typeof v === 'string' && /^\/(?![/\\])[A-Za-z0-9\-._~/?=&%#]{0,200}$/.test(v) ? v : null);

// ---- sessions ----

// token hash -> { at, account, due } for a few seconds, per isolate: every API call on a page asks who's signed in.
// Signing out clears it here at once; another isolate may honour an ended session for up to CACHE_MS more.
const CACHE_MS = 10_000;
const cache = new Map();
// A session is renewed once it has lost a day, so a visit writes to the directory once a day at most.
const RENEW_AFTER = DAY;
// The requests that came with a session that's due to be renewed: request -> { token, hash }.
const renewals = new WeakMap();

const tokenOf = (request) => {
  const t = parseCookies(request)[SESSION_COOKIE];
  return typeof t === 'string' && /^[A-Za-z0-9_-]{43}$/.test(t) ? t : null;
};

// Who's signed in on this request: { id, email, session } (session: its token's hash), or null.
export async function accountOf(request, env) {
  const token = tokenOf(request);
  if (!token) return null;
  const hash = await sha256Hex(token);
  const hit = cache.get(hash);
  if (hit && Date.now() - hit.at < CACHE_MS) {
    if (hit.due) renewals.set(request, { token, hash });
    return hit.account;
  }
  const row = await env.DIRECTORY.prepare(
    'SELECT a.id, a.email, a.seen_day, s.expires_at FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.token_hash = ? AND s.expires_at > ?'
  ).bind(hash, now()).first();
  const account = row ? { id: row.id, email: row.email, session: hash } : null;
  // the first time today: the account counts as active (site analytics, src/site/sitecounts.js). One write a day at most.
  if (row) await noteAccountSeen(env, row.id, row.seen_day);
  const due = !!row && row.expires_at < now() + SESSION_DAYS * DAY - RENEW_AFTER;
  if (due) renewals.set(request, { token, hash });
  cache.set(hash, { at: Date.now(), account, due });
  if (cache.size > 5000) cache.delete(cache.keys().next().value);
  return account;
}

// A new session for the account: its Set-Cookie. Old, expired ones are cleared out along the way.
export async function startSession(env, accountId) {
  const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const t = now();
  await env.DIRECTORY.batch([
    env.DIRECTORY.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(t),
    env.DIRECTORY.prepare('INSERT INTO sessions (token_hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .bind(await sha256Hex(token), accountId, t, t + SESSION_DAYS * DAY),
  ]);
  return cookie(SESSION_COOKIE, token, { path: '/', maxAge: SESSION_DAYS * DAY });
}

// The response to a request, renewing the session the request came with if it's due: another 90 days in the directory,
// and the same cookie again with a new Max-Age, since the browser drops it by its own count. Both or neither, so
// a response that can't carry a cookie (a WebSocket, a file browsers keep) leaves it to the next request.
export async function withRenewal(request, env, res) {
  if (res.status === 101 || res.webSocket) return res;
  // Opening a page counts as a visit even where the page itself doesn't ask who's signed in (the landing page, /mod).
  const opened = request.method === 'GET' && (request.headers.get('Accept') || '').includes('text/html');
  const shared = /\bpublic\b/.test(res.headers.get('Cache-Control') || '');
  if (shared && !opened) return res;
  // signing in or out has just set the cookie itself
  if (res.headers.getSetCookie().some((c) => c.startsWith(`${SESSION_COOKIE}=`))) return res;
  try {
    if (opened) await accountOf(request, env);
    const due = renewals.get(request);
    if (!due) return res;
    // Only a session that's still there: one that was ended meanwhile stays ended.
    const { meta } = await env.DIRECTORY.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ? AND expires_at > ?')
      .bind(now() + SESSION_DAYS * DAY, due.hash, now()).run();
    const hit = cache.get(due.hash);
    if (hit) hit.due = false;
    if (!meta.changes) return res;
    const out = new Response(res.body, res);
    out.headers.append('Set-Cookie', cookie(SESSION_COOKIE, due.token, { path: '/', maxAge: SESSION_DAYS * DAY }));
    if (shared) out.headers.set('Cache-Control', 'private, no-cache');
    return out;
  } catch (err) {
    // the session is good as it is, and the next visit tries again
    console.error('renewing a session:', err.message);
    return res;
  }
}

// Ends the account's sessions (all of them, or all but `keep`), here and in this isolate's memory.
export async function endSessions(env, accountId, keep = null) {
  await env.DIRECTORY.prepare('DELETE FROM sessions WHERE account_id = ?1 AND (?2 IS NULL OR token_hash <> ?2)').bind(accountId, keep).run();
  for (const [hash, hit] of cache) if (hit.account?.id === accountId && hash !== keep) cache.delete(hash);
}

// Whether servers' pages start out in wide mode for an account (public/js/dashboard/wide.js). A page is never held up by not knowing.
export async function wideOf(env, accountId) {
  try {
    return !!(await env.DIRECTORY.prepare('SELECT wide FROM accounts WHERE id = ?').bind(accountId).first('wide'));
  } catch (err) {
    console.error('wide mode:', err.message);
    return false;
  }
}

// Liveview's changed keys (public/js/dashboard/liveview.js, "which key does what"): a few actions, each with a key or two,
// null for one that's been taken away. Only the shape is checked: which actions there are is the page's business.
export function cleanKeys(keys) {
  if (!keys || typeof keys !== 'object' || Array.isArray(keys)) return null;
  const entries = Object.entries(keys);
  const isKey = (k) => k === null || (typeof k === 'string' && k.length > 0 && k.length <= 20 && !/[\s\p{Cc}]/u.test(k));
  if (entries.length > 40 || !entries.every(([action, list]) => /^[a-z]{1,20}$/.test(action) && Array.isArray(list) && list.length > 0 && list.length <= 4 && list.every(isKey))) return null;
  return Object.fromEntries(entries);
}

// "Need something custom?" closed on a chat log (public/js/dashboard/app.js closeReach): how many times, and when it's back,
// which is a week off at most (and a bit, for a clock that's wrong).
export function cleanReach(closed) {
  const { n, due } = closed || {};
  if (!Number.isInteger(n) || n < 1 || n > 10_000 || !Number.isInteger(due) || due < 0 || due > Date.now() + 9 * 86400_000) return null;
  return { n, due };
}

const answer = (body, cookies = [], status = 200) => {
  const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(JSON.stringify(body), { status, headers });
};
const signedOut = () => clearCookie(SESSION_COOKIE, '/');

// A POST's JSON body, from this site's own pages only. A Response when it isn't one.
async function body(request, url) {
  if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return json({ error: 'wrong origin' }, 403);
  // a form on another site can't send JSON without asking first, and Sec-Fetch-Site says where it came from
  const site = request.headers.get('Sec-Fetch-Site');
  if (site && site !== 'same-origin' && site !== 'none') return json({ error: 'wrong origin' }, 403);
  if (!(request.headers.get('Content-Type') || '').startsWith('application/json')) return json({ error: 'expected JSON' }, 415);
  try {
    const raw = await request.text();
    if (raw.length > 4096) return json({ error: 'too large' }, 413);
    const b = JSON.parse(raw || '{}');
    return b && typeof b === 'object' ? { b } : json({ error: 'bad json' }, 400);
  } catch {
    return json({ error: 'bad json' }, 400);
  }
}

export async function handleAccount(request, env, url) {
  if (!sessionReady(env)) return json({ error: 'The site isn’t set up yet (no SESSION_SECRET).' }, 503);
  const path = url.pathname.slice('/api/account'.length);

  if (path === '/me') {
    if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405);
    const me = await accountOf(request, env);
    return json({ email: me?.email ?? null, picture: me ? await pictureOf(env, me.id) : null, google: googleReady(env), wide: !!me && await wideOf(env, me.id),
      internals: !!me && !!(await granted(env, me.email)) }); // internals: the landing page's top bar links to the internal pages
  }

  if (path === '/keys' && request.method === 'GET') {
    const me = await accountOf(request, env);
    if (!me) return json({ error: 'Sign in first.', reason: 'signed_out' }, 401);
    const row = await env.DIRECTORY.prepare('SELECT liveview_keys FROM accounts WHERE id = ?').bind(me.id).first();
    return json({ keys: row?.liveview_keys ? JSON.parse(row.liveview_keys) : null });
  }

  if (path === '/reach' && request.method === 'GET') {
    const me = await accountOf(request, env);
    if (!me) return json({ error: 'Sign in first.', reason: 'signed_out' }, 401);
    const row = await env.DIRECTORY.prepare('SELECT reach_closed FROM accounts WHERE id = ?').bind(me.id).first();
    return json({ closed: row?.reach_closed ? JSON.parse(row.reach_closed) : null });
  }

  // Google's sign-in screen and its way back (GET), and the picture's images and upload (not JSON)
  const g = await handleGoogle(request, env, url, path);
  if (g) return g;
  if (path.startsWith('/picture/') || path === '/picture') {
    const me = await accountOf(request, env);
    const raw = await handlePictureRaw(request, env, url, path, me);
    if (raw) return raw;
    if (request.method === 'GET') return me ? handlePicture(request, env, path, me, {}) : json({ error: 'Sign in first.', reason: 'signed_out' }, 401);
  }

  const r = await body(request, url);
  if (r instanceof Response) return r;
  const b = r.b;
  const ip = await ipKey(env, request);

  if (path === '/code') {
    const email = cleanEmail(b.email);
    if (!EMAIL_RE.test(email)) return json({ error: 'That isn’t an email address.', field: 'email' }, 400);
    // the address's own count comes first, so someone over theirs can't use up an email's
    const lim = await limit(env, [[`code-ip:${ip}`, 20, 3600], [`acct-code:${email}`, 5, 3600]]);
    if (!lim.ok) return tooMany(lim.retry);
    const code = newAccountCode();
    await env.DIRECTORY.prepare(
      'INSERT INTO login_codes (email, code_hash, expires_at, tries) VALUES (?, ?, ?, 0) ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, tries = 0'
    ).bind(email, await codeHash('account', email, code), now() + CODE_MINUTES * 60).run();
    const next = localPath(b.next);
    const link = signInLink(url.origin, `/account${next ? `?${new URLSearchParams({ next })}` : ''}`, email, code);
    // the same email whether or not there's an account: the address's owner decides what the code is for
    if (!(await sendEmail(env, { to: email, ...accountCodeEmail(code, link) }))) return json({ error: 'The email couldn’t be sent. Try again in a minute.' }, 502);
    return json({ ok: true });
  }

  if (path === '/password') {
    const email = cleanEmail(b.email);
    const code = String(b.code ?? '').replace(/\s/g, '');
    const lim = await limit(env, [[`verify-ip:${ip}`, 30, 600]]);
    if (!lim.ok) return tooMany(lim.retry);
    // the password is looked at first, so a password that won't do doesn't use the code up
    const bad = passwordProblem(b.password, email);
    if (bad) return json({ error: bad, field: 'password' }, 400);
    if (!confirmed(b)) return json({ error: MISMATCH, field: 'confirm' }, 400);
    const wrong = json({ error: CODE_FAILED, field: 'code' }, 400);
    if (!EMAIL_RE.test(email) || !ACCOUNT_CODE_RE.test(code)) return wrong;
    // A try is claimed in one statement, before the code is looked at: guesses sent all at once still get
    // CODE_TRIES between them, not CODE_TRIES each.
    const row = await env.DIRECTORY.prepare(
      'UPDATE login_codes SET tries = tries + 1 WHERE email = ? AND tries < ? AND expires_at >= ? RETURNING code_hash'
    ).bind(email, CODE_TRIES, now()).first();
    if (!row || !(await sameString(row.code_hash, await codeHash('account', email, code)))) return wrong;
    // and used up in one statement: the same code sent twice at once is taken once
    const used = await env.DIRECTORY.prepare('DELETE FROM login_codes WHERE email = ? AND code_hash = ? RETURNING 1 AS ok').bind(email, row.code_hash).first();
    if (!used) return wrong;
    const hash = await hashAccountPassword(env, b.password);
    const t = now();
    const had = await env.DIRECTORY.prepare('SELECT id FROM accounts WHERE email = ?').bind(email).first();
    await env.DIRECTORY.prepare(
      'INSERT INTO accounts (id, email, pw_hash, created_at, pw_changed_at) VALUES (?1, ?2, ?3, ?4, ?4) ON CONFLICT(email) DO UPDATE SET pw_hash = excluded.pw_hash, pw_changed_at = excluded.pw_changed_at'
    ).bind(randomHex(16), email, hash, t).run();
    const account = await env.DIRECTORY.prepare('SELECT id FROM accounts WHERE email = ?').bind(email).first();
    // a new password ends every session made with the old one
    await endSessions(env, account.id);
    console.log(`account: ${had ? 'new password (by email) for' : 'made'} ${account.id}`);
    return answer({ ok: true, email, created: !had }, [await startSession(env, account.id)]);
  }

  if (path === '/login') {
    const email = cleanEmail(b.email);
    const password = typeof b.password === 'string' ? b.password : '';
    // counted per email only when it is one, so nonsense can't make a counter each
    const who = EMAIL_RE.test(email) ? email : '-';
    // The address's own counts come first, so someone over theirs can't use up an email's. The count per
    // email alone (guesses from many addresses) is generous; an account it holds up still gets in with
    // "Forgot password", which doesn't pass through here.
    const lim = await limit(env, [[`login-ip:${ip}`, 60, 600], [`login:${who}:${ip}`, 10, 600], [`login:${who}`, 100, 3600]]);
    if (!lim.ok) return tooMany(lim.retry);
    const row = EMAIL_RE.test(email) ? await env.DIRECTORY.prepare('SELECT id, pw_hash FROM accounts WHERE email = ?').bind(email).first() : null;
    // a made-up hash is checked when there's no such account (or it has no password), so both take as long
    const { ok, stale } = await checkAccountPassword(env, password, row?.pw_hash);
    if (!ok) return json({ error: LOGIN_FAILED }, 401);
    if (stale) await env.DIRECTORY.prepare('UPDATE accounts SET pw_hash = ? WHERE id = ?').bind(await hashAccountPassword(env, password), row.id).run();
    return answer({ ok: true, email }, [await startSession(env, row.id)]);
  }

  const me = await accountOf(request, env);

  if (path === '/logout') {
    if (me) {
      await env.DIRECTORY.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(me.session).run();
      cache.delete(me.session);
    }
    return answer({ ok: true }, [signedOut()]);
  }

  if (!me) return json({ error: 'Sign in first.', reason: 'signed_out' }, 401);

  if (path === '/logout-all') {
    await endSessions(env, me.id);
    return answer({ ok: true }, [signedOut()]);
  }

  if (path === '/delete') {
    const lim = await limit(env, [[`delete:${me.id}`, 20, 600]]);
    if (!lim.ok) return tooMany(lim.retry);
    const out = await deleteAccount(env, me, b);
    if (out.body.ok !== true) return json(out.body, out.status);
    await endSessions(env, me.id); // the rows are gone already: this clears the ones remembered here
    return answer(out.body, [signedOut()]);
  }

  if (path === '/keys') {
    const keys = cleanKeys(b.keys);
    if (!keys) return json({ error: 'Those aren’t keys.' }, 400);
    const lim = await limit(env, [[`keys:${me.id}`, 60, 600]]);
    if (!lim.ok) return tooMany(lim.retry);
    await env.DIRECTORY.prepare('UPDATE accounts SET liveview_keys = ? WHERE id = ?').bind(Object.keys(keys).length ? JSON.stringify(keys) : null, me.id).run();
    return json({ ok: true });
  }

  if (path === '/reach') {
    const closed = cleanReach(b.closed);
    if (!closed) return json({ error: 'That isn’t a closing.' }, 400);
    const lim = await limit(env, [[`reach:${me.id}`, 60, 600]]);
    if (!lim.ok) return tooMany(lim.retry);
    await env.DIRECTORY.prepare('UPDATE accounts SET reach_closed = ? WHERE id = ?').bind(JSON.stringify(closed), me.id).run();
    return json({ ok: true });
  }

  if (path === '/wide') {
    if (typeof b.wide !== 'boolean') return json({ error: 'expected { wide: true | false }' }, 400);
    const lim = await limit(env, [[`wide:${me.id}`, 60, 600]]);
    if (!lim.ok) return tooMany(lim.retry);
    await env.DIRECTORY.prepare('UPDATE accounts SET wide = ? WHERE id = ?').bind(b.wide ? 1 : 0, me.id).run();
    return json({ ok: true, wide: b.wide });
  }

  if (path === '/google/unlink') return unlinkGoogle(env, me);
  if (path === '/picture' || path === '/picture/remove') return handlePicture(request, env, path, me, b);

  if (path === '/change') {
    const lim = await limit(env, [[`change:${me.id}`, 10, 600]]);
    if (!lim.ok) return tooMany(lim.retry);
    const row = await env.DIRECTORY.prepare('SELECT pw_hash FROM accounts WHERE id = ?').bind(me.id).first();
    const { ok } = await checkAccountPassword(env, typeof b.current === 'string' ? b.current : '', row?.pw_hash);
    if (!ok) return json({ error: 'That isn’t your current password.', field: 'current' }, 400);
    const bad = passwordProblem(b.password, me.email);
    if (bad) return json({ error: bad, field: 'password' }, 400);
    if (!confirmed(b)) return json({ error: MISMATCH, field: 'confirm' }, 400);
    await env.DIRECTORY.prepare('UPDATE accounts SET pw_hash = ?, pw_changed_at = ? WHERE id = ?').bind(await hashAccountPassword(env, b.password), now(), me.id).run();
    await endSessions(env, me.id, me.session);
    console.log(`account: new password for ${me.id}`);
    // told by email, in case it wasn't them (the email says how to take the account back)
    await sendEmail(env, { to: me.email, ...passwordChangedEmail(`${url.origin}/account`) });
    return json({ ok: true });
  }

  return json({ error: 'not found' }, 404);
}
