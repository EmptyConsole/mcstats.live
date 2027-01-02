// Site analytics (src/site/siteanalytics.js, src/site/census.js, src/site/sitecounts.js): who may see it (and what everyone else
// sees instead), the census of the servers and what it keeps, counting devices without telling them apart,
// active accounts, mod downloads and viewers.
import { env, runInDurableObject, SELF } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { accountCookie, call, makeServer, newKey, ORIGIN } from '../helpers.js';
import { tenantStub } from '../../src/core/tenantenv.js';
import { MOD } from '../../src/mod/modinfo.gen.js';
import { hourlyCensus } from '../../src/site/census.js';
import { RESERVED } from '../../src/core/directory.js';

const OPERATOR = 'operator@example.org'; // SUPER_ADMIN_EMAIL in vitest.config.mjs
const today = () => new Date().toISOString().slice(0, 10);
const count = async (metric, day = today()) =>
  (await env.DIRECTORY.prepare('SELECT n FROM site_counts WHERE day = ? AND metric = ?').bind(day, metric).first('n')) ?? 0;
const data = async (cookie) => {
  const res = await call('/api/site-analytics/data', { cookie });
  expect(res.status, await res.clone().text()).toBe(200);
  return res.json();
};
const census = async (cookie) => {
  const res = await call('/api/site-analytics/census', { method: 'POST', cookie, body: { since: Math.floor(Date.now() / 1000) + 1 } });
  expect(res.status, await res.clone().text()).toBe(200);
  return res.json();
};

afterEach(() => vi.unstubAllGlobals());

