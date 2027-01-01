// Usage limits (src/usage/): what's counted, what happens at a limit, who's told, and Admin → Usage.
import { env, runInDurableObject, SELF } from 'cloudflare:test';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { levelOf, limitsOf, METRIC_IDS, METRICS, tierOf, weekOf, weekStart } from '../../src/usage/limits.js';
import { planOf } from '../../src/moderation/plan.js';
import { accountCookie, call, chatEvent, chatTexts, makeServer, newKey, ORIGIN, upload, viewerCookie } from '../helpers.js';

const OPERATOR = 'operator@example.org';
const now = () => Math.floor(Date.now() / 1000);
const tenant = (s, fn) => runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), fn);
const setPlan = (s, limits, tier = 'basic') => tenant(s, (t) => t.applyPlan({ tier, limits }));
const usage = (s, cookie, body) => call(`/${s.slug}/api/admin/usage`, { cookie, ...(body && { method: 'POST', body }) });
const metric = async (s, id) => (await (await usage(s, s.cookie)).json()).metrics.find((m) => m.id === id);
// what emails a check sends: [{ to, text }]
const checked = (s) => tenant(s, async (t) => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    await t.meter.check();
    return log.mock.calls.map(([m]) => /^email to (\S+): ([\s\S]*)$/.exec(m)).filter(Boolean).map(([, to, text]) => ({ to, text }));
  } finally { log.mockRestore(); }
});

describe('the limits themselves', () => {
  it('give partners more of everything, and a week runs from Monday 00:00 UTC', () => {
    for (const id of METRIC_IDS.filter((k) => k !== 'players')) expect(METRICS[id].partner).toBeGreaterThan(METRICS[id].basic);
    expect(limitsOf('partner', null).cache).toBe(2000);
    expect(limitsOf('basic', '{"chat":5,"views":-1,"nope":3}')).toMatchObject({ chat: 5, views: METRICS.views.basic });
    // hours played are only counted: no limit, and none of a server's own
    expect([limitsOf('basic', '{"players":5}').players, limitsOf('partner', null).players, levelOf(1e9, null)]).toEqual([null, null, '']);
    expect(limitsOf('basic', 'not json')).toEqual(limitsOf('basic', {}));
    for (const [at, week] of [['2026-12-21T00:00:00Z', '2026-12-21'], ['2026-12-20T23:59:59Z', '2026-12-14'], ['2026-12-27T23:59:59Z', '2026-12-21'], ['2027-01-01T12:00:00Z', '2026-12-28']]) expect(weekOf(Date.parse(at) / 1000)).toBe(week);
    expect(weekStart('2026-12-21')).toBe(Date.parse('2026-12-21T00:00:00Z') / 1000);
  });

  // Were one of them taken for Basic for a moment, the rewinds past a Basic server's few would be deleted.
  it('take the first two partners for partners even before their tier has been looked up', () => {
    for (const id of ['83bcd760c3c433c9', '781d18e6a1dc8825']) {
      expect(tierOf({}, id)).toBe('partner');
      expect(tierOf({ PARTNER: '0' }, id)).toBe('basic');
      expect(planOf({ TENANT: { id } })).toMatchObject({ partner: true, max: 120, record_max: 15 });
    }
    expect(tierOf({}, '0000000000000000')).toBe('basic');
    for (const e of [{}, { TENANT: null }, { TENANT: { id: '0000000000000000', slug: 'plex-smp' } }]) expect(planOf(e).partner).toBe(false);
  });
});

