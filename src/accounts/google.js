// Signing in with Google: OpenID Connect's authorization code flow, done by the Worker itself (no Google script
// on the pages). Under /api/account/google/:
//
//   GET  /start?next=…[&link=1]   off to Google's own sign-in screen. link=1 (signed in only) adds the Google account
//                                 to the account that's signed in, instead of signing in with it.
//   GET  /callback?code&state     Google sends the browser back here. The code is exchanged with Google for the
//                                 person's ID token, then the browser is signed in (or the Google account linked) and
//                                 sent on to `next`, or back to /account?google=<what went wrong>.
//   POST /unlink                  takes Google off the signed-in account (it needs a password to sign in with first)
//
// Which account a Google sign-in opens, in this order:
//   1. the account that Google account was linked to (account_logins, by Google's "sub", which never changes)
//   2. else the account with the same email, if Google says the email is verified: it gets linked, and its owner is
//      told by email. Access on mcstats goes by email (src/accounts/roles.js), and "Forgot password" already lets whoever
//      reads that inbox in, so a verified Google address proves no less than an emailed code does.
//   3. else a new account with that email and no password (it can set one later, with an emailed code)
// An unverified Google email is refused for 2 and 3.
//
// What's checked, besides the usual: the state Google sends back must match the one in a short-lived cookie set
// by /start (so nobody can sign someone in to their own account by sending them a link), PKCE (S256), and the ID
// token's issuer, audience, expiry and nonce. The ID token comes straight from Google's token endpoint over TLS
// with the client secret, which is what makes its claims trustworthy without checking its signature (Google's
// own advice for this flow).
//
// Set up with GOOGLE_CLIENT_ID (wrangler.jsonc vars) and the GOOGLE_CLIENT_SECRET secret; without both the
// Google button isn't shown and these answer 404. docs/HOW-IT-WORKS.md, "Sign in with Google".
import { accountOf, localPath, startSession } from './account.js';
import { b64url, cleanEmail, clearCookie, cookie, EMAIL_RE, parseCookies, randomHex, signToken, unb64url, verifyToken } from './session.js';
import { ipKey, limit } from '../core/limiter.js';
import { googleLinkedEmail, sendEmail } from './email.js';
import { json } from '../core/util.js';

const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = 'https://oauth2.googleapis.com/token';
const ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
// the state cookie: only sent to these addresses, for the 10 minutes Google's screen may take
const STATE_COOKIE = 'mcs_g';
const STATE_PATH = '/api/account/google/';
const STATE_MINUTES = 10;
// read by public/js/analytics/track.js on the next page, to send the GA4 login / sign_up event (no name, no email: just which)
export const SIGNED_COOKIE = 'mcs_signed';

const dec = new TextDecoder();
const now = () => Math.floor(Date.now() / 1000);

export const googleReady = (env) => typeof env.GOOGLE_CLIENT_ID === 'string' && env.GOOGLE_CLIENT_ID.length > 10
  && typeof env.GOOGLE_CLIENT_SECRET === 'string' && env.GOOGLE_CLIENT_SECRET.length > 10;

export const redirectUri = (origin) => `${origin}/api/account/google/callback`;

// The Google picture's address, if it is one: Google's own image host, nothing else is ever fetched.
export function cleanPicture(v) {
  if (typeof v !== 'string' || v.length > 1000) return null;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && /(^|\.)googleusercontent\.com$/.test(u.hostname) ? u.href : null;
  } catch {
    return null;
  }
}

