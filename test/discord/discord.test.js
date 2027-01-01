// The Discord bot (DISCORD.md): signed interactions, linking a Discord server to exactly one mcstats server,
// commands reading only that server (and only what it shares), and the feeds' relay. Discord itself is faked.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env, runDurableObjectAlarm, runInDurableObject, SELF } from 'cloudflare:test';
import { accountCookie, call, chatEvent, makeServer, newKey, ORIGIN, upload } from '../helpers.js';
import { _test as png } from '../../src/discord/head.js';
import { esc } from '../../src/discord/text.js';
import { channelPermissions, INSTALL_PERMISSIONS, P } from '../../src/discord/api.js';
import { MOD } from '../../src/mod/modinfo.gen.js';
import { migrate } from '../../src/core/schema.js';

const APP = '100000000000000001';
const PRIVATE_KEY = 'MC4CAQAwBQYDK2VwBCIEIFtMUFaKacdBHJufo8j9ze9Ymie1HYP7XW9kpXi9rNMa';
const MANAGE = String(P.MANAGE_GUILD);
let guildN = 0;
const newGuild = () => `2000000000000000${String(++guildN).padStart(2, '0')}`;

// ---- a fake Discord ----
let discord;
function fakeDiscord() {
  const d = { posts: [], edits: [], deletes: [], webhooks: 0, messages: 0, made: [], hooksDeleted: [], guilds: new Map(), followups: [], tokenGuild: null };
  const realFetch = globalThis.fetch;
  vi.stubGlobal('fetch', async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    if (url.hostname !== 'discord.com') return realFetch(input, init);
    const method = (init.method || 'GET').toUpperCase();
    const path = url.pathname.replace(/^\/api\/v10/, '');
    const body = init.body && typeof init.body === 'string' && init.body.startsWith('{') ? JSON.parse(init.body) : init.body;
    const ok = (data, status = 200) => new Response(data == null ? null : JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
    let m;
    if (path === '/oauth2/token') return d.tokenGuild ? ok({ access_token: 'x', guild: { id: d.tokenGuild, name: 'The Guild' } }) : ok({ error: 'invalid_grant' }, 400);
    if ((m = /^\/guilds\/(\d+)$/.exec(path))) {
      return ok({ id: m[1], name: `Guild ${m[1].slice(-2)}`, icon: null, system_channel_id: null, roles: [{ id: m[1], permissions: String(INSTALL_PERMISSIONS) }] });
    }
    if (/^\/guilds\/\d+\/members\/\d+$/.test(path)) return ok({ roles: [] });
    if ((m = /^\/guilds\/(\d+)\/channels$/.exec(path))) {
      if (method === 'POST') {
        const c = { id: `30000000000000${String(++d.messages + 100).padStart(4, '0')}`, position: 9, permission_overwrites: [], ...body };
        d.made.push(c);
        return ok(c);
      }
      return ok([
        { id: '300000000000000001', type: 0, name: 'general', position: 0, permission_overwrites: [] },
        { id: '300000000000000002', type: 0, name: 'mc-chat', position: 1, permission_overwrites: [] },
        ...d.made,
      ]);
    }
    if ((m = /^\/channels\/(\d+)\/webhooks$/.exec(path))) {
      d.webhooks++;
      return ok({ id: `40000000000000000${d.webhooks}`, token: `hooktoken${d.webhooks}`, channel_id: m[1] });
    }
    if (method === 'DELETE' && (m = /^\/webhooks\/(\d+)$/.exec(path))) { d.hooksDeleted.push(m[1]); return ok(null, 204); }
    if ((m = /^\/webhooks\/(\d+)\/([^/]+)\/messages\/(.+)$/.exec(path))) {
      if (m[1] === APP) { d.followups.push({ token: m[2], body }); return ok({ id: '1' }); }
      if (method === 'DELETE') { d.deletes.push(m[3]); return ok(null, 204); }
      d.edits.push({ id: m[3], body });
      return ok({ id: m[3] });
    }
    if ((m = /^\/webhooks\/(\d+)\/([^/]+)$/.exec(path)) && method === 'POST') {
      const id = `50000000000000${String(++d.messages).padStart(4, '0')}`;
      d.posts.push({ webhook: m[1], body, id });
      return ok({ id });
    }
    if ((m = /^\/channels\/(\d+)\/messages$/.exec(path)) && method === 'POST') {
      const id = `50000000000000${String(++d.messages).padStart(4, '0')}`;
      d.posts.push({ channel: m[1], body, id });
      return ok({ id });
    }
    return ok({ message: `fake discord: no ${method} ${path}` }, 404);
  });
  return d;
}

beforeEach(() => { discord = fakeDiscord(); });
// The relay posts about a second after it's told something, by its alarm. One still waiting when a test ends would go off during the
// next test and post into that one's Discord, so they're all cancelled.
afterEach(async () => {
  const { results } = await env.DIRECTORY.prepare('SELECT id FROM servers').all();
  await Promise.all(results.map((s) => runInDurableObject(relay(s), (_o, st) => st.storage.deleteAlarm())));
  vi.unstubAllGlobals();
});

