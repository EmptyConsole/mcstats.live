// Who may send chat from the dashboard, and as whom: what Admin → Players and Roles say, nothing else.
import { describe, expect, it } from 'vitest';
import { env, runInDurableObject, SELF } from 'cloudflare:test';
import { accountCookie, call, makeServer, newKey, ORIGIN, viewerCookie } from '../helpers.js';
import { hashAccountPassword } from '../../src/accounts/password.js';

const me = async (s, cookie) => (await call(`/${s.slug}/api/chat/me`, { cookie })).json();
const save = (s, body) => call(`/${s.slug}/api/admin?season=1`, { method: 'POST', cookie: s.cookie, body: { action: 'config.save', ...body } });
const addMember = (s, email, role = 'member') => call(`/${s.slug}/api/admin/roles`, { method: 'POST', cookie: s.cookie, body: { email, role } });

describe('web chat identity', () => {
  it('says why someone can\'t send: signed out, not a member, or chat turned off', async () => {
    const s = await makeServer('chat-why');
    const send = (cookie) => call(`/${s.slug}/api/chat/send`, { method: 'POST', cookie, body: { text: 'hi' } });
    // in with the server's password only
    const view = await viewerCookie(s);
    expect(await me(s, view)).toMatchObject({ refused: 'signed_out', blocked: true });
    const out = await send(view);
    expect(out.status).toBe(403);
    expect(await out.json()).toMatchObject({ reason: 'signed_out', error: 'Sign in to send messages.' });
    // signed in with an account that isn't one of the server's members
    const stranger = `${view}; ${await accountCookie('stranger@example.org')}`;
    expect(await me(s, stranger)).toMatchObject({ refused: 'not_member', email: null, account: 'stranger@example.org' });
    expect(await (await send(stranger)).json()).toMatchObject({ reason: 'not_member' });
    // the owner isn't stopped at all
    expect(await me(s, s.cookie)).toMatchObject({ refused: null, blocked: false });
  });

  it('follows Admin → Players and Roles', async () => {
    const s = await makeServer('chat-who');
    // the owner, with no player of their own, chats as Admin
    const owner = await me(s, s.cookie);
    expect(owner).toMatchObject({ admin: true, blocked: false });

    // a member whose email isn't linked to a player can't
    expect((await addMember(s, 'steve@example.org')).status).toBe(200);
    const steve = await accountCookie('steve@example.org');
    expect(await me(s, steve)).toMatchObject({ ign: null, admin: false, blocked: false });

    // linked on Admin → Players, they chat as that player, with no team needed
    const saved = await save(s, { emails: [{ email: 'steve@example.org', ign: 'Steve' }] });
    expect(saved.status, await saved.clone().text()).toBe(200);
    expect(await me(s, steve)).toMatchObject({ ign: 'Steve', team: null, admin: false });

    // an admin with no player chats as Admin too
    expect((await addMember(s, 'helper@example.org', 'admin')).status).toBe(200);
    expect(await me(s, await accountCookie('helper@example.org'))).toMatchObject({ admin: true });

    // Roles says the same thing
    const roles = await (await call(`/${s.slug}/api/admin/roles`, { cookie: s.cookie })).json();
    const as = Object.fromEntries(roles.users.map((u) => [u.email, u.chat_as]));
    expect(as['steve@example.org']).toBe('Steve');
    expect(as['helper@example.org']).toBe('@admin');
    expect(as[s.owner]).toBe('@admin');

    // and the Chat tick switched off stops them
    const off = await call(`/${s.slug}/api/admin/roles`, { method: 'POST', cookie: s.cookie,
      body: { email: 'steve@example.org', perms: { view: true, chat: false, admin: false, liveview: false, liveview_op: false } } });
    expect(off.status, await off.clone().text()).toBe(200);
    expect(await me(s, steve)).toMatchObject({ blocked: true, refused: 'blocked', ign: null });
    const roles2 = await off.json();
    expect(roles2.users.find((u) => u.email === 'steve@example.org').chat_as).toBe(null);
  });

  it('Roles picks who chats as Admin, whatever player they have, and puts them back', async () => {
    const s = await makeServer('chat-as');
    const roles = (body) => call(`/${s.slug}/api/admin/roles`, { method: 'POST', cookie: s.cookie, body });
    const row = async (res, email) => (await res.json()).users.find((u) => u.email === email);
    expect((await addMember(s, 'alex@example.org')).status).toBe(200);
    const alex = await accountCookie('alex@example.org');
    await save(s, { emails: [{ email: 'alex@example.org', ign: 'Alex' }] });
    expect(await me(s, alex)).toMatchObject({ ign: 'Alex', admin: false });

    // a member with a player, set to chat as Admin: the player stays linked
    const on = await roles({ email: 'alex@example.org', chat_as: 'admin' });
    expect(on.status, await on.clone().text()).toBe(200);
    expect(await row(on, 'alex@example.org')).toMatchObject({ chat_as: '@admin', chat_admin: true, player: 'Alex' });
    expect(await me(s, alex)).toMatchObject({ ign: null, admin: true });
    // saving Players again doesn't undo it
    await save(s, { emails: [{ email: 'alex@example.org', ign: 'Alex' }] });
    expect(await me(s, alex)).toMatchObject({ admin: true });

    const off = await roles({ email: 'alex@example.org', chat_as: 'player' });
    expect(await row(off, 'alex@example.org')).toMatchObject({ chat_as: 'Alex', chat_admin: false });
    expect(await me(s, alex)).toMatchObject({ ign: 'Alex', admin: false });

    // a member with no player can be given Admin too; the owner's own can be set (it isn't access)
    expect((await addMember(s, 'mod@example.org')).status).toBe(200);
    expect(await row(await roles({ email: 'mod@example.org', chat_as: 'admin' }), 'mod@example.org')).toMatchObject({ chat_as: '@admin' });
    expect((await roles({ email: s.owner, chat_as: 'admin' })).status).toBe(200);
    // not for someone who isn't a member; an admin can set it too
    expect((await roles({ email: 'stranger@example.org', chat_as: 'admin' })).status).toBe(400);
    expect((await roles({ email: 'alex@example.org', chat_as: 'everyone' })).status).toBe(400);
    expect((await addMember(s, 'helper@example.org', 'admin')).status).toBe(200);
    expect((await call(`/${s.slug}/api/admin/roles`, { method: 'POST', cookie: await accountCookie('helper@example.org'), body: { email: 'alex@example.org', chat_as: 'admin' } })).status).toBe(200);
  });
  it('connects a player from in game once that account says yes (/mcstats connect)', async () => {
    const s = await makeServer('chat-connect');
    const key = await newKey(s);
    expect((await call(`/${s.slug}/api/admin/server`, { method: 'POST', cookie: s.cookie, body: { chat_link: { on: true } } })).status).toBe(200);
    const res = await call('/api/ingest/link', { headers: { Upgrade: 'websocket', Authorization: `Bearer ${key}` } });
    expect(res.status).toBe(101);
    const sock = res.webSocket;
    sock.accept();
    const answers = new Map();
    sock.addEventListener('message', (e) => {
      try {
        const m = JSON.parse(e.data);
        if (m.type === 'ack') answers.get(m.id)?.(m);
      } catch { /* pong */ }
    });
    let n = 0;
    const ask = (m) => new Promise((resolve) => {
      const id = `acct-${++n}`;
      answers.set(id, resolve);
      sock.send(JSON.stringify({ type: 'account', id, ...m }));
    });
    const uuid = '00000000-0000-4000-8000-0000000000aa';
    const connect = (cookie, accept) => call(`/${s.slug}/api/chat/connect`, { method: 'POST', cookie, body: { accept } });

    expect(await ask({ action: 'status', uuid, name: 'Alex' })).toMatchObject({ ok: true, email: null, confirmed: false });
    expect(await ask({ action: 'connect', uuid, name: 'Alex', email: 'not an email' })).toMatchObject({ ok: false });
    expect(await ask({ action: 'connect', uuid, name: 'Alex', email: 'Alex@Example.org' })).toMatchObject({ ok: true, email: 'alex@example.org', confirmed: false });

    // asking does nothing by itself: the account sees the request, and nobody else can answer it
    expect((await addMember(s, 'alex@example.org')).status).toBe(200);
    expect((await addMember(s, 'bob@example.org')).status).toBe(200);
    const alex = await accountCookie('alex@example.org');
    const bob = await accountCookie('bob@example.org');
    expect(await me(s, alex)).toMatchObject({ ign: null, connect: { name: 'Alex' } });
    expect(await me(s, bob)).toMatchObject({ connect: null });
    expect((await connect(bob, true)).status).toBe(404);

    // the yes: Alex's account chats as Alex, and the admin page shows it on the player
    expect((await connect(alex, true)).status).toBe(200);
    expect(await me(s, alex)).toMatchObject({ ign: 'Alex', connected: true, connect: null });
    // and the account's picture is Alex's head now (src/accounts/picture.js), on every page
    const head = async () => (await (await call('/api/account/me', { cookie: alex })).json()).picture;
    expect(await head()).toMatchObject({ kind: 'minecraft', name: 'Alex', uuid: uuid.replace(/-/g, '') });
    expect(await ask({ action: 'status', uuid, name: 'Alex' })).toMatchObject({ ok: true, email: 'alex@example.org', confirmed: true });
    const state = await (await call(`/${s.slug}/api/admin?season=1`, { cookie: s.cookie })).json();
    expect(state.connected).toEqual([expect.objectContaining({ uuid, name: 'Alex', email: 'alex@example.org' })]);
    const roles = await (await call(`/${s.slug}/api/admin/roles`, { cookie: s.cookie })).json();
    expect(roles.users.find((u) => u.email === 'alex@example.org').chat_as).toBe('Alex');

    // Admin → Players' own emails still come first
    expect((await save(s, { emails: [{ email: 'alex@example.org', ign: 'Steve' }] })).status).toBe(200);
    expect(await me(s, alex)).toMatchObject({ ign: 'Steve' });
    expect((await save(s, { emails: [] })).status).toBe(200);

    // the player disconnects in game; an admin can too
    expect(await ask({ action: 'disconnect', uuid, name: 'Alex' })).toMatchObject({ ok: true, had: 'alex@example.org' });
    expect((await head()).kind).toBe('letter');
    expect(await me(s, alex)).toMatchObject({ ign: null, connected: false });
    await ask({ action: 'connect', uuid, name: 'Alex', email: 'alex@example.org' });
    expect((await connect(alex, true)).status).toBe(200);
    expect((await head()).kind).toBe('minecraft');
    const off = await call(`/${s.slug}/api/admin?season=1`, { method: 'POST', cookie: s.cookie, body: { action: 'account.disconnect', uuid } });
    expect(off.status, await off.clone().text()).toBe(200);
    expect((await head()).kind).toBe('letter');
    expect(await me(s, alex)).toMatchObject({ ign: null });

    // saying no ends the request
    await ask({ action: 'connect', uuid, name: 'Alex', email: 'alex@example.org' });
    expect((await connect(alex, false)).status).toBe(200);
    expect(await me(s, alex)).toMatchObject({ ign: null, connect: null });
    sock.close();
  });
});