// First, while this file's directory holds only what it makes here, so the totals can be exact.
describe('the census of the servers', () => {
  it('puts each account’s roles together across servers, and keeps no emails', async () => {
    const a = await makeServer('sa-alpha', { owner: 'alpha@example.org' });
    const b = await makeServer('sa-beta', { owner: 'beta@example.org' });
    await accountCookie('both@example.org');
    for (const [s, role] of [[a, 'admin'], [b, 'member']]) {
      const res = await call(`/api/site/servers/${s.slug}/invite`, { method: 'POST', cookie: s.cookie, body: { email: 'both@example.org', role } });
      expect(res.status).toBe(200);
    }
    // invited by email, never made an account
    expect((await call(`/api/site/servers/${a.slug}/invite`, { method: 'POST', cookie: a.cookie, body: { email: 'later@example.org', role: 'member' } })).status).toBe(200);

    const op = await accountCookie(OPERATOR);
    const r = await census(op);
    expect(r).toMatchObject({ asked: 2, failed: 0, left: 0 });

    const stored = await env.DIRECTORY.prepare('SELECT data FROM server_census').all();
    expect(stored.results).toHaveLength(2);
    for (const row of stored.results) {
      expect(row.data).not.toContain('@'); // tags, not addresses
      expect(row.data).not.toContain('sa-alpha');
    }

    const d = await data(op);
    expect(d.totals).toMatchObject({
      servers: 2,
      accounts: 4, // alpha, beta, both, the operator
      roles: { owner: 2, mixed: 1, none: 1, member: 0, admin: 0 },
      invited_no_account: 1,
      servers_per_account: { 1: 2, 2: 1, '3+': 0 },
      census: { counted: 2, failed: 0, missing: 0 },
    });
    expect(d.history.servers.reduce((n, [, k]) => n + k, 0)).toBe(2);
    // split by when each was linked, and when it went quiet: 7 days after its mod was last heard from
    const sum = (list) => list.reduce((n, [, k]) => n + k, 0);
    expect([sum(d.history.servers_linked), sum(d.history.servers_quiet)]).toEqual([2, 0]);
    const t = Math.floor(Date.now() / 1000), id = (await env.DIRECTORY.prepare("SELECT id FROM servers WHERE slug = 'sa-alpha'").first('id'));
    const was = await env.DIRECTORY.prepare('SELECT s.created_at, s.linked_at, c.data FROM servers s JOIN server_census c ON c.server_id = s.id WHERE s.id = ?').bind(id).first();
    const put = (made, linkedAt, last) => env.DIRECTORY.batch([
      env.DIRECTORY.prepare('UPDATE servers SET created_at = ?, linked_at = ? WHERE id = ?').bind(made, linkedAt, id),
      env.DIRECTORY.prepare("UPDATE server_census SET data = json_set(data, '$.last_upload_at', ?) WHERE server_id = ?").bind(last, id),
      env.DIRECTORY.prepare('DELETE FROM server_usage WHERE server_id = ?').bind(id)]);
    const utc = (ts) => new Date(ts * 1000).toISOString().slice(0, 10);
    await put(t - 40 * 86400, t - 30 * 86400, t - 20 * 86400);
    const h = (await data(op)).history;
    expect(h.servers_linked).toContainEqual([utc(t - 30 * 86400), 1]);
    expect(h.servers_quiet).toEqual([[utc(t - 13 * 86400), 1]]);
    await put(t - 40 * 86400, null, null);
    const never = (await data(op)).history;
    expect([sum(never.servers_linked), sum(never.servers_quiet)]).toEqual([1, 0]);
    await put(was.created_at, was.linked_at, JSON.parse(was.data).last_upload_at);
    // the page's own visit keeps today's snapshot up to date
    expect(d.snapshots.at(-1)[0]).toBe(today());
    expect(d.snapshots.at(-1)[1]).toMatchObject({ servers: 2, accounts: 4 });
  });

  it('counts the players seen and the servers with one on, in the last 7 days and the 7 before', async () => {
    const now = Math.floor(Date.now() / 1000);
    const from = now - 7 * 86400 + 600; // (ten minutes inside, so a slow run can't move one over the edge)
    const was = now - 14 * 86400 + 600;
    const [a, b] = (await env.DIRECTORY.prepare('SELECT id FROM servers ORDER BY slug').all()).results.map((r) => tenantStub(env, r.id));
    const cols = ['uuid', 'start_ts', 'end_ts'];
    await a.importRows('sessions', cols, [
      ['p1', was - 1200, was + 60], ['p1', was + 90, was + 91], // on as the 14 days began, and again: once
      ['p2', was, was + 1], ['p2', from, from + 1],
      ['p3', was - 1800, was - 1200], // before both: not at all
    ]);
    await b.importRows('sessions', cols, [['p1', from, from + 1], ['p5', from, from + 1]]);
    await env.DIRECTORY.prepare('UPDATE server_census SET taken_at = taken_at - 60').run(); // (one asked this very second isn't asked again)
    const op = await accountCookie(OPERATOR);
    expect((await census(op)).asked).toBe(2);
    expect((await data(op)).totals.week).toEqual({ players: { now: 3, was: 2 }, servers: { now: 2, was: 1 }, missing: 0 });
    // and different players, someone on both servers once: in the last 7 days p2 and whoever else, and two before
    const ids = async (stub, q, ...p) => runInDurableObject(stub, (_o, s) => s.storage.sql.exec(q, ...p).toArray().map((r) => r.uuid));
    const both = [...await ids(a, 'SELECT DISTINCT uuid FROM sessions WHERE end_ts >= ?', from), ...await ids(b, 'SELECT DISTINCT uuid FROM sessions WHERE end_ts >= ?', from)];
    const { totals } = await data(op);
    expect(totals.different).toMatchObject({ d7: new Set(both).size, p7: 2, missing: 0 });
    // how many there had been by each day ends at the total
    expect(totals.different.days.at(-1)?.[1] ?? 0).toBe(totals.different.total);
    expect(totals.different.own_days).toEqual(totals.different.days); // (nothing was imported)
    expect([totals.different.own_d7, totals.different.own_p7, totals.different.own_missing]).toEqual([totals.different.d7, 2, 0]);
    // imported sessions count as players seen, but not as ones mcstats saw itself
    await a.importRows('sessions', [...cols, 'source'], [['p8', from, from + 1, 'plan'], ['p9', was, was + 1, 'plan'], ['p2', from, from + 2, 'plan']]);
    await runInDurableObject(a, (_o, s) => s.storage.sql.exec("INSERT INTO import_players (uuid, source, added) VALUES ('p8', 'plan', 1)"));
    await env.DIRECTORY.prepare('UPDATE server_census SET taken_at = taken_at - 60').run();
    await census(op);
    const after = (await data(op)).totals.different;
    expect(after).toMatchObject({ d7: totals.different.d7 + 1, p7: 3, own_d7: totals.different.d7, own_p7: 2, own_missing: 0 });
    // a census from before those were asked holds up only them, and only where something was imported
    await env.DIRECTORY.prepare("UPDATE server_census SET data = json_remove(data, '$.sketch.own_d7', '$.sketch.own_p7')").run();
    expect((await data(op)).totals.different).toMatchObject({ d7: after.d7, missing: 0, own_missing: 1 });
    // the sketches stay in the directory, and hold no player's id
    expect(JSON.stringify(totals)).not.toContain('sketch');
    const kept = await env.DIRECTORY.prepare('SELECT data FROM server_census').all();
    for (const r of kept.results) expect(JSON.parse(r.data).sketch.p7).toMatch(/^s([A-Za-z0-9_-]{3})*$/);
    // a server whose census is from before there were sketches is said to be missing, not counted as none
    await env.DIRECTORY.prepare("UPDATE server_census SET data = json_remove(data, '$.sketch') WHERE server_id = (SELECT MIN(server_id) FROM server_census)").run();
    expect((await data(op)).totals.different.missing).toBe(1);
  });

  it('the hourly run asks the servers, reads the bot’s Discord count and keeps today’s numbers', async () => {
    const asked = [];
    vi.stubGlobal('fetch', async (u) => {
      asked.push(String(u));
      return Response.json({ id: '1', approximate_guild_count: 7 });
    });
    await env.DIRECTORY.prepare('DELETE FROM site_snapshots').run();
    await hourlyCensus(env);
    expect(asked.some((u) => u.endsWith('/applications/@me'))).toBe(true);
    expect(await count('discord:guilds')).toBe(7);
    const snap = await env.DIRECTORY.prepare('SELECT data FROM site_snapshots WHERE day = ?').bind(today()).first('data');
    expect(JSON.parse(snap)).toMatchObject({ servers: 2 });
  });

  it('says where setup stops: the last step each server reached, or that its mod connected', async () => {
    const op = await accountCookie(OPERATOR);
    await env.DIRECTORY.prepare('UPDATE server_census SET taken_at = taken_at - 60').run();
    await census(op);
    const before = (await data(op)).totals.setup_stops.all;
    const step = (s, n) => call(`/api/site/servers/${s.slug}/step`, { method: 'POST', cookie: s.cookie, body: { step: n } });
    await makeServer('sa-install', { linked: false });
    const waiting = await makeServer('sa-nokey', { linked: false });
    await step(waiting, 4);
    const keyed = await makeServer('sa-keyed', { linked: false });
    await newKey(keyed);
    const skipped = await makeServer('sa-skipped', { linked: false });
    await newKey(skipped);
    // (only possible before 2027: setup doesn't go past linking any more)
    await env.DIRECTORY.prepare('UPDATE wizard SET step = 5 WHERE server_id = ?').bind(skipped.id).run();
    const on = await makeServer('sa-connected', { linked: false });
    const key = await newKey(on); // connected, though its owner never left step 4
    expect((await call('/api/ingest/online', { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: { players: [] } })).status).not.toBe(401);
    // made a while ago: in the 30 days, not the 7
    await env.DIRECTORY.prepare('UPDATE servers SET created_at = created_at - 10 * 86400 WHERE id = ?').bind(keyed.id).run();
    // nobody has asked them yet, so how far they got isn't known, but for the one that's linked: the directory knows that by itself
    expect((await data(op)).totals.setup_stops.all.unknown).toBe(4);
    await census(op);
    const s = (await data(op)).totals.setup_stops;
    const more = Object.fromEntries(Object.entries(s.all).map(([k, n]) => [k, n - before[k]]));
    expect(more).toEqual({ install: 1, connect: 1, key: 1, skipped: 1, connected: 1, unknown: 0 });
    expect(s.d30).toEqual(s.all);
    expect(s.d7).toEqual({ ...s.all, key: s.all.key - 1 });
  });
});

