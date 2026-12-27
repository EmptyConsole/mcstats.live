// Admin → Roles (src/accounts/roles.js): the site's operators are like any other account on a server.
import { describe, expect, it } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';
import { accountCookie, call, makeServer } from '../helpers.js';

const OPERATOR = 'operator@example.org'; // SUPER_ADMIN_EMAIL in vitest.config.mjs
const roles = (s, cookie, body) => call(`/${s.slug}/api/admin/roles`, body ? { method: 'POST', cookie, body } : { cookie });
const me = async (s, cookie) => (await call(`/${s.slug}/api/me`, { cookie })).json();

describe('site operators', () => {
  it('are nobody on a server that doesn’t have them', async () => {
    const s = await makeServer('roles-super'), operator = await accountCookie(OPERATOR);
    // private: not let in, however they ask
    for (const p of ['/api/me', '/api/admin/roles', '/api/admin/server', '/api/moderation', '/api/admin/usage']) expect([401, 403], p).toContain((await call(`/${s.slug}${p}`, { cookie: operator })).status);
    expect((await call(`/${s.slug}/api/auth/enter`, { method: 'POST', cookie: operator, body: {} })).status).toBe(401);
    // nor by the setup pages, which are its owner's
    expect((await call(`/api/site/servers/${s.slug}`, { cookie: operator })).status).toBe(404);
    // public: they look, as anyone does, and join as a member
    await runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), (o) => { o.put('PUBLIC', '1'); o.load(); });
    expect((await call(`/${s.slug}/api/me`, { cookie: operator })).status).toBe(200);
    for (const p of ['/api/admin/roles', '/api/admin/server', '/api/moderation', '/api/admin/usage']) expect([401, 403], p).toContain((await call(`/${s.slug}${p}`, { cookie: operator })).status);
    expect((await call(`/${s.slug}/api/auth/enter`, { method: 'POST', cookie: operator, body: {} })).status).toBe(200);
    expect(await me(s, operator)).toMatchObject({ super: false, owner: false, admin: false });
    expect((await roles(s, operator)).status).toBe(403);
    expect((await call(`/${s.slug}/api/moderation`, { cookie: operator })).status).toBe(403);
  });

  it('are in the list like anyone, and a server’s owner changes and removes them', async () => {
    const s = await makeServer('roles-super-set'), operator = await accountCookie(OPERATOR);
    expect((await roles(s, s.cookie, { email: OPERATOR, role: 'admin' })).status).toBe(200);
    expect((await (await roles(s, s.cookie)).json()).users.find((u) => u.email === OPERATOR)).toMatchObject({ role: 'admin' });
    // an admin here, so no more than one: they don't make owners or change one
    expect(await me(s, operator)).toMatchObject({ super: true, owner: false });
    expect((await roles(s, operator, { email: s.owner, remove: true })).status).toBe(400);
    expect((await roles(s, operator, { email: 'x@example.org', role: 'owner', password: 'whatever-it-is' })).status).toBe(403);
    expect((await roles(s, s.cookie, { email: OPERATOR, role: 'member' })).status).toBe(200);
    expect((await roles(s, operator)).status).toBe(403);
    expect((await roles(s, s.cookie, { email: OPERATOR, remove: true })).status).toBe(200);
    expect([401, 403]).toContain((await call(`/${s.slug}/api/me`, { cookie: operator })).status);
  });
});