describe('making an owner', () => {
  it('needs the account password of whoever does it, and can’t be undone from the page', async () => {
    const s = await makeServer('own-more');
    await env.DIRECTORY.prepare('UPDATE accounts SET pw_hash = ? WHERE email = ?').bind(await hashAccountPassword(env, 'the-owners-password'), s.owner).run();
    const roles = (body, cookie = s.cookie) => call(`/${s.slug}/api/admin/roles`, { method: 'POST', cookie, body });
    expect((await addMember(s, 'second@example.org', 'admin')).status).toBe(200);
    const second = await accountCookie('second@example.org');

    // no password, a wrong one, someone else's: nothing changes
    expect((await roles({ email: 'second@example.org', role: 'owner' })).status).toBe(400);
    const wrong = await roles({ email: 'second@example.org', role: 'owner', password: 'not-the-password' });
    expect(wrong.status).toBe(403);
    expect(await wrong.json()).toMatchObject({ field: 'password' });
    // an admin has the Roles tab, but can't make owners, themselves included, or change one
    expect((await call(`/${s.slug}/api/admin/roles`, { cookie: second })).status).toBe(200);
    const self = await roles({ email: 'second@example.org', role: 'owner', password: 'the-owners-password' }, second);
    expect(self.status).toBe(403);
    expect(await self.json()).toMatchObject({ error: 'Only an owner can make someone an owner.' });
    expect((await roles({ email: s.owner, role: 'member' }, second)).status).toBe(400);
    expect((await roles({ email: s.owner, remove: true }, second)).status).toBe(400);
    expect((await (await call(`/${s.slug}/api/me`, { cookie: second })).json())).toMatchObject({ super: true, owner: false });

    const ok = await roles({ email: 'second@example.org', role: 'owner', password: 'the-owners-password' });
    expect(ok.status, await ok.clone().text()).toBe(200);
    expect((await ok.json()).users.find((u) => u.email === 'second@example.org')).toMatchObject({ role: 'owner', custom: false });
    // the new owner can make owners too
    expect((await (await call(`/${s.slug}/api/me`, { cookie: second })).json())).toMatchObject({ super: true, owner: true });
    // and stays one
    expect((await roles({ email: 'second@example.org', role: 'admin' })).status).toBe(400);
    expect((await roles({ email: 'second@example.org', remove: true })).status).toBe(400);
    // someone who was never a member can be made one straight away
    expect((await roles({ email: 'third@example.org', role: 'owner', password: 'the-owners-password' })).status).toBe(200);
  });

  it('stops taking guesses at the password', async () => {
    const s = await makeServer('own-guess');
    await env.DIRECTORY.prepare('UPDATE accounts SET pw_hash = ? WHERE email = ?').bind(await hashAccountPassword(env, 'the-owners-password'), s.owner).run();
    const roles = (body) => call(`/${s.slug}/api/admin/roles`, { method: 'POST', cookie: s.cookie, body });
    for (let i = 0; i < 5; i++) expect((await roles({ email: 'x@example.org', role: 'owner', password: `guess-${i}` })).status).toBe(403);
    expect((await roles({ email: 'x@example.org', role: 'owner', password: 'the-owners-password' })).status).toBe(429);
  });
});

