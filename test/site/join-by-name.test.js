// Joining a private server on /join with its name rather than its address (src/core/directory.js serversForJoin,
// POST /api/site/join in src/site/site.js). Names needn't be unique: the password picks the server.
import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { accountCookie, call, cookieOf, makeServer } from '../helpers.js';

const join = (server, password) => call('/api/site/join', { method: 'POST', body: { server, password } });
const rename = (s, name) => env.DIRECTORY.prepare('UPDATE servers SET name = ? WHERE id = ?').bind(name, s.id).run();

describe('joining with the server’s name', () => {
  it('lets a viewer in with the name, its case and spaces aside, as well as the address', async () => {
    const s = await makeServer('name-join-one');
    await rename(s, 'Birch Valley');
    for (const typed of ['Birch Valley', '  birch valley ', 'name-join-one']) {
      const res = await join(typed, s.password);
      expect(res.status).toBe(200);
      expect((await res.json()).url).toBe('/name-join-one');
      expect(cookieOf(res, 'mcs_view')).toBeTruthy();
    }
  });

  it('still refuses a wrong password, or a name nobody has, with the same answer', async () => {
    const s = await makeServer('name-join-two');
    await rename(s, 'Quiet Hollow');
    const wrong = await join('Quiet Hollow', 'not-the-password');
    const nobody = await join('Nobody Has This Name', s.password);
    expect(wrong.status).toBe(401);
    expect(nobody.status).toBe(401);
    expect((await wrong.json()).error).toBe((await nobody.json()).error);
  });

  it('picks the server whose password it is when two share a name', async () => {
    const a = await makeServer('name-join-a', { password: 'first-secret-pw' });
    const b = await makeServer('name-join-b', { password: 'second-secret-pw' });
    await rename(a, 'Same Name');
    await rename(b, 'Same Name');
    expect((await (await join('Same Name', 'first-secret-pw')).json()).url).toBe('/name-join-a');
    expect((await (await join('Same Name', 'second-secret-pw')).json()).url).toBe('/name-join-b');
  });

  it('never finds a closed server by its name', async () => {
    const s = await makeServer('name-join-closed');
    await rename(s, 'Gone Server');
    await env.DIRECTORY.prepare('UPDATE servers SET closed_at = ? WHERE id = ?').bind(Math.floor(Date.now() / 1000), s.id).run();
    expect((await join('Gone Server', s.password)).status).toBe(401);
  });
});

// Public servers: found by name with no password, so no two of them may share a name (src/core/directory.js
// publicNameTaken). Private servers may share a public server's name: their password tells them apart.
const make = (cookie, b) => call('/api/site/servers', { method: 'POST', cookie, body: b });
const adminSet = (s, body) => call(`/${s.slug}/api/admin/server`, { method: 'POST', cookie: s.cookie, body });

describe('joining with no password', () => {
  it('goes to the public server with that name, and to nothing private', async () => {
    const owner = await accountCookie('pub-join-owner@example.org');
    expect((await make(owner, { name: 'Sunny Meadow', slug: 'sunny-meadow', visibility: 'public' })).status).toBe(200);
    const priv = await makeServer('pub-join-private');
    await rename(priv, 'Sunny Meadow');
    const res = await join('  sunny meadow', '');
    expect(res.status).toBe(200);
    expect((await res.json()).url).toBe('/sunny-meadow');
    // the private one of the same name still needs its password, which picks it
    expect((await (await join('Sunny Meadow', priv.password)).json()).url).toBe('/pub-join-private');
    // a private server's name with no password answers just as a name nobody has
    await rename(priv, 'Hidden Grove');
    const hidden = await join('Hidden Grove', '');
    const nobody = await join('Nothing Called This', '');
    expect([hidden.status, nobody.status]).toEqual([401, 401]);
    expect((await hidden.json()).error).toBe((await nobody.json()).error);
  });

  it('lets a signed-in member into a private server by its name', async () => {
    const s = await makeServer('pub-join-member');
    await rename(s, 'Members Only');
    const add = await call(`/api/site/servers/${s.slug}/invite`, { method: 'POST', cookie: s.cookie, body: { email: 'friend@example.org', role: 'member' } });
    expect(add.status).toBe(200);
    const res = await call('/api/site/join', { method: 'POST', cookie: await accountCookie('friend@example.org'), body: { server: 'members only', password: '' } });
    expect(res.status).toBe(200);
    expect((await res.json()).url).toBe('/pub-join-member');
    // someone else signed in gets nothing
    const other = await call('/api/site/join', { method: 'POST', cookie: await accountCookie('nobody@example.org'), body: { server: 'members only', password: '' } });
    expect(other.status).toBe(401);
  });
});

describe('a public server’s name is its own', () => {
  it('can’t be taken by another public server, made, renamed or made public; a private one may share it', async () => {
    const first = await accountCookie('name-first@example.org');
    expect((await make(first, { name: 'Oak Hill', slug: 'oak-hill', visibility: 'public' })).status).toBe(200);
    const second = await accountCookie('name-second@example.org');
    const dup = await make(second, { name: ' oak  HILL ', slug: 'oak-hill-two', visibility: 'public' });
    expect(dup.status).toBe(409);
    expect(await dup.json()).toMatchObject({ field: 'name', error: expect.stringMatching(/Another public server is already called/) });
    // private: fine
    expect((await make(second, { name: 'Oak Hill', slug: 'oak-hill-three', visibility: 'private', password: 'secret-pass-1', confirm: 'secret-pass-1' })).status).toBe(200);
    const three = { slug: 'oak-hill-three', cookie: second };
    // ...but it can't be made public while the other has the name
    const pub = await adminSet(three, { public: true });
    expect(pub.status).toBe(409);
    expect((await pub.json()).field).toBe('public');
    // a public server renamed to a taken name is refused; to a free one, fine, and then the old name is free
    const other = await make(second, { name: 'Elm Vale', slug: 'elm-vale', visibility: 'public' });
    expect(other.status).toBe(200);
    const elm = { slug: 'elm-vale', cookie: second };
    expect((await adminSet(elm, { name: 'Oak Hill' })).status).toBe(409);
    const oak = { slug: 'oak-hill', cookie: first };
    expect((await adminSet(oak, { name: 'Oak Hill Old' })).status).toBe(200);
    expect((await adminSet(three, { public: true })).status).toBe(200);
    expect((await (await join('Oak Hill', '')).json()).url).toBe('/oak-hill-three');
  });
});
