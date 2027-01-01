// What a server's Tenant passes on as the mod uploads (src/live/tell.js): new chat goes to open pages with its lines, but only to
// those who may still look, and what nobody would notice isn't sent at all, since each call between objects is a billed request.
import { describe, expect, it } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';
import { call, chatEvent, idCookie, makeServer, newKey, upload, viewerCookie } from '../helpers.js';

const tenant = (s) => env.TENANT.get(env.TENANT.idFromName(s.id));
const presence = (s) => env.PRESENCE.get(env.PRESENCE.idFromName(s.id));
const live = (s, fn) => runInDurableObject(tenant(s), (o) => fn(o.live, o));
const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const STEVE = { uuid: '00000000-0000-4000-8000-0000000000c1', name: 'Steve' };
const list = async (key, players) => {
  const res = await upload(key, null, { path: '/api/ingest/online', body: { players } });
  expect(res.status).toBe(200);
  return res.json();
};
const say = async (key, ...texts) => expect((await upload(key, texts.map((t) => (typeof t === 'string' ? chatEvent(t) : t)))).status).toBe(200);
// The next chat may go at once, as if the last went a while ago.
const rested = (s) => live(s, (l) => { l.sentAt = 0; });

async function open(s, cookie) {
  const res = await call(`/${s.slug}/api/live`, { headers: { Upgrade: 'websocket', Cookie: cookie } });
  expect(res.status).toBe(101);
  const all = [];
  res.webSocket.addEventListener('message', (e) => { all.push(JSON.parse(e.data)); });
  res.webSocket.accept();
  return { all, chat: () => all.filter((m) => m.type === 'chat'), lists: () => all.filter((m) => m.type === 'presence'), close: () => res.webSocket.close(1000) };
}
// Counts what Presence is told, by path.
const count = (s) => runInDurableObject(presence(s), (o) => {
  o.told = {};
  const was = o.fetch.bind(o);
  o.fetch = (req) => { const p = new URL(req.url).pathname; o.told[p] = (o.told[p] || 0) + 1; return was(req); };
});
const told = (s) => runInDurableObject(presence(s), (o) => ({ ...o.told }));

describe('new chat', () => {
  it('reaches an open page with its lines, as /api/chat gives them, without those the rules hide', async () => {
    const s = await makeServer('tell-lines'), key = await newKey(s), cookie = await viewerCookie(s);
    await say(key, 'before');
    const page = await open(s, cookie);
    await rested(s);
    await runInDurableObject(tenant(s), (_o, st) => st.storage.sql.exec("INSERT INTO chat (event_id, ts_ms, kind, name, text, hidden) VALUES ('hid', ?, 'chat', 'Steve', 'secret', 1)", Date.now()));
    await say(key, 'one', 'two');
    await settle();
    const [m] = page.chat();
    expect(m.messages.map((x) => x.text)).toEqual(['one', 'two']);
    expect(JSON.stringify(page.all)).not.toContain('secret');
    const asked = await (await call(`/${s.slug}/api/chat?season=1&since_id=${m.from}`, { cookie })).json();
    expect(asked.messages).toEqual(m.messages);
    expect(asked.max_id).toBe(m.max_id);
    page.close();
  });

  it('logged in quick succession goes out together, with nothing missing between', async () => {
    const s = await makeServer('tell-burst'), key = await newKey(s), page = await open(s, await viewerCookie(s));
    for (const t of ['a', 'b', 'c']) await say(key, t);
    await settle();
    expect(page.chat().length).toBe(1);
    await live(s, (l, o) => l.send(o.serverEnv()));
    await settle();
    const [first, second] = page.chat();
    expect([first, second].map((m) => m.messages.map((x) => x.text).join())).toEqual(['a', 'b,c']);
    expect(second.from).toBe(first.max_id);
    page.close();
  });

  it('isn’t passed on while no page is open, but joins and leaves are', async () => {
    const s = await makeServer('tell-nobody'), key = await newKey(s);
    await list(key, [STEVE]); // (Presence answers that there are no pages)
    await count(s);
    await rested(s);
    await say(key, 'hello?');
    expect(await told(s)).toEqual({});
    await say(key, chatEvent('Steve left the game', { kind: 'leave', ...STEVE }));
    expect(await told(s)).toEqual({ '/events': 1 });
  });

  it('comes to a page that opens after there were none', async () => {
    const s = await makeServer('tell-opens'), key = await newKey(s);
    await list(key, []);
    const page = await open(s, await viewerCookie(s));
    await say(key, 'welcome');
    await settle();
    expect(page.chat()[0].messages[0].text).toBe('welcome');
    page.close();
  });

  const refused = async (s, key, page, text) => {
    await rested(s);
    await say(key, text);
    await settle();
    expect(page.chat().at(-1)).toEqual({ type: 'chat', renew: true });
    expect(JSON.stringify(page.all)).not.toContain(text);
  };

  it('isn’t sent to a page whose viewer joined with a password that has changed', async () => {
    const s = await makeServer('tell-password'), key = await newKey(s), page = await open(s, await viewerCookie(s));
    const res = await call(`/${s.slug}/api/admin/server`, { method: 'POST', cookie: s.cookie, body: { password: 'another-secret-1', confirm: 'another-secret-1' } });
    expect(res.status, await res.clone().text()).toBe(200);
    await refused(s, key, page, 'after the new password');
    page.close();
  });

  it('isn’t sent to a member who was removed', async () => {
    const s = await makeServer('tell-removed'), key = await newKey(s), email = 'gone@example.org';
    await runInDurableObject(tenant(s), (o) => o.addMember(email, 'member', s.owner));
    const page = await open(s, await idCookie(s, email));
    await rested(s);
    await say(key, 'while a member');
    await settle();
    expect(page.chat()[0].messages[0].text).toBe('while a member');
    await runInDurableObject(tenant(s), (_o, st) => st.storage.sql.exec('DELETE FROM user_perms WHERE email = ?', email));
    await refused(s, key, page, 'after they were removed');
    page.close();
  });

  it('isn’t sent to a page that was let in more than half an hour ago', async () => {
    const s = await makeServer('tell-old'), key = await newKey(s), page = await open(s, await viewerCookie(s));
    await runInDurableObject(presence(s), (_o, st) => { for (const ws of st.getWebSockets()) ws.serializeAttachment({ ...ws.deserializeAttachment(), at: Date.now() - 31 * 60_000 }); });
    await refused(s, key, page, 'much later');
    page.close();
  });
});