describe('who can see it', () => {
  // (the pages themselves: test/site/internal.test.js)
  it('nobody signed out', async () => {
    const page = await (await call('/internals/analytics')).text();
    expect(page).toContain('/account?next=%2Finternals%2Fanalytics');
    expect(page).not.toContain('/join');
    const api = await call('/api/site-analytics/data');
    expect(api.status).toBe(403);
    expect(await api.json()).toEqual({ error: 'not authorized' });
    expect((await call('/js/site/site-analytics.js')).status).toBe(403);
  });

  it('and to a signed-in account that isn’t let in, even one that owns a server', async () => {
    const s = await makeServer('sa-owner');
    const page = await call('/internals/analytics', { cookie: s.cookie });
    expect(page.status).toBe(403);
    expect(await page.text()).toContain(s.owner);
    expect((await call('/js/site/site-analytics.js', { cookie: s.cookie })).status).toBe(403);
    expect((await call('/api/site-analytics/data', { cookie: s.cookie })).status).toBe(403);
  });

  it('a super admin gets the page and its script, kept out of search engines', async () => {
    const op = await accountCookie(OPERATOR);
    const page = await call('/internals/analytics', { cookie: op });
    expect(page.status).toBe(200);
    expect(page.headers.get('Content-Type')).toContain('text/html');
    expect(page.headers.get('X-Robots-Tag')).toContain('noindex');
    expect(page.headers.get('Cache-Control')).toBe('no-store');
    expect(await page.text()).toContain('/js/site/site-analytics.js');
    const script = await call('/js/site/site-analytics.js', { cookie: op });
    expect(script.status).toBe(200);
    expect(await script.text()).toContain('/api/site-analytics/data');
  });

  it('a super admin lets another account in; it can look and refresh but not change anything', async () => {
    const op = await accountCookie(OPERATOR);
    const friend = await accountCookie('friend@example.org');
    expect((await call('/api/site-analytics/data', { cookie: friend })).status).toBe(403);

    expect((await call('/api/internal/roles', { method: 'POST', cookie: op, body: { email: 'friend@example.org', pages: ['analytics'] } })).status).toBe(200);

    const d = await data(friend);
    expect(d.me).toEqual({ email: 'friend@example.org', super: false });
    expect((await call('/internals/analytics', { cookie: friend })).status).toBe(200);
    expect((await call('/api/site-analytics/census', { method: 'POST', cookie: friend, body: {} })).status).toBe(200);
    expect((await call('/api/site-analytics/settings', { method: 'POST', cookie: friend, body: { tz: 'Europe/London' } })).status).toBe(403);

    expect((await call('/api/internal/roles', { method: 'POST', cookie: op, body: { email: 'friend@example.org', remove: true } })).status).toBe(200);
    expect((await call('/api/site-analytics/data', { cookie: friend })).status).toBe(403);
  });

  it('no server can take its address, and both spellings are reserved names', async () => {
    const cookie = await accountCookie('taker@example.org');
    for (const slug of ['site-analytics', 'siteanalytics', 'internal']) {
      expect(RESERVED.has(slug)).toBe(true);
      const res = await call('/api/site/servers', { method: 'POST', cookie, body: { name: 'Site analytics', slug, password: 'password-123', confirm: 'password-123' } });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toMatch(/reserved/);
    }
  });
});