// ---- signed interactions ----
let signKey;
async function sign(body, ts) {
  signKey ??= await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(PRIVATE_KEY), (c) => c.charCodeAt(0)), { name: 'Ed25519' }, false, ['sign']);
  const sig = await crypto.subtle.sign('Ed25519', signKey, new TextEncoder().encode(ts + body));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function interact(payload, { tamper = false, ts = String(Math.floor(Date.now() / 1000)) } = {}) {
  const body = JSON.stringify({ token: 'itok', ...payload });
  const signature = await sign(body, ts);
  return SELF.fetch(`${ORIGIN}/api/discord/interactions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Signature-Ed25519': signature, 'X-Signature-Timestamp': ts },
    body: tamper ? body.replace('itok', 'xtok') : body,
  });
}

const member = (perms = '0', id = '600000000000000001') => ({ user: { id, username: 'discorduser', global_name: 'Disco' }, permissions: perms });
const slash = (guild, name, options = [], perms = '0', user) => interact({ type: 2, guild_id: guild, member: member(perms, user), data: { name, options } });
const sub = (guild, name, options = [], perms = MANAGE) => slash(guild, 'mcstats', [{ type: 1, name, options }], perms);
const opt = (name, value) => ({ type: 3, name, value });
const answer = async (res) => {
  expect(res.status, await res.clone().text()).toBe(200);
  return res.json();
};
const text = (a) => [a.data?.content, ...(a.data?.embeds || []).flatMap((e) => [e.title, e.description])].filter(Boolean).join('\n');

const admin = (s, body) => call(`/${s.slug}/api/admin/discord`, { method: body ? 'POST' : 'GET', cookie: s.cookie, body });
const relay = (s) => env.DISCORD_RELAY.get(env.DISCORD_RELAY.idFromName(s.id));

async function linkWithCode(s, guild) {
  const made = await (await admin(s, { action: 'code' })).json();
  expect(made.code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  const a = await answer(await sub(guild, 'setup', [opt('server', s.slug), opt('code', made.code)]));
  expect(text(a)).toContain('Linked to');
  return a;
}

describe('interactions', () => {
  it('only answers what Discord signed', async () => {
    expect((await interact({ type: 1 }, { tamper: true })).status).toBe(401);
    expect((await interact({ type: 1 }, { ts: String(Math.floor(Date.now() / 1000) - 3600) })).status).toBe(401);
    const unsigned = await SELF.fetch(`${ORIGIN}/api/discord/interactions`, { method: 'POST', body: '{"type":1}' });
    expect(unsigned.status).toBe(401);
    expect(await answer(await interact({ type: 1 }))).toEqual({ type: 1 });
  });

  it('a Discord server that isn’t linked is told how to link, and nothing else', async () => {
    const a = await answer(await slash(newGuild(), 'online'));
    expect(a.data.flags).toBe(64);
    expect(text(a)).toContain('isn’t linked to mcstats.live yet');
  });
});

describe('linking', () => {
  it('linking to another Discord server stops the posts in the one before', async () => {
    const s = await makeServer('dc-moved');
    await linkWithCode(s, newGuild());
    const set = await admin(s, { action: 'channel', channel_id: '300000000000000001', setting: 'bridge' });
    expect(set.status).toBe(200);
    expect((await set.json()).channels).toHaveLength(1);
    const next = newGuild();
    await linkWithCode(s, next);
    const now = await (await admin(s)).json();
    expect(now.link.guild_id).toBe(next);
    expect(now.channels).toEqual([]);
    expect(discord.hooksDeleted).toHaveLength(1);
    // linking the same one again keeps its channels
    await admin(s, { action: 'channel', channel_id: '300000000000000002', setting: 'status' });
    await linkWithCode(s, next);
    expect((await (await admin(s)).json()).channels).toHaveLength(1);
  });

  it('with a code: needs Manage Server, a code for that server, and works once', async () => {
    const s = await makeServer('dc-code');
    const other = await makeServer('dc-code-other');
    const guild = newGuild();
    const made = await (await admin(s, { action: 'code' })).json();
    // without Manage Server
    expect(text(await answer(await sub(guild, 'setup', [opt('server', s.slug), opt('code', made.code)], '0')))).toContain('Manage Server');
    // the code with another server's address
    expect(text(await answer(await sub(guild, 'setup', [opt('server', other.slug), opt('code', made.code)])))).toContain('don’t match');
    // right
    const a = await answer(await sub(guild, 'setup', [opt('server', s.slug), opt('code', made.code.toLowerCase())]));
    expect(text(a)).toContain(`Linked to **Server ${s.slug}**`);
    expect(a.data.components.length).toBeGreaterThan(1); // the wizard
    const row = await env.DIRECTORY.prepare('SELECT server_id FROM discord_guilds WHERE guild_id = ?').bind(guild).first();
    expect(row.server_id).toBe(s.id);
    // used up
    const again = await answer(await sub(newGuild(), 'setup', [opt('server', s.slug), opt('code', made.code)]));
    expect(text(again)).toContain('don’t match');
    // the guild can't be taken over by another server's code
    const code2 = (await (await admin(other, { action: 'code' })).json()).code;
    expect(text(await answer(await sub(guild, 'setup', [opt('server', other.slug), opt('code', code2)])))).toContain('already linked to another');
  });

  it('owners and admins make codes and choose what’s shared; members don’t see the section', async () => {
    const s = await makeServer('dc-roles');
    await call(`/${s.slug}/api/admin/roles`, { method: 'POST', cookie: s.cookie, body: { email: 'adm@example.org', role: 'admin' } });
    await call(`/${s.slug}/api/admin/roles`, { method: 'POST', cookie: s.cookie, body: { email: 'mem@example.org', role: 'member' } });
    const adm = await accountCookie('adm@example.org');
    const mem = await accountCookie('mem@example.org');
    expect((await call(`/${s.slug}/api/admin/discord`, { cookie: mem })).status).toBe(403);
    expect((await call(`/${s.slug}/api/admin/discord`, { cookie: adm })).status).toBe(200);
    expect((await (await call(`/${s.slug}/api/admin/discord`, { cookie: adm })).json()).owner).toBe(true);
    expect((await call(`/${s.slug}/api/admin/discord`, { method: 'POST', cookie: adm, body: { action: 'code' } })).status).toBe(200);
    expect((await call(`/${s.slug}/api/admin/discord`, { method: 'POST', cookie: adm, body: { action: 'share', share: { chat: true } } })).status).toBe(200);
    expect((await call(`/api/discord/install?server=${s.slug}`, { cookie: adm })).status).toBe(302);
    expect((await call(`/${s.slug}/api/admin/discord`, { method: 'POST', cookie: mem, body: { action: 'code' } })).status).toBe(403);
  });

  it('from the dashboard: Add to Discord, and back linked', async () => {
    const s = await makeServer('dc-oauth');
    const guild = newGuild();
    const go = await call(`/api/discord/install?server=${s.slug}`, { cookie: s.cookie });
    expect(go.status).toBe(302);
    const to = new URL(go.headers.get('Location'));
    expect(to.hostname).toBe('discord.com');
    expect(to.searchParams.get('permissions')).toBe('536955904');
    const state = to.searchParams.get('state');
    // someone else can't finish it
    discord.tokenGuild = guild;
    const stranger = await accountCookie('stranger@example.org');
    const bad = await call(`/api/discord/oauth?code=c&state=${encodeURIComponent(state)}&guild_id=${guild}`, { cookie: stranger });
    expect(bad.headers.get('Location')).toContain('discord=not_owner');
    // nor with a made-up state
    const forged = await call(`/api/discord/oauth?code=c&state=${encodeURIComponent(state.slice(0, -2) + 'xx')}&guild_id=${guild}`, { cookie: s.cookie });
    expect(forged.headers.get('Location')).toContain('discord=expired');
    const done = await call(`/api/discord/oauth?code=c&state=${encodeURIComponent(state)}&guild_id=${guild}`, { cookie: s.cookie });
    expect(done.headers.get('Location')).toBe(`/${s.slug}?discord=linked#/admin/discord`);
    const st = await (await admin(s)).json();
    expect(st.link.guild_id).toBe(guild);
    expect(st.guild.channels.map((c) => c.name)).toEqual(['general', 'mc-chat']);
    expect(st.channels).toEqual([]);
  });
});

