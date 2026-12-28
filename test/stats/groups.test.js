// Teams from the game (src/stats/teamsync.js): LuckPerms groups from the mod's online list, MMOCore guilds from players' RPG
// stats, and the LuckPerms extension that switches itself on (src/pages/extensions.js `auto`).
import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { call, makeServer, newKey, upload, viewerCookie } from '../helpers.js';

const A = '00000000-0000-4000-8000-0000000000b1', B = '00000000-0000-4000-8000-0000000000b2';
const online = (key, players, groups) => upload(key, null, { path: '/api/ingest/online', body: { players, ...(groups && { groups }) } });
const admin = (s, body) => call(`/${s.slug}/api/admin/server`, { method: body ? 'POST' : 'GET', cookie: s.cookie, ...(body && { body }) });
const roster = async (s, cookie) => (await call(`/${s.slug}/api/roster?season=1`, { cookie })).json();
const GROUPS = [{ id: 'admin', name: 'Admin', weight: 100, color: '#FF5555', prefix: '[Admin]' }, { id: 'default', weight: 0 }, { id: 'BAD ID!' }];

describe('teams from groups and guilds', () => {
  it('the first groups switch the LuckPerms extension on, and on a server with no teams they become the teams', async () => {
    const s = await makeServer('grp-a');
    const key = await newKey(s);
    const viewer = await viewerCookie(s);
    expect((await (await admin(s)).json()).extensions).toEqual([]);
    const res = await online(key, [{ uuid: A, name: 'Ann', group: 'admin' }, { uuid: B, name: 'Bob', group: 'default' }], GROUPS);
    expect(res.status).toBe(200);
    const st = await (await admin(s)).json();
    expect(st.extensions).toEqual(['luckperms']);
    expect(st.team_source).toBe('groups');
    expect(st.team_sources).toEqual({ groups: true, guilds: false, classes: false });
    expect(await (await call(`/${s.slug}`, { cookie: viewer })).text()).toContain('"team_source":"groups"');

    // teams named and coloured by group, heaviest first, shown on the Combat scoreboard and charts from the start; everyone on theirs
    const r = await roster(s, viewer);
    expect(r.teams.map((t) => [t.id, t.name, t.color, t.bar, t.chart, t.activity])).toEqual([['admin', 'Admin', '#ff5555', true, true, true], ['default', 'default', expect.stringMatching(/^#[0-9a-f]{6}$/), true, true, true]]);
    expect(r.players.map((p) => [p.ign, p.team]).sort()).toEqual([['Ann', 'admin'], ['Bob', 'default']]);
    const groups = await (await call(`/${s.slug}/api/groups`, { cookie: viewer })).json();
    expect(groups.players).toEqual({ Ann: 'admin', Bob: 'default' });
    expect(groups.groups.map((g) => g.id)).toEqual(['admin', 'default']);

    // a new group: their team follows, and what they did before stays with the old one
    await online(key, [{ uuid: A, name: 'Ann', group: 'admin' }, { uuid: B, name: 'Bob', group: 'admin' }], GROUPS);
    const r2 = await roster(s, viewer);
    expect(r2.players.find((p) => p.ign === 'Bob').team).toBe('admin');
    expect(r2.history).toEqual([expect.objectContaining({ ign: 'Bob', team: 'default' })]);

    // switched off by an admin: it stays off
    expect((await (await admin(s, { extensions: [] })).json()).extensions).toEqual([]);
    await online(key, [{ uuid: A, name: 'Ann', group: 'admin' }], GROUPS);
    expect((await (await admin(s)).json()).extensions).toEqual([]);
    expect((await call(`/${s.slug}/api/groups`, { cookie: viewer })).status).toBe(404);
  });

  it('a server with teams of its own keeps them; guilds can be the teams instead', async () => {
    const s = await makeServer('grp-b');
    const key = await newKey(s);
    const viewer = await viewerCookie(s);
    expect((await admin(s, { team_source: 'nonsense' })).status).toBe(400);
    expect((await (await admin(s, { team_source: 'guilds' })).json()).team_source).toBe('guilds');
    const rpg = (name, uuid, guild) => ({ uuid, name, ts: Date.now(), armor: {}, items: [], rpg: { src: 'mmocore', level: 5, ...(guild && { guild: { name: guild, tag: 'DR' } }) } });
    await upload(key, null, { path: '/api/ingest/gear', body: { players: [rpg('Ann', A, 'Dragon Riders'), rpg('Bob', B, null)] } });
    const r = await roster(s, viewer);
    expect(r.teams.map((t) => [t.id, t.name])).toEqual([['dragon-riders', 'Dragon Riders']]);
    expect(r.players.map((p) => [p.ign, p.team])).toEqual([['Ann', 'dragon-riders']]);
    // groups arriving later switch the extension on, but don't take over teams that are already there
    await online(key, [{ uuid: A, name: 'Ann', group: 'vip' }], [{ id: 'vip' }]);
    const st = await (await admin(s)).json();
    expect([st.extensions, st.team_source]).toEqual([['luckperms'], 'guilds']);
  });

  it('MMOCore classes can be the teams, named and coloured as the game has them', async () => {
    const s = await makeServer('grp-c');
    const key = await newKey(s);
    const viewer = await viewerCookie(s);
    const rpg = (name, uuid, cls) => ({ uuid, name, ts: Date.now(), armor: {}, items: [], rpg: { src: 'mmocore', level: 5, ...(cls && { class: cls }) } });
    await upload(key, null, { path: '/api/ingest/gear', body: { players: [rpg('Ann', A, { id: 'mage', name: 'Mage', color: '#55ffff' }), rpg('Bob', B, null)] } });
    expect((await (await admin(s)).json()).team_sources).toEqual({ groups: false, guilds: false, classes: true });
    expect((await (await admin(s, { team_source: 'classes' })).json()).team_source).toBe('classes');
    const r = await roster(s, viewer);
    expect(r.teams.map((t) => [t.id, t.name, t.color])).toEqual([['mage', 'Mage', '#55ffff']]);
    expect(r.players.map((p) => [p.ign, p.team])).toEqual([['Ann', 'mage']]);
    // a new class: their team follows on the next report
    await upload(key, null, { path: '/api/ingest/gear', body: { players: [rpg('Ann', A, { id: 'warrior', name: 'Warrior' })] } });
    const r2 = await roster(s, viewer);
    expect(r2.players.map((p) => [p.ign, p.team])).toEqual([['Ann', 'warrior']]);
    expect(r2.history).toEqual([expect.objectContaining({ ign: 'Ann', team: 'mage' })]);
  });
});

describe('what teams are used for', () => {
  it('all of it until an admin switches parts off; the page is told, and only admins can change it', async () => {
    const s = await makeServer('use-a');
    const viewer = await viewerCookie(s);
    expect((await (await admin(s)).json()).team_use).toEqual({ names: true, activity: true, combat: true });
    expect(await (await call(`/${s.slug}`, { cookie: viewer })).text()).toContain('"team_use":{"names":true,"activity":true,"combat":true}');

    const st = await (await admin(s, { team_use: { names: true, activity: false, combat: false } })).json();
    expect(st.team_use).toEqual({ names: true, activity: false, combat: false });
    expect(await (await call(`/${s.slug}`, { cookie: viewer })).text()).toContain('"team_use":{"names":true,"activity":false,"combat":false}');
    // none at all is remembered as none, not as never set
    expect((await (await admin(s, { team_use: { names: false } })).json()).team_use).toEqual({ names: false, activity: false, combat: false });

    expect((await admin(s, { team_use: 'names' })).status).toBe(400);
    expect((await call(`/${s.slug}/api/admin/server`, { method: 'POST', cookie: viewer, body: { team_use: { names: true } } })).status).toBe(403);
    const stranger = await call(`/${s.slug}/api/admin/server`, { method: 'POST', body: { team_use: { names: true } } });
    expect([401, 403]).toContain(stranger.status);
    expect((await (await admin(s)).json()).team_use).toEqual({ names: false, activity: false, combat: false });
  });
});

describe('what the teams are called', () => {
  it('groups with LuckPerms groups, teams otherwise, unless an admin says; only admins can change it', async () => {
    const s = await makeServer('word-a');
    const viewer = await viewerCookie(s);
    const page = async () => (await (await call(`/${s.slug}`, { cookie: viewer })).text()).match(/"team_word":"(\w+)"/)?.[1];
    expect([(await (await admin(s)).json()).team_word, await page()]).toEqual(['', 'teams']);
    // (groups as the source: they're groups)
    await admin(s, { team_source: 'groups' });
    expect(await page()).toBe('groups');
    expect((await (await admin(s, { team_word: 'teams' })).json()).team_word).toBe('teams');
    expect(await page()).toBe('teams');
    await admin(s, { team_word: '' });
    expect(await page()).toBe('groups');

    expect((await admin(s, { team_word: 'clans' })).status).toBe(400);
    expect((await call(`/${s.slug}/api/admin/server`, { method: 'POST', cookie: viewer, body: { team_word: 'teams' } })).status).toBe(403);
    const stranger = await call(`/${s.slug}/api/admin/server`, { method: 'POST', body: { team_word: 'teams' } });
    expect([401, 403]).toContain(stranger.status);
    expect((await (await admin(s)).json()).team_word).toBe('');
  });
});

describe('a busy server', () => {
  it('takes a list of more players than the database takes values in one question', async () => {
    const s = await makeServer('grp-busy');
    const key = await newKey(s);
    const players = Array.from({ length: 150 }, (_, i) => ({ uuid: `00000000-0000-4000-8000-000000001${String(i).padStart(3, '0')}`, name: `Busy${i}`, group: 'default' }));
    // the last of them has been on for ten minutes already
    const now = Math.floor(Date.now() / 1000), last = players[149];
    await runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), (_o, st) => {
      st.storage.sql.exec('INSERT INTO sessions (uuid, start_ts, end_ts) VALUES (?, ?, ?)', last.uuid, now - 600, now - 30);
    });
    const res = await online(key, players);
    expect(res.status).toBe(200);
    expect((await res.json()).players).toBe(150);
    const { players: rows } = await roster(s, await viewerCookie(s));
    expect(rows).toHaveLength(150);
    expect(rows.every((p) => p.team === 'default')).toBe(true);
    await runInDurableObject(env.PRESENCE.get(env.PRESENCE.idFromName(s.id)), (o) => {
      expect(o.st.since[last.uuid]).toBe((now - 600) * 1000);
    });
  });
});

describe('Admin → Teams on a server whose teams come from the game', () => {
  it('saves them back, however many there are and whatever their groups are called', async () => {
    const s = await makeServer('grp-save');
    const key = await newKey(s);
    const viewer = await viewerCookie(s);
    const names = ['1st-rank', ...Array.from({ length: 14 }, (_, i) => `a-rather-long-group-${i}`)];
    const players = names.map((group, i) => ({ uuid: `00000000-0000-4000-8000-0000000002${String(i).padStart(2, '0')}`, name: `Saver${i}`, group }));
    expect((await online(key, players, names.map((id) => ({ id })))).status).toBe(200);
    const save = (body) => call(`/${s.slug}/api/admin?season=1`, { method: 'POST', cookie: s.cookie, body: { action: 'config.save', ...body } });
    const before = await roster(s, viewer);
    expect(before.teams.length).toBeGreaterThan(12);
    const rows = before.players.map(({ ign, team }) => ({ ign, team }));
    expect((await save({ teams: before.teams, roster: rows })).status).toBe(200);
    expect((await roster(s, viewer)).teams.map((t) => t.id)).toEqual(before.teams.map((t) => t.id));
    // more than there were is still too many, and a team's id still has rules
    const extra = { ...before.teams[0], id: 'one-more' };
    expect((await save({ teams: [...before.teams, extra] })).status).toBe(400);
    expect((await save({ roster: [{ ...rows[0], team: 'Not An Id' }] })).status).toBe(400);
    // someone who's left their guild or group is on the roster with no team
    expect((await save({ roster: [{ ...rows[0], team: '' }, ...rows.slice(1)] })).status).toBe(200);
  });
});

describe('the config file builder', () => {
  it('gets the mod’s config file as it comes, without a key, only for admins', async () => {
    const s = await makeServer('cfg-a');
    const st = await (await admin(s)).json();
    expect(st.config_template).toMatch(/^token=$/m);
    expect(st.config_template).toMatch(/^afk_detection=true$/m);
    expect(st.config_files.paper).toBe('plugins/mcstats/mcstats-chat.properties');
    const viewer = await viewerCookie(s);
    expect((await call(`/${s.slug}/api/admin/server`, { cookie: viewer })).status).toBe(403);
  });
});