describe('counting devices', () => {
  const visit = (b, { cookie, headers } = {}) => call('/api/site/visit', { method: 'POST', cookie, body: b, headers: { 'User-Agent': 'Mozilla/5.0 (test)', ...headers } });

  it('a new browser counts once a day, week and month, and again only in a new period', async () => {
    const before = { d: await count('dev:a:d'), n: await count('dev:new') };
    const res = await visit({ a: null, s: {}, b: null, n: true }); // s is ignored when signed out
    expect(res.status).toBe(200);
    const out = await res.json();
    expect(out).toMatchObject({ signedIn: false, counted: { a: null, s: null, b: null } });

    const first = await (await visit({ a: {}, s: {}, b: {}, n: true })).json();
    expect(first.counted).toEqual({ a: 'dwm', s: null, b: 'dwm' });
    expect(await count('dev:a:d')).toBe(before.d + 1);
    expect(await count('dev:new')).toBe(before.n + 1);
    expect(await count('dev:s:d')).toBe(0);

    // the same browser, sending back what it was told to remember: nothing more
    const again = await (await visit({ a: first.periods, b: first.periods, n: false })).json();
    expect(again.counted).toEqual({ a: '', s: null, b: '' });
    expect(await count('dev:a:d')).toBe(before.d + 1);

    // yesterday's day, this week and month already counted: just the day
    const y = new Date(Date.now() - 86400_000).toISOString().slice(0, 10);
    const stale = { ...first.periods, d: y };
    expect((await (await visit({ a: stale })).json()).counted.a).toBe('d');
  });

  it('signed in is decided here, from the account cookie', async () => {
    const cookie = await accountCookie('visitor@example.org');
    const before = await count('dev:s:d');
    const out = await (await visit({ a: {}, s: {} }, { cookie })).json();
    expect(out).toMatchObject({ signedIn: true, counted: { s: 'dwm' } });
    expect(await count('dev:s:d')).toBe(before + 1);
  });

  it('counts light and dark with the any-visit periods, and nothing it doesn’t recognise', async () => {
    const { periods: p } = await (await visit({ a: null })).json();
    const was = { td: await count('theme:dark:d', p.d), tl: await count('theme:light:m', p.m), od: await count('os:dark:w', p.w), ol: await count('os:light:d', p.d) };
    const first = await (await visit({ a: {}, t: 'light', o: 'dark' })).json();
    expect(first.counted.a).toBe('dwm');
    expect(await count('theme:light:m', p.m)).toBe(was.tl + 1);
    expect(await count('os:dark:w', p.w)).toBe(was.od + 1);
    expect(await count('theme:dark:d', p.d)).toBe(was.td);
    // already counted this period: the theme isn't counted again either
    await visit({ a: first.periods, t: 'dark', o: 'light' });
    expect(await count('theme:dark:d', p.d)).toBe(was.td);
    expect(await count('os:light:d', p.d)).toBe(was.ol);
    // anything but dark or light is left out; a missing system setting just isn't counted
    await visit({ a: {}, t: 'purple', o: null });
    expect(await count('theme:purple:d', p.d)).toBe(0);
    expect(await count('os:light:d', p.d)).toBe(was.ol);
  });

  it('counts how long each browser was away, for the last 7 and 30 days', async () => {
    const { periods: p } = await (await visit({ a: null })).json();
    const back = (n) => new Date(Date.parse(`${p.d}T00:00:00Z`) - n * 86400_000).toISOString().slice(0, 10);
    const was = { g3: await count('gap:a:3', p.d), g31: await count('gap:a:31', p.d), g1: await count('gap:a:1', p.d) };
    await visit({ a: { ...p, d: back(3) } });   // last counted three days ago
    await visit({ a: {} });                       // never counted
    await visit({ a: { d: back(90) } });          // months ago: 31 means 31 or more
    await visit({ a: { d: 'not a day' } });       // nonsense counts as never seen
    await visit({ a: p });                        // already counted today: no gap at all
    expect(await count('gap:a:3', p.d)).toBe(was.g3 + 1);
    expect(await count('gap:a:31', p.d)).toBe(was.g31 + 3);
    expect(await count('gap:a:1', p.d)).toBe(was.g1);
  });

  it('nothing from crawlers, nothing from other sites, nothing that isn’t JSON', async () => {
    const before = await count('dev:a:d');
    expect((await (await visit({ a: {} }, { headers: { 'User-Agent': 'Googlebot/2.1' } })).json()).counted).toBeNull();
    expect((await visit({ a: {} }, { headers: { Origin: 'https://evil.example' } })).status).toBe(403);
    const form = await SELF.fetch(`${ORIGIN}/api/site/visit`, { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'text/plain' }, body: '{"a":{}}' });
    expect(form.status).toBe(415);
    expect(await count('dev:a:d')).toBe(before);
  });
});