describe('web chat turned off on the server', () => {
  // an upload from the mod, saying (mod 2.7.0) whether its web chat is on; undefined: an older mod, saying nothing
  const online = (key, webChat) => SELF.fetch(`${ORIGIN}/api/ingest/online`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(webChat ? { 'X-MCS-Web-Chat': webChat } : {}) },
    body: JSON.stringify({ players: [] }),
  });

  it('says the admin turned it off, not that the server isn\'t connected', async () => {
    const s = await makeServer('chat-off');
    const key = await newKey(s);
    // nothing heard yet: just not connected
    expect(await me(s, s.cookie)).toMatchObject({ linked: false, off: false });

    expect((await online(key, 'off')).status).toBe(200);
    expect(await me(s, s.cookie)).toMatchObject({ linked: false, off: true });
    const sent = await call(`/${s.slug}/api/chat/send`, { method: 'POST', cookie: s.cookie, body: { text: 'hi' } });
    expect(sent.status).toBe(503);
    expect(await sent.json()).toMatchObject({ reason: 'off', error: expect.stringContaining('turned web chat off') });
    // the admin page's connection card, Liveview and the Roles page say so too
    const admin = await (await call(`/${s.slug}/api/admin?season=1`, { cookie: s.cookie })).json();
    expect(admin.link).toMatchObject({ linked: false, off: true });
    const live = await (await call(`/${s.slug}/api/liveview`, { cookie: s.cookie })).json();
    expect(live.server).toMatchObject({ linked: false, chat_off: true });
    const unlock = await call(`/${s.slug}/api/liveview/unlock`, { method: 'POST', cookie: s.cookie, body: { level: 'viewer', key: 'whatever' } });
    expect(unlock.status).toBe(409);
    expect(await unlock.json()).toMatchObject({ reason: 'off' });
    const roles = await (await call(`/${s.slug}/api/admin/roles`, { cookie: s.cookie })).json();
    expect(roles).toMatchObject({ linked: false, chat_off: true });

    // someone who can't chat here is told why, not about the server
    expect(await me(s, `${await viewerCookie(s)}; ${await accountCookie('stranger@example.org')}`)).toMatchObject({ refused: 'not_member', off: false });

    // switched back on: back to "not connected" until the mod connects
    expect((await online(key, 'on')).status).toBe(200);
    expect(await me(s, s.cookie)).toMatchObject({ linked: false, off: false });
    const again = await call(`/${s.slug}/api/chat/send`, { method: 'POST', cookie: s.cookie, body: { text: 'hi' } });
    expect(await again.json()).toMatchObject({ reason: 'offline' });
  });

  it('every upload that gets in says where the server’s page is, for the mod’s notice (mod 2.7.1)', async () => {
    const s = await makeServer('chat-off-page');
    const key = await newKey(s);
    const res = await online(key, 'off');
    expect(res.status).toBe(200);
    expect(res.headers.get('X-MCS-Page')).toMatch(/^https:\/\/[a-z0-9.-]+\/chat-off-page\/$/);
    // the chat upload too, not only the online list
    const chat = await SELF.fetch(`${ORIGIN}/api/ingest/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: [] }),
    });
    expect(chat.headers.get('X-MCS-Page')).toMatch(/^https:\/\/[a-z0-9.-]+\/chat-off-page\/$/);
    // and nothing about any server for a key that doesn't get in
    const wrong = await online(`mcs_${s.id}_${'x'.repeat(40)}`, 'off');
    expect(wrong.status).toBe(401);
    expect(wrong.headers.get('X-MCS-Page')).toBe(null);
  });

  it('forgets it when an older mod says nothing, or the mod stops uploading', async () => {
    const s = await makeServer('chat-off-old');
    const key = await newKey(s);
    await online(key, 'off');
    expect(await me(s, s.cookie)).toMatchObject({ off: true });
    await online(key);
    expect(await me(s, s.cookie)).toMatchObject({ off: false });

    // last said off long ago: the server may just be down, so it's "not connected" again
    await online(key, 'off');
    expect(await me(s, s.cookie)).toMatchObject({ off: true });
    const stub = env.TENANT.get(env.TENANT.idFromName(s.id));
    await stub.put('WEB_CHAT_OFF', Math.floor(Date.now() / 1000) - 3600);
    await stub.load();
    expect(await me(s, s.cookie)).toMatchObject({ off: false });
  });

  it('a mod from 2.8.0 that isn\'t connected with web chat off has Liveview off in its config, and is told so', async () => {
    const s = await makeServer('chat-off-lvoff');
    const key = await newKey(s);
    const up = await SELF.fetch(`${ORIGIN}/api/ingest/online`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-MCS-Web-Chat': 'off', 'User-Agent': 'mcstats-chat/2.11.0 (Minecraft 26.2) Paper' },
      body: JSON.stringify({ players: [] }),
    });
    expect(up.status).toBe(200);
    // the version reaches ServerLink in the background
    let live;
    for (let i = 0; i < 50; i++) {
      live = await (await call(`/${s.slug}/api/liveview`, { cookie: s.cookie })).json();
      if (live.server.version) break;
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(live.server).toMatchObject({ linked: false, chat_off: false, lv_off: true, version: '2.11.0', edition: 'paper' });
    const unlock = await call(`/${s.slug}/api/liveview/unlock`, { method: 'POST', cookie: s.cookie, body: { level: 'viewer', key: 'whatever' } });
    expect(unlock.status).toBe(409);
    expect(await unlock.json()).toMatchObject({ reason: 'off', error: expect.stringContaining('liveview=false') });
    const roles = await (await call(`/${s.slug}/api/admin/roles`, { cookie: s.cookie })).json();
    expect(roles).toMatchObject({ linked: false, chat_off: false, lv_off: true });
  });

  it('a 2.8.0 mod connects for Liveview only: chat is refused, Liveview works', async () => {
    const s = await makeServer('chat-off-live');
    const key = await newKey(s);
    const res = await call('/api/ingest/link', { headers: {
      Upgrade: 'websocket', Authorization: `Bearer ${key}`, 'User-Agent': 'mcstats-chat/2.8.0 (Minecraft 26.2)', 'X-MCS-Web-Chat': 'off',
    } });
    expect(res.status).toBe(101);
    const sock = res.webSocket;
    const got = [];
    sock.addEventListener('message', (e) => { try { got.push(JSON.parse(e.data)); } catch { /* pong */ } });
    sock.accept();
    sock.send(JSON.stringify({ type: 'liveview', enabled: true, control: false, viewer_key: 'abcd1234', control_key: null, access: {} }));
    // the mod's own Liveview message is kept once the object has had it
    let live;
    for (let i = 0; i < 50; i++) {
      live = await (await call(`/${s.slug}/api/liveview`, { cookie: s.cookie })).json();
      if (live.server.liveview) break;
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(live.server).toMatchObject({ linked: true, chat_off: false, liveview: true });

    // chat can't reach the game, and says why; nothing is sent down to the mod
    expect(await me(s, s.cookie)).toMatchObject({ linked: false, off: true });
    const sent = await call(`/${s.slug}/api/chat/send`, { method: 'POST', cookie: s.cookie, body: { text: 'hi' } });
    expect(sent.status).toBe(503);
    expect(await sent.json()).toMatchObject({ reason: 'off', error: expect.stringContaining('turned web chat off') });
    expect(got.some((m) => m.type === 'say')).toBe(false);
    // the admin page's card: connected, with web chat off
    const admin = await (await call(`/${s.slug}/api/admin?season=1`, { cookie: s.cookie })).json();
    expect(admin.link).toMatchObject({ linked: true, off: true, chat_off: true });
    sock.close();
  });

  it('someone the server let in by email may watch Liveview though no viewer key was ever made', async () => {
    const s = await makeServer('lv-nokey');
    const key = await newKey(s);
    const res = await call('/api/ingest/link', { headers: { Upgrade: 'websocket', Authorization: `Bearer ${key}`, 'User-Agent': 'mcstats-chat/2.19.0 (Minecraft 26.2) Paper' } });
    expect(res.status).toBe(101);
    const sock = res.webSocket;
    sock.accept();
    // /liveview access viewer owner-lv-nokey@example.org, and no /liveview key ever
    sock.send(JSON.stringify({ type: 'liveview', enabled: true, control: false, viewer_key: null, control_key: null, access: { 'owner-lv-nokey@example.org': 'viewer' } }));
    let live;
    for (let i = 0; i < 50; i++) {
      live = await (await call(`/${s.slug}/api/liveview`, { cookie: s.cookie })).json();
      if (live.server.liveview) break;
      await new Promise((r) => setTimeout(r, 10));
    }
    // (the page opens on view, before it asks whether a key exists: public/js/dashboard/liveview.js gateFor)
    expect(live.server).toMatchObject({ linked: true, liveview: true, keys: { viewer: false, control: false } });
    expect(live).toMatchObject({ view: true, control: false });
    // an admin the server didn't name may not
    expect((await addMember(s, 'other-admin@example.org', 'admin')).status).toBe(200);
    const other = await (await call(`/${s.slug}/api/liveview`, { cookie: await accountCookie('other-admin@example.org') })).json();
    expect(other).toMatchObject({ view: false, control: false });
    sock.close();
  });

  it('a mod from 2.22.0 goes by the ticks on Roles alone, and losing one ends what is open', async () => {
    const s = await makeServer('lv-roles');
    const key = await newKey(s);
    const wait = async (ok) => { for (let i = 0; i < 100 && !(await ok()); i++) await new Promise((r) => setTimeout(r, 10)); };
    const socket = async (path) => {
      const res = await call(path, { headers: { Upgrade: 'websocket', Authorization: `Bearer ${key}`, 'User-Agent': 'mcstats-chat/2.22.0 (Minecraft 26.2)' } });
      expect(res.status).toBe(101);
      res.webSocket.accept();
      return res.webSocket;
    };
    const sock = await socket('/api/ingest/link');
    const say = (more) => sock.send(JSON.stringify({ type: 'liveview', roles: true, enabled: true, control: true, viewer_key: null, control_key: null, access: {}, ...more }));
    say();
    const state = async (cookie) => (await call(`/${s.slug}/api/liveview`, { cookie })).json();
    await wait(async () => (await state(s.cookie)).server.liveview);
    expect(await state(s.cookie)).toMatchObject({ server: { roles: true }, view: true, control: true });

    // an admin gets in with no key; a member doesn't until they're ticked, and then only as far as the ticks say
    const email = 'lv-roles-member@example.org';
    expect((await addMember(s, 'lv-roles-admin@example.org', 'admin')).status).toBe(200);
    expect(await state(await accountCookie('lv-roles-admin@example.org'))).toMatchObject({ view: true, control: true });
    expect((await addMember(s, email, 'member')).status).toBe(200);
    const cookie = await accountCookie(email);
    expect((await call(`/${s.slug}/api/liveview`, { cookie })).status).toBe(403);
    const tick = async (liveview, liveview_op) => (await call(`/${s.slug}/api/admin/roles`, { method: 'POST', cookie: s.cookie,
      body: { email, perms: { view: true, chat: true, admin: false, liveview, liveview_op } } })).json();
    const roles = await tick(true, false);
    expect(roles).toMatchObject({ lv_roles: { enabled: true } });
    expect(roles.users.find((u) => u.email === email).server).toBe('viewer');
    expect(await state(cookie)).toMatchObject({ view: true, control: false, may_control: false });
    // someone with no account here, and one who isn't a member, are still refused
    expect((await call(`/${s.slug}/api/liveview`)).ok).toBe(false);
    expect((await call(`/${s.slug}/api/liveview`, { cookie: await accountCookie('lv-stranger@example.org') })).ok).toBe(false);

    // liveview_control=false on the server still turns controls off for everyone
    say({ control: false });
    await wait(async () => !(await state(s.cookie)).control);
    expect(await state(s.cookie)).toMatchObject({ view: true, control: false });
    say();
    await wait(async () => (await state(s.cookie)).control);

    // watching with controls on, then losing the ticks one at a time
    await tick(true, true);
    const relay = env.LIVEVIEW.get(env.LIVEVIEW.idFromName(s.id));
    const mod = await socket('/api/ingest/liveview');
    const told = [];
    mod.addEventListener('message', (e) => told.push(e.data));
    const opened = await call(`/${s.slug}/api/liveview/ws`, { cookie, headers: { Upgrade: 'websocket', Origin: ORIGIN } });
    expect(opened.status).toBe(101);
    const page = opened.webSocket;
    const seen = [];
    let closed = null;
    page.addEventListener('message', (e) => seen.push(JSON.parse(e.data)));
    page.addEventListener('close', (e) => { closed = e.code; });
    page.accept();
    page.send(JSON.stringify({ type: 'arm', on: true }));
    await wait(() => seen.some((m) => m.type === 'armed'));
    expect(seen).toContainEqual({ type: 'armed', on: true });

    const due = () => runInDurableObject(relay, (o) => { o.checked = 0; });
    await tick(true, false);
    await due();
    mod.send('ping');
    await wait(() => seen.some((m) => m.type === 'armed' && !m.on));
    expect(seen).toContainEqual({ type: 'armed', on: false, reason: 'not_allowed' });
    expect(told).toContain('c{"v":1,"on":false}');
    expect(closed).toBe(null);
    await tick(false, false);
    await due();
    mod.send('ping');
    await wait(() => closed);
    expect(closed).toBe(4403);
    expect(told).toContain('g1');
    mod.close();
    sock.close();
  });
});

describe('testing the mod connection (Admin → Connections)', () => {
  const online = (key) => SELF.fetch(`${ORIGIN}/api/ingest/online`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-MCS-Web-Chat': 'off' },
    body: JSON.stringify({ players: [] }),
  });
  const test = (s, cookie = s.cookie) => call(`/${s.slug}/api/admin?season=1`, { method: 'POST', cookie, body: { action: 'link.test' } });

  it('passes on the uploads alone, with web chat off and no live link', async () => {
    const s = await makeServer('link-test-up');
    const key = await newKey(s);
    expect((await online(key)).status).toBe(200);
    const res = await test(s);
    expect(res.status).toBe(200);
    const t = await res.json();
    expect(t.uploads).toMatchObject({ ok: true, path: '/api/ingest/online' });
    expect(t.probe).toMatchObject({ ok: false });
    expect(t.link).toMatchObject({ linked: false, off: true });
    // the admin page shows the uploads arriving too
    const admin = await (await call(`/${s.slug}/api/admin?season=1`, { cookie: s.cookie })).json();
    expect(admin.uploads.ago).toBeLessThan(5);
  });

  it('waits for the mod\'s next upload when it hasn\'t heard one lately', async () => {
    const s = await makeServer('link-test-wait');
    const key = await newKey(s);
    const pending = test(s);
    await new Promise((r) => setTimeout(r, 300));
    expect((await online(key)).status).toBe(200);
    const t = await (await pending).json();
    expect(t.uploads).toMatchObject({ ok: true });
  });

  it('is for the server\'s admins only', async () => {
    const s = await makeServer('link-test-who');
    expect((await test(s, await viewerCookie(s))).status).toBe(403);
    expect((await test(s, `${await viewerCookie(s)}; ${await accountCookie('stranger@example.org')}`)).status).toBe(403);
    expect((await addMember(s, 'member@example.org')).status).toBe(200);
    expect((await test(s, `${await viewerCookie(s)}; ${await accountCookie('member@example.org')}`)).status).toBe(403);
  });
});
