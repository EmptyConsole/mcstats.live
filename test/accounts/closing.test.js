// Leaving a server from "Your servers", and closing it when the last person leaves (src/accounts/closing.js): who may
// leave, what the last one is asked, what a closed server stops doing, undoing it, and deleting it after a week.
import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { accountCookie, call, makeServer, newKey, upload, viewerCookie } from '../helpers.js';
import { KEEP_SECONDS, purgeClosed } from '../../src/accounts/closing.js';

const both = (...c) => c.filter(Boolean).join('; ');
const remove = (slug, cookie, close) => call('/api/site/mine/remove', { method: 'POST', cookie, body: { server: slug, ...(close ? { close: true } : {}) } });
const mine = async (cookie) => (await (await call('/api/site/mine', { cookie })).json());
const roleOf = async (s, email) => (await env.TENANT.get(env.TENANT.idFromName(s.id))
  .query([{ q: 'SELECT role FROM user_perms WHERE email = ?', p: [email], mode: 'all' }]))[0].results[0]?.role ?? null;
const invite = (s, email, role = 'member') => call(`/api/site/servers/${s.slug}/invite`, { method: 'POST', cookie: s.cookie, body: { email, role } });
const dirRow = (slug) => env.DIRECTORY.prepare('SELECT id, owner_email, closed_at, closed_by FROM servers WHERE slug = ?').bind(slug).first();

describe('leaving', () => {
  it('a member leaves: their role goes, the server carries on, and it’s off their list', async () => {
    const s = await makeServer('leave-member');
    expect((await invite(s, 'leaver@example.org')).status).toBe(200);
    const me = await accountCookie('leaver@example.org');
    expect((await call(`/${s.slug}`, { cookie: me })).status).toBe(200); // opened: on their list
    expect((await mine(me)).servers.map((x) => x.slug)).toEqual(['leave-member']);
    const res = await remove(s.slug, me);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, left: true });
    expect(await roleOf(s, 'leaver@example.org')).toBe(null);
    expect((await mine(me)).servers).toEqual([]);
    // the owner's server is just as it was
    expect((await dirRow(s.slug)).closed_at).toBe(null);
    expect((await call(`/${s.slug}`, { cookie: s.cookie })).status).toBe(200);
  });

  it('someone with no role there (joined with the password) only takes it off their list', async () => {
    const s = await makeServer('leave-viewer');
    const me = await accountCookie('viewer-only@example.org');
    expect((await call('/api/site/join', { method: 'POST', cookie: me, body: { server: s.slug, password: s.password } })).status).toBe(200);
    const res = await remove(s.slug, me);
    expect(await res.json()).toMatchObject({ ok: true, left: false });
    expect((await mine(me)).servers).toEqual([]);
    expect((await dirRow(s.slug)).closed_at).toBe(null);
  });

  it('the only owner can’t leave the others without one; with another owner they can, and the directory follows', async () => {
    const s = await makeServer('leave-owner');
    expect((await invite(s, 'staying@example.org', 'admin')).status).toBe(200);
    await accountCookie('staying@example.org');
    const refused = await remove(s.slug, s.cookie);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ reason: 'only_owner' });
    expect(await roleOf(s, s.owner)).toBe('owner');
    expect((await mine(s.cookie)).servers.map((x) => x.slug)).toEqual(['leave-owner']);

    await env.TENANT.get(env.TENANT.idFromName(s.id)).query([{ q: "UPDATE user_perms SET role = 'owner' WHERE email = ?", p: ['staying@example.org'], mode: 'run' }]);
    const res = await remove(s.slug, s.cookie);
    expect(await res.json()).toMatchObject({ ok: true, left: true });
    expect(await roleOf(s, s.owner)).toBe(null);
    expect((await dirRow(s.slug)).owner_email).toBe('staying@example.org');
    // the one who left can't set it up any more
    expect((await call(`/api/site/servers/${s.slug}`, { cookie: s.cookie })).status).toBe(404);
  });
});

