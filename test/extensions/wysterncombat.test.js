// The WysternCraft Combat extension (public/extensions/wysterncombat/server.js): WysternKills' bounties, streaks and PvP
// numbers from the mod's gear uploads (rpg.pvp, mod 2.10.0), the extension switching itself on, the bounty feed and
// hunters worked out from the history and the death log, and who may read it.
import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { call, makeServer, newKey, upload, viewerCookie } from '../helpers.js';
import { cleanPvp, currencyOf } from '../../public/extensions/wysterncombat/server.js';

const A = '00000000-0000-4000-8000-0000000000c1', B = '00000000-0000-4000-8000-0000000000c2';
const admin = (s, body) => call(`/${s.slug}/api/admin/server`, { method: body ? 'POST' : 'GET', cookie: s.cookie, ...(body && { body }) });
const tenant = (s) => env.TENANT.get(env.TENANT.idFromName(s.id));
const report = (name, uuid, ts, pvp) => ({ uuid, name, ts, armor: {}, items: [], rpg: { src: 'custom', pvp } });
const gear = (key, players) => upload(key, null, { path: '/api/ingest/gear', body: { players } });
const pvp = (bounty, kills, deaths, streak) => ({ bounty, bounty_text: `$${bounty.toLocaleString('en-US')}`, bounty_short: `${bounty / 1000}K`, kills, deaths, streak, kdr: kills / Math.max(1, deaths) });