describe('active accounts', () => {
  it('counts an account once a day when it uses the site', async () => {
    const cookie = await accountCookie('active@example.org');
    const before = await count('acct:d');
    expect((await call('/api/account/me', { cookie })).status).toBe(200);
    expect(await count('acct:d')).toBe(before + 1);
    const row = await env.DIRECTORY.prepare("SELECT seen_day FROM accounts WHERE email = 'active@example.org'").first();
    expect(row.seen_day).toBe(today());
    // another session of the same account, the same day: not again
    const other = await accountCookie('active@example.org');
    await call('/api/account/me', { cookie: other });
    expect(await count('acct:d')).toBe(before + 1);
  });
});

describe('mod downloads', () => {
  // as a browser asks for it in the end (the "+" in a jar's name is redirected to %2B first)
  const get = (path, headers = {}) => SELF.fetch(`${ORIGIN}${path.replace(/\+/g, '%2B')}`, { headers });
  const settle = () => new Promise((r) => setTimeout(r, 400)); // counted after the answer (waitUntil)

  it('counts a jar once per address a day, browsers apart from other tools', async () => {
    const jar = MOD.jar;
    const res = await get(`/downloads/${jar}`, { 'User-Agent': 'Mozilla/5.0 (Macintosh)' });
    expect(res.status).toBe(200);
    await res.arrayBuffer();
    await settle();
    expect(await count(`dl:web:${jar}`)).toBe(1);

    await (await get(`/downloads/${jar}`, { 'User-Agent': 'Mozilla/5.0 (Macintosh)' })).arrayBuffer();
    await settle();
    expect(await count(`dl:web:${jar}`)).toBe(1);

    // the rest of a download already started isn't another one; a crawler isn't one at all
    const other = MOD.downloads.find((d) => d.file !== jar).file;
    await (await get(`/downloads/${other}`, { 'User-Agent': 'curl/8.4.0', Range: 'bytes=1000-' })).arrayBuffer();
    await (await get(`/downloads/${other}`, { 'User-Agent': 'Googlebot/2.1' })).arrayBuffer();
    // nor a server's mod downloading a new version of itself (mod 2.14.0)
    await (await get(`/downloads/${other}`, { 'User-Agent': 'mcstats-chat/2.14.0 (Minecraft 26.2)' })).arrayBuffer();
    await settle();
    expect(await count(`dl:cli:${other}`)).toBe(0);
    await (await get(`/downloads/${other}`, { 'User-Agent': 'curl/8.4.0' })).arrayBuffer();
    await settle();
    expect(await count(`dl:cli:${other}`)).toBe(1);
  });
});

