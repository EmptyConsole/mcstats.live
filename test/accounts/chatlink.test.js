// Players linking their own Minecraft account to chat from the website (src/accounts/chatlink.js): off until a server's
// admins switch it on, who it lets in, and that another server's word gives the chat log and nothing else.
import { describe, expect, it, vi } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';
import { accountCookie, call, makeServer, newKey, viewerCookie } from '../helpers.js';
import { migrate } from '../../src/core/schema.js';

const ALEX = '00000000-0000-4000-8000-0000000000a1'; // as Mojang gives them
const OFFLINE = '00000000-0000-3000-8000-0000000000a1'; // made up from the name
const set = (s, chat_link, cookie = s.cookie) => call(`/${s.slug}/api/admin/server`, { method: 'POST', cookie, body: { chat_link } });
const me = async (s, cookie) => (await call(`/${s.slug}/api/chat/me`, { cookie })).json();
const answer = (s, cookie, body) => call(`/${s.slug}/api/chat/connect`, { method: 'POST', cookie, body });
const send = async (s, cookie, text = 'hi') => (await call(`/${s.slug}/api/chat/send`, { method: 'POST', cookie, body: { text } })).json();
const inside = (s, fn) => runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), (o, state) => fn(state.storage.sql, o, state));
const roleOf = async (s, email) => (await inside(s, (sql) => sql.exec('SELECT role FROM user_perms WHERE email = ?', email).toArray()))[0]?.role ?? null;

// the server's mod: ask(message) answers as it would in game
async function game(s) {
  const res = await call('/api/ingest/link', { headers: { Upgrade: 'websocket', Authorization: `Bearer ${await newKey(s)}` } });
  const sock = res.webSocket;
  sock.accept();
  const waiting = new Map();
  sock.addEventListener('message', (e) => { try { const m = JSON.parse(e.data); if (m.type === 'ack') waiting.get(m.id)?.(m); } catch { /* pong */ } });
  let n = 0;
  return {
    close: () => sock.close(),
    connect: (uuid, name, email, action = 'connect') => new Promise((resolve) => {
      const id = `a${++n}`;
      waiting.set(id, resolve);
      sock.send(JSON.stringify({ type: 'account', id, action, uuid, name, email }));
    }),
  };
}

describe('the setting', () => {
  it('is off as it comes, and only for the server’s admins', async () => {
    const s = await makeServer('link-setting');
    const state = await (await call(`/${s.slug}/api/admin/server`, { cookie: s.cookie })).json();
    expect(state.chat_link).toEqual({ on: false, who: 'here', groups: [], cracked: false });
    expect((await set(s, { on: true }, await accountCookie('stranger@example.org'))).status).toBe(401);
    expect((await set(s, { on: true }, await viewerCookie(s))).status).toBe(403);
    for (const wrong of ['yes', [], { who: 'all' }, { groups: 'vip' }, { groups: [1] }]) expect((await set(s, wrong)).status, JSON.stringify(wrong)).toBe(400);
    const saved = await (await set(s, { on: true, who: 'any', groups: ['vip', 'vip'], cracked: true })).json();
    expect(saved.chat_link).toEqual({ on: true, who: 'any', groups: ['vip'], cracked: true });
  });

  it('stays on for a server where someone had linked themselves already', async () => {
    const s = await makeServer('link-before');
    const link = await inside(s, (sql, o, state) => {
      const read = () => sql.exec("SELECT value FROM settings WHERE key = 'CHAT_LINK'").toArray()[0]?.value ?? null;
      const again = () => { sql.exec("UPDATE _meta SET value = '22' WHERE key = 'schema_version'"); migrate(state.storage); return read(); };
      const none = again();
      sql.exec("INSERT INTO player_accounts (uuid, name, email, requested_at, confirmed_at) VALUES (?, 'Alex', 'a@example.org', 1, 1)", ALEX);
      return { none, some: again() };
    });
    expect(link).toEqual({ none: null, some: '{"on":true}' });
  });
});

