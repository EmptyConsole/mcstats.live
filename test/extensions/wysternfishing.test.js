// The WysternCraft Fishing extension (public/extensions/wysternfishing/server.js): WysternFishing's catches from the mod's
// gear uploads (rpg.fishing, mod 2.11.0), the extension switching itself on, the plugin's top lists, ranks worked out
// where the plugin gave none, and who may read it.
import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { call, makeServer, newKey, upload, viewerCookie } from '../helpers.js';
import { cleanFishing } from '../../public/extensions/wysternfishing/server.js';

const A = '00000000-0000-4000-8000-0000000000d1', B = '00000000-0000-4000-8000-0000000000d2', C = '00000000-0000-4000-8000-0000000000d3';
const admin = (s, body) => call(`/${s.slug}/api/admin/server`, { method: body ? 'POST' : 'GET', cookie: s.cookie, ...(body && { body }) });
const tenant = (s) => env.TENANT.get(env.TENANT.idFromName(s.id));
const report = (name, uuid, ts, fishing) => ({ uuid, name, ts, armor: {}, items: [], rpg: { src: 'custom', fishing } });
const gear = (key, players) => upload(key, null, { path: '/api/ingest/gear', body: { players } });
const player = async (s, cookie, name) => (await call(`/${s.slug}/api/fishing/player?name=${name}`, { cookie })).json();

describe('WysternCraft Fishing', () => {
  it('reads what the mod sends, and nothing it shouldn’t', () => {
    expect(cleanFishing({ catches: 120, unique: 14, creatures: 3, rank: { catches: 2, unique: 0 }, junk: 1,
      top: { catches: [['Ann', 500], ['bad name!', 9], ['Bob', -1]], nonsense: [['Ann', 1]] } }))
      .toEqual({ catches: 120, unique: 14, creatures: 3, rank: { catches: 2 }, top: { catches: [['Ann', 500]] } });
    expect(cleanFishing({ catches: 'lots' })).toBe(null);
    expect(cleanFishing(null)).toBe(null);
  });

  it('the first catches switch it on; a player’s numbers, history, ranks and the top fishers follow the uploads', async () => {
    const s = await makeServer('wf-a');
    const key = await newKey(s);
    const viewer = await viewerCookie(s);
    expect((await call(`/${s.slug}/api/fishing/player?name=Ann`, { cookie: viewer })).status).toBe(404);

    const t0 = Date.now() - 600_000;
    // no plugin ranks or top lists yet: worked out among the players reported
    await gear(key, [report('Ann', A, t0, { catches: 40, unique: 5, creatures: 1 }), report('Bob', B, t0, { catches: 90, unique: 3, creatures: 0 })]);
    expect((await (await admin(s)).json()).extensions).toEqual(['wysternfishing']);
    let ann = await player(s, viewer, 'Ann');
    expect(ann.fishing).toMatchObject({ catches: 40, rank: { catches: 2, unique: 1, creatures: 1 }, ranked: { catches: 'site' } });
    expect(ann.from).toEqual({ catches: 'site', unique: 'site', creatures: 'site' });
    expect(ann.top.catches.map((p) => [p.name, p.value])).toEqual([['Bob', 90], ['Ann', 40]]);
    expect(ann.top.creatures.map((p) => p.name)).toEqual(['Ann']); // nobody with none
    expect(ann.players).toBe(2);

    // the plugin's ranks and its top list (from one player's report), counting someone the site hasn't seen
    await gear(key, [report('Ann', A, t0 + 120_000, { catches: 55, unique: 6, creatures: 1, rank: { catches: 3 },
      top: { catches: [['Cid', 400], ['Bob', 90], ['Ann', 55]] } })]);
    ann = await player(s, viewer, 'Ann');
    expect(ann.fishing).toMatchObject({ catches: 55, rank: { catches: 3 }, ranked: { catches: 'plugin', unique: 'site' } });
    expect(ann.from.catches).toBe('plugin');
    expect(ann.top.catches).toEqual([{ name: 'Cid', value: 400, uuid: null }, { name: 'Bob', value: 90, uuid: B }, { name: 'Ann', value: 55, uuid: A }]);
    expect(ann.history.map((h) => h[1])).toEqual([40, 55]);
    // the same numbers again add no history
    await gear(key, [report('Ann', A, t0 + 180_000, { catches: 55, unique: 6, creatures: 1, rank: { catches: 3 } })]);
    expect((await player(s, viewer, 'Ann')).history).toHaveLength(2);

    expect(await player(s, viewer, 'Nobody')).toEqual({ fishing: null, history: [] });
    expect((await call(`/${s.slug}/api/fishing/player?name=bad%20name`, { cookie: viewer })).status).toBe(400);

    // switched off by an admin: it stays off, and its route is gone
    expect((await (await admin(s, { extensions: [] })).json()).extensions).toEqual([]);
    await gear(key, [report('Ann', A, Date.now(), { catches: 60 })]);
    expect((await (await admin(s)).json()).extensions).toEqual([]);
    expect((await call(`/${s.slug}/api/fishing/player?name=Ann`, { cookie: viewer })).status).toBe(404);
  });

  it('strangers and other servers can’t read it, and hidden players are left out', async () => {
    const s = await makeServer('wf-b');
    const other = await makeServer('wf-c');
    const key = await newKey(s);
    await gear(key, [report('Ann', A, Date.now(), { catches: 10, top: { catches: [['Cid', 99], ['Ann', 10]] } }), report('Cid', C, Date.now(), { catches: 99 })]);
    expect((await call(`/${s.slug}/api/fishing/player?name=Ann`)).status).toBe(401);
    expect((await call(`/${s.slug}/api/fishing/player?name=Ann`, { cookie: await viewerCookie(other) })).status).toBe(401);
    await admin(other, { extensions: ['wysternfishing'] });
    expect(await player(other, other.cookie, 'Ann')).toEqual({ fishing: null, history: [] });

    await tenant(s).query([{ q: "INSERT INTO hidden_players (name) VALUES ('Cid')", p: [], mode: 'run' }]);
    const viewer = await viewerCookie(s);
    expect((await player(s, viewer, 'Ann')).top.catches.map((p) => p.name)).toEqual(['Ann']);
    expect((await call(`/${s.slug}/api/fishing/player?name=Cid`, { cookie: viewer })).status).toBe(404);
  });

  it('a merged account in the plugin’s top list is its player, once, and hidden with them', async () => {
    const s = await makeServer('wf-d');
    const key = await newKey(s);
    await gear(key, [report('Ann', A, Date.now(), { catches: 10, top: { catches: [['BobAlt', 99], ['Bob', 50], ['Ann', 10]] } }), report('Bob', B, Date.now(), { catches: 50 })]);
    await tenant(s).query([{ q: "INSERT INTO player_aliases (alias, name) VALUES ('BobAlt', 'Bob')", p: [], mode: 'run' }]);
    const viewer = await viewerCookie(s);
    expect((await player(s, viewer, 'Ann')).top.catches).toEqual([{ name: 'Bob', value: 99, uuid: B }, { name: 'Ann', value: 10, uuid: A }]);
    await tenant(s).query([{ q: "INSERT INTO hidden_players (name) VALUES ('Bob')", p: [], mode: 'run' }]);
    expect((await player(s, viewer, 'Ann')).top.catches.map((p) => p.name)).toEqual(['Ann']);
  });
});