describe('commands', () => {
  it('answer from the linked server only, without hidden players', async () => {
    const a = await makeServer('dc-a');
    const b = await makeServer('dc-b');
    const ga = newGuild(), gb = newGuild();
    await linkWithCode(a, ga);
    await linkWithCode(b, gb);
    const ka = await newKey(a), kb = await newKey(b);
    const players = (...names) => ({ players: names.map((n, i) => ({ uuid: `00000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`, name: n })) });
    expect((await upload(ka, null, { path: '/api/ingest/online', body: players('Steve', 'Secret') })).status).toBe(200);
    expect((await upload(kb, null, { path: '/api/ingest/online', body: players('Bob') })).status).toBe(200);
    const hide = await call(`/${a.slug}/api/admin?season=1`, { method: 'POST', cookie: a.cookie, body: { action: 'config.save', hidden: [{ name: 'Secret', note: '' }] } });
    expect(hide.status, await hide.clone().text()).toBe(200);

    const oa = text(await answer(await slash(ga, 'online')));
    expect(oa).toContain('Steve');
    expect(oa).not.toContain('Secret');
    expect(oa).not.toContain('Bob');
    expect(text(await answer(await slash(gb, 'online')))).toContain('Bob');
    // everything is shared until the owner says otherwise, even on a private server; switched off, it's refused
    expect(text(await answer(await slash(ga, 'top')))).toContain('Playtime');
    await admin(a, { action: 'share', share: { stats: false } });
    expect(text(await answer(await slash(ga, 'top')))).toContain('doesn’t share stats');
    await admin(a, { action: 'share', share: { stats: true } });
    const top = await answer(await slash(ga, 'top'));
    expect(top.data.flags).toBeUndefined();
    expect(text(top)).toContain('Playtime');
  });

  // the dashboard's update notice (src/admin/admin.js modUpdateNotice): all of it in /mcstats status, and a line in
  // /mcstats help for people with Manage Server while there's something for them to do
  it('/mcstats status says when the server mod has an update, and how it’s going', async () => {
    const s = await makeServer('dc-modupdate');
    const g = newGuild();
    await linkWithCode(s, g);
    const key = await newKey(s);
    expect((await upload(key, null, { path: '/api/ingest/online', body: { players: [] } })).status).toBe(200);
    const res = await call('/api/ingest/link', { headers: { Upgrade: 'websocket', Authorization: `Bearer ${key}`, 'User-Agent': `mcstats-chat/2.0.0 (Minecraft ${MOD.minecraft_built})` } });
    expect(res.status).toBe(101);
    const sock = res.webSocket;
    const got = [];
    sock.addEventListener('message', (e) => { try { got.push(JSON.parse(e.data)); } catch { /* pong */ } });
    sock.accept();
    for (let i = 0; i < 50 && !got.some((m) => m.type === 'web'); i++) await new Promise((r) => setTimeout(r, 10));

    const status = await answer(await sub(g, 'status'));
    expect(status.data.flags).toBe(64);
    expect(text(status)).toContain(`The server runs mcstats 2.0.0; ${MOD.version} is out`);
    expect(text(status)).toContain('once it’s switched on under Admin → Mod');
    const buttons = status.data.components.flatMap((r) => r.components);
    const site = new URL(buttons.find((b) => b.label === 'What changed').url);
    expect(`${site.pathname}${site.hash}`).toBe(`/${s.slug}#/admin/mod`);
    expect(buttons.find((b) => b.label === 'Download for Fabric')?.url).toBe(`${site.origin}/downloads/${MOD.jar}`);
    expect(text(await answer(await sub(g, 'help')))).toContain('`/mcstats status` says how to update it');
    expect(text(await answer(await sub(g, 'help', [], '0')))).not.toContain('says how to update it');

    // once the mod has the new jar in place, there's nothing to download and nothing for help to mention
    sock.send(JSON.stringify({ type: 'update_state', state: 'staged', version: MOD.version, restart: 'when_empty' }));
    let t = '';
    for (let i = 0; i < 50 && !t.includes('is downloaded'); i++) {
      t = text(await answer(await sub(g, 'status')));
      if (!t.includes('is downloaded')) await new Promise((r) => setTimeout(r, 10));
    }
    expect(t).toContain(`mcstats ${MOD.version} is downloaded and in place of 2.0.0`);
    expect(t).toContain('which the mod does by itself once nobody has been on for 5 minutes');
    expect(text(await answer(await sub(g, 'help')))).not.toContain('says how to update it');
    sock.close();
  });

  it('autocomplete offers this server’s players', async () => {
    const s = await makeServer('dc-auto', { linked: false });
    const g = newGuild();
    await linkWithCode(s, g);
    await admin(s, { action: 'share', share: { stats: true } });
    const key = await newKey(s);
    await upload(key, null, { path: '/api/ingest/online', body: { players: [{ uuid: '00000000-0000-4000-8000-000000000201', name: 'Alexandra' }] } });
    await runDurableObjectAlarm(env.TENANT.get(env.TENANT.idFromName(s.id)));
    const a = await answer(await interact({ type: 4, guild_id: g, member: member(), data: { name: 'player', options: [{ type: 3, name: 'name', value: 'alex', focused: true }] } }));
    expect(a.type).toBe(8);
    expect(a.data.choices.map((c) => c.name)).toContain('Alexandra');
  });

  it('/say is on for linked players until the owner switches it off', async () => {
    const s = await makeServer('dc-say');
    const g = newGuild();
    await linkWithCode(s, g);
    const say = () => slash(g, 'say', [opt('text', 'hello')]);
    expect(text(await answer(await say()))).toContain('/mcstats connect');
    await admin(s, { action: 'bridge', bridge: { say: 'off' } });
    expect(text(await answer(await say()))).toContain('doesn’t take chat from Discord');
  });
});

