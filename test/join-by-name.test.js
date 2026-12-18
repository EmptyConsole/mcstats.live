// Joining a private server on /join with its name rather than its address (src/directory.js serversForJoin,
// POST /api/site/join in src/site.js). Names needn't be unique: the password picks the server.
import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { call, cookieOf, makeServer } from './helpers.js';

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
