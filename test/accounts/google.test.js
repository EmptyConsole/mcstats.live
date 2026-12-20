// Signing in with Google (src/accounts/google.js): the state cookie, the checks on Google's ID token, which account a Google
// sign-in opens (linked, same verified email, or a new one), linking from /account, and taking Google off again.
// Google's token endpoint is faked; everything else is the real Worker.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from 'cloudflare:test';
import { accountCookie, call, cookieOf, ORIGIN } from '../helpers.js';
import { b64url } from '../../src/accounts/session.js';
import { hashAccountPassword } from '../../src/accounts/password.js';

const CLIENT = 'test-client-id.apps.googleusercontent.com';
let address = 0;
beforeEach(() => { address += 1; });
const from = () => ({ 'CF-Connecting-IP': `10.77.${address >> 8}.${address & 255}` });

// ---- a fake Google: the token endpoint answers with whatever person the test says ----
let person = null; // { sub, email, email_verified, picture, aud?, iss?, nonce? }
let tokenCalls = [];
let nonce = null;
beforeEach(() => {
  person = null;
  tokenCalls = [];
  const realFetch = globalThis.fetch;
  vi.stubGlobal('fetch', async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    if (url.hostname !== 'oauth2.googleapis.com') return realFetch(input, init);
    const form = new URLSearchParams(init.body);
    tokenCalls.push(Object.fromEntries(form));
    if (!person || form.get('code') !== 'good-code') return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
    const claims = { iss: 'https://accounts.google.com', aud: CLIENT, exp: Math.floor(Date.now() / 1000) + 3600, nonce, ...person };
    const enc = (o) => b64url(new TextEncoder().encode(JSON.stringify(o)));
    return new Response(JSON.stringify({ access_token: 'x', id_token: `${enc({ alg: 'RS256' })}.${enc(claims)}.sig` }), { headers: { 'Content-Type': 'application/json' } });
  });
});
afterEach(() => vi.unstubAllGlobals());

// /start, as a browser on this site would: { state, cookie } for the callback
async function start(query = '', cookie) {
  const res = await call(`/api/account/google/start${query}`, { cookie, headers: { ...from(), 'Sec-Fetch-Site': 'same-origin' } });
  expect(res.status).toBe(302);
  const to = new URL(res.headers.get('Location'));
  nonce = to.searchParams.get('nonce');
  return { to, state: to.searchParams.get('state'), cookie: cookieOf(res, 'mcs_g'), res };
}
async function back(st, { code = 'good-code', state = st.state, cookie } = {}) {
  const c = [st.cookie, cookie].filter(Boolean).join('; ');
  const res = await call(`/api/account/google/callback?${new URLSearchParams({ code, state })}`, { cookie: c, headers: from() });
  expect(res.status).toBe(302);
  return { res, to: res.headers.get('Location'), session: cookieOf(res, '__Host-mcs'), signed: cookieOf(res, 'mcs_signed') };
}
const me = async (cookie) => (await (await call('/api/account/me', { cookie })).json());
const accountOfEmail = (email) => env.DIRECTORY.prepare('SELECT * FROM accounts WHERE email = ?').bind(email).first();
const linkOf = (sub) => env.DIRECTORY.prepare("SELECT * FROM account_logins WHERE provider = 'google' AND subject = ?").bind(sub).first();