describe('feeds', () => {
  it('post what the server shares, escaped and unable to ping, and follow deletes', async () => {
    const s = await makeServer('dc-feeds');
    const g = newGuild();
    await linkWithCode(s, g);
    const chan = '300000000000000002';
    // with chat switched off the Full bridge setting is refused; it's shared until the owner says otherwise
    await admin(s, { action: 'share', share: { chat: false } });
    const refused = await admin(s, { action: 'channel', channel_id: chan, setting: 'bridge' });
    expect(refused.status).toBe(400);
    await admin(s, { action: 'share', share: { chat: true, deaths: true } });
    const set = await admin(s, { action: 'channel', channel_id: chan, setting: 'bridge' });
    expect(set.status, await set.clone().text()).toBe(200);
    expect(discord.webhooks).toBe(1); // one channel, one webhook for every feed in it

    const key = await newKey(s);
    const ping = chatEvent('hi @everyone **bold**');
    const fromDiscord = chatEvent('from discord', { via: 'discord' });
    const death = chatEvent('Steve was slain by Alex', { kind: 'death' });
    expect((await upload(key, [ping, fromDiscord, death])).status).toBe(200);
    expect(await runDurableObjectAlarm(relay(s))).toBe(true);

    const contents = discord.posts.map((p) => p.body.content || '');
    expect(contents.some((c) => c.includes('mcstats.live is connected'))).toBe(true); // the welcome
    const chatPost = discord.posts.find((p) => (p.body.content || '').includes('@​everyone'));
    expect(chatPost.body.username).toBe('Steve');
    expect(chatPost.body.content).toContain('\\*\\*bold\\*\\*');
    expect(chatPost.body.allowed_mentions).toEqual({ parse: [] });
    expect(contents.some((c) => c.includes('from discord'))).toBe(false); // no echo
    expect(contents.some((c) => c.includes('Steve was slain by Alex'))).toBe(true);
    expect(discord.posts.some((p) => p.body.embeds?.[0]?.title?.includes('Server dc-feeds'))).toBe(true); // the status message

    // an admin deletes the chat line on the dashboard: it comes off Discord too
    const log = await (await call(`/${s.slug}/api/chat`, { cookie: s.cookie })).json();
    const line = log.messages.find((m) => m.text.startsWith('hi @everyone'));
    const del = await call(`/${s.slug}/api/admin?season=1`, { method: 'POST', cookie: s.cookie, body: { action: 'chat.delete', id: line.id } });
    expect(del.status, await del.clone().text()).toBe(200);
    expect(discord.deletes).toContain(chatPost.id);
  });

  it('on a network, say which of its servers each line came from', async () => {
    const s = await makeServer('dc-network');
    await linkWithCode(s, newGuild());
    await admin(s, { action: 'share', share: { chat: true, deaths: true } });
    expect((await admin(s, { action: 'channel', channel_id: '300000000000000002', setting: 'bridge' })).status).toBe(200);
    await runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), (_o, st) => {
      st.storage.sql.exec("INSERT INTO backends (id, name, color) VALUES ('lobby', 'Lobby', '#4a90d9'), ('survival', 'Survival', '#3fa34d')");
    });
    const key = await newKey(s);
    const events = [chatEvent('anyone about'), chatEvent('Steve fell from a high place', { kind: 'death' })];
    expect((await upload(key, events, { headers: { 'X-MCS-Backend': 'survival' } })).status).toBe(200);
    expect(await runDurableObjectAlarm(relay(s))).toBe(true);
    const said = discord.posts.find((p) => p.body.content === 'anyone about');
    expect(said.body.username).toBe('[Survival] Steve');
    expect(discord.posts.some((p) => /high place.* · Survival/.test(p.body.content || ''))).toBe(true);
  });

  // The bot is in many Discord servers, and could post in any of them: a server's feeds go only to the one it's linked to.
  it('can’t be pointed at a channel of another Discord server', async () => {
    const s = await makeServer('dc-elsewhere');
    await linkWithCode(s, newGuild());
    const theirs = '300000000000000999', ours = '300000000000000002';
    const res = await admin(s, { action: 'channel', channel_id: theirs, setting: 'community' });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain('isn’t in the Discord server');
    expect(discord.webhooks).toBe(0);
    expect(discord.posts).toEqual([]);
    expect((await (await admin(s)).json()).channels).toEqual([]);
    expect((await admin(s, { action: 'channel', channel_id: ours, setting: 'nonsense' })).status).toBe(400);
    expect((await admin(s, { action: 'channel', channel_id: ours, setting: 'constructor' })).status).toBe(400);
    expect((await admin(s, { action: 'channel', channel_id: ours, setting: 'community' })).status).toBe(200);
  });

  it('go to each channel by its own setting', async () => {
    const s = await makeServer('dc-channels');
    await linkWithCode(s, newGuild());
    const general = '300000000000000001', chat = '300000000000000002';
    const set = async (channel_id, setting) => {
      const res = await admin(s, { action: 'channel', channel_id, setting });
      expect(res.status, await res.clone().text()).toBe(200);
      return res.json();
    };
    await set(general, 'community');
    const st = await set(chat, 'bridge');
    expect(st.channels.map((c) => [c.channel_id, c.setting])).toEqual([[general, 'community'], [chat, 'bridge']]);
    expect(JSON.stringify(st)).not.toContain('hooktoken'); // webhook tokens never go to a page
    expect(discord.webhooks).toBe(2);
    const inGeneral = (p) => p.webhook.endsWith('1'), inChat = (p) => p.webhook.endsWith('2');
    // deaths off in one channel only
    await admin(s, { action: 'channel.options', channel_id: general, feed: 'events', options: { deaths: false } });

    const key = await newKey(s);
    const line = chatEvent('only in the chat channel');
    await upload(key, [line, chatEvent('Steve fell from a high place', { kind: 'death' }), chatEvent('Steve joined the game', { kind: 'join' })]);
    expect(await runDurableObjectAlarm(relay(s))).toBe(true);
    const said = (where) => discord.posts.filter(where).map((p) => p.body.content || p.body.embeds[0].title).join('\n');
    expect(said(inChat)).toContain('only in the chat channel');
    expect(said(inGeneral)).not.toContain('only in the chat channel');
    expect(said(inChat)).toContain('high place');
    expect(said(inGeneral)).not.toContain('high place');
    for (const where of [inGeneral, inChat]) {
      expect(said(where).match(/mcstats.live is connected/g)).toHaveLength(1);
      expect(said(where)).toContain('Server dc-channels'); // a status message in each
      expect(said(where)).toMatch(/Steve.*joined/);
    }

    // a channel turned down to just commands: its status message and webhook go, the other channel is left alone
    const status = discord.posts.find((p) => inGeneral(p) && p.body.embeds);
    const less = await set(general, 'commands');
    expect(less.channels.map((c) => c.setting)).toEqual(['commands', 'bridge']);
    expect(discord.deletes).toContain(status.id);
    expect(discord.hooksDeleted).toEqual(['400000000000000001']);
    const before = discord.posts.length;
    await admin(s, { action: 'test' });
    expect(discord.posts.slice(before).every(inChat)).toBe(true);
    expect(discord.posts.length).toBe(before + 1);

    // and removed altogether
    const gone = await (await admin(s, { action: 'channel.remove', channel_id: chat })).json();
    expect(gone.channels.map((c) => c.channel_id)).toEqual([general]);
    expect(discord.hooksDeleted).toHaveLength(2);
  });

  it('the bot makes a channel when asked, in one Minecraft category', async () => {
    const s = await makeServer('dc-make');
    await linkWithCode(s, newGuild());
    await admin(s, { action: 'share', share: { chat: false } });
    expect((await admin(s, { action: 'channel', make: true, setting: 'bridge' })).status).toBe(400);
    expect(discord.made).toEqual([]); // refused before anything was made
    const st = await (await admin(s, { action: 'channel', make: true, setting: 'status' })).json();
    expect(discord.made.map((c) => c.name)).toEqual(['Minecraft', 'server-status']);
    expect(st.channels).toMatchObject([{ channel_id: discord.made[1].id, setting: 'status' }]);
    await admin(s, { action: 'channel', make: true, setting: 'community' });
    expect(discord.made.map((c) => c.name)).toEqual(['Minecraft', 'server-status', 'mc-events']);
  });

  // Before each channel had a setting, each feed had one channel: those servers carry on as they were.
  it('set up the old way are kept, status message and deletable chat included', async () => {
    const s = await makeServer('dc-old');
    await linkWithCode(s, newGuild());
    const chan = '300000000000000002';
    const channels = await runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), async (_o, st) => {
      const sql = st.storage.sql;
      sql.exec('DROP TABLE discord_feeds');
      sql.exec(`CREATE TABLE discord_feeds (feed TEXT PRIMARY KEY, channel_id TEXT NOT NULL, webhook_id TEXT, webhook_token TEXT,
        options TEXT NOT NULL DEFAULT '{}', last_ok INTEGER, last_error TEXT, last_error_at INTEGER)`);
      sql.exec("INSERT INTO discord_feeds (feed, channel_id, webhook_id, webhook_token, options) VALUES ('status', '300000000000000001', '41', 'a', '{}'), ('chat', ?, '42', 'b', '{}')", chan);
      sql.exec("UPDATE _meta SET value = '25' WHERE key = 'schema_version'");
      migrate(st.storage);
      migrate(st.storage); // and again does nothing
      return sql.exec('SELECT feed, channel_id, webhook_token FROM discord_feeds ORDER BY rowid').toArray();
    });
    expect(channels).toEqual([{ feed: 'status', channel_id: '300000000000000001', webhook_token: 'a' }, { feed: 'chat', channel_id: chan, webhook_token: 'b' }]);
    const st = await (await admin(s)).json();
    expect(st.channels.map((c) => [c.setting, Object.keys(c.feeds)])).toEqual([[null, ['status']], [null, ['chat']]]);

    await runInDurableObject(relay(s), async (o, st2) => {
      const sql = st2.storage.sql;
      for (const t of ['posts', 'outbox', 'state']) sql.exec(`DROP TABLE ${t}`);
      sql.exec('CREATE TABLE outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, feed TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL, due INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, body TEXT NOT NULL)');
      sql.exec('CREATE TABLE posts (event_id TEXT PRIMARY KEY, feed TEXT NOT NULL, message_id TEXT NOT NULL, line TEXT NOT NULL, at INTEGER NOT NULL)');
      sql.exec('CREATE INDEX posts_message ON posts (message_id)');
      sql.exec('CREATE TABLE state (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
      sql.exec("INSERT INTO outbox (feed, kind, at, due, body) VALUES ('chat', 'chat', ?, 0, ?)", Date.now(), JSON.stringify({ event_id: 'w', kind: 'chat', name: 'Alex', text: 'still waiting' }));
      sql.exec("INSERT INTO posts VALUES ('e1', 'chat', '777', 'hello', 1)");
      sql.exec("INSERT INTO state VALUES ('status_msg', ?)", JSON.stringify({ id: '888', channel: '300000000000000001' }));
      const fresh = new o.constructor(st2, o.raw);
      await fresh.alarm();
      await fresh.deleted(['e1']);
    });
    expect(discord.edits.map((e) => e.id)).toContain('888'); // the same status message, not a second one
    expect(discord.posts.some((p) => p.webhook === '42' && p.body.content === 'still waiting')).toBe(true);
    expect(discord.deletes).toEqual(['777']);
  });

  it('the setup wizard in Discord sets up one channel at a time', async () => {
    const s = await makeServer('dc-wizard');
    const g = newGuild();
    const wiz = await linkWithCode(s, g);
    const click = (message, custom_id, values, perms = MANAGE) => interact({
      type: 3, guild_id: g, member: member(perms), message: { components: message.components }, data: { custom_id, ...(values ? { values } : {}) },
    });
    const button = (a) => a.data.components.at(-1).components[0];
    expect(button(wiz).disabled).toBe(true); // no channel picked yet
    const chan = await answer(await click(wiz.data, 'setup:v1:channel', ['300000000000000001']));
    expect(chan.type).toBe(7);
    const picked = await answer(await click(chan.data, 'setup:v1:setting', ['status']));
    expect(button(picked).custom_id).toBe('setup:v1:put:s:300000000000000001');
    expect(picked.data.components[1].components[0].options.every((o) => o.description && o.description.length <= 100)).toBe(true);
    // someone without Manage Server can't press Save
    expect(text(await answer(await click(picked.data, button(picked).custom_id, null, '0')))).toContain('Manage Server');
    const done = await answer(await click(picked.data, button(picked).custom_id));
    expect(text(done)).toContain('Saved: <#300000000000000001> → **Status board**');
    expect((await (await admin(s)).json()).channels).toMatchObject([{ channel_id: '300000000000000001', setting: 'status' }]);
    // run again in that channel, it opens on it with the setting it has
    const again = await answer(await interact({
      type: 2, guild_id: g, channel: { id: '300000000000000001', type: 0 }, member: member(MANAGE), data: { name: 'mcstats', options: [{ type: 1, name: 'setup', options: [] }] },
    }));
    expect(button(again).custom_id).toBe('setup:v1:put:s:300000000000000001');
    const dropped = await answer(await click(again.data, 'setup:v1:drop:300000000000000001'));
    expect(text(dropped)).toContain('Removed');
    expect((await (await admin(s)).json()).channels).toEqual([]);
  });

  it('unlinking deletes the webhooks and forgets the guild', async () => {
    const s = await makeServer('dc-unlink');
    const g = newGuild();
    await linkWithCode(s, g);
    await admin(s, { action: 'channel', channel_id: '300000000000000001', setting: 'status' });
    const st = await (await admin(s, { action: 'unlink' })).json();
    expect(st.link).toBe(null);
    expect(await env.DIRECTORY.prepare('SELECT 1 FROM discord_guilds WHERE guild_id = ?').bind(g).first()).toBe(null);
    expect(text(await answer(await slash(g, 'online')))).toContain('isn’t linked');
    const feeds = await runInDurableObject(env.TENANT.get(env.TENANT.idFromName(s.id)), (_o, st2) => st2.storage.sql.exec('SELECT COUNT(*) AS n FROM discord_feeds').one().n);
    expect(feeds).toBe(0);
  });
});

