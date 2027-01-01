// Pages nobody uses (src/accounts/expiry.js): who is emailed and when, what puts an end to it, what the pages say, and deleting them.
import { env, runInDurableObject } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountCookie, call, chatEvent, link, makeServer, newKey, upload } from '../helpers.js';
import { DAY, expiryOf, forgetPolicy, HOUR, sweepExpiring } from '../../src/accounts/expiry.js';

const T = Math.floor(Date.now() / 1000);
let mails = [];
beforeEach(() => {
  mails = [];
  // (EMAIL_DEV_LOG prints what would be sent)
  vi.spyOn(console, 'log').mockImplementation((m) => { const x = /^email to (\S+): (.*)\n([\s\S]*)/.exec(String(m)); if (x) mails.push({ to: x[1], subject: x[2], text: x[3] }); });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await env.DIRECTORY.prepare("DELETE FROM site_settings WHERE key = 'expiry_old'").run();
  await since(T - 400 * DAY);
});
const since = async (at) => { await env.DIRECTORY.prepare("UPDATE site_settings SET value = ? WHERE key = 'expiry_from'").bind(String(at)).run(); forgetPolicy(); };
const about = (s) => mails.filter((m) => m.to === s.owner);
const exists = async (s) => !!(await env.DIRECTORY.prepare('SELECT 1 FROM servers WHERE id = ?').bind(s.id).first());
const madeAt = (s, at) => env.DIRECTORY.prepare('UPDATE servers SET created_at = ? WHERE id = ?').bind(at, s.id).run();
const state = async (s) => (await call(`/api/site/servers/${s.slug}`, { cookie: s.cookie })).json();
const fresh = async (slug, at = T) => { const s = await makeServer(slug, { linked: false }); await madeAt(s, at); return s; };
await since(T - 400 * DAY);

describe('a page that was never linked', () => {
  it('is emailed about after 48 hours and a day before, and deleted after 7 days', async () => {
    const s = await fresh('ex-never');
    const { setup, expiry } = await state(s);
    expect(expiry).toEqual({ kind: 'unlinked', since: T, deletes_at: T + 7 * DAY, last_call: false }); // the page says so from the start
    await sweepExpiring(env, T + 47 * HOUR);
    expect(about(s)).toEqual([]);
    await sweepExpiring(env, T + 48 * HOUR + 60);
    await sweepExpiring(env, T + 49 * HOUR + 60); // only once
    expect(about(s).length).toBe(1);
    expect(about(s)[0].subject).toBe('Finish linking Server ex-never to mcstats.live');
    expect(about(s)[0].text).toContain(setup.command);
    expect(about(s)[0].text).toContain('/new?server=ex-never');
    expect(about(s)[0].text).toMatch(/Once it’s linked, the page won’t be deleted/);
    const at = (await state(s)).expiry.deletes_at;
    expect(at).toBe(T + 7 * DAY + 60); // five whole days after the email
    await sweepExpiring(env, at - 25 * HOUR);
    expect(about(s).length).toBe(1);
    await sweepExpiring(env, at - 23 * HOUR);
    expect(about(s).length).toBe(2);
    expect(about(s)[1].subject).toMatch(/^Last reminder: Server ex-never will be deleted tomorrow/);
    const end = (await state(s)).expiry;
    expect(end).toMatchObject({ last_call: true, deletes_at: at + HOUR }); // a whole day after the second
    await sweepExpiring(env, end.deletes_at - 60);
    expect(await exists(s)).toBe(true);
    await sweepExpiring(env, end.deletes_at);
    expect(await exists(s)).toBe(false);
    expect(about(s).length).toBe(2);
    // its address is free again
    expect((await makeServer('ex-never', { linked: false, owner: s.owner })).id).not.toBe(s.id);
  });

  it('is kept once it’s linked, however late', async () => {
    const s = await fresh('ex-late');
    await sweepExpiring(env, T + 49 * HOUR);
    const at = (await state(s)).expiry.deletes_at;
    await sweepExpiring(env, at - HOUR);
    expect(about(s).length).toBe(2);
    expect((await upload(await newKey(s), [chatEvent('here')])).status).toBe(200);
    expect((await state(s)).expiry).toBe(null);
    await sweepExpiring(env, at + 2 * DAY);
    expect(await exists(s)).toBe(true);
  });

  it('isn’t deleted when an email couldn’t be sent: it’s tried again, and the date moves', async () => {
    const s = await fresh('ex-nomail');
    const off = { ...env, EMAIL_DEV_LOG: '0', RESEND_API_KEY: '' };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await sweepExpiring(off, T + 49 * HOUR);
    await sweepExpiring(off, T + 20 * DAY);
    expect(await exists(s)).toBe(true);
    await sweepExpiring(env, T + 20 * DAY);
    expect(about(s).length).toBe(1);
    expect((await state(s)).expiry.deletes_at).toBe(T + 25 * DAY);
  });
});