describe('going to Google', () => {
  it('asks for openid, email and profile, with PKCE, a nonce and a state kept in a short-lived cookie', async () => {
    expect((await me()).google).toBe(true);
    const { to, res } = await start('?next=%2Fmy-smp');
    expect(to.origin + to.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    const q = Object.fromEntries(to.searchParams);
    expect(q).toMatchObject({ client_id: CLIENT, redirect_uri: `${ORIGIN}/api/account/google/callback`, response_type: 'code', scope: 'openid email profile', code_challenge_method: 'S256', prompt: 'select_account' });
    expect(q.state).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(q.code_challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const set = res.headers.getSetCookie().find((c) => c.startsWith('mcs_g='));
    for (const attr of ['Path=/api/account/google/;', 'HttpOnly', 'Secure', 'SameSite=Lax', 'Max-Age=600']) expect(set).toContain(attr);
  });

  it('isn’t started from another site', async () => {
    const res = await call('/api/account/google/start', { headers: { 'Sec-Fetch-Site': 'cross-site' } });
    expect(res.headers.get('Location')).toBe('/account');
  });
});

describe('coming back from Google', () => {
  it('makes an account for a new verified email, with no password, and signs in', async () => {
    person = { sub: '1001', email: 'New.Person@Gmail.com', email_verified: true, picture: 'https://lh3.googleusercontent.com/a/abc=s96-c' };
    const st = await start('?next=%2Fnew');
    const r = await back(st);
    expect(r.to).toBe('/new');
    expect(r.signed).toBe('mcs_signed=google-new');
    // the state cookie is cleared, the code was exchanged with the verifier
    expect(r.res.headers.getSetCookie().find((c) => c.startsWith('mcs_g='))).toContain('Max-Age=0');
    expect(tokenCalls[0]).toMatchObject({ code: 'good-code', client_id: CLIENT, client_secret: 'test-google-client-secret', grant_type: 'authorization_code' });
    expect(tokenCalls[0].code_verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await me(r.session)).email).toBe('new.person@gmail.com');
    const acct = await accountOfEmail('new.person@gmail.com');
    expect(acct.pw_hash).toBe(null);
    expect(await linkOf('1001')).toMatchObject({ account_id: acct.id, email: 'new.person@gmail.com', picture: 'https://lh3.googleusercontent.com/a/abc=s96-c' });
    // no password to sign in with
    const login = await call('/api/account/login', { method: 'POST', body: { email: 'new.person@gmail.com', password: '' }, headers: from() });
    expect(login.status).toBe(401);

    // the next time: the same account, a plain login
    const again = await back(await start());
    expect(again.to).toBe('/account');
    expect(again.signed).toBe('mcs_signed=google');
    expect((await me(again.session)).email).toBe('new.person@gmail.com');
    expect(await env.DIRECTORY.prepare('SELECT COUNT(*) AS n FROM accounts WHERE email = ?').bind('new.person@gmail.com').first('n')).toBe(1);
  });

  it('opens the account with the same verified email, and links it; an unverified one is refused', async () => {
    const pw = await hashAccountPassword(env, 'a fine password');
    await env.DIRECTORY.prepare('INSERT INTO accounts (id, email, pw_hash, created_at) VALUES (?, ?, ?, 0)').bind('acct-had-1', 'had@example.org', pw).run();
    person = { sub: '2002', email: 'had@example.org', email_verified: false };
    const no = await back(await start());
    expect(no.to).toBe('/account?google=unverified');
    expect(no.session).toBeUndefined();
    expect(await linkOf('2002')).toBe(null);

    person = { sub: '2002', email: 'had@example.org', email_verified: true };
    const yes = await back(await start());
    expect((await me(yes.session)).email).toBe('had@example.org');
    expect((await linkOf('2002')).account_id).toBe('acct-had-1');
    // the password still works, and a different Google account with the same email doesn't take it over
    expect((await call('/api/account/login', { method: 'POST', body: { email: 'had@example.org', password: 'a fine password' }, headers: from() })).status).toBe(200);
    person = { sub: '2003', email: 'had@example.org', email_verified: true };
    expect((await back(await start())).to).toBe('/account?google=other_google');
  });

  it('refuses a wrong state, a cancelled screen, a bad code and an ID token that isn’t for this site', async () => {
    person = { sub: '3003', email: 'x@example.org', email_verified: true };
    const st = await start('?next=%2Fsomewhere');
    expect((await back(st, { state: 'not-the-state' })).to).toBe('/account?google=expired&next=%2Fsomewhere');
    // no cookie at all (opened in another browser)
    expect((await back({ state: st.state })).to).toBe('/account?google=expired');
    const cancelled = await call(`/api/account/google/callback?state=${st.state}&error=access_denied`, { cookie: st.cookie });
    expect(cancelled.headers.get('Location')).toBe('/account?google=cancelled&next=%2Fsomewhere');
    expect((await back(st, { code: 'bad-code' })).to).toContain('google=failed');
    for (const bad of [{ aud: 'someone-else' }, { iss: 'https://evil.example' }, { nonce: 'other' }, { exp: 1000 }]) {
      person = { sub: '3003', email: 'x@example.org', email_verified: true, ...bad };
      const r = await back(await start());
      expect(r.to, JSON.stringify(bad)).toBe('/account?google=failed');
      expect(r.session).toBeUndefined();
    }
    expect(await accountOfEmail('x@example.org')).toBe(null);
    // and next only ever leads to this site
    person = { sub: '3004', email: 'y@example.org', email_verified: true };
    expect((await back(await start('?next=https%3A%2F%2Fevil.example'))).to).toBe('/account');
  });
});

describe('Google on /account', () => {
  it('links to the signed-in account, refuses a Google account another account has, and comes off only with a password', async () => {
    const a = await accountCookie('link-a@example.org');
    const st = await start('?link=1', a);
    person = { sub: '4004', email: 'someone.else@gmail.com', email_verified: true };
    const r = await back(st, { cookie: a });
    expect(r.to).toBe('/account?google=linked');
    // linking doesn't sign anyone in: it was already
    expect(r.session).toBeUndefined();
    const acct = await accountOfEmail('link-a@example.org');
    expect(await linkOf('4004')).toMatchObject({ account_id: acct.id, email: 'someone.else@gmail.com' });
    // signing in with that Google account now opens link-a, whatever its Google email is
    expect((await me((await back(await start())).session)).email).toBe('link-a@example.org');

    // another account can't take it
    const b = await accountCookie('link-b@example.org');
    expect((await back(await start('?link=1', b), { cookie: b })).to).toBe('/account?google=taken');
    // signed out of a while on Google's screen: nothing happens
    expect((await back(await start('?link=1', b))).to).toBe('/account?google=expired');

    // link-a has no password (made by the test helper): Google stays until it sets one
    const unlink = (cookie) => call('/api/account/google/unlink', { method: 'POST', cookie, body: {} });
    const no = await unlink(a);
    expect(no.status).toBe(400);
    expect((await no.json()).reason).toBe('no_password');
    await env.DIRECTORY.prepare('UPDATE accounts SET pw_hash = ? WHERE id = ?').bind(await hashAccountPassword(env, 'a fine password'), acct.id).run();
    expect((await unlink(a)).status).toBe(200);
    expect(await linkOf('4004')).toBe(null);
  });

  it('needs to be signed in to link, and says so on the account page', async () => {
    const res = await call('/api/account/google/start?link=1', { headers: { 'Sec-Fetch-Site': 'same-origin' } });
    expect(res.headers.get('Location')).toBe('/account?next=%2Faccount');
    const a = await accountCookie('pics-g@example.org');
    const pic = await (await call('/api/account/picture', { cookie: a })).json();
    expect(pic.google).toEqual({ ready: true, linked: false, email: null, picture: false });
    expect(pic.password).toBe(false);
  });
});
