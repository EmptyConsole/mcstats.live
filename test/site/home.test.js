// The home page's example server (src/site/home.js): what it shows of it, and who may talk in its chat from there.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';
import { accountCookie, call, chatEvent, makeServer, newKey, upload } from '../helpers.js';
import { ageHome, forgetHome } from '../../src/site/home.js';
import { fightsOf } from '../../src/stats/homesummary.js';

const PLAYER = env.HOME_PLAYER;
let s, key;
const setPublic = (on) => env.TENANT.get(env.TENANT.idFromName(s.id)).updateSettings({ PUBLIC: on ? '1' : '0' });
const clearKept = async () => {
  forgetHome();
  for (const part of ['now', 'rest']) await caches.default.delete(`https://home.mcstats.internal/v1/${s.id}/${part}`);
};

beforeAll(async () => {
  s = await makeServer(env.HOME_SERVER);
  key = await newKey(s);
  const t = Date.now();
  const res = await upload(key, [
    chatEvent('Smug joined the game', { kind: 'join', name: 'Smug', uuid: PLAYER, ts: t - 5000 }),
    chatEvent('hello </script><b>', { name: 'Smug', uuid: PLAYER, ts: t - 4000 }),
    chatEvent('Alex was slain by Smug', { kind: 'death', name: 'Alex', ts: t - 3000, death: { killer: 'Smug', cause: 'melee' } }),
  ]);
  expect(res.status).toBe(200);
});
beforeEach(async () => { await setPublic(true); await clearKept(); });

