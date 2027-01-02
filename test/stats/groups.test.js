// Players' groups (src/stats/groups.js): LuckPerms groups from the mod's online list, MMOCore classes from players' RPG stats, and
// the ones an admin sets by hand. And teams (the Teams extension, src/stats/teamsync.js), which groups never are by themselves.
import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { migrate } from '../../src/core/schema.js';
import { call, makeServer, newKey, upload, viewerCookie } from '../helpers.js';

const A = '00000000-0000-4000-8000-0000000000b1', B = '00000000-0000-4000-8000-0000000000b2';
const online = (key, players, groups) => upload(key, null, { path: '/api/ingest/online', body: { players, ...(groups && { groups }) } });
const admin = (s, body) => call(`/${s.slug}/api/admin/server`, { method: body ? 'POST' : 'GET', cookie: s.cookie, ...(body && { body }) });
const roster = async (s, cookie) => (await call(`/${s.slug}/api/roster?season=1`, { cookie })).json();
const GROUPS = [{ id: 'admin', name: 'Admin', weight: 100, color: '#FF5555', prefix: '[Admin]' }, { id: 'default', weight: 0 }, { id: 'BAD ID!' }];

const rpg = (name, uuid, extra) => ({ uuid, name, ts: Date.now(), armor: {}, items: [], rpg: { src: 'mmocore', level: 5, ...extra } });
const save = (s, body, cookie = s.cookie) => call(`/${s.slug}/api/admin?season=1`, { method: 'POST', cookie, body: { action: 'config.save', ...body } });
const page = async (s, cookie) => (await call(`/${s.slug}`, { cookie })).text();