describe('pages from before there were reminders', () => {
  it('are left alone until the operators say so, then get 5 days from the email', async () => {
    await since(T);
    const s = await fresh('ex-old', T - 40 * DAY);
    await sweepExpiring(env, T + 30 * DAY);
    expect(about(s)).toEqual([]);
    expect(await exists(s)).toBe(true);
    expect((await state(s)).expiry).toMatchObject({ kind: 'unlinked', deletes_at: null }); // and the page names no date
    await env.DIRECTORY.prepare("INSERT INTO site_settings (key, value, set_by, set_at) VALUES ('expiry_old', 'unlinked', 'test', 1)").run();
    await sweepExpiring(env, T + 31 * DAY);
    expect(about(s).length).toBe(1);
    expect((await state(s)).expiry.deletes_at).toBe(T + 36 * DAY);
  });

  it('is never emailed about or deleted while it’s exempt, and gets both emails if it stops being', async () => {
    const s = await fresh('ex-exempt'), stub = env.TENANT.get(env.TENANT.idFromName(s.id));
    await sweepExpiring(env, T + 48 * HOUR);
    await sweepExpiring(env, T + 6 * DAY + HOUR);
    expect(about(s).length).toBe(2);
    await stub.setExempt(true);
    expect((await state(s)).expiry).toBe(null);
    await sweepExpiring(env, T + 60 * DAY);
    expect([await exists(s), about(s).length]).toEqual([true, 2]);
    await stub.setExempt(false);
    await sweepExpiring(env, T + 61 * DAY);
    expect([await exists(s), about(s).length]).toEqual([true, 3]);
    expect((await state(s)).expiry.deletes_at).toBe(T + 66 * DAY);
  });

  it('both emails of both kinds are answered to an address someone reads', async () => {
    const never = await fresh('ex-reply'), quiet = await makeServer('ex-reply-quiet');
    await link(quiet.id, T - 21 * DAY);
    const sent = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => { sent.push({ url: String(url), ...JSON.parse(init.body) }); return new Response('{}'); });
    const real = { ...env, EMAIL_DEV_LOG: '', RESEND_API_KEY: 'test', EMAIL_FROM: 'from@example.org' };
    await sweepExpiring(real, T + 48 * HOUR);
    await sweepExpiring(real, T + 8 * DAY);
    for (const s of [never, quiet]) {
      const to = sent.filter((m) => m.to[0] === s.owner);
      expect(to.map((m) => [m.url, m.reply_to])).toEqual(Array(2).fill(['https://api.resend.com/emails', 'consoleempty@gmail.com']));
      for (const m of to) for (const part of [m.text, m.html]) expect(part).toContain('Questions? Just reply to this email.');
    }
  }, 30_000);

  it('released together: one made hours before is emailed too, and still gets its 7 days', async () => {
    const old = await fresh('ex-held-old', T - 40 * DAY), young = await fresh('ex-held-young', T - 5 * HOUR), next = await fresh('ex-held-next', T + 60);
    await since(T);
    await env.DIRECTORY.prepare("INSERT INTO site_settings (key, value, set_by, set_at) VALUES ('expiry_old', 'unlinked', 'test', 1)").run();
    await sweepExpiring(env, T + HOUR);
    expect([old, young, next].map((s) => about(s).length)).toEqual([1, 1, 0]); // (one made after waits for its 48 hours)
    expect((await state(old)).expiry.deletes_at).toBe(T + HOUR + 5 * DAY);
    expect((await state(young)).expiry.deletes_at).toBe(T - 5 * HOUR + 7 * DAY);
  });

  it('the same for servers whose mod had been quiet for long', async () => {
    await since(T);
    const s = await makeServer('ex-old-quiet');
    await link(s.id, T - 35 * DAY);
    await sweepExpiring(env, T + 30 * DAY);
    expect(about(s)).toEqual([]);
    await env.DIRECTORY.prepare("INSERT INTO site_settings (key, value, set_by, set_at) VALUES ('expiry_old', 'unlinked,inactive', 'test', 1)").run();
    await sweepExpiring(env, T + 31 * DAY);
    expect(about(s).length).toBe(1);
  });
});