describe('pieces', () => {
  it('escapes game text so it can’t ping or format', () => {
    expect(esc('@here <@123> _x_ https://a.b')).toBe('@\u200bhere <\u200b@\u200b123\\> \\_x\\_ <https://a.b>');
    expect(esc('# big\n- item a-b')).toBe('\\# big\n\\- item a-b');
  });

  it('works out the bot’s permissions in a channel', () => {
    const g = '1', role = '2';
    const roles = [{ id: g, permissions: String(P.VIEW_CHANNEL | P.SEND_MESSAGES) }, { id: role, permissions: String(P.MANAGE_WEBHOOKS) }];
    const channel = { permission_overwrites: [{ id: g, type: 0, allow: '0', deny: String(P.SEND_MESSAGES) }, { id: role, type: 0, allow: String(P.SEND_MESSAGES), deny: '0' }] };
    expect(channelPermissions({ guildId: g, roles, member: { roles: [] }, channel }) & P.SEND_MESSAGES).toBe(0n);
    expect(channelPermissions({ guildId: g, roles, member: { roles: [role] }, channel }) & P.SEND_MESSAGES).toBe(P.SEND_MESSAGES);
  });

  it('makes a face from a skin', async () => {
    const skin = new Uint8Array(64 * 64 * 4);
    for (let i = 0; i < skin.length; i += 4) skin.set([200, 100, 50, 255], i);
    const encoded = await png.encodePng(64, 64, skin);
    const face = await png.face(encoded);
    const back = await png.decodePng(face);
    expect(back.width).toBe(64);
    expect(back.pixel(10, 10)).toEqual([200, 100, 50, 255]);
  });

  // A fake Mojang for the sprite (src/pages/mcassets.js reads textures out of the game's client jar): its version list, the
  // version's details and a client jar holding just a grass block side, served in the byte ranges the Worker asks for.
  // Without it the test downloaded from Mojang, and timed out on a slow network (and failed offline).
  async function fakeMojang() {
    const name = new TextEncoder().encode('assets/minecraft/textures/block/grass_block_side.png');
    // 16×16: four rows of grass on top, dirt below
    const rgba = new Uint8Array(16 * 16 * 4);
    for (let i = 0; i < 256; i++) rgba.set(i < 64 ? [90, 160, 50, 255] : [120, 85, 60, 255], i * 4);
    const data = await png.encodePng(16, 16, rgba);
    // a zip with that one file, stored (not compressed): its local header and data, the central directory, the end
    const zip = new Uint8Array(30 + name.length + data.length + 46 + name.length + 22);
    const v = new DataView(zip.buffer);
    v.setUint32(0, 0x04034b50, true);
    v.setUint32(18, data.length, true); v.setUint32(22, data.length, true); v.setUint16(26, name.length, true);
    zip.set(name, 30); zip.set(data, 30 + name.length);
    const cd = 30 + name.length + data.length;
    v.setUint32(cd, 0x02014b50, true);
    v.setUint32(cd + 20, data.length, true); v.setUint32(cd + 24, data.length, true); v.setUint16(cd + 28, name.length, true);
    zip.set(name, cd + 46);
    const end = cd + 46 + name.length;
    v.setUint32(end, 0x06054b50, true);
    v.setUint16(end + 8, 1, true); v.setUint16(end + 10, 1, true);
    v.setUint32(end + 12, 46 + name.length, true); v.setUint32(end + 16, cd, true);

    const version = env.MC_VERSION || '26.2';
    const meta = 'https://piston-meta.mojang.com/v1/packages/fake/client.json';
    const jar = 'https://piston-data.mojang.com/v1/objects/fake/client.jar';
    const inner = globalThis.fetch;
    vi.stubGlobal('fetch', async (input, init = {}) => {
      const url = typeof input === 'string' ? input : input.url;
      if (url.endsWith('/version_manifest_v2.json')) return Response.json({ versions: [{ id: version, url: meta }] });
      if (url === meta) return Response.json({ downloads: { client: { url: jar } } });
      if (url !== jar) return inner(input, init);
      const m = /^bytes=(\d*)-(\d*)$/.exec(new Headers(init.headers).get('Range') || '');
      if (!m) return new Response(zip);
      const from = m[1] === '' ? Math.max(0, zip.length - Number(m[2])) : Number(m[1]);
      const to = m[1] === '' || m[2] === '' ? zip.length - 1 : Math.min(zip.length - 1, Number(m[2]));
      return new Response(zip.slice(from, to + 1), { status: 206 });
    });
  }

  it('serves a pixel sprite and a chart', async () => {
    await fakeMojang();
    const sprite = await SELF.fetch(`${ORIGIN}/api/discord/sprite/mcstats.png`);
    expect(sprite.status).toBe(200);
    expect(sprite.headers.get('Content-Type')).toBe('image/png');
    const drawn = await png.decodePng(new Uint8Array(await sprite.arrayBuffer()));
    expect(drawn.width).toBe(128);
    // The grass-block side: a green strip along the top, dirt underneath.
    let grass = 0;
    for (let y = 0; y < 24; y += 4) {
      for (let x = 0; x < drawn.width; x += 4) {
        const p = drawn.pixel(x, y);
        if (p[1] > 80 && p[1] > p[0] && p[1] > p[2]) grass++;
      }
    }
    expect(grass).toBeGreaterThan(10);

    const chart = await SELF.fetch(`${ORIGIN}/api/discord/chart.png?t=line&v=0,1,4,2,8&c=3d8a26`);
    expect(chart.headers.get('Content-Type')).toBe('image/png');
    const img = await png.decodePng(new Uint8Array(await chart.arrayBuffer()));
    expect(img.width).toBeGreaterThan(100);
    let green = 0;
    for (let y = 0; y < img.height; y += 3) {
      for (let x = 0; x < img.width; x += 3) {
        const p = img.pixel(x, y);
        if (p[1] > 100 && p[1] > p[0] && p[1] > p[2]) green++;
      }
    }
    expect(green).toBeGreaterThan(8);

    const bars = await SELF.fetch(`${ORIGIN}/api/discord/chart.png?t=bars&n=Steve,Alex&v=12,4&c=3d8a26&rank=1`);
    expect(bars.status).toBe(200);
    expect((await SELF.fetch(`${ORIGIN}/api/discord/chart.png?t=line&v=nope`)).status).toBe(400);
    expect((await SELF.fetch(`${ORIGIN}/api/discord/sprite/not-a-sprite.png`)).status).toBe(404);
  });

  it('ignores an old skin’s solid hat layer, as the game does', async () => {
    const skin = new Uint8Array(64 * 32 * 4);
    for (let i = 0; i < skin.length; i += 4) skin.set([0, 0, 0, 255], i); // every pixel opaque black, hat included
    for (let y = 8; y < 16; y++) for (let x = 8; x < 16; x++) skin.set([238, 180, 159, 255], (y * 64 + x) * 4);
    const back = await png.decodePng(await png.face(await png.encodePng(64, 32, skin)));
    expect(back.pixel(20, 20)).toEqual([238, 180, 159, 255]);
  });

  it('looks an offline-mode player’s face up by name', async () => {
    const solid = async (rgb) => {
      const px = new Uint8Array(64 * 64 * 4);
      for (let i = 0; i < px.length; i += 4) px.set([...rgb, 255], i);
      return new Response(await png.encodePng(64, 64, px), { headers: { 'Content-Type': 'image/png' } });
    };
    const offline = 'a1b2c3d4e5f63a7b8c9d0e1f2a3b4c5d'; // version 3: made from the name, unknown to Mojang
    const real = 'da14632d5c52486b8e669e836cd919bd';
    const inner = globalThis.fetch;
    vi.stubGlobal('fetch', async (input, init) => {
      const url = typeof input === 'string' ? input : input.url;
      if (url.endsWith('/lookup/name/Offliner_')) return Response.json({ id: real, name: 'Offliner_' });
      if (url === `https://sessionserver.mojang.com/session/minecraft/profile/${real}`) {
        const textures = btoa(JSON.stringify({ textures: { SKIN: { url: 'http://textures.minecraft.net/texture/abc' } } }));
        return Response.json({ id: real, properties: [{ name: 'textures', value: textures }] });
      }
      if (url === 'https://textures.minecraft.net/texture/abc') return solid([20, 220, 240]);
      if (url.startsWith('https://sessionserver.mojang.com/')) return new Response(null, { status: 204 });
      return inner(input, init);
    });
    const res = await SELF.fetch(`${ORIGIN}/api/discord/head/${offline}.png?v=4&n=Offliner_`);
    expect(res.status).toBe(200);
    const face = await png.decodePng(new Uint8Array(await res.arrayBuffer()));
    expect(face.pixel(20, 20)).toEqual([20, 220, 240, 255]);
  });

  it('asks a mirror by uuid, never someone else’s skin by name, when Mojang is busy', async () => {
    const solid = async (rgb) => {
      const px = new Uint8Array(64 * 64 * 4);
      for (let i = 0; i < px.length; i += 4) px.set([...rgb, 255], i);
      return new Response(await png.encodePng(64, 64, px), { headers: { 'Content-Type': 'image/png' } });
    };
    const uuid = '0123456789ab4def8123456789abcdef'; // version 4: a Mojang account
    const asked = [];
    const inner = globalThis.fetch;
    vi.stubGlobal('fetch', async (input, init) => {
      const url = typeof input === 'string' ? input : input.url;
      asked.push(url);
      if (url.startsWith('https://sessionserver.mojang.com/')) return new Response('', { status: 429 });
      if (url === `https://crafatar.com/skins/${uuid}`) return solid([10, 200, 30]);
      if (/minotar\.net|mc-heads\.net/.test(url)) return solid([255, 0, 0]);
      return inner(input, init);
    });
    const res = await SELF.fetch(`${ORIGIN}/api/discord/head/${uuid}.png?v=4`);
    expect(res.status).toBe(200);
    const face = await png.decodePng(new Uint8Array(await res.arrayBuffer()));
    expect(face.pixel(20, 20)).toEqual([10, 200, 30, 255]);
    expect(asked.some((u) => /\/Steve$/i.test(u))).toBe(false);
  });
});
