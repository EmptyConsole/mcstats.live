// /internal/performance (src/site/performance.js): who sees it, how a month's use is added up and projected, and what counts as slow.
import { env } from 'cloudflare:test';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { changePerformance, costOf, forgetPerformance, frameOf, group, health, meter, METER_IDS, monthOf, monthStarts, pageViewWeeks, performance, spells, storedByDay } from '../../src/site/performance.js';
import { accountCookie, call, makeServer } from '../helpers.js';

const DAY = 86400, at = (s) => Date.parse(s) / 1000;
const PATH = '/api/internal/performance';
let op;
beforeAll(async () => { op = await accountCookie('operator@example.org'); });

describe('who sees it', () => {
  it('nobody signed out, and no account that wasn’t given the page', async () => {
    const s = await makeServer('pf-owner');
    const helper = await accountCookie('pf-helper@example.org');
    const give = (pages) => call('/api/internal/roles', { method: 'POST', cookie: op, body: { email: 'pf-helper@example.org', pages } });
    await give(['github']);
    for (const cookie of ['', s.cookie, helper]) for (const p of ['/internal/performance', '/js/site/performance.js', PATH]) expect((await call(p, { cookie })).status, p).toBe(403);
    await give(['performance']);
    expect((await call('/js/site/performance.js', { cookie: helper })).status).toBe(200);
    const page = await call('/internal/performance', { cookie: helper });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('/js/site/performance.js');
    expect((await call('/internal/servers', { cookie: helper })).status).toBe(403);
    expect((await call('/js/site/internal.js', { cookie: helper })).status).toBe(403);
  });

  it('says what to do when there’s no token, and doesn’t take just any change', async () => {
    const res = await call(PATH, { cookie: op });
    expect(res.status).toBe(503);
    expect((await res.json()).error).toContain('CF_STATS_TOKEN');
    expect((await call(PATH, { method: 'POST', cookie: op, body: {} })).status).toBe(400);
  });
});