describe('WysternCraft Combat', () => {
  it('reads what the mod sends, and nothing it shouldn’t', () => {
    expect(cleanPvp({ bounty: 5000, bounty_text: '§6$5,000', rank: 3, streak: 2, kills: 42, deaths: 17, kdr: 2.47, junk: 'x' }))
      .toEqual({ bounty: 5000, bounty_text: '$5,000', rank: 3, streak: 2, kills: 42, deaths: 17, kdr: 2.47 });
    expect(cleanPvp({ bounty: -1, kills: 'many' })).toBe(null);
    expect(cleanPvp(null)).toBe(null);
    expect(currencyOf(['$5,000', '$12', '€3'])).toEqual({ pre: '$', suf: '' });
    expect(currencyOf(['5,000 coins', '12 coins'])).toEqual({ pre: '', suf: 'coins' });
    expect(currencyOf([])).toEqual({ pre: '$', suf: '' });
  });

  it('the first bounties switch it on; the board, the feed and the hunters follow the uploads and the death log', async () => {
    const s = await makeServer('wk-a');
    const key = await newKey(s);
    const viewer = await viewerCookie(s);
    expect((await (await admin(s)).json()).extensions).toEqual([]);
    expect((await call(`/${s.slug}/api/pvp/summary`, { cookie: viewer })).status).toBe(404);

    const t0 = Date.now() - 600_000;
    expect((await gear(key, [report('Ann', A, t0, pvp(1000, 4, 1, 3)), report('Bob', B, t0, pvp(0, 1, 2, 0))])).status).toBe(200);
    expect((await (await admin(s)).json()).extensions).toEqual(['wysterncombat']);
    // Ann's bounty goes up, then Bob kills her and claims it
    await gear(key, [report('Ann', A, t0 + 120_000, pvp(5000, 5, 1, 5))]);
    await tenant(s).query([{ q: "INSERT INTO deaths (id, ts_ms, victim, killer, cause) VALUES (900001, ?, 'Ann', 'Bob', 'melee')", p: [t0 + 200_000], mode: 'run' }]);
    await gear(key, [report('Ann', A, t0 + 240_000, pvp(0, 5, 2, 0)), report('Bob', B, t0 + 240_000, pvp(0, 2, 2, 1))]);

    const sum = await (await call(`/${s.slug}/api/pvp/summary`, { cookie: viewer })).json();
    expect(sum.currency).toEqual({ pre: '$', suf: '' });
    const ann = sum.players.find((p) => p.name === 'Ann');
    expect(ann).toMatchObject({ bounty: 0, kills: 5, deaths: 2, streak: 0, best: 5 });
    expect(sum.events.map((e) => [e.kind, e.name, e.by ?? null])).toEqual([
      ['claimed', 'Ann', 'Bob'], ['ended', 'Ann', 'Bob'], ['raised', 'Ann', null], ['streak', 'Ann', null],
    ]);
    expect(sum.events[0].amount).toBe(5000);
    expect(sum.hunters).toEqual([{ name: 'Bob', amount: 5000, count: 1 }]);
    // the death that claimed it, for the chart's bounty kills
    expect(sum.claims).toEqual([900001]);

    // a player's own: their bounty over time, and the bounty they claimed
    const bob = await (await call(`/${s.slug}/api/pvp/player?name=Bob`, { cookie: viewer })).json();
    expect(bob.pvp).toMatchObject({ kills: 2, streak: 1 });
    expect(bob.hunted).toEqual({ amount: 5000, count: 1 });
    expect(bob.place).toBe(null);
    const annP = await (await call(`/${s.slug}/api/pvp/player?name=Ann`, { cookie: viewer })).json();
    expect(annP.history.map((h) => h[1])).toEqual([1000, 5000, 0]);
    expect((await call(`/${s.slug}/api/pvp/player?name=Nobody`, { cookie: viewer })).status).toBe(200);
    expect((await call(`/${s.slug}/api/pvp/player?name=bad%20name`, { cookie: viewer })).status).toBe(400);

    // with "No bounty activity", no feed and no hunters
    expect((await admin(s, { extension_options: { wysterncombat: { nofeed: true } } })).status).toBe(200);
    const quiet = await (await call(`/${s.slug}/api/pvp/summary`, { cookie: viewer })).json();
    expect([quiet.events, quiet.hunters]).toEqual([[], []]);
    expect(quiet.claims).toEqual([900001]); // the chart still shows bounty kills

    // switched off by an admin: it stays off, and its routes are gone
    expect((await (await admin(s, { extensions: [] })).json()).extensions).toEqual([]);
    await gear(key, [report('Ann', A, Date.now(), pvp(200, 6, 2, 1))]);
    expect((await (await admin(s)).json()).extensions).toEqual([]);
    expect((await call(`/${s.slug}/api/pvp/summary`, { cookie: viewer })).status).toBe(404);
  });

  it('a bounty claimed on another account of theirs counts for the player, and not at all once they’re hidden', async () => {
    const s = await makeServer('wk-d');
    const key = await newKey(s);
    const t0 = Date.now() - 600_000;
    await gear(key, [report('Ann', A, t0, pvp(5000, 1, 0, 0)), report('Bob', B, t0, pvp(0, 0, 0, 0))]);
    await tenant(s).query([
      { q: "INSERT INTO deaths (id, ts_ms, victim, killer, cause) VALUES (900002, ?, 'Ann', 'BobAlt', 'melee')", p: [t0 + 60_000], mode: 'run' },
      { q: "INSERT INTO player_aliases (alias, name) VALUES ('BobAlt', 'Bob')", p: [], mode: 'run' },
    ]);
    await gear(key, [report('Ann', A, t0 + 120_000, pvp(0, 1, 1, 0))]);
    const viewer = await viewerCookie(s);
    const read = async () => (await call(`/${s.slug}/api/pvp/summary`, { cookie: viewer })).json();
    expect((await read()).hunters).toEqual([{ name: 'Bob', amount: 5000, count: 1 }]);
    await tenant(s).query([{ q: "INSERT INTO hidden_players (name) VALUES ('Bob')", p: [], mode: 'run' }]);
    const sum = await read();
    expect(sum.hunters).toEqual([]);
    expect(sum.events[0]).toMatchObject({ kind: 'claimed', name: 'Ann' });
    expect(sum.events[0].by).toBeUndefined();
  });

  it('strangers and other servers can’t read it, and hidden players are left out', async () => {
    const s = await makeServer('wk-b');
    const other = await makeServer('wk-c');
    const key = await newKey(s);
    await gear(key, [report('Ann', A, Date.now(), pvp(3000, 1, 0, 1)), report('Bob', B, Date.now(), pvp(100, 0, 0, 0))]);
    expect((await call(`/${s.slug}/api/pvp/summary`)).status).toBe(401);
    expect((await call(`/${s.slug}/api/pvp/summary`, { cookie: await viewerCookie(other) })).status).toBe(401);
    // the other server never had it switched on, and has none of this server's numbers
    await admin(other, { extensions: ['wysterncombat'] });
    expect((await (await call(`/${other.slug}/api/pvp/summary`, { cookie: other.cookie })).json()).players).toEqual([]);

    await tenant(s).query([{ q: "INSERT INTO hidden_players (name) VALUES ('Bob')", p: [], mode: 'run' }]);
    const viewer = await viewerCookie(s);
    const sum = await (await call(`/${s.slug}/api/pvp/summary`, { cookie: viewer })).json();
    expect(sum.players.map((p) => p.name)).toEqual(['Ann']);
    expect((await call(`/${s.slug}/api/pvp/player?name=Bob`, { cookie: viewer })).status).toBe(404);
  });
});