describe('what a server uses', () => {
  let s, key;
  beforeAll(async () => { s = await makeServer('meter'); key = await newKey(s); });

  it('counts chat lines once each, and at the limit keeps what isn’t talk', async () => {
    const twice = chatEvent('hello');
    await upload(key, [twice, chatEvent('again')]);
    await upload(key, [twice]);
    expect((await metric(s, 'chat')).used).toBe(2);
    await setPlan(s, { chat: 2 });
    expect(await metric(s, 'chat')).toMatchObject({ used: 2, limit: 2, level: 'over' });
    expect((await upload(key, [chatEvent('too much'), chatEvent('joined the game', { kind: 'join' })])).status).toBe(200);
    expect((await chatTexts(s, s.cookie)).texts).not.toContain('too much');
    expect((await metric(s, 'chat')).used).toBe(3); // the join is there
    await setPlan(s, {});
    await upload(key, [chatEvent('talking again')]);
    expect((await chatTexts(s, s.cookie)).texts).toContain('talking again');
  });

  it('counts pages opened, not what they ask for, and slows only visitors’ pages at the limit', async () => {
    const viewer = await viewerCookie(s), before = (await metric(s, 'views')).used;
    const open = async (cookie) => (await call(`/${s.slug}`, { cookie })).text();
    expect(await open(viewer)).not.toContain('"slow":true');
    await call(`/${s.slug}/api/status`, { cookie: viewer });
    await call(`/${s.slug}`); // someone who may not see it is sent to join
    expect((await metric(s, 'views')).used).toBe(before + 1);
    await setPlan(s, { views: before + 1 });
    expect(await open(viewer)).toContain('"slow":true');
    expect(await open(s.cookie)).not.toContain('"slow":true');
    await setPlan(s, {});
  });

  it('works hours played out of what its checks recorded, this week’s only', async () => {
    const from = weekStart(weekOf(now()));
    await tenant(s, (t, st) => {
      for (const [at, n] of [[from, 90], [from - 3600, 6000]]) st.storage.sql.exec('INSERT OR REPLACE INTO hourly (hour_ts, samples, up_samples, online_sum, peak) VALUES (?, 60, 60, ?, 2)', at, n);
    });
    expect((await metric(s, 'players')).used).toBe(1.5);
    const { history } = await (await usage(s, s.cookie)).json();
    expect(history).toMatchObject([{ week: weekOf(from - 1), used: { players: 100 } }]);
  });

  it('refuses new rewinds at the limit, not one that has begun', async () => {
    const start = async (id) => (await (await SELF.fetch(`${ORIGIN}/api/ingest/moderation`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ events: [{ t: 'start', id, at: Date.now(), kind: 'anticheat', player: { uuid: '00000000-0000-4000-8000-0000000000aa', name: 'Steve' }, source: 'grim', source_name: 'Grim', check: 'Reach', dimension: 'minecraft:overworld', origin: [0, 64, 0], ctx: {} }] }) })).json()).refused;
    expect(await start('00000000000000a1')).toEqual([]);
    expect((await metric(s, 'rewinds')).used).toBe(1);
    await setPlan(s, { rewinds: 1 });
    expect(await start('00000000000000a2')).toEqual(['00000000000000a2']);
    expect(await start('00000000000000a1')).toEqual([]);
    await setPlan(s, {});
  });

  it('shares the world cache between a network’s worlds, and pauses Liveview when its hours are up', async () => {
    await setPlan(s, { cache: 100, liveview: 2 });
    await tenant(s, (t) => { t.meter.noteCache('', 30e6); t.meter.noteCache('lobby', 50e6); });
    expect((await metric(s, 'cache')).used).toBe(0); // (asked again as the page opened: its relays have nothing)
    await tenant(s, (t) => { t.meter.noteCache('', 30e6); t.meter.noteCache('lobby', 50e6); });
    const settings = (b) => tenant(s, (t) => t.visitorSettings(b));
    expect(await settings('')).toMatchObject({ room: 50e6, spent: false });
    expect(await settings('lobby')).toMatchObject({ room: 70e6 });
    expect(await tenant(s, (t) => t.noteLiveview(3600))).toBe(false);
    expect(await tenant(s, (t) => t.noteLiveview(3600))).toBe(true);
    expect(await settings('')).toMatchObject({ spent: true });
    // an admin who opens it is told, in the code its page knows (public/js/dashboard/liveview.js)
    const res = await env.LIVEVIEW.get(env.LIVEVIEW.idFromName(s.id)).fetch('https://relay/watch', { headers: { Upgrade: 'websocket', 'X-Viewer': JSON.stringify({ email: s.owner }) } });
    expect(res.status).toBe(101);
    const code = new Promise((r) => { res.webSocket.addEventListener('close', (e) => r(e.code)); });
    res.webSocket.accept();
    expect(await code).toBe(4430);
    await setPlan(s, {});
  });
});

