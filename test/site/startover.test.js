// Starting setup over on /new: a server that never sent anything can be thrown away by its owner, and its
// name and address are free again; once the mod has sent stats it can't be.
import { describe, expect, it } from 'vitest';
import { env } from 'cloudflare:test';
import { accountCookie, call, chatEvent, makeServer, newKey, upload } from '../helpers.js';

const discard = (s, cookie = s.cookie) => call(`/api/site/servers/${s.slug}/discard`, { method: 'POST', cookie, body: {} });

describe('start over', () => {
  it('throws away an unused server and frees its address', async () => {
    const s = await makeServer('over-unused', { linked: false });
    await newKey(s);
    // someone else can't, even knowing the address
    expect((await discard(s, await accountCookie('someone@example.org'))).status).toBe(404);
    const res = await discard(s);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await env.DIRECTORY.prepare('SELECT 1 FROM servers WHERE id = ?').bind(s.id).first()).toBe(null);
    expect(await env.DIRECTORY.prepare('SELECT 1 FROM wizard WHERE server_id = ?').bind(s.id).first()).toBe(null);
    expect(await env.DIRECTORY.prepare('SELECT 1 FROM api_keys WHERE server_id = ?').bind(s.id).first()).toBe(null);
    const me = await (await call('/api/site/me', { cookie: s.cookie })).json();
    expect(me.servers.map((x) => x.slug)).not.toContain('over-unused');
    // the same address can be made again, fresh
    const again = await makeServer('over-unused', { linked: false, owner: s.owner });
    const info = await (await call(`/api/site/servers/${again.slug}`, { cookie: again.cookie })).json();
    expect(info).toMatchObject({ slug: 'over-unused', step: 3 });
    expect(info.info.key_created_at).toBe(null);
  });

  it('refuses once the mod has sent stats', async () => {
    const s = await makeServer('over-used', { linked: false });
    const key = await newKey(s);
    expect((await upload(key, [chatEvent('hello')])).status).toBe(200);
    const res = await discard(s);
    expect(res.status).toBe(409);
    expect(await env.DIRECTORY.prepare('SELECT 1 FROM servers WHERE id = ?').bind(s.id).first()).not.toBe(null);
  });
});