describe('groups from LuckPerms', () => {
  it('the first ones switch the LuckPerms extension on and make groups, never teams', async () => {
    const s = await makeServer('grp-a');
    const key = await newKey(s);
    const viewer = await viewerCookie(s);
    expect((await (await admin(s)).json()).extensions).toEqual([]);
    const res = await online(key, [{ uuid: A, name: 'Ann', group: 'admin' }, { uuid: B, name: 'Bob', group: 'default' }], GROUPS);
    expect(res.status).toBe(200);
    const st = await (await admin(s)).json();
    expect([st.extensions, st.group_source, st.team_source]).toEqual([['luckperms'], 'luckperms', '']);
    expect(st.team_sources).toEqual({ groups: true, guilds: false, classes: false });
    const html = await page(s, viewer);
    expect(html).toContain('"group_source":"luckperms"');
    expect(html).toContain('"teams_on":false');

    // named and coloured by LuckPerms, heaviest first; nobody is on a team or the roster
    const r = await roster(s, viewer);
    expect([r.teams, r.players, r.history]).toEqual([[], [], []]);
    expect(r.groups.map((g) => [g.id, g.name, g.color, g.activity])).toEqual([['admin', 'Admin', '#ff5555', true], ['default', 'default', expect.stringMatching(/^#[0-9a-f]{6}$/), true]]);
    expect(r.members).toEqual([['Ann', 'admin'], ['Bob', 'default']]);

    // a new group: they follow it, and what they did before stays with the old one
    await online(key, [{ uuid: A, name: 'Ann', group: 'admin' }, { uuid: B, name: 'Bob', group: 'admin' }], GROUPS);
    const r2 = await roster(s, viewer);
    expect(r2.members).toEqual([['Ann', 'admin'], ['Bob', 'admin']]);
    expect(r2.group_history).toEqual([expect.objectContaining({ ign: 'Bob', group: 'default' })]);

    // switched off by an admin: it stays off, and its groups are off the pages
    expect((await (await admin(s, { extensions: [] })).json()).extensions).toEqual([]);
    await online(key, [{ uuid: A, name: 'Ann', group: 'admin' }], GROUPS);
    expect((await (await admin(s)).json()).extensions).toEqual([]);
    const off = await roster(s, viewer);
    expect([off.groups, off.members, off.group_history]).toEqual([[], [], []]);
    // choosing LuckPerms on Admin → Groups switches it back on
    expect((await (await admin(s, { group_source: 'luckperms' })).json()).extensions).toEqual(['luckperms']);
    expect((await roster(s, viewer)).members).toEqual([['Ann', 'admin'], ['Bob', 'admin']]);
  });

  it('a player set by hand stays put until they’re left to LuckPerms again', async () => {
    const s = await makeServer('grp-hand');
    const key = await newKey(s);
    const viewer = await viewerCookie(s);
    await online(key, [{ uuid: A, name: 'Ann', group: 'admin' }, { uuid: B, name: 'Bob', group: 'default' }], GROUPS);
    const { groups } = await (await call(`/${s.slug}/api/admin?season=1`, { cookie: s.cookie })).json();
    const builders = { id: 'builders', name: 'Builders', short: 'Build', color: '#123456' };
    expect((await save(s, { groups: [...groups, builders], members: [{ ign: 'Bob', group: 'builders', hand: true }] })).status).toBe(200);
    await online(key, [{ uuid: A, name: 'Ann', group: 'default' }, { uuid: B, name: 'Bob', group: 'admin' }], GROUPS);
    const r = await roster(s, viewer);
    expect(r.members).toEqual([['Ann', 'default'], ['Bob', 'builders']]);
    expect(r.group_history.map((h) => [h.ign, h.group])).toEqual([['Ann', 'admin'], ['Bob', 'default']]);
    const st = await (await call(`/${s.slug}/api/admin?season=1`, { cookie: s.cookie })).json();
    expect(st.members).toEqual([['Ann', 'default', false], ['Bob', 'builders', true]]);
    expect(st.game_groups.sort()).toEqual([['Ann', 'default'], ['Bob', 'admin']]);
    // (a group with someone in it can't go; one nobody's in can)
    expect((await save(s, { groups })).status).toBe(400);
    expect((await save(s, { groups, members: [{ ign: 'Bob', hand: false }] })).status).toBe(200);
    const r2 = await roster(s, viewer);
    expect(r2.members).toEqual([['Ann', 'default'], ['Bob', 'admin']]);
    expect(r2.groups.map((g) => g.id)).toEqual(['admin', 'default']);

    // none at all, by hand, is remembered as that
    expect((await save(s, { members: [{ ign: 'Bob', group: '', hand: true }] })).status).toBe(200);
    await online(key, [{ uuid: B, name: 'Bob', group: 'default' }], GROUPS);
    expect((await roster(s, viewer)).members.filter(([, id]) => id)).toEqual([['Ann', 'default']]);

    // what isn't a group, a name or a list is refused, and so is anyone but its admins
    for (const body of [{ members: [{ ign: 'Bob', group: 'nope', hand: true }] }, { members: [{ ign: 'not a name!', group: 'admin' }] }, { members: 'x' },
      { members: [{ ign: 'Bob', group: 'admin' }, { ign: 'bob', group: 'default' }] }, { groups: [{ ...builders, id: 'Not An Id' }] }, { groups: [{ ...builders, color: 'red' }] }]) expect((await save(s, body)).status).toBe(400);
    for (const cookie of [viewer, undefined]) expect([401, 403]).toContain((await call(`/${s.slug}/api/admin?season=1`, { method: 'POST', cookie, body: { action: 'config.save', members: [{ ign: 'Bob', group: 'admin' }] } })).status);
    expect((await roster(s, viewer)).members.filter(([, id]) => id)).toEqual([['Ann', 'default']]);
  });

  it('a server without LuckPerms sets its own', async () => {
    const s = await makeServer('grp-own');
    const viewer = await viewerCookie(s);
    expect((await (await admin(s)).json()).group_source).toBe('hand');
    const vip = { id: 'vip', name: 'VIP', short: 'VIP', color: '#ffaa00' };
    expect((await save(s, { groups: [vip], members: [{ ign: 'Ann', group: 'vip', hand: true }] })).status).toBe(200);
    expect((await roster(s, viewer)).members).toEqual([['Ann', 'vip']]);
    expect((await save(s, { members: [{ ign: 'Ann', group: '', hand: true }] })).status).toBe(200);
    expect((await roster(s, viewer)).members).toEqual([]);
  });

  it('MMOCore classes can be the groups, and setting them by hand keeps everyone where they are', async () => {
    const s = await makeServer('grp-c');
    const key = await newKey(s);
    const viewer = await viewerCookie(s);
    await online(key, [{ uuid: A, name: 'Ann', group: 'admin' }], GROUPS);
    await upload(key, null, { path: '/api/ingest/gear', body: { players: [rpg('Ann', A, { class: { id: 'mage', name: 'Mage', color: '#55ffff' } }), rpg('Bob', B, {})] } });
    expect((await (await admin(s)).json()).team_sources).toEqual({ groups: true, guilds: false, classes: true });
    expect((await admin(s, { group_source: 'nonsense' })).status).toBe(400);
    expect((await (await admin(s, { group_source: 'classes' })).json()).group_source).toBe('classes');
    const r = await roster(s, viewer);
    expect(r.groups.map((g) => [g.id, g.name, g.color])).toEqual([['mage', 'Mage', '#55ffff']]);
    expect([r.members, r.group_history]).toEqual([[['Ann', 'mage']], []]);
    await upload(key, null, { path: '/api/ingest/gear', body: { players: [rpg('Ann', A, { class: { id: 'warrior', name: 'Warrior' } })] } });
    expect((await roster(s, viewer)).members).toEqual([['Ann', 'warrior']]);
    expect((await (await admin(s, { group_source: 'hand' })).json()).group_source).toBe('hand');
    expect((await roster(s, viewer)).members).toEqual([['Ann', 'warrior']]);
  });

  it('are used for names and activity until an admin says otherwise', async () => {
    const s = await makeServer('grp-use');
    const viewer = await viewerCookie(s);
    expect((await (await admin(s)).json()).group_use).toEqual({ names: true, activity: true });
    expect((await (await admin(s, { group_use: { names: true, activity: false } })).json()).group_use).toEqual({ names: true, activity: false });
    expect(await page(s, viewer)).toContain('"group_use":{"names":true,"activity":false}');
    expect((await (await admin(s, { group_use: {} })).json()).group_use).toEqual({ names: false, activity: false });
    expect((await admin(s, { group_use: 'names' })).status).toBe(400);
    expect((await call(`/${s.slug}/api/admin/server`, { method: 'POST', cookie: viewer, body: { group_use: { names: true } } })).status).toBe(403);
  });
});

describe('teams, an extension', () => {
  it('aren’t anywhere on the pages until it’s switched on, and come back with it', async () => {
    const s = await makeServer('team-ext');
    const viewer = await viewerCookie(s);
    const red = { id: 'red', name: 'Red', short: 'Red', color: '#d93a33' };
    await admin(s, { extensions: ['teams'] });
    expect((await save(s, { teams: [red], roster: [{ ign: 'Ann', team: 'red', name: 'Anna' }] })).status).toBe(200);
    expect(await page(s, viewer)).toContain('"teams_on":true');
    expect((await roster(s, viewer)).players).toEqual([expect.objectContaining({ ign: 'Ann', team: 'red' })]);
    await admin(s, { extensions: [] });
    const off = await roster(s, viewer);
    expect([off.teams, off.players]).toEqual([[], [expect.objectContaining({ ign: 'Ann', name: 'Anna', team: '' })]]); // (real names aren't about teams)
    await admin(s, { extensions: ['teams'] });
    expect((await roster(s, viewer)).players[0].team).toBe('red');
  });

  it('can be LuckPerms groups or MMOCore guilds, for a server whose sides those are', async () => {
    const s = await makeServer('grp-b');
    const key = await newKey(s);
    const viewer = await viewerCookie(s);
    await admin(s, { extensions: ['teams'] });
    expect((await admin(s, { team_source: 'nonsense' })).status).toBe(400);
    expect((await (await admin(s, { team_source: 'guilds' })).json()).team_source).toBe('guilds');
    await upload(key, null, { path: '/api/ingest/gear', body: { players: [rpg('Ann', A, { guild: { name: 'Dragon Riders', tag: 'DR' } }), rpg('Bob', B, {})] } });
    const r = await roster(s, viewer);
    expect(r.teams.map((t) => [t.id, t.name])).toEqual([['dragon-riders', 'Dragon Riders']]);
    expect(r.players.map((p) => [p.ign, p.team])).toEqual([['Ann', 'dragon-riders']]);
    // groups arriving later are groups, beside the teams
    await online(key, [{ uuid: A, name: 'Ann', group: 'vip' }], [{ id: 'vip' }]);
    const st = await (await admin(s)).json();
    expect([st.extensions, st.team_source]).toEqual([['teams', 'luckperms'], 'guilds']);
    const both = await roster(s, viewer);
    expect([both.players[0].team, both.members]).toEqual(['dragon-riders', [['Ann', 'vip']]]);
    await admin(s, { team_source: 'groups' });
    expect((await roster(s, viewer)).players[0].team).toBe('vip');
  });
});

// A server from before groups and teams were apart (src/core/schema.js v44): its groups were kept as its teams
describe('a server from before', () => {
  const before = async (slug, settings, rows) => {
    const s = await makeServer(slug);
    await runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), (o, st) => {
      const sql = st.storage.sql;
      for (const t of ['group_defs', 'group_members', 'group_history', 'teams', 'roster', 'team_history']) sql.exec(`DELETE FROM ${t}`);
      for (const [k, v] of Object.entries(settings)) o.put(k, v);
      for (const [t, list] of Object.entries(rows)) for (const r of list) sql.exec(`INSERT INTO ${t} (${Object.keys(r).join()}) VALUES (${Object.keys(r).map(() => '?').join()})`, ...Object.values(r));
      sql.exec("UPDATE _meta SET value = '43' WHERE key = 'schema_version'");
      migrate(st.storage);
      o.load();
    });
    return { s, st: await (await admin(s)).json(), r: await roster(s, await viewerCookie(s)) };
  };
  const team = (season, id, sort = 0) => ({ season, id, name: id, short: id, color: '#aa0000', sort });
  const lp = { player_groups: [{ name: 'Ann', grp: 'admin', ts: 1 }, { name: 'Bob', grp: 'default', ts: 1 }] };

  it('whose teams were LuckPerms groups has them as groups, with no teams', async () => {
    const { s, st, r } = await before('was-lp', { TEAM_SOURCE: 'groups', TEAM_USE: 'names', EXTENSIONS: 'luckperms', EXTENSIONS_AUTO: 'luckperms' }, {
      ...lp, teams: [team(1, 'admin'), team(1, 'default', 1)],
      roster: [{ season: 1, ign: 'Ann', name: 'Anna', team: 'admin' }, { season: 1, ign: 'Bob', name: '', team: 'default' }],
      team_history: [{ season: 1, ign: 'Ann', until: 500, team: 'default' }],
    });
    expect([st.extensions, st.group_source, st.team_source, st.group_use]).toEqual([['luckperms'], 'luckperms', '', { names: true, activity: false }]);
    expect([r.teams, r.history]).toEqual([[], []]);
    expect(r.groups.map((g) => g.id)).toEqual(['admin', 'default']);
    expect(r.members).toEqual([['Ann', 'admin'], ['Bob', 'default']]);
    expect(r.group_history).toEqual([{ ign: 'Ann', until: 500, group: 'default' }]);
    expect(r.players.map((p) => [p.ign, p.name])).toEqual([['Ann', 'Anna']]); // (her real name stays; Bob was there only for his group)
    expect(s.slug).toBe('was-lp');
  });

  it('with teams of its own keeps them, with the Teams extension on', async () => {
    const { st, r } = await before('was-teams', { EXTENSIONS: 'eggsmp' }, { teams: [team(1, 'red')], roster: [{ season: 1, ign: 'Ann', name: 'Ann', team: 'red' }] });
    expect(st.extensions).toEqual(['eggsmp', 'teams']);
    expect([r.teams.map((t) => t.id), r.players.map((p) => p.team), r.groups]).toEqual([['red'], ['red'], []]);
  });

  it('with real teams in an earlier season keeps those, and its groups now are groups', async () => {
    const { s, st, r } = await before('was-both', { TEAM_SOURCE: 'groups', CURRENT_SEASON: '2', SEASON2_START: '2026-01-01T00:00:00Z', EXTENSIONS: 'luckperms' }, {
      ...lp, teams: [team(1, 'red'), team(2, 'admin')],
      roster: [{ season: 1, ign: 'Ann', name: 'Ann', team: 'red' }, { season: 2, ign: 'Ann', name: '', team: 'admin' }],
    });
    expect(st.extensions).toEqual(['teams', 'luckperms']);
    expect(r.teams.map((t) => t.id)).toEqual(['red']);
    const now = await (await call(`/${s.slug}/api/roster?season=2`, { cookie: s.cookie })).json();
    expect([now.teams, now.members]).toEqual([[], [['Ann', 'admin']]]);
  });

  it('that went back to the roster from its groups doesn’t get them on its pages', async () => {
    const { st } = await before('was-off', { TEAM_SOURCE: '', EXTENSIONS: 'luckperms', EXTENSIONS_AUTO: 'luckperms' }, lp);
    expect([st.extensions, st.group_use]).toEqual([['luckperms'], { names: false, activity: false }]);
  });

  it('that said its LuckPerms groups are teams keeps them as teams', async () => {
    const { st, r } = await before('was-factions', { TEAM_SOURCE: 'groups', TEAM_WORD: 'teams', EXTENSIONS: 'luckperms' }, { ...lp, teams: [team(1, 'admin')], roster: [{ season: 1, ign: 'Ann', name: '', team: 'admin' }] });
    expect([st.extensions, st.team_source]).toEqual([['teams', 'luckperms'], 'groups']);
    expect(r.players.map((p) => p.team)).toEqual(['admin']);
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
    const { members: rows } = await roster(s, await viewerCookie(s));
    expect(rows).toHaveLength(150);
    expect(rows.every(([, group]) => group === 'default')).toBe(true);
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
    await admin(s, { extensions: ['teams'], team_source: 'groups' });
    const names = ['1st-rank', ...Array.from({ length: 29 }, (_, i) => `a-rather-long-group-${i}`)];
    const players = names.map((group, i) => ({ uuid: `00000000-0000-4000-8000-0000000002${String(i).padStart(2, '0')}`, name: `Saver${i}`, group }));
    expect((await online(key, players, names.map((id) => ({ id })))).status).toBe(200);
    const before = await roster(s, viewer);
    expect(before.teams).toHaveLength(30);
    expect(before.groups).toHaveLength(30);
    const rows = before.players.map(({ ign, team }) => ({ ign, team }));
    expect((await save(s, { teams: before.teams, roster: rows, groups: before.groups })).status).toBe(200);
    const after = await roster(s, viewer);
    expect(after.teams.map((t) => t.id)).toEqual(before.teams.map((t) => t.id));
    expect(after.groups.map((g) => g.id)).toEqual(before.groups.map((g) => g.id));
    // more than there were is still too many, and a team's id still has rules
    expect((await save(s, { teams: [...before.teams, { ...before.teams[0], id: 'one-more' }] })).status).toBe(400);
    expect((await save(s, { groups: [...before.groups, { ...before.groups[0], id: 'one-more' }] })).status).toBe(400);
    expect((await save(s, { roster: [{ ...rows[0], team: 'Not An Id' }] })).status).toBe(400);
    // someone who's left their guild or group is on the roster with no team
    expect((await save(s, { roster: [{ ...rows[0], team: '' }, ...rows.slice(1)] })).status).toBe(200);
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