describe('who’s online', () => {
  it('goes to Presence when it changes, and every other time when it doesn’t', async () => {
    const s = await makeServer('tell-list'), key = await newKey(s), page = await open(s, await viewerCookie(s));
    await count(s);
    await list(key, [STEVE]);
    await list(key, [STEVE]);
    expect(await told(s)).toEqual({ '/report': 1 });
    await live(s, (l) => { for (const x of l.lists.values()) x.at -= 40_000; });
    await list(key, [STEVE]);
    expect(await told(s)).toEqual({ '/report': 2 });
    await list(key, []);
    expect(await told(s)).toEqual({ '/report': 3 });
    page.close();
  });

  it('isn’t passed on while no page is open, and a page that opens then gets who’s on now', async () => {
    const s = await makeServer('tell-quiet'), key = await newKey(s), ALEX = { uuid: '00000000-0000-4000-8000-0000000000c2', name: 'Alex' };
    await list(key, [STEVE]); // (Presence answers that there are no pages)
    await count(s);
    await settle(1100); // (stored lists are timed to the second)
    await list(key, [ALEX]);
    expect(await told(s)).toEqual({});
    const page = await open(s, await viewerCookie(s));
    await settle();
    expect(page.lists()[0]).toMatchObject({ fresh: true, up: true });
    expect(page.lists()[0].players.map((p) => p.name)).toEqual(['Alex']);
    await list(key, [ALEX, STEVE]); // and what changes from then on
    await settle();
    expect(page.lists().at(-1).players.map((p) => p.name).sort()).toEqual(['Alex', 'Steve']);
    page.close();
  });

  it('is known for a whisper while no page is open, on every server of a network', async () => {
    const s = await makeServer('tell-state'), key = await newKey(s);
    const on = async (backend, players) => expect((await upload(key, null, { path: '/api/ingest/online', headers: { 'X-MCS-Backend': backend }, body: { players } })).status).toBe(200);
    const ALEX = { uuid: '00000000-0000-4000-8000-0000000000c2', name: 'Alex' };
    await on('lobby', []);
    await settle(1100);
    await on('lobby', [STEVE]);
    await on('survival', [ALEX]);
    const state = await (await presence(s).fetch('https://presence/state')).json();
    expect(state.where).toEqual({ Steve: 'lobby', Alex: 'survival' });
  });

  it('is sent again after a join or leave line, whatever it says', async () => {
    const s = await makeServer('tell-after'), key = await newKey(s);
    await list(key, [STEVE]);
    const page = await open(s, await viewerCookie(s));
    await say(key, chatEvent('Steve left the game', { kind: 'leave', ...STEVE, ts: Date.now() + 1000 }));
    await count(s);
    await list(key, [STEVE]);
    expect(await told(s)).toEqual({ '/report': 1 });
    page.close();
  });
});

describe('the web chat connection', () => {
  it('is asked about once a minute while it’s up, and every time while it isn’t', async () => {
    const s = await makeServer('tell-link'), key = await newKey(s);
    const asks = (l) => l.links.get('')?.at;
    expect((await list(key, [])).link).toBe(false);
    const first = await live(s, asks);
    await settle(5);
    await list(key, []);
    expect(await live(s, asks)).toBeGreaterThan(first);
    await live(s, (l) => l.links.set('', { linked: true, at: Date.now() }));
    expect((await list(key, [])).link).toBe(true); // (as it last was)
    await live(s, (l) => l.links.set('', { linked: true, at: Date.now() - 56_000 }));
    expect((await list(key, [])).link).toBe(false);
  });
});