describe('a server whose mod went quiet', () => {
  const config = async (s, cookie) => JSON.parse(/window\.MCS=(\{.*?\});<\/script>/.exec(await (await call(`/${s.slug}`, { cookie })).text())[1].replace(/\\u003c/g, '<'));

  it('is emailed about after 23 days and a day before, and deleted after 30', async () => {
    const s = await makeServer('ex-quiet');
    await link(s.id, T);
    await sweepExpiring(env, T + 22 * DAY);
    expect(about(s)).toEqual([]);
    await sweepExpiring(env, T + 23 * DAY);
    expect(about(s).length).toBe(1);
    expect(about(s)[0].subject).toMatch(/stats will be deleted on .* unless its mod reconnects/);
    expect(about(s)[0].text).toContain('/ex-quiet#/admin/export');
    await sweepExpiring(env, T + 29 * DAY);
    expect(about(s).length).toBe(2);
    await sweepExpiring(env, T + 30 * DAY - 60);
    expect(await exists(s)).toBe(true);
    await sweepExpiring(env, T + 30 * DAY);
    expect(await exists(s)).toBe(false);
    expect((await call('/ex-quiet', { cookie: s.cookie })).headers.get('Location')).toBe('/join?server=ex-quiet');
  });

  it('starts over when the mod is heard from', async () => {
    const s = await makeServer('ex-back');
    await link(s.id, T - 23 * DAY);
    await since(T - 400 * DAY);
    await sweepExpiring(env, T);
    expect(about(s).length).toBe(1);
    expect((await upload(await newKey(s), [chatEvent('back')])).status).toBe(200);
    await sweepExpiring(env, T + 8 * DAY);
    expect(about(s).length).toBe(1);
    expect(await exists(s)).toBe(true);
  });

  it('says so to its admins only, from a week on', async () => {
    const s = await makeServer('ex-banner');
    await link(s.id, T - 6 * DAY);
    expect((await config(s, s.cookie)).expiry).toBe(null);
    await link(s.id, T - 10 * DAY);
    expect((await config(s, s.cookie)).expiry).toEqual({ kind: 'inactive', since: T - 10 * DAY, deletes_at: T + 20 * DAY, last_call: false });
    const member = await accountCookie('ex-member@example.org');
    await call(`/api/site/servers/${s.slug}/invite`, { method: 'POST', cookie: s.cookie, body: { email: 'ex-member@example.org', role: 'member' } });
    expect((await config(s, member)).expiry).toBe(null);
    const mine = (await (await call('/api/site/mine', { cookie: s.cookie })).json()).servers.find((x) => x.slug === s.slug);
    expect(mine).toMatchObject({ linked: true, expiry: { kind: 'inactive' } });
  });

  it('the server itself refuses to be emptied unless it was warned twice and its time is up', async () => {
    const s = await makeServer('ex-refuse');
    const stub = env.TENANT.get(env.TENANT.idFromName(s.id));
    const expire = (at) => runInDurableObject(stub, (o) => o.expire(at));
    const put = (e) => runInDurableObject(stub, (o) => { o.put('EXPIRY', JSON.stringify(e)); o.load(); });
    expect(await expire(T + 99 * DAY)).toEqual({ error: 'in use' });
    await put({ kind: 'inactive', warned_at: T, delete_at: T + 5 });
    expect(await expire(T + 99 * DAY)).toEqual({ error: 'in use' });
    await put({ kind: 'inactive', warned_at: T, final_at: T, delete_at: T + 5 });
    expect(await expire(T)).toEqual({ error: 'in use' });
    await put({ kind: 'unlinked', warned_at: T, final_at: T, delete_at: T + 5 }); // from before it was linked
    expect(await expire(T + 99 * DAY)).toEqual({ error: 'in use' });
  });

  it('never the site’s first server, or one being copied in', () => {
    const policy = { from: 0, old: [] };
    expect(expiryOf({ first: null, kept: true }, 0, policy, T)).toBe(null);
    expect(expiryOf({ first: 1, last: 1, paused: true }, 0, policy, T)).toBe(null);
  });
});