describe('the time zone days are counted in', () => {
  // the day of now in a zone, as the Worker works it out
  const dayIn = (tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const set = (cookie, tz) => call('/api/site-analytics/settings', { method: 'POST', cookie, body: { tz } });

  it('is UTC until a super admin picks a place, and counts land on that place’s day from then on', async () => {
    const op = await accountCookie(OPERATOR);
    expect(await data(op)).toMatchObject({ tz: 'UTC', tz_set: null });
    // a zone as far from UTC as there is, so its day is often not UTC's
    const tz = 'Pacific/Kiritimati';
    const res = await set(op, tz);
    expect(res.status, await res.clone().text()).toBe(200);
    const d = await data(op);
    expect(d).toMatchObject({ tz, today: dayIn(tz), tz_set: { by: OPERATOR } });
    const before = await count('dev:a:d', dayIn(tz));
    const visit = await call('/api/site/visit', { method: 'POST', body: { a: {}, s: null, b: null, n: true } });
    expect(await visit.json()).toMatchObject({ periods: { d: dayIn(tz) } });
    expect(await count('dev:a:d', dayIn(tz))).toBe(before + 1);
    // back to UTC for everything after this
    expect((await set(op, 'UTC')).status).toBe(200);
    expect(await data(op)).toMatchObject({ tz: 'UTC', today: today() });
  });

  it('takes only a real zone, and only from a super admin', async () => {
    const op = await accountCookie(OPERATOR);
    for (const bad of ['Mars/Olympus', 'EST', '', 'Etc/GMT+5']) {
      const res = await set(op, bad);
      expect(res.status, bad).toBe(400);
      expect(await res.json()).toMatchObject({ field: 'tz' });
    }
    const viewer = 'tz-viewer@example.org';
    expect((await call('/api/internal/roles', { method: 'POST', cookie: op, body: { email: viewer, pages: ['analytics'] } })).status).toBe(200);
    expect((await set(await accountCookie(viewer), 'Europe/London')).status).toBe(403);
    expect((await set(await accountCookie('stranger@example.org'), 'Europe/London')).status).toBe(403);
    expect((await data(op)).tz).toBe('UTC');
  });
});
