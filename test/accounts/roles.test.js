// Admin → Roles (src/accounts/roles.js): the site's operators are never in a server's list, whoever asks.
import { describe, expect, it } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';
import { accountCookie, call, makeServer } from '../helpers.js';

const OPERATOR = 'operator@example.org'; // SUPER_ADMIN_EMAIL in vitest.config.mjs
const roles = (s, cookie, body) => call(`/${s.slug}/api/admin/roles`, body ? { method: 'POST', cookie, body } : { cookie });

describe('site operators', () => {
  it('aren’t in the list, even with a role here and having been on the site', async () => {
    const s = await makeServer('roles-super');
    await runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), (o, state) => {
      state.storage.sql.exec("INSERT INTO user_perms (email, role, view, chat, admin, liveview, liveview_op, updated_at) VALUES (?, 'admin', 1, 1, 1, 1, 1, 0)", OPERATOR);
    });
    const operator = await accountCookie(OPERATOR);
    expect((await call(`/${s.slug}/api/hit`, { method: 'POST', cookie: operator, body: { page: 'activity' } })).status).toBeLessThan(500);
    for (const cookie of [s.cookie, operator]) {
      const res = await roles(s, cookie);
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).toContain(s.owner);
      expect(text).not.toContain(OPERATOR);
      expect(text).not.toContain('"super"');
    }
    // nor in the answer to a change
    expect(await (await roles(s, s.cookie, { email: 'steve@example.org', role: 'member' })).text()).not.toContain(OPERATOR);
  });

  it('can’t be changed by a server’s owner, who isn’t told why', async () => {
    const s = await makeServer('roles-super-set');
    for (const body of [{ email: OPERATOR, role: 'member' }, { email: OPERATOR, remove: true }, { email: OPERATOR, chat_as: 'admin' }]) {
      const res = await roles(s, s.cookie, body);
      expect(res.status).toBe(400);
      expect((await res.json()).error).not.toMatch(/super|operator/i);
    }
    expect((await call(`/${s.slug}/api/me`, { cookie: await accountCookie(OPERATOR) }).then((r) => r.json())).super).toBe(true);
  });
});
