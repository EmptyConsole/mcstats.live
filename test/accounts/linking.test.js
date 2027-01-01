// Linking a Minecraft server with /mcstats setup <code> (src/accounts/linking.js): the code an owner is shown, the mod trading it
// for a key, and what's at a server's address until then.
import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { accountCookie, call, chatEvent, makeServer, ORIGIN, upload, viewerCookie } from '../helpers.js';
import { cleanCode, LINKED_FOR } from '../../src/accounts/linking.js';

const state = async (s, cookie = s.cookie) => (await call(`/api/site/servers/${s.slug}`, { cookie })).json();
const fresh = (s) => makeServer(s, { linked: false });
// as the mod sends it: no cookie, no Origin
const redeem = (body, { old, ip = '203.0.113.5' } = {}) => call('/api/ingest/setup', { method: 'POST', headers: { Origin: '', 'CF-Connecting-IP': ip, ...(old && { Authorization: `Bearer ${old}` }) }, body });
const works = async (key) => (await upload(key, [chatEvent('hi')])).status;
const now = () => Math.floor(Date.now() / 1000);

describe('the setup code', () => {
  it('is there from the start, and the same however often the page is opened', async () => {
    const s = await fresh('code-same');
    const a = await state(s);
    expect(a.setup.code).toMatch(/^[BCDFGHJKLMNPQRSTVWXZ2-9]{4}-[BCDFGHJKLMNPQRSTVWXZ2-9]{4}$/);
    expect(a.setup).toMatchObject({ command: `/mcstats setup ${a.setup.code}`, until: null, used_at: null });
    expect((await state(s)).setup.code).toBe(a.setup.code);
    // the directory has only a hash of it
    const row = await env.DIRECTORY.prepare('SELECT * FROM setup_codes WHERE server_id = ?').bind(s.id).first();
    expect(JSON.stringify(row)).not.toContain(a.setup.code.replace('-', ''));
    // another server's is another one, and nobody else is shown it
    expect((await state(await fresh('code-other'))).setup.code).not.toBe(a.setup.code);
    expect((await call(`/api/site/servers/${s.slug}`, { cookie: await accountCookie('code-nosy@example.org') })).status).toBe(404);
  });

  it('is read however it’s typed', () => {
    for (const v of ['K7PM-2QXR', 'k7pm-2qxr', ' K7PM 2QXR ', 'k7pm2qxr']) expect(cleanCode(v)).toBe('K7PM2QXR');
    for (const v of ['', null, 'K7PM', 'K7PM-2QXRR', 'AEIO-1234', 'mcs_0123', {}]) expect(cleanCode(v)).toBe(null);
  });

  it('gets the mod a key that uploads, and the page’s address', async () => {
    const s = await fresh('code-link');
    const { setup } = await state(s);
    const res = await redeem({ code: setup.code.toLowerCase() });
    expect(res.status, await res.clone().text()).toBe(200);
    const r = await res.json();
    expect(r).toMatchObject({ name: 'Server code-link', backend: '' });
    expect(r.page).toMatch(/\/code-link\/$/);
    // using it isn't being linked: that's the first upload
    expect(await state(s)).toMatchObject({ linked: false, step: 3, setup: { code: setup.code, used_at: expect.any(Number) } });
    expect(await works(r.key)).toBe(200);
    expect(await state(s)).toMatchObject({ linked: true, step: 4, finished: false });
    expect(await env.DIRECTORY.prepare('SELECT linked_at FROM servers WHERE id = ?').bind(s.id).first('linked_at')).toBeGreaterThan(0);
  });

  it('can be used again when something went wrong, and for a network’s other servers', async () => {
    const s = await fresh('code-again');
    const { code } = (await state(s)).setup;
    const lobby = await (await redeem({ code, backend: 'lobby' })).json();
    const survival = await (await redeem({ code, backend: 'Survival' })).json();
    expect([lobby.backend, survival.backend]).toEqual(['lobby', 'survival']);
    // both keys work: linking the second didn't stop the first
    expect([await works(lobby.key), await works(survival.key)]).toEqual([200, 200]);
    expect((await redeem({ code, backend: 'not a name!' })).status).toBe(400);
  });

  it('replaces the key the same Minecraft server had, but not one a network shares', async () => {
    const s = await fresh('code-relink');
    const { code } = (await state(s)).setup;
    const one = (await (await redeem({ code })).json()).key;
    expect(await works(one)).toBe(200);
    const two = (await (await redeem({ code }, { old: one })).json()).key;
    expect([await works(one), await works(two)]).toEqual([401, 200]);
    // two servers on the same key: linking one again leaves the other's alone
    for (const b of ['lobby', 'survival']) expect((await upload(two, [chatEvent('x')], { headers: { 'X-MCS-Backend': b } })).status).toBe(200);
    const three = (await (await redeem({ code, backend: 'lobby' }, { old: two })).json()).key;
    expect([await works(two), await works(three)]).toEqual([200, 200]);
    // another server's key says nothing here
    const other = await fresh('code-relink-b');
    const theirs = (await (await redeem({ code: (await state(other)).setup.code })).json()).key;
    await redeem({ code }, { old: theirs });
    expect(await works(theirs)).toBe(200);
  });

  it('on a network that only takes each server’s own key, names one and replaces its key', async () => {
    const s = await fresh('code-locked');
    const { code } = (await state(s)).setup;
    await runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), (o) => { o.put('LOCKED_KEYS', '1'); o.load(); });
    const no = await redeem({ code });
    expect(no.status).toBe(409);
    expect((await no.json()).error).toMatch(/survival/);
    const a = (await (await redeem({ code, backend: 'survival' })).json()).key;
    expect(await works(a)).toBe(200);
    const b = (await (await redeem({ code }, { old: a })).json()); // (it knows which server it is by its key)
    expect(b.backend).toBe('survival');
    expect([await works(a), await works(b.key)]).toEqual([401, 200]);
  });

  it('goes on for a day after linking, then the owner can make another', async () => {
    const s = await fresh('code-after');
    const { code } = (await state(s)).setup;
    expect(await works((await (await redeem({ code })).json()).key)).toBe(200);
    expect((await state(s)).setup).toMatchObject({ code, until: expect.any(Number) });
    await env.DIRECTORY.prepare('UPDATE servers SET linked_at = ? WHERE id = ?').bind(now() - LINKED_FOR - 60, s.id).run();
    await env.DIRECTORY.prepare('UPDATE setup_codes SET made_at = ? WHERE server_id = ?').bind(now() - LINKED_FOR - 60, s.id).run();
    expect((await state(s)).setup).toBe(null);
    const late = await redeem({ code });
    expect(late.status).toBe(404);
    expect((await late.json()).error).toMatch(/run out/);
    const again = await (await call(`/api/site/servers/${s.slug}/code`, { method: 'POST', cookie: s.cookie, body: {} })).json();
    expect(again.setup.code).not.toBe(code);
    expect((await redeem({ code: again.setup.code })).status).toBe(200);
    expect((await call(`/api/site/servers/${s.slug}/code`, { method: 'POST', cookie: await accountCookie('code-nosy2@example.org'), body: {} })).status).toBe(404);
  });

  it('wrong ones are refused, and counted', async () => {
    const ip = '203.0.113.77';
    const bad = await redeem({ code: 'ZZZZ-9999' }, { ip });
    expect(bad.status).toBe(404);
    expect((await bad.json()).error).toMatch(/isn’t one of our codes/);
    for (let i = 0; i < 29; i++) await redeem({ code: 'ZZZZ-9999' }, { ip });
    expect((await redeem({ code: 'ZZZZ-9999' }, { ip })).status).toBe(429);
    // a right one from there has to wait as well, but not from anywhere else
    const { code } = (await state(await fresh('code-limits'))).setup;
    expect((await redeem({ code }, { ip })).status).toBe(429);
    expect((await redeem({ code })).status).toBe(200);
    expect((await call('/api/ingest/setup')).status).toBe(405);
  });

  it('stops with the server: closed or thrown away', async () => {
    const s = await fresh('code-gone');
    const { code } = (await state(s)).setup;
    expect((await call(`/api/site/servers/${s.slug}/discard`, { method: 'POST', cookie: s.cookie, body: {} })).status).toBe(200);
    expect((await redeem({ code })).status).toBe(404);
    expect(await env.DIRECTORY.prepare('SELECT 1 FROM setup_codes WHERE server_id = ?').bind(s.id).first()).toBe(null);
  });
});

