// GET /<server>/api/can-view: /join asks it after the server's name, to go straight to a server this browser may
// already look at (public, a member, joined before) instead of asking for the password. Everyone else must get the
// same answer as for a server that doesn't exist.
import { describe, expect, it } from 'vitest';
import { accountCookie, call, makeServer, viewerCookie } from '../helpers.js';

describe('can-view', () => {
  it('lets in what the stats page would let in, and nothing else', async () => {
    const s = await makeServer('canview-a');

    // a stranger, and a signed-in account that isn't a member: the same as no server at all
    const stranger = await call(`/${s.slug}/api/can-view`);
    expect(stranger.status).toBe(401);
    const missing = await call('/no-such-server-here/api/can-view');
    expect(missing.status).toBe(401);
    expect(await stranger.json()).toEqual(await missing.json());
    expect((await call(`/${s.slug}/api/can-view`, { cookie: await accountCookie('nobody@example.org') })).status).toBe(401);

    // the owner (a member), and a browser that joined with the password
    const owner = await call(`/${s.slug}/api/can-view`, { cookie: s.cookie });
    expect(owner.status).toBe(200);
    expect(await owner.json()).toEqual({ ok: true, url: `/${s.slug}`, name: expect.any(String) });
    expect((await call(`/${s.slug}/api/can-view`, { cookie: await viewerCookie(s) })).status).toBe(200);

    // made public: anyone
    await call(`/api/site/servers/${s.slug}/settings`, { method: 'POST', cookie: s.cookie, body: { PUBLIC: '1' } });
    expect((await call(`/${s.slug}/api/can-view`)).status).toBe(200);

    expect((await call(`/${s.slug}/api/can-view`, { method: 'POST', body: {} })).status).toBe(405);
  });

  it('never answers for another server', async () => {
    const a = await makeServer('canview-b');
    const b = await makeServer('canview-c');
    // a's viewer cookie is scoped to /canview-b, but even sent along it proves nothing about b
    expect((await call(`/${b.slug}/api/can-view`, { cookie: await viewerCookie(a) })).status).toBe(401);
    expect((await call(`/${b.slug}/api/can-view`, { cookie: a.cookie })).status).toBe(401);
  });
});