describe('page views, week against week', () => {
  const now = at('2026-12-30T15:00:00Z'); // a Wednesday
  const token = { ...env, CF_STATS_TOKEN: 'cf-test' };
  // from last week's Monday on: 100 a day last week, 150 this week
  const rows = (n) => Array.from({ length: n }, (_, i) => ({ dimensions: { date: new Date((at('2026-12-21T00:00:00Z') + i * DAY) * 1000).toISOString().slice(0, 10) }, sum: { pageViews: i < 7 ? 100 : 150 } }));
  const answer = (body) => vi.stubGlobal('fetch', vi.fn(async () => Response.json(body)));
  const zones = (n) => ({ data: { viewer: { zones: [{ httpRequests1dGroups: rows(n) }] } } });
  beforeEach(() => forgetPerformance());
  afterEach(() => { vi.unstubAllGlobals(); forgetPerformance(); });

  it('gives each day of last week and this one, Monday first, and asks once', async () => {
    answer(zones(10));
    const want = { week: '2026-12-28', days: [100, 100, 100, 100, 100, 100, 100, 150, 150, 150], at: now };
    expect(await pageViewWeeks(token, now)).toEqual(want);
    expect(await pageViewWeeks(token, now)).toEqual(want);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('does without today until Cloudflare has it, and a Sunday is still the week before', async () => {
    answer(zones(9));
    expect((await pageViewWeeks(token, now)).days).toHaveLength(9);
    forgetPerformance();
    answer(zones(14));
    const sunday = await pageViewWeeks(token, at('2027-01-03T23:00:00Z'));
    expect([sunday.week, sunday.days.length]).toEqual(['2026-12-28', 14]);
  });
  it('is nothing without a token, every day that’s over or an answer', async () => {
    answer(zones(8));
    expect(await pageViewWeeks({ ...env, CF_STATS_TOKEN: '' }, now)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    expect(await pageViewWeeks(token, now)).toBeNull();
    answer({ errors: [{ message: 'not authorized' }] });
    expect(await pageViewWeeks(token, now)).toBeNull();
  });
});

describe('the billing month', () => {
  const plan = (from, to) => [{ rate_plan: { id: 'teams_free' } }, { rate_plan: { id: 'workers_paid' }, current_period_start: from, current_period_end: to, price: 5 }];
  it('is the subscription’s, moved on when it still says the last one', () => {
    expect(monthOf(plan('2026-12-27T00:00:00Z', '2027-01-27T00:00:00Z'), at('2026-12-28T04:00:00Z'))).toMatchObject({ from: at('2026-12-27T00:00:00Z'), to: at('2027-01-27T00:00:00Z'), billed: true });
    expect(monthOf(plan('2026-12-27T00:00:00Z', '2027-01-27T00:00:00Z'), at('2027-01-27T00:00:00Z'))).toMatchObject({ from: at('2027-01-27T00:00:00Z'), to: at('2027-02-27T00:00:00Z') });
    expect(monthOf(plan('2026-12-31T00:00:00Z', '2027-01-31T00:00:00Z'), at('2027-02-01T00:00:00Z')).to).toBe(at('2027-02-28T00:00:00Z'));
  });
  it('is the calendar’s when it can’t be read', () => {
    for (const none of [null, [], [{ rate_plan: { id: 'workers_paid' } }]]) expect(monthOf(none, at('2026-12-28T04:00:00Z'))).toMatchObject({ from: at('2026-12-01T00:00:00Z'), to: at('2027-01-01T00:00:00Z'), billed: false, price: 5 });
  });
});

describe('the months in the last 31 days', () => {
  const from = at('2027-02-27T00:00:00Z');
  it('go back to the one the first hour is in', () => {
    expect(monthStarts({ from }, at('2027-03-01T00:00:00Z'))).toEqual([from]);
    expect(monthStarts({ from }, from)).toEqual([from]);
    expect(monthStarts({ from }, at('2027-02-10T00:00:00Z'))).toEqual([at('2027-01-27T00:00:00Z'), from]);
    expect(monthStarts({ from: at('2027-03-01T00:00:00Z') }, at('2027-01-30T00:00:00Z'))).toEqual(['01-01', '02-01', '03-01'].map((d) => at(`2027-${d}T00:00:00Z`)));
  });
});

describe('an allowance', () => {
  const month = { from: at('2026-12-01T00:00:00Z'), to: at('2026-12-31T00:00:00Z') }; // 30 days
  const now = at('2026-12-11T12:00:00Z'); // ten and a half days in
  const days = (n, today, before = 0) => [...Array(21).fill(before), ...Array(10).fill(n), today];

  it('adds up this month only, and goes on at the last seven days’ pace', () => {
    const m = meter('requests', days(100_000, 50_000, 9e6), month, now);
    expect(m).toMatchObject({ used: 1_050_000, pace: 100_000, state: 'ok', runs_out: null, cost: 0 });
    expect(m.projected).toBeCloseTo(1_050_000 + 100_000 * 19.5);
    expect(m.latest).toBeCloseTo(100_000);
  });
  it('says when it runs out, and what going over costs', () => {
    const m = meter('requests', days(500_000, 250_000), month, now); // 5.25M used, 15M by the end
    expect(m.state).toBe('will');
    expect(m.runs_out).toBe(now + 9.5 * DAY);
    expect(m.cost).toBeCloseTo(1.5);
    expect(meter('requests', days(1.2e6, 0), month, now).state).toBe('over');
  });
  it('is close from 80%, or when the last day alone would go over', () => {
    expect(meter('requests', days(280_000, 140_000), month, now).state).toBe('tight');
    expect(meter('requests', [...days(100_000, 0).slice(0, -1), 600_000], month, now).state).toBe('tight');
  });
  it('bills what’s kept by its average over the month', () => {
    const m = meter('do_storage', days(3, 3), month, now);
    expect(m.used).toBeCloseTo((3 * 10.5) / 30);
    expect(m.projected).toBeCloseTo(3);
    expect(meter('do_storage', days(6, 6), month, now)).toMatchObject({ state: 'will' });
  });
  it('costs what Cloudflare’s own invoice said: 1.96M object requests in a month were $0.15', () => {
    expect(costOf('do_requests', 1_960_000)).toBeCloseTo(0.15);
    expect(costOf('do_requests', 1_000_000)).toBe(0);
    expect(costOf('do_reads', 59.2e9)).toBeCloseTo(34.2);
  });
  it('a day with no word of what’s kept is what it was before', () => {
    const row = (id, date, b) => ({ dimensions: { id, date }, max: { b } });
    expect(storedByDay([row('a', '1', 1e9), row('b', '1', 2e9), row('a', '3', 4e9)], 'id', 'b', ['0', '1', '2', '3'])).toEqual([0, 3, 3, 6]);
  });
});

describe('the timeframe a rate goes by', () => {
  const HOUR = 3600, month = { from: at('2026-12-01T00:00:00Z'), to: at('2026-12-31T00:00:00Z') };
  const now = at('2026-12-11T12:00:00Z'), end = now, from = at('2026-11-10T00:00:00Z');
  const n = (end - from) / HOUR + 1;
  // 10 an hour, but 100 an hour on December 9th; what's kept grows by 0.01 an hour
  const hours = { from, end, series: { requests: Array.from({ length: n }, (_, i) => { const t = from + i * HOUR; return t >= at('2026-12-09T00:00:00Z') && t < at('2026-12-10T00:00:00Z') ? 100 : 10; }), do_storage: Array.from({ length: n }, (_, i) => i / 100) } };

  it('is the last seven full days until one is picked', () => {
    expect(frameOf('requests', undefined, hours, now)).toEqual({ from: at('2026-12-04T00:00:00Z'), to: at('2026-12-11T00:00:00Z'), live: false, set: false, rate: null });
  });
  it('gives what was used a day in it, up to now when it has no end', () => {
    expect(frameOf('requests', { from: at('2026-12-09T00:00:00Z'), to: at('2026-12-10T00:00:00Z') }, hours, now)).toMatchObject({ set: true, live: false, rate: 2400 });
    expect(frameOf('requests', { from: at('2026-12-10T00:00:00Z') }, hours, now)).toEqual({ from: at('2026-12-10T00:00:00Z'), to: end, live: true, set: true, rate: 240 });
    expect(frameOf('do_storage', { from: at('2026-12-10T00:00:00Z') }, hours, now).rate).toBeCloseTo(0.24);
  });
  it('counts for what’s left of it, and not at all once that’s next to nothing', () => {
    expect(frameOf('requests', { from: from - 5 * DAY, to: from + DAY }, hours, now)).toMatchObject({ from, to: from + DAY, set: true });
    expect(frameOf('requests', { from: from - 5 * DAY, to: from + 2 * HOUR }, hours, now)).toMatchObject({ set: false, rate: null });
  });
  it('is what the projection goes by, and the last day alone no longer counts', () => {
    const days = [...Array(21).fill(0), ...Array(10).fill(100_000), 600_000];
    const m = meter('requests', days, month, now, 50_000);
    expect(m).toMatchObject({ pace: 50_000, state: 'ok' });
    expect(m.projected).toBeCloseTo(1.6e6 + 50_000 * 19.5);
    expect(m.fast).toBe(m.projected);
  });
  it('has what’s kept grow, or shrink to nothing at most', () => {
    const kept = [...Array(21).fill(0), ...Array(11).fill(4)], used = (4 * 10.5) / 30;
    expect(meter('do_storage', kept, month, now, 0).projected).toBeCloseTo(4);
    const m = meter('do_storage', kept, month, now, 1);
    expect(m.projected).toBeCloseTo(used + (4 * 19.5 + 19.5 ** 2 / 2) / 30);
    expect(m.state).toBe('will');
    const t = (m.runs_out - now) / DAY;
    expect(used + (4 * t + t ** 2 / 2) / 30).toBeCloseTo(5, 3);
    expect(meter('do_storage', kept, month, now, -1).projected).toBeCloseTo(used + 8 / 30);
  });

  it('is saved by whoever sees the page, one allowance at a time, and refused to anyone else', async () => {
    const hour = Math.floor(Date.now() / 1000 / HOUR) * HOUR;
    const post = (body, cookie = op) => call(PATH, { method: 'POST', cookie, body });
    const saved = async () => JSON.parse(await env.DIRECTORY.prepare("SELECT value FROM site_settings WHERE key = 'performance_frames'").first('value'));
    const good = { meter: 'requests', from: hour - DAY, to: hour };
    const other = await accountCookie('pf-other@example.org');
    for (const cookie of ['', other]) expect((await post(good, cookie)).status).toBe(403);
    for (const bad of [{ meter: 'nope' }, { from: hour - DAY + 1 }, { to: undefined }, { from: hour - 40 * DAY }, { to: hour + DAY }, { from: hour - HOUR }, { from: 'x' }]) expect((await post({ ...good, ...bad })).status, JSON.stringify(bad)).toBe(400);
    expect(await env.DIRECTORY.prepare("SELECT 1 FROM site_settings WHERE key = 'performance_frames'").first()).toBeNull();
    expect((await post({ ...good, to: null })).status).toBe(200);
    expect(await saved()).toEqual({ requests: { from: hour - DAY } });
    await post(good);
    await post({ ...good, meter: 'cpu', to: null });
    expect(await saved()).toEqual({ requests: { from: hour - DAY, to: hour }, cpu: { from: hour - DAY } });
    await post({ ...good, to: null });
    await post({ meter: 'cpu', reset: true });
    expect(await saved()).toEqual({ requests: { from: hour - DAY } });
    await post({ meter: 'requests', reset: true });
    expect(await saved()).toEqual({});
  });

  it('can’t be changed by someone who only has a temporary link, but still by someone given the page who opened one', async () => {
    const hour = Math.floor(Date.now() / 1000 / HOUR) * HOUR, body = { meter: 'requests', from: hour - DAY, to: null };
    const { url: link } = await (await call('/api/internal/links', { method: 'POST', cookie: op, body: { minutes: 60 } })).json();
    const by = (await call(new URL(link).pathname)).headers.get('Set-Cookie').split(';')[0];
    const cookie = await accountCookie('pf-linked@example.org');
    const give = (pages) => call('/api/internal/roles', { method: 'POST', cookie: op, body: { email: 'pf-linked@example.org', pages } });
    const post = (c) => call(PATH, { method: 'POST', cookie: c, body }).then((r) => r.status);
    expect((await call('/internal/performance', { cookie: by })).status).toBe(200);
    expect(await post(by)).toBe(403);
    await give(['github']);
    expect(await post(`${cookie}; ${by}`)).toBe(403);
    await give(['performance']);
    expect(await post(`${cookie}; ${by}`)).toBe(200);
  });
});

describe('slow spells', () => {
  const point = (i, more) => ({ t: i * 900, requests: 1000, p50: 200, p95: 350, cpu99: 20, d1: 1, failed: 0, memory: 0, pages: 0, parts: { Tenant: 80 }, ...more });
  const day = (odd = {}) => Array.from({ length: 40 }, (_, i) => point(i, odd[i]));
  it('none on an even day, or with too little to go by', () => {
    expect(spells(day(), [], 900)).toEqual([]);
    expect(spells(day({ 5: { p95: 5000 } }).slice(0, 7), [], 900)).toEqual([]);
    expect(spells(day({ 5: { p95: 5000, requests: 3 } }), [], 900)).toEqual([]);
  });
  it('puts points next to each other together, newest first, with what stood out', () => {
    const list = spells(day({ 5: { p95: 900, requests: 2500 }, 6: { p95: 1200, parts: { Tenant: 400 } }, 20: { failed: 30, pages: 28, memory: 30 } }), [{ t: 5 * 900, n: 1 }], 900);
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ from: 20 * 900, to: 21 * 900, slow: false, failed: 30, why: [{ what: 'memory', n: 30 }] });
    expect(list[1]).toMatchObject({ from: 5 * 900, to: 7 * 900, slow: true, p95: 1200, usual: 350, failed: 0 });
    expect(list[1].why.map((w) => w.what)).toEqual(['deploy', 'traffic', 'part']);
  });
  it('how it is now goes by the usual', () => {
    const usual = { requests: 1000, failed: 1, p50: 200, p95: 350 }, hour = (more) => health({ ...usual, ...more }, usual);
    expect([hour(), hour({ p95: 600 }), hour({ p95: 1100 }), hour({ failed: 6 }), hour({ failed: 25 }), hour({ requests: 0 })]).toEqual(['ok', 'warn', 'bad', 'warn', 'bad', 'quiet']);
  });
  it('puts the failures of one kind of file together', () => {
    const row = (count, path) => ({ count, dimensions: { edgeResponseStatus: 503, clientRequestPath: path } });
    expect(group([row(5, '/api/mc/textures/block/dirt.png'), row(2, '/api/site/home'), row(4, '/api/mc/textures/block/sand.png')])).toEqual([{ status: 503, path: '/api/mc/textures/block/*.png', n: 9 }, { status: 503, path: '/api/site/home', n: 2 }]);
  });
});

describe('the answer', () => {
  const boss = { email: 'operator@example.org', super: true };
  const secret = 'person@example.org';
  const ours = { ...env, CF_STATS_TOKEN: 'test-stats-token', CF_ACCOUNT_ID: 'acc', CF_ZONE_ID: 'zone' };
  const url = new URL(`https://mcstats.test${PATH}?range=24h`);
  let asked;
  beforeEach(() => { forgetPerformance(); asked = []; });
  afterEach(() => { vi.unstubAllGlobals(); forgetPerformance(); });
  // Cloudflare's side: every dataset empty but the objects', whose names hold a server's id or somebody's email
  const cloudflare = (over) => vi.stubGlobal('fetch', async (to, init) => {
    asked.push({ to: String(to), token: init.headers.Authorization });
    const over_ = over?.(String(to), init);
    if (over_) return over_;
    if (String(to).endsWith('/subscriptions')) return Response.json({ result: [] });
    const { query } = JSON.parse(init.body), sum = { requests: 7, duration: 1, rowsRead: 5, rowsWritten: 2 };
    const node = Object.fromEntries([...query.matchAll(/(\w+): (?:workers|durableObjects|d1|httpRequests)\w+\(/g)].map(([, k]) => [k, k === 'si' || k === 'sp' ? ['a1b2c3d4e5f60718', 'a1b2c3d4e5f60718:copy:spawn', `code:${secret}`].map((name) => ({ dimensions: { name, type: 'jsrpc' }, sum })) : []]));
    return Response.json({ data: { viewer: { accounts: [node], zones: [node] } }, errors: null });
  });

  it('has everything the page shows, and no object’s name', async () => {
    await env.DIRECTORY.prepare("INSERT INTO servers (id, slug, name, created_at) VALUES ('a1b2c3d4e5f60718', 'pf-named', 'Named', 1)").run().catch(() => {});
    cloudflare();
    const res = await performance(ours, url, boss), text = await res.clone().text(), out = await res.json();
    expect(res.status, text).toBe(200);
    expect(out.meters.map((m) => m.id)).toEqual(METER_IDS);
    expect(out.timeline.points.length).toBeGreaterThan(94);
    expect(out.now.state).toBe('quiet');
    expect(out.month).toMatchObject({ billed: false, cost: 5 });
    expect(out.users.servers).toHaveLength(1);
    expect(out.users.servers[0].use).toMatchObject({ do_requests: 14, do_reads: 10 });
    expect(text).not.toContain(secret);
    expect(text).not.toContain('test-stats-token');
    expect(asked.every((a) => a.to.startsWith('https://api.cloudflare.com/client/v4/') && a.token === 'Bearer test-stats-token')).toBe(true);
    const n = asked.length;
    await performance(ours, url, boss);
    expect(asked).toHaveLength(n); // (kept for a minute)
  });

  it('has every allowance by the hour, and goes by a picked timeframe at once and from then on', async () => {
    cloudflare();
    const hour = Math.floor(Date.now() / 1000 / 3600) * 3600, frame = { meter: 'requests', from: hour - 2 * DAY, to: hour - DAY };
    const out = await (await changePerformance(ours, boss, frame)).json();
    const of = (list) => list.find((m) => m.id === 'requests').frame;
    expect(of(out.meters)).toEqual({ from: frame.from, to: frame.to, live: false, set: true });
    expect(out.month.cost).toBe(5);
    const page = await (await performance(ours, url, boss)).json();
    expect(of(page.meters)).toEqual(of(out.meters));
    expect(Object.keys(page.hours.series).sort()).toEqual([...METER_IDS].sort());
    for (const list of Object.values(page.hours.series)) expect(list.length).toBeGreaterThan(31 * 24);
    expect(page.hours.starts[0]).toBeLessThanOrEqual(page.hours.from);
    expect(page.hours.starts.at(-1)).toBe(page.month.from);
    expect(page.hours.before).toHaveProperty('requests', 0);
    await changePerformance(ours, boss, { meter: 'requests', reset: true });
    expect(of((await (await performance(ours, url, boss)).json()).meters).set).toBe(false);
  });

  it('still answers when what was used before the chart can’t be read', async () => {
    cloudflare((to, init) => (init.body?.includes('datetime_lt') && init.body.includes('w: workers') ? Response.json({ errors: [{ message: 'too old' }] }) : null));
    const res = await performance(ours, url, boss);
    expect(res.status).toBe(200);
    const { hours } = await res.json();
    if (hours.starts[0] < hours.from) expect(hours.before).toEqual({});
  });

  it('has the last 24 hours’ limits, whichever range is shown', async () => {
    const { id } = await makeServer('pf-highest');
    const queries = [];
    const reading = (name, namespaceId, memoryUsageBytes) => ({ dimensions: { name, namespaceId }, max: { memoryUsageBytes } });
    // (another class's object can't be whose it is, and an object that isn't a server's is never named)
    let list = [reading('b1b2c3d4e5f60718', 'new', 5e7), reading(id, 'new', 9e7), reading('c1b2c3d4e5f60718', 'other', 9.5e7)];
    let whose = () => Response.json({ data: { viewer: { accounts: [{ one: list }] } } });
    cloudflare((to, init) => {
      const q = init.body && JSON.parse(init.body).query;
      if (q?.includes('one: ')) return whose();
      if (!q?.includes('mem: ')) return null;
      queries.push(q);
      const out = (status, requests) => ({ dimensions: { status }, sum: { requests } });
      return Response.json({ data: { viewer: { accounts: [{
        top: [{ max: { cpuTime: 2_500_000 } }], out: [out('exceededMemory', 12), out('exceededResources', 3)],
        mem: [{ dimensions: { namespaceId: 'new' }, max: { memoryUsageBytes: 9e7 }, sum: { exceededMemoryErrors: 1, exceededCpuErrors: 2 } }],
      }] } } });
    });
    const from = Date.now() / 1000 - DAY;
    const out = await (await performance(ours, new URL(`https://mcstats.test${PATH}?range=30d`), boss)).json();
    expect(out.range).toBe('30d');
    expect(out.limits).toEqual({ cpu: 2500, memory: { part: 'Other', bytes: 9e7, server: 'Server pf-highest' }, worker_memory: 12, object_memory: 1, out_of_cpu: 5 });
    expect(queries).toHaveLength(1);
    for (const [, t] of queries[0].matchAll(/datetime_geq: "([^"]+)"/g)) expect(Math.abs(at(t) - from)).toBeLessThan(60);

    const again = async () => { forgetPerformance(); const res = await performance(ours, url, boss); expect(res.status).toBe(200); return res.text(); };
    list = [reading(`code:${secret}`, 'new', 9e7)];
    const text = await again();
    expect(JSON.parse(text).limits.memory).toEqual({ part: 'Other', bytes: 9e7, server: null });
    expect(text).not.toContain(secret);
    whose = () => Response.json({ errors: [{ message: 'no such field' }] });
    expect(JSON.parse(await again()).limits.memory).toEqual({ part: 'Other', bytes: 9e7, server: null });
  });

  it('goes without the zone when only that can’t be read, and says so when Cloudflare doesn’t answer', async () => {
    cloudflare((to, init) => (init.body?.includes('zoneTag') ? Response.json({ data: null, errors: [{ message: 'not authorized for that zone' }] }) : null));
    expect((await (await performance(ours, url, boss)).json()).timeline.paths).toBeNull();
    forgetPerformance();
    cloudflare(() => Response.json({ errors: [{ message: 'Authentication error' }] }, { status: 403 }));
    const res = await performance(ours, url, boss);
    expect(res.status).toBe(502);
    expect((await res.json()).error).toContain('Authentication error');
  });
});