describe('the home page’s example server', () => {
  it('puts its public stats on the page, safely', async () => {
    const d = await (await call('/api/site/home')).json();
    expect(d).toMatchObject({ base: `/${env.HOME_SERVER}`, name: s.slug ? `Server ${s.slug}` : '' });
    expect(d.now.chat.map((m) => m.text)).toContain('hello </script><b>');
    expect(d.now.feed.map((m) => m.kind)).toEqual(['join', 'death']); // never what's said
    expect(d.deaths[0].name).toBe('Alex');
    // counted from the same death log everyone sees, as the combat page counts it
    expect(d.fights).toMatchObject([{ name: 'Smug', kills: 1, deaths: 0 }]);
    expect(d.player).toMatchObject({ name: 'Smug', uuid: PLAYER, fights: { kills: 1, deaths: 0, victims: [['Alex', 1, null]] } });
    const page = await (await call('/')).text();
    expect(page).toContain('window.MCS_HOME=');
    expect(page).not.toContain('hello </script>');
    expect((await (await call('/api/site/home/now')).json()).chat).toHaveLength(3);
  });

  it('says whose team each player named is on, so names have the colors they have on its pages', async () => {
    await call(`/${s.slug}/api/admin/server`, { method: 'POST', cookie: s.cookie, body: { extensions: ['teams'] } });
    const saved = await call(`/${s.slug}/api/admin?season=1`, { method: 'POST', cookie: s.cookie, body: { action: 'config.save', roster: [{ ign: 'Smug', name: '', team: 'red' }] } });
    expect(saved.status, await saved.clone().text()).toBe(200);
    const d = await (await call('/api/site/home')).json();
    expect(d.teams.map((t) => t[0])).toContain('red');
    expect(d.team_of).toMatchObject({ smug: 'red' });
  });

  it('says which group they’re in, on a server without teams', async () => {
    const post = (path, body) => call(`/${s.slug}${path}`, { method: 'POST', cookie: s.cookie, body });
    await post('/api/admin/server', { extensions: [] });
    expect((await post('/api/admin?season=1', { action: 'config.save', groups: [{ id: 'vip', name: 'VIP', short: 'VIP', color: '#ffaa00' }], members: [{ ign: 'Smug', group: 'vip', hand: true }] })).status).toBe(200);
    await clearKept();
    await runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), (_o, st) => { st.storage.sql.exec("DELETE FROM cache WHERE key LIKE '%home:teams%'"); });
    const d = await (await call('/api/site/home')).json();
    expect(d.teams.map((t) => t[0])).toEqual(['vip']);
    expect(d.team_of).toMatchObject({ smug: 'vip' });
  });

  it('answers with a slightly old copy at once and gets a new one behind it; a much older one is worked out again', async () => {
    const said = async (path) => {
      const d = await (await call(path)).json();
      return (path.endsWith('/now') ? d : d.now).chat.map((m) => m.text);
    };
    expect(await said('/api/site/home')).not.toContain('first new line');
    expect((await upload(key, [chatEvent('first new line', { name: 'Smug', uuid: PLAYER })])).status).toBe(200);
    // a few seconds old: the same copy, at once…
    await ageHome(5_000);
    expect(await said('/api/site/home/now')).not.toContain('first new line');
    // …and the new one is there for whoever asks next
    let seen = false;
    for (let i = 0; i < 50 && !seen; i++) {
      seen = (await said('/api/site/home/now')).includes('first new line');
      if (!seen) await new Promise((r) => { setTimeout(r, 50); });
    }
    expect(seen).toBe(true);
    // much older than that: worked out while the page waits, and kept for the page itself
    expect((await upload(key, [chatEvent('second new line', { name: 'Smug', uuid: PLAYER })])).status).toBe(200);
    await ageHome(3_600_000);
    expect(await said('/api/site/home')).toContain('second new line');
    expect(await (await call('/')).text()).toContain('second new line');
  });

  it('shows nothing of a server that isn’t public', async () => {
    await call('/api/site/home'); // a copy is kept…
    await setPublic(false);
    await clearKept();
    expect((await call('/api/site/home')).status).toBe(503); // …and gone with it
    expect((await call('/api/site/home/now')).status).toBe(503);
    expect(await (await call('/')).text()).not.toContain('window.MCS_HOME=');
  });

  it('says whether players can link themselves there, for what the message box says', async () => {
    const linking = async () => { await clearKept(); return (await (await call('/api/site/home/now')).json()).linking; };
    expect(await linking()).toBe(false);
    const set = (on) => call(`/${s.slug}/api/admin/server`, { method: 'POST', cookie: s.cookie, body: { chat_link: { on } } });
    await set(true);
    expect(await linking()).toBe(true);
    await set(false);
  });

  it('only lets the server’s own linked players talk, and never a command', async () => {
    const say = (cookie, text = 'hi', headers) => call('/api/site/home/say', { method: 'POST', cookie, body: { text }, headers });
    const me = async (cookie) => (await (await call('/api/site/home/me', { cookie })).json()).state;
    const refused = async (cookie, reason) => {
      expect(await me(cookie)).toBe(reason);
      const res = await say(cookie);
      expect(res.status).toBe(403);
      expect((await res.json()).reason).toBe(reason);
    };
    await refused(undefined, 'signed_out');
    await refused(await accountCookie('stranger@example.org'), 'not_member');
    // the owner would show as [Admin] on the server's own page: not from here
    await refused(s.cookie, 'unlinked');
    const role = (email) => call(`/${s.slug}/api/admin/roles`, { method: 'POST', cookie: s.cookie, body: { email, role: 'member' } });
    expect((await role('steve@example.org')).status).toBe(200);
    const steve = await accountCookie('steve@example.org');
    await refused(steve, 'unlinked');
    const saved = await call(`/${s.slug}/api/admin?season=1`, { method: 'POST', cookie: s.cookie, body: { action: 'config.save', emails: [{ email: 'steve@example.org', ign: 'Steve' }] } });
    expect(saved.status).toBe(200);
    // linked, but no mod is connected in this test: the server is what's missing now, not permission
    expect(await me(steve)).toBe('offline');
    expect((await say(steve)).status).toBe(503);
    for (const cmd of ['/op Steve', ' /w Alex hi', '/say hi']) {
      const res = await say(steve, cmd);
      expect(res.status).toBe(400);
      expect((await res.json()).reason).toBe('command');
    }
    expect((await say(steve, 'hi', { Origin: 'https://elsewhere.example' })).status).toBe(403);
    expect((await call('/api/site/home/say', { cookie: steve })).status).toBe(405);
  });

  it('works out fights: the week’s top, and the player’s place in the season', () => {
    const f = fightsOf({
      recent: [['Ann', 'Bob'], ['Ann', null], ['Cy', null]], deaths: [['Bob', 2, 2], ['Ann', 2, 1]], kills: [['ann', 2], ['Bob', 1]],
      victims: [['Bob', 2]], killers: [['Bob', 1]], other: [[null, 'fall', 1]],
    }, 'Ann', { ann: 'u-ann', bob: 'u-bob' });
    expect(f.top).toEqual([{ name: 'Bob', kills: 1, deaths: 0, pvp: 0, uuid: 'u-bob' }]); // nobody who killed nobody
    expect(f.me).toMatchObject({ kills: 2, deaths: 2, pvp: 1, of: 2, kills_rank: 1, kd_rank: 1, victims: [['Bob', 2, 'u-bob']], killers: [['Bob', 1, 'u-bob']], other: [[null, 'fall', 1]] });
  });
});