function go(location, cookies = []) {
  const headers = new Headers({ Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(null, { status: 302, headers });
}
const clearState = () => clearCookie(STATE_COOKIE, STATE_PATH);

// Back to /account with what happened (public/js/site/site.js says it in words), keeping where they were headed.
function backTo(what, next) {
  const q = new URLSearchParams({ google: what });
  if (next) q.set('next', next);
  return go(`/account?${q}`, [clearState()]);
}

// The claims of an ID token, unchecked: only for one that came straight from Google's token endpoint.
function claimsOf(idToken) {
  try {
    const part = String(idToken).split('.')[1];
    return JSON.parse(dec.decode(unb64url(part)));
  } catch {
    return null;
  }
}

async function start(request, env, url) {
  // a page of this site sent them here (a link on /account or /new), not another site
  const site = request.headers.get('Sec-Fetch-Site');
  if (site && site !== 'same-origin' && site !== 'none') return go('/account');
  const next = localPath(url.searchParams.get('next'));
  let link = null;
  if (url.searchParams.get('link') === '1') {
    const me = await accountOf(request, env);
    if (!me) return go(`/account?${new URLSearchParams({ next: '/account' })}`);
    link = me.id;
  }
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const nonce = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const token = await signToken(env, { k: 'google', s: 'oauth', st: state, n: nonce, v: verifier, nx: next, l: link, x: now() + STATE_MINUTES * 60 });
  const q = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, redirect_uri: redirectUri(url.origin), response_type: 'code', scope: 'openid email profile',
    state, nonce, code_challenge: challenge, code_challenge_method: 'S256',
    // always the account chooser, so someone signed in to more than one Google account picks which
    prompt: 'select_account',
  });
  return go(`${AUTH}?${q}`, [cookie(STATE_COOKIE, token, { path: STATE_PATH, maxAge: STATE_MINUTES * 60 })]);
}

// The person Google signed in, from the code: { sub, email, verified, picture } or null.
async function exchange(env, url, code, st) {
  const res = await fetch(TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({
      code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: redirectUri(url.origin),
      grant_type: 'authorization_code', code_verifier: st.v,
    }),
  }).catch(() => null);
  const body = res?.ok ? await res.json().catch(() => null) : null;
  if (!body?.id_token) {
    console.error(`google: the code wasn't taken (${res?.status ?? 'no answer'})`);
    return null;
  }
  const c = claimsOf(body.id_token);
  // aud can be a list (it isn't for Google, but the spec allows it)
  const aud = Array.isArray(c?.aud) ? c.aud : [c?.aud];
  if (!c || !ISSUERS.has(c.iss) || !aud.includes(env.GOOGLE_CLIENT_ID) || !(c.exp > now() - 60) || c.nonce !== st.n
    || typeof c.sub !== 'string' || !/^[0-9A-Za-z_-]{1,255}$/.test(c.sub)) {
    console.error('google: an ID token that doesn\'t check out');
    return null;
  }
  const email = cleanEmail(c.email);
  return {
    sub: c.sub,
    email: EMAIL_RE.test(email) ? email : null,
    // Google sends a boolean; some older tokens had the string "true"
    verified: c.email_verified === true || c.email_verified === 'true',
    picture: cleanPicture(c.picture),
  };
}

async function linkRow(env, sub) {
  return env.DIRECTORY.prepare("SELECT account_id FROM account_logins WHERE provider = 'google' AND subject = ?").bind(sub).first();
}

async function addLink(env, accountId, g) {
  const t = now();
  // one Google account per mcstats account: linking another takes the place of the one before
  await env.DIRECTORY.batch([
    env.DIRECTORY.prepare("DELETE FROM account_logins WHERE provider = 'google' AND account_id = ?").bind(accountId),
    env.DIRECTORY.prepare("INSERT INTO account_logins (provider, subject, account_id, email, picture, created_at, used_at) VALUES ('google', ?, ?, ?, ?, ?, ?)")
      .bind(g.sub, accountId, g.email, g.picture, t, t),
  ]);
}