describe('linking on this server', () => {
  it('is refused in game while it’s off, except for the server’s staff', async () => {
    const s = await makeServer('link-off');
    const g = await game(s);
    expect(await g.connect(ALEX, 'Alex', 'alex@example.org')).toMatchObject({ ok: false, error: expect.stringContaining('admin') });
    expect((await call(`/${s.slug}/api/admin/staff`, { method: 'POST', cookie: s.cookie, body: { name: 'Alex', level: 'mod' } })).status).toBe(200);
    expect(await g.connect(ALEX, 'Alex', 'alex@example.org')).toMatchObject({ ok: true });
    g.close();
  });

  it('emails the account, naming the server', async () => {
    const s = await makeServer('link-email');
    await set(s, { on: true });
    const g = await game(s);
    const log = vi.spyOn(console, 'log'); // EMAIL_DEV_LOG prints emails instead of sending them
    try {
      expect(await g.connect(ALEX, 'Alex', 'alex-email@example.org')).toMatchObject({ ok: true, emailed: true });
      const mail = log.mock.calls.map(([line]) => String(line)).find((line) => line.startsWith('email to alex-email@example.org'));
      expect(mail).toContain('Alex asked on Server link-email to connect this email');
    } finally {
      log.mockRestore();
      g.close();
    }
  });

  it('needs its yes while it’s still on', async () => {
    const s = await makeServer('link-late');
    await set(s, { on: true });
    const g = await game(s);
    await g.connect(ALEX, 'Alex', 'alex@example.org');
    await set(s, { on: false });
    const alex = `${await viewerCookie(s)}; ${await accountCookie('alex@example.org')}`;
    expect((await answer(s, alex, { accept: true })).status).toBe(403);
    expect(await roleOf(s, 'alex@example.org')).toBe(null);
    g.close();
  });

  it('makes a member of whoever says yes, and of nobody else', async () => {
    const s = await makeServer('link-join');
    await set(s, { on: true });
    const g = await game(s);
    await g.connect(ALEX, 'Alex', 'alex@example.org');
    const view = await viewerCookie(s);
    const alex = `${view}; ${await accountCookie('alex@example.org')}`, bob = `${view}; ${await accountCookie('bob@example.org')}`;
    expect(await me(s, view)).toMatchObject({ refused: 'signed_out', linking: true, connect: null });
    expect(await me(s, bob)).toMatchObject({ refused: 'not_member', linking: true, connect: null });
    expect(await me(s, alex)).toMatchObject({ refused: 'not_member', connect: { name: 'Alex' } });
    expect((await answer(s, view, { accept: true })).status).toBe(403);
    expect((await answer(s, bob, { accept: true })).status).toBe(404);
    // an account that can't see the server at all
    expect((await answer(s, await accountCookie('alex@example.org'), { accept: true })).status).toBe(401);
    expect(await roleOf(s, 'alex@example.org')).toBe(null);
    expect((await answer(s, alex, { accept: true })).status).toBe(200);
    expect(await roleOf(s, 'alex@example.org')).toBe('member');
    expect(await roleOf(s, 'bob@example.org')).toBe(null);
    expect(await me(s, alex)).toMatchObject({ ign: 'Alex', connected: true, refused: null });
    // and they still chat once it's switched off
    await set(s, { on: false });
    expect(await me(s, alex)).toMatchObject({ ign: 'Alex', linking: false });
    await call(`/${s.slug}/api/mine`, { method: 'POST', cookie: alex, body: { saved: true } });
    // /account says who they are where
    const mine = await (await call('/api/site/mine', { cookie: alex })).json();
    expect(mine.servers.find((r) => r.slug === s.slug)).toMatchObject({ linking: false, player: { name: 'Alex', uuid: ALEX } });
    g.close();
  });

  it('can be only for some LuckPerms groups', async () => {
    const s = await makeServer('link-groups');
    await set(s, { on: true, groups: ['vip'] });
    const g = await game(s);
    await g.connect(ALEX, 'Alex', 'alex@example.org');
    const alex = `${await viewerCookie(s)}; ${await accountCookie('alex@example.org')}`;
    await answer(s, alex, { accept: true });
    expect(await me(s, alex)).toMatchObject({ refused: 'group', blocked: true, ign: null });
    expect(await send(s, alex)).toMatchObject({ reason: 'group' });
    const group = (grp) => inside(s, (sql) => sql.exec("INSERT OR REPLACE INTO player_groups (name, uuid, grp, ts) VALUES ('Alex', ?, ?, 1)", ALEX, grp).toArray());
    await group('default');
    expect(await me(s, alex)).toMatchObject({ refused: 'group' });
    await group('vip');
    expect(await me(s, alex)).toMatchObject({ refused: null, ign: 'Alex' });
    // a player an admin linked isn't held to it
    await group('default');
    await call(`/${s.slug}/api/admin?season=1`, { method: 'POST', cookie: s.cookie, body: { action: 'config.save', emails: [{ email: 'alex@example.org', ign: 'Alex' }] } });
    expect(await me(s, alex)).toMatchObject({ refused: null, ign: 'Alex' });
    g.close();
  });
});