describe('a chat log that’s nearly full', () => {
  let s, key, t0 = Date.now() - 3600_000;
  const say = (text, extra) => chatEvent(text, { ts: (t0 += 1000), ...extra });
  const begin = () => tenant(s, (t) => { t.put('CHAT_ROLL_FROM', '1'); t.load(); });
  const texts = async () => (await chatTexts(s, s.cookie)).texts;
  beforeAll(async () => {
    s = await makeServer('rolling'); key = await newKey(s);
    await upload(key, [say('joined the game', { kind: 'join' }), ...Array.from({ length: 20 }, (_, i) => say(`m${i}`, { kind: ['chat', 'say', 'emote'][i % 3] }))]);
  });

  it('deletes nothing before its wait is over, or before its tier is known', async () => {
    await setPlan(s, { log: 20 });
    expect(await metric(s, 'log')).toMatchObject({ used: 20, limit: 20, level: 'over', stored: true, roll: true });
    await upload(key, [say('m20')]);
    expect(await texts()).toEqual(expect.arrayContaining(['m0', 'm20'])); // over it, and still kept
    expect((await (await usage(s, s.cookie)).json()).roll.from).toBeGreaterThan(now() + 6 * 86400);
    await begin();
    await tenant(s, (t) => { t.put('PARTNER', null); t.load(); expect(t.meter.rollLog()).toBe(0); t.put('PARTNER', '0'); t.load(); });
  });

  it('then lets the oldest of what players said go, and never a join', async () => {
    await upload(key, [say('m21'), say('died', { kind: 'death' })]);
    const left = await texts();
    expect(left.filter((x) => /^m\d/.test(x))).toEqual(Array.from({ length: 19 }, (_, i) => `m${i + 3}`));
    expect(left).toEqual(expect.arrayContaining(['joined the game', 'died']));
    expect((await metric(s, 'log')).used).toBe(19);
    expect(await tenant(s, (t) => t.meter.logSize(true))).toBe(19); // the kept count is the real one
    // it stays at 95% for good, which is nothing to warn of
    expect((await (await call(`/${s.slug}/api/me`, { cookie: s.cookie })).json()).usage).toBeNull();
  });

  it('keeps everything, and nothing new, where its admins switched it off', async () => {
    expect((await usage(s, s.cookie, { roll: 'no' })).status).toBe(400);
    expect((await (await usage(s, s.cookie, { roll: false })).json()).roll.on).toBe(false);
    await upload(key, [say('m22'), say('m23')]); // 19 of 20: the upload that crosses it is kept whole
    await upload(key, [say('m24'), say('left the game', { kind: 'leave' })]);
    const left = await texts();
    expect(left).toEqual(expect.arrayContaining(['m3', 'm23', 'left the game']));
    expect(left).not.toContain('m24');
    expect((await (await usage(s, s.cookie, { roll: true })).json()).roll).toEqual({ on: true, from: null });
  });

  it('waits a week again when the limit is lowered, and never empties the log for a limit of 0', async () => {
    await setPlan(s, { log: 10 });
    await tenant(s, (t) => { expect(t.meter.rolling()).toBe(false); });
    await setPlan(s, { log: 0 });
    await begin();
    await tenant(s, (t) => { expect(t.meter.rollLog()).toBe(0); });
    await env.DIRECTORY.prepare("INSERT INTO server_limits (server_id, limits) VALUES (?, '{\"log\":10}')").bind(s.id).run(); // (a check goes by the directory)
    await setPlan(s, { log: 10 });
    await begin();
    await tenant(s, (t) => t.meter.check());
    expect((await metric(s, 'log')).used).toBe(9);
  });
});