describe('a server’s address before it’s linked', () => {
  it('has what links it for its owner, and shows everyone else there’s nothing yet', async () => {
    const s = await fresh('bare');
    const mine = await call('/bare', { cookie: s.cookie });
    expect([mine.status, mine.headers.get('Cache-Control')]).toEqual([200, 'no-store']);
    const own = await mine.text();
    expect(own).toContain('data-server="bare"');
    expect(own).toContain('aria-current="page">Link mcstats.live mod</a>');
    expect(own).not.toContain('rel="canonical"');
    expect(await (await call('/new', { cookie: s.cookie })).text()).not.toContain('Link mcstats.live mod'); // (setup has the site's own bar)
    const view = await call('/bare', { cookie: await viewerCookie(s) });
    expect(view.status).toBe(200);
    const html = await view.text();
    expect(html).toContain('Server bare isn’t linked yet');
    expect(html).not.toContain('window.MCS');
    expect(html).not.toMatch(/mcstats setup|Link mcstats\.live mod/);
    // its other admins get the command, under its own top bar; a plain member doesn't
    await env.TENANT.get(env.TENANT.idFromName(s.id)).query([
      { q: "INSERT INTO user_perms (email, role, admin, updated_at) VALUES ('bare-admin@example.org', 'admin', 1, 1)", p: [], mode: 'run' },
      { q: "INSERT INTO user_perms (email, role, admin, updated_at) VALUES ('bare-member@example.org', 'member', 0, 1)", p: [], mode: 'run' }]);
    const command = (await state(s)).setup.command;
    const admin = await (await call('/bare', { cookie: await accountCookie('bare-admin@example.org') })).text();
    expect(admin).toContain(command);
    expect(admin).toContain('aria-current="page">Link mcstats.live mod</a>');
    expect(await (await call('/bare', { cookie: await accountCookie('bare-member@example.org') })).text()).not.toContain('mcstats setup');
    expect((await call('/bare', { method: 'HEAD', cookie: await accountCookie('bare-admin@example.org') })).headers.get('X-MCS-Unlinked')).toBe('1');
    // a private server says nothing to a stranger, as always
    expect((await call('/bare')).headers.get('Location')).toBe('/join?server=bare');
    const { setup } = await state(s);
    await works((await (await redeem({ code: setup.code })).json()).key);
    expect(await (await call('/bare', { cookie: s.cookie })).text()).toContain('window.MCS');
    expect(ORIGIN).toBeTruthy();
  });
});