describe('the last one leaving', () => {
  it('is asked first, and nothing changes until they say yes', async () => {
    const s = await makeServer('last-ask');
    const res = await remove(s.slug, s.cookie);
    expect(res.status).toBe(200);
    const out = await res.json();
    expect(out).toMatchObject({ ok: false, confirm: 'close', name: 'Server last-ask', slug: 'last-ask' });
    expect(out.deletes_at).toBeGreaterThan(Date.now() / 1000 + KEEP_SECONDS - 60);
    expect(await roleOf(s, s.owner)).toBe('owner');
    expect((await mine(s.cookie)).servers.map((x) => x.slug)).toEqual(['last-ask']);
    expect((await dirRow(s.slug)).closed_at).toBe(null);
  });

  it('an invitation nobody took up doesn’t keep it open', async () => {
    const s = await makeServer('last-invite');
    expect((await invite(s, 'never-signed-up@example.org')).status).toBe(200);
    expect(await (await remove(s.slug, s.cookie)).json()).toMatchObject({ confirm: 'close' });
  });

  it('closes it: pages, join, the mod key and setup stop; the address stays taken; it’s under Closing', async () => {
    const s = await makeServer('last-close');
    const key = await newKey(s);
    const view = await viewerCookie(s);
    await env.DIRECTORY.prepare('UPDATE servers SET indexable = 1 WHERE slug = ?').bind(s.slug).run();
    const sitemap = async () => (await call('/sitemap.xml')).text();
    expect(await sitemap()).toContain(`/${s.slug}</loc>`);
    const res = await remove(s.slug, s.cookie, true);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, closed: true });
    expect(await sitemap()).not.toContain(`/${s.slug}</loc>`);
    const row = await dirRow(s.slug);
    expect(row.closed_at).toBeGreaterThan(0);

    expect((await call(`/${s.slug}`, { cookie: both(s.cookie, view) })).status).toBe(302);
    expect((await call(`/${s.slug}/api/overview`, { cookie: both(s.cookie, view) })).status).toBe(401);
    expect((await call('/api/site/join', { method: 'POST', body: { server: s.slug, password: s.password } })).status).toBe(401);
    expect((await upload(key, null, { path: '/api/ingest/online', body: { players: [] } })).status).toBe(401);
    expect((await call(`/api/site/servers/${s.slug}`, { cookie: s.cookie })).status).toBe(404);
    // nobody can make a new server there yet
    const other = await accountCookie('wants-it@example.org');
    expect(await (await call(`/api/site/slug?name=${s.slug}`, { cookie: other })).json()).toMatchObject({ ok: false });
    expect((await call('/api/site/servers', { method: 'POST', cookie: other, body: { name: 'Mine now', slug: s.slug, visibility: 'public' } })).status).toBe(409);

    const list = await mine(s.cookie);
    expect(list.servers).toEqual([]);
    expect(list.closing).toEqual([expect.objectContaining({ slug: 'last-close', name: 'Server last-close', deletes_at: row.closed_at + KEEP_SECONDS })]);
    // and only for the one who closed it
    expect((await mine(other)).closing).toEqual([]);
  });

  it('Keep it opens it again, as it was; nobody else can', async () => {
    const s = await makeServer('last-keep');
    const key = await newKey(s);
    expect((await remove(s.slug, s.cookie, true)).status).toBe(200);
    const stranger = await accountCookie('not-the-closer@example.org');
    expect((await call('/api/site/mine/reopen', { method: 'POST', cookie: stranger, body: { server: s.slug } })).status).toBe(404);

    const res = await call('/api/site/mine/reopen', { method: 'POST', cookie: s.cookie, body: { server: s.slug } });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await roleOf(s, s.owner)).toBe('owner');
    expect((await dirRow(s.slug)).closed_at).toBe(null);
    expect((await call(`/${s.slug}`, { cookie: s.cookie })).status).toBe(200);
    expect((await upload(key, null, { path: '/api/ingest/online', body: { players: [] } })).status).toBe(200);
    const list = await mine(s.cookie);
    expect(list.servers.map((x) => x.slug)).toEqual(['last-keep']);
    expect(list.closing).toEqual([]);
  });

  it('is deleted after a week, everything with it, and its address is free', async () => {
    const s = await makeServer('last-purge');
    await newKey(s);
    expect((await remove(s.slug, s.cookie, true)).status).toBe(200);
    // not yet: it's only just closed
    await purgeClosed(env);
    expect(await dirRow(s.slug)).not.toBe(null);

    await env.DIRECTORY.prepare('UPDATE servers SET closed_at = closed_at - ? WHERE slug = ?').bind(KEEP_SECONDS + 60, s.slug).run();
    expect(await purgeClosed(env)).toBeGreaterThanOrEqual(1);
    expect(await dirRow(s.slug)).toBe(null);
    for (const t of ['api_keys', 'account_servers', 'wizard']) {
      expect(await env.DIRECTORY.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE server_id = ?`).bind(s.id).first('n')).toBe(0);
    }
    const info = await env.TENANT.get(env.TENANT.idFromName(s.id)).info();
    expect(info.slug).toBe(null);
    expect(info.members).toBe(0);
    expect((await mine(s.cookie)).closing).toEqual([]);
    // someone else can have the address now
    const other = await accountCookie('next-owner@example.org');
    const res = await call('/api/site/servers', { method: 'POST', cookie: other, body: { name: 'New one', slug: s.slug, visibility: 'public' } });
    expect(res.status, await res.clone().text()).toBe(200);
  });

  it('needs a sign-in, and a request from this site', async () => {
    const s = await makeServer('last-auth');
    expect((await remove(s.slug, null, true)).status).toBe(401);
    const other = await call('/api/site/mine/remove', { method: 'POST', cookie: s.cookie, body: { server: s.slug, close: true }, headers: { Origin: 'https://evil.example' } });
    expect(other.status).toBe(403);
    expect((await dirRow(s.slug)).closed_at).toBe(null);
  });
});