describe('telling its owner', () => {
  let s, key;
  const admin = 'usage-admin@example.org';
  beforeAll(async () => {
    s = await makeServer('alerts');
    key = await newKey(s);
    await accountCookie(admin);
    expect((await call(`/${s.slug}/api/admin/roles`, { method: 'POST', cookie: s.cookie, body: { email: admin, role: 'admin' } })).status).toBe(200);
    await upload(key, Array.from({ length: 9 }, (_, i) => chatEvent(`line ${i}`)));
  });

  it('emails the owner at 90% and at the limit, once each, with a link to the usage page', async () => {
    const limit = (chat) => env.DIRECTORY.prepare("INSERT INTO server_limits (server_id, limits) VALUES (?1, ?2) ON CONFLICT (server_id) DO UPDATE SET limits = excluded.limits").bind(s.id, JSON.stringify({ chat })).run();
    expect(await checked(s)).toEqual([]);
    await limit(10);
    const near = await checked(s);
    expect(near.map((m) => m.to)).toEqual([s.owner]);
    expect(near[0].text).toContain('Chat log lines is at 90% of its limit');
    expect(near[0].text).toContain(`/${s.slug}#/admin/usage`);
    expect(near[0].text).toContain('emptyconsolegamedev');
    expect(await checked(s)).toEqual([]);
    await limit(9);
    const over = await checked(s);
    expect(over).toHaveLength(1);
    expect(over[0].text).toContain('has reached its limit');
    expect(await checked(s)).toEqual([]);
    // what it used is in the directory, for the site's operators
    expect(JSON.parse(await env.DIRECTORY.prepare('SELECT data FROM server_usage WHERE server_id = ? AND week = ?').bind(s.id, weekOf(now())).first('data'))).toMatchObject({ chat: 9 });
  });

  it('goes by what its admins chose: which alerts, and who gets them', async () => {
    const again = () => tenant(s, (_t, st) => { st.storage.sql.exec('DELETE FROM usage_alerts'); });
    expect((await (await usage(s, s.cookie, { to: 'admins' })).json()).alerts).toEqual({ near: true, over: true, to: 'admins' });
    await again();
    expect((await checked(s)).map((m) => m.to).sort()).toEqual([admin, s.owner].sort());
    expect((await (await usage(s, s.cookie, { over: false })).json()).alerts).toEqual({ near: true, over: false, to: 'admins' });
    await again();
    expect(await checked(s)).toEqual([]);
    for (const bad of [{ to: 'everyone' }, { near: 1 }, []]) expect((await usage(s, s.cookie, bad)).status).toBe(400);
  });

  it('shows usage and its warnings to admins only', async () => {
    const stranger = await accountCookie('usage-stranger@example.org'), viewer = await viewerCookie(s), member = await accountCookie('usage-member@example.org');
    await call(`/${s.slug}/api/admin/roles`, { method: 'POST', cookie: s.cookie, body: { email: 'usage-member@example.org', role: 'member' } });
    for (const cookie of [undefined, stranger, viewer, member]) {
      for (const body of [undefined, { near: false }]) expect([401, 403]).toContain((await usage(s, cookie, body)).status);
    }
    const me = async (cookie) => (await (await call(`/${s.slug}/api/me`, { cookie })).json()).usage;
    expect(await me(s.cookie)).toMatchObject({ tier: 'basic', list: [{ id: 'chat', level: 'over' }] });
    expect(await me(member)).toBeNull();
    expect((await call(`/${s.slug}/api/admin/usage`, { method: 'POST', cookie: s.cookie, body: { near: false }, headers: { Origin: 'https://evil.example' } })).status).toBe(403);
    const d = await (await usage(s, await accountCookie(admin))).json();
    expect(d).toMatchObject({ tier: 'basic', can: true, tiers: { partner: { cache: 2000 } } });
    expect(d.metrics.map((m) => m.id)).toEqual(METRIC_IDS);
  });
});

it('a partner by its own old setting becomes one in the directory', async () => {
  const s = await makeServer('old-partner');
  await tenant(s, (t) => { t.put('PARTNER', '1'); t.load(); return t.meter.check(); });
  expect(await env.DIRECTORY.prepare('SELECT tier FROM server_limits WHERE server_id = ?').bind(s.id).first('tier')).toBe('partner');
  await env.DIRECTORY.prepare("UPDATE server_limits SET tier = 'basic' WHERE server_id = ?").bind(s.id).run();
  await tenant(s, (t) => t.meter.check());
  expect((await (await usage(s, s.cookie)).json()).tier).toBe('basic');
});
