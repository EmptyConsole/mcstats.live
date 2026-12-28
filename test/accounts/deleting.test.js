// Deleting an mcstats account (src/accounts/deleting.js): asked first, what goes, and when it's refused.
import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { accountCookie, call, makeServer } from '../helpers.js';

const del = (cookie, body = {}) => call('/api/account/delete', { method: 'POST', cookie, body });
const tenant = (s) => env.TENANT.get(env.TENANT.idFromName(s.id));
const rows = async (s, q, ...p) => (await tenant(s).query([{ q, p, mode: 'all' }]))[0].results;
const roleOf = async (s, email) => (await rows(s, 'SELECT role FROM user_perms WHERE email = ?', email))[0]?.role ?? null;
const invite = (s, email, role = 'member') => call(`/api/site/servers/${s.slug}/invite`, { method: 'POST', cookie: s.cookie, body: { email, role } });
const accountRow = (email) => env.DIRECTORY.prepare('SELECT id FROM accounts WHERE email = ?').bind(email).first();
const closedAt = (s) => env.DIRECTORY.prepare('SELECT closed_at FROM servers WHERE id = ?').bind(s.id).first('closed_at');

describe('deleting an account', () => {
  it('needs someone signed in, from the site’s own pages', async () => {
    expect((await del(null, { confirm: true })).status).toBe(401);
    const me = await accountCookie('del-origin@example.org');
    const res = await call('/api/account/delete', { method: 'POST', cookie: me, body: { confirm: true }, headers: { Origin: 'https://evil.example' } });
    expect(res.status).toBe(403);
    expect(await accountRow('del-origin@example.org')).toBeTruthy();
  });

  it('asks first; confirmed, the account, its sessions and everything that points to it go', async () => {
    const email = 'del-member@example.org';
    const s = await makeServer('del-member');
    await invite(s, email);
    const me = await accountCookie(email);
    const other = await accountCookie(email); // another browser
    expect((await call(`/${s.slug}`, { cookie: me })).status).toBe(200);
    const { id } = await accountRow(email);
    const uuid = '00000000-0000-4000-8000-000000000009';
    const t = Math.floor(Date.now() / 1000);
    await env.DIRECTORY.batch([
      env.DIRECTORY.prepare('INSERT INTO account_players VALUES (?, ?, ?, ?, ?)').bind(id, s.id, uuid.replace(/-/g, ''), 'Alex', t),
      env.DIRECTORY.prepare('INSERT INTO player_links VALUES (?, ?, ?, ?, 0, ?)').bind(id, s.id, uuid, 'Alex', t),
      env.DIRECTORY.prepare("INSERT INTO account_logins (provider, subject, account_id, created_at) VALUES ('google', 'del-sub', ?, ?)").bind(id, t),
      env.DIRECTORY.prepare("INSERT INTO account_pictures VALUES (?, 'image/png', ?, ?)").bind(id, new Uint8Array([1]), t),
    ]);
    await tenant(s).query([
      { q: 'INSERT INTO player_accounts (uuid, name, email, requested_at, confirmed_at) VALUES (?, ?, ?, ?, ?)', p: [uuid, 'Alex', email, t, t], mode: 'run' },
      { q: "INSERT INTO site_visits (day, visitor, page, views, minutes, mobile, last_ts) VALUES ('2026-12-01', ?, 'home', 3, 1, 0, ?)", p: [email, t], mode: 'run' },
    ]);

    expect(await (await del(me)).json()).toMatchObject({ ok: false, confirm: 'delete', closes: [] });
    expect(await accountRow(email)).toBeTruthy();
    expect(await roleOf(s, email)).toBe('member');

    const res = await del(me, { confirm: true });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.getSetCookie().join()).toMatch(/__Host-mcs=;.*Max-Age=0/);
    expect(await accountRow(email)).toBe(null);
    for (const table of ['sessions', 'account_servers', 'account_players', 'player_links', 'account_logins', 'account_pictures']) {
      expect(await env.DIRECTORY.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE account_id = ?`).bind(id).first('n'), table).toBe(0);
    }
    for (const c of [me, other]) expect((await (await call('/api/account/me', { cookie: c })).json()).email).toBe(null);
    // the server carries on without them; their page views still count, without the email
    expect(await roleOf(s, email)).toBe(null);
    expect(await rows(s, 'SELECT * FROM player_accounts')).toEqual([]);
    const visits = await rows(s, "SELECT visitor, views FROM site_visits WHERE day = '2026-12-01'");
    expect(visits).toMatchObject([{ views: 3 }]);
    expect(visits[0].visitor).not.toContain('@');
    expect(await closedAt(s)).toBe(null);

    // the same email can make a new account, which is nobody on the server
    const again = await accountCookie(email);
    expect((await (await call('/api/site/mine', { cookie: again })).json()).servers).toEqual([]);
  });

  it('names the servers that would close, and closes only the ones agreed to', async () => {
    const s = await makeServer('del-last');
    expect(await (await del(s.cookie)).json()).toMatchObject({ confirm: 'delete', closes: [{ slug: 'del-last', name: 'Server del-last' }] });
    // confirmed without naming it (it wasn't there when the page asked): asked again
    expect(await (await del(s.cookie, { confirm: true })).json()).toMatchObject({ ok: false, closes: [{ slug: 'del-last' }] });
    expect(await closedAt(s)).toBe(null);
    expect(await accountRow(s.owner)).toBeTruthy();
    expect(await (await del(s.cookie, { confirm: true, close: ['del-last'] })).json()).toEqual({ ok: true });
    expect(await closedAt(s)).toBeGreaterThan(0);
    expect(await accountRow(s.owner)).toBe(null);
  });

  it('refuses the only owner of a server others are on, and changes nothing anywhere', async () => {
    const owner = 'del-owner@example.org';
    const alone = await makeServer('del-alone', { owner });
    const s = await makeServer('del-shared', { owner });
    await invite(s, 'del-staying@example.org', 'admin');
    await accountCookie('del-staying@example.org');
    const res = await del(s.cookie, { confirm: true, close: ['del-alone', 'del-shared'] });
    expect(res.status).toBe(409);
    const out = await res.json();
    expect(out.reason).toBe('only_owner');
    expect(out.error).toContain('Server del-shared');
    expect(await accountRow(owner)).toBeTruthy();
    expect(await roleOf(s, owner)).toBe('owner');
    expect(await closedAt(alone)).toBe(null);

    // with another owner there, it goes, and the directory's owner follows
    await tenant(s).query([{ q: "UPDATE user_perms SET role = 'owner' WHERE email = 'del-staying@example.org'", p: [], mode: 'run' }]);
    expect(await (await del(s.cookie, { confirm: true, close: ['del-alone'] })).json()).toEqual({ ok: true });
    expect(await env.DIRECTORY.prepare('SELECT owner_email FROM servers WHERE id = ?').bind(s.id).first('owner_email')).toBe('del-staying@example.org');
  });
});