describe('linked on another server', () => {
  // an account linked to a player on its own server, as someone who can look at `s`
  async function linkedOn(slug, uuid, name, email, s) {
    const other = await makeServer(slug);
    await set(other, { on: true });
    const g = await game(other);
    await g.connect(uuid, name, email);
    const cookie = await accountCookie(email);
    expect((await answer(other, `${await viewerCookie(other)}; ${cookie}`, { accept: true })).status).toBe(200);
    return { cookie: `${await viewerCookie(s)}; ${cookie}`, end: () => g.connect(uuid, name, undefined, 'disconnect'), close: g.close };
  }

  it('counts only where that’s switched on, once the account asks', async () => {
    const s = await makeServer('else-here');
    await set(s, { on: true });
    const a = await linkedOn('else-away', ALEX, 'Alex', 'else@example.org', s);
    expect(await me(s, a.cookie)).toMatchObject({ refused: 'not_member', elsewhere: null });
    expect((await answer(s, a.cookie, { elsewhere: true })).status).toBe(404);
    await set(s, { on: true, who: 'any' });
    expect(await me(s, a.cookie)).toMatchObject({ refused: 'not_member', elsewhere: 'Alex', ign: null });
    expect(await roleOf(s, 'else@example.org')).toBe(null);
    expect((await answer(s, a.cookie, { elsewhere: true })).status).toBe(200);
    expect(await roleOf(s, 'else@example.org')).toBe('member');
    expect(await me(s, a.cookie)).toMatchObject({ ign: 'Alex', refused: null });
    // the owner sees who that member chats as
    const roles = await (await call(`/${s.slug}/api/admin/roles`, { cookie: s.cookie })).json();
    expect(roles.users.find((u) => u.email === 'else@example.org').chat_as).toBe('Alex');
    // chat, but not whispers: theirs are private, and this server never saw them
    expect(await send(s, a.cookie, '/w Bob hi')).toMatchObject({ reason: 'command', error: expect.stringContaining('linked on this server') });
    // nothing of it is kept in this server's own links
    expect(await inside(s, (sql) => sql.exec('SELECT COUNT(*) AS n FROM player_accounts').one().n)).toBe(0);
    // ending it there ends it here
    await a.end();
    expect(await me(s, a.cookie)).toMatchObject({ ign: null });
    a.close();
  });

  it('leaves out cracked links unless they’re let in too', async () => {
    const s = await makeServer('else-strict');
    await set(s, { on: true, who: 'any' });
    const a = await linkedOn('else-cracked', OFFLINE, 'Notch', 'notch@example.org', s);
    expect(await me(s, a.cookie)).toMatchObject({ elsewhere: null });
    await set(s, { on: true, who: 'any', cracked: true });
    expect(await me(s, a.cookie)).toMatchObject({ elsewhere: 'Notch' });
    a.close();
  });

  it('never stands in for someone who’s here already, and never makes staff', async () => {
    const s = await makeServer('else-taken');
    await set(s, { on: true, who: 'any' });
    const a = await linkedOn('else-taker', ALEX, 'Alex', 'taker@example.org', s);
    const offered = async () => (await me(s, a.cookie)).elsewhere;
    const run = (q, ...p) => inside(s, (sql) => sql.exec(q, ...p).toArray());
    expect(await offered()).toBe('Alex');
    // another player here with that name
    await run("INSERT INTO players (uuid, name, first_seen) VALUES (?, 'alex', 1)", OFFLINE);
    expect(await offered()).toBe(null);
    await run('DELETE FROM players');
    // linked to someone else, in game or by an admin
    await run("INSERT INTO player_accounts (uuid, name, email, requested_at, confirmed_at) VALUES (?, 'Alex', 'real@example.org', 1, 1)", ALEX);
    expect(await offered()).toBe(null);
    await run('DELETE FROM player_accounts');
    await run("INSERT INTO roster_email (season, email, ign) VALUES (1, 'real@example.org', 'alex')");
    expect(await offered()).toBe(null);
    await run('DELETE FROM roster_email');
    // one of the staff
    expect((await answer(s, a.cookie, { elsewhere: true })).status).toBe(200);
    await call(`/${s.slug}/api/admin/staff`, { method: 'POST', cookie: s.cookie, body: { name: 'Alex', level: 'admin' } });
    expect(await me(s, a.cookie)).toMatchObject({ ign: null });
    expect((await call(`/${s.slug}/api/moderation`, { cookie: a.cookie })).status).toBe(403);
    a.close();
  });
});

// Whoever holds a server's key says who its players are, and anyone can make a server: so how many emails it can have sent
// can't hang on the players it names.
describe('the email a link sends', () => {
  const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

  it('goes to one address a few times a day, whoever asks and however often they disconnect', async () => {
    const a = await makeServer('link-mail-a'), b = await makeServer('link-mail-b');
    const sent = [];
    for (const s of [a, b]) {
      await set(s, { on: true, who: 'here' });
      const g = await game(s);
      for (let n = 0; n < 4; n++) {
        const r = await g.connect(uuid(n), `Player${n}`, 'victim@example.org');
        expect(r).toMatchObject({ ok: true, email: 'victim@example.org' }); // the request is there all the same
        sent.push(r.emailed);
        await g.connect(uuid(n), `Player${n}`, null, 'disconnect');
      }
      g.close();
    }
    expect(sent).toEqual([true, true, true, true, true, false, false, false]);
  });

  it('is counted for the server too, over all addresses', async () => {
    const s = await makeServer('link-mail-many');
    await set(s, { on: true, who: 'here' });
    const { limit } = await import('../../src/core/limiter.js');
    for (let n = 0; n < 199; n++) await limit(env, [[`connect-mail:${s.id}`, 200, 86400]]);
    const g = await game(s);
    expect(await g.connect(uuid(1), 'One', 'one@example.org')).toMatchObject({ ok: true, emailed: true });
    expect(await g.connect(uuid(2), 'Two', 'two@example.org')).toMatchObject({ ok: true, emailed: false });
    g.close();
  });
});