async function callback(request, env, url) {
  const raw = parseCookies(request)[STATE_COOKIE];
  const st = await verifyToken(env, raw, 'google', 'oauth');
  const next = st ? localPath(st.nx) : null;
  // a state that isn't the one this browser was given: started elsewhere, or too long ago
  if (!st || typeof st.st !== 'string' || url.searchParams.get('state') !== st.st) return backTo('expired', next);
  if (url.searchParams.get('error')) return backTo('cancelled', next);
  const ip = await ipKey(env, request);
  const lim = await limit(env, [[`google-ip:${ip}`, 30, 600]]);
  if (!lim.ok) return backTo('busy', next);
  const code = url.searchParams.get('code') || '';
  if (!code || code.length > 2048) return backTo('failed', next);
  const g = await exchange(env, url, code, st);
  if (!g) return backTo('failed', next);
  const accountUrl = `${url.origin}/account`;
  const t = now();

  // ---- adding Google to the account that's signed in ----
  if (st.l) {
    const me = await accountOf(request, env);
    // signed out (or in as someone else) while on Google's screen: nothing is linked
    if (!me || me.id !== st.l) return backTo('expired', null);
    const had = await linkRow(env, g.sub);
    if (had && had.account_id !== me.id) return backTo('taken', null);
    if (had) {
      await env.DIRECTORY.prepare("UPDATE account_logins SET email = ?, picture = ?, used_at = ? WHERE provider = 'google' AND subject = ?").bind(g.email, g.picture, t, g.sub).run();
    } else {
      await addLink(env, me.id, g);
      console.log(`google: linked to ${me.id}`);
      await sendEmail(env, { to: me.email, ...googleLinkedEmail(g.email || 'that you chose', accountUrl) }).catch(() => false);
    }
    return go(`/account?google=linked`, [clearState()]);
  }

  // ---- signing in ----
  let accountId = null, created = false;
  const had = await linkRow(env, g.sub);
  if (had) {
    accountId = had.account_id;
    // the picture and email Google has now (a new profile picture shows up on the next sign-in)
    await env.DIRECTORY.prepare("UPDATE account_logins SET email = ?, picture = ?, used_at = ? WHERE provider = 'google' AND subject = ?").bind(g.email, g.picture, t, g.sub).run();
  } else {
    if (!g.email || !g.verified) return backTo('unverified', next);
    const existing = await env.DIRECTORY.prepare(
      "SELECT a.id, a.email, l.subject FROM accounts a LEFT JOIN account_logins l ON l.account_id = a.id AND l.provider = 'google' WHERE a.email = ?"
    ).bind(g.email).first();
    if (existing?.subject) return backTo('other_google', next);
    if (existing) {
      accountId = existing.id;
      await addLink(env, accountId, g);
      console.log(`google: linked to ${accountId} by its email`);
      await sendEmail(env, { to: existing.email, ...googleLinkedEmail(g.email, accountUrl) }).catch(() => false);
    } else {
      accountId = randomHex(16);
      // ON CONFLICT: the same email made a moment ago (two tabs at once) is that account, not a second one
      await env.DIRECTORY.prepare('INSERT INTO accounts (id, email, pw_hash, created_at) VALUES (?, ?, NULL, ?) ON CONFLICT(email) DO NOTHING').bind(accountId, g.email, t).run();
      const row = await env.DIRECTORY.prepare('SELECT id FROM accounts WHERE email = ?').bind(g.email).first();
      created = row.id === accountId;
      accountId = row.id;
      await addLink(env, accountId, g);
      if (created) console.log(`account: made ${accountId} (Google)`);
    }
  }
  const session = await startSession(env, accountId);
  const signed = `${SIGNED_COOKIE}=${created ? 'google-new' : 'google'}; Path=/; Max-Age=120; Secure; SameSite=Lax`;
  return go(next || '/account', [clearState(), session, signed]);
}

// POST /api/account/google/unlink (the JSON body was checked by the caller). An account with no password would have
// no way in left but "Forgot password", so it sets one first.
export async function unlinkGoogle(env, me) {
  const row = await env.DIRECTORY.prepare('SELECT pw_hash FROM accounts WHERE id = ?').bind(me.id).first();
  if (!row?.pw_hash) return json({ error: 'Set a password first, so you can still sign in without Google.', reason: 'no_password' }, 400);
  await env.DIRECTORY.prepare("DELETE FROM account_logins WHERE provider = 'google' AND account_id = ?").bind(me.id).run();
  // a picture from Google can't be shown any more: back to automatic
  await env.DIRECTORY.prepare("UPDATE accounts SET picture = NULL WHERE id = ? AND picture = 'google'").bind(me.id).run();
  console.log(`google: unlinked from ${me.id}`);
  return json({ ok: true });
}

// GET /start and /callback. null for anything else (the caller goes on to its JSON routes).
export async function handleGoogle(request, env, url, path) {
  if (path !== '/google/start' && path !== '/google/callback') return null;
  if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405);
  if (!googleReady(env)) return json({ error: 'Signing in with Google isn’t set up on this site.' }, 404);
  return path === '/google/start' ? start(request, env, url) : callback(request, env, url);
}

// For src/accounts/account.js: the Google account linked to this one, as { email, picture } or null.
export async function googleOf(env, accountId) {
  return env.DIRECTORY.prepare("SELECT email, picture FROM account_logins WHERE provider = 'google' AND account_id = ?").bind(accountId).first();
}
