// The home page's real server. The page shows one public server's own stats as its example (HOME_SERVER, a slug, and
// HOME_PLAYER, the player whose page it shows: wrangler.jsonc), and lets that server's own players talk in its chat.
//
//   homeSummary()               everything the page draws, put on the page itself so nothing pops in (src/index.js homePage)
//   GET  /api/site/home         the same, for a page that came without it
//   GET  /api/site/home/now     only what changes: who's on and the newest chat, every few seconds
//   GET  /api/site/home/me      whether whoever's signed in may talk, and as whom: { state, ign? }
//   POST /api/site/home/say     { text }  a message into the server's game chat, as the sender's own player
//
// None of it says which server: that's the site's to decide, never the request's. What's shown is only what anyone sees
// on that server's pages (src/stats/homesummary.js); if it stops being public, it stops being shown here too.
import { accountOf } from '../accounts/account.js';
import { serverBySlug } from '../core/directory.js';
import { ipKey, limit, tooMany } from '../core/limiter.js';
import { tenantStub } from '../core/tenantenv.js';
import { json } from '../core/util.js';
import { body } from './site.js';

const NOW_MS = 4_000;
const REST_MS = 120_000;
const KEEP_S = 7 * 86400; // how long the last good copy may stand in when the server's stats can't be read

// The server the home page shows: its directory row, or null.
export const homeServer = (env) => serverBySlug(env, env.HOME_SERVER || '');

// Kept in this isolate, and behind it in Cloudflare's cache, where a copy outlives the isolate: it's answered from until
// it's `freshMs` old, and after that only if the real thing can't be had.
const memory = new Map(); // key -> { at, value, pending }
const cacheUrl = (key) => `https://home.mcstats.internal/v1/${key}`;

async function kept(key, freshMs, compute) {
  let hit = memory.get(key);
  if (hit?.value && Date.now() - hit.at < freshMs) return hit.value;
  if (hit?.pending) return hit.pending;
  hit = hit ?? { at: 0, value: null };
  memory.set(key, hit);
  hit.pending = (async () => {
    const stored = await caches.default.match(cacheUrl(key)).then((r) => r?.json()).catch(() => null);
    if (stored && stored.at > hit.at) Object.assign(hit, stored);
    if (hit.value && Date.now() - hit.at < freshMs) return hit.value;
    try {
      const value = await compute();
      if (value === null) { // not public (any more): nothing of it is kept either
        memory.delete(key);
        await caches.default.delete(cacheUrl(key)).catch(() => {});
        return null;
      }
      Object.assign(hit, { at: Date.now(), value });
      await caches.default.put(cacheUrl(key), new Response(JSON.stringify({ at: hit.at, value }), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': `max-age=${KEEP_S}` },
      })).catch(() => {});
    } catch (err) {
      console.error(`home ${key}:`, err.message);
      hit.at = Date.now() - freshMs + Math.min(freshMs, 10_000); // the old one a little longer, rather than asking at every turn
    }
    return hit.value;
  })().finally(() => { hit.pending = null; });
  return hit.pending;
}

export async function homeNow(env) {
  const row = await homeServer(env);
  return row ? kept(`${row.id}/now`, NOW_MS, () => tenantStub(env, row.id).homeNow()) : null;
}

export async function homeSummary(env) {
  const row = await homeServer(env);
  if (!row) return null;
  const player = /^[0-9a-f-]{36}$/.test(env.HOME_PLAYER || '') ? env.HOME_PLAYER : null;
  const [now, rest] = await Promise.all([
    homeNow(env), kept(`${row.id}/rest`, REST_MS, () => tenantStub(env, row.id).homeRest(player)),
  ]);
  return now && rest ? { base: `/${row.slug}`, name: row.name, now, ...rest } : null;
}

// Forgets what's kept, for the tests.
export const forgetHome = () => memory.clear();

// For the page: the summary as a script to put in it, or '' when it isn't ready within `ms` (the page then asks for it itself).
export async function homeScript(env, ms = 700) {
  const s = await Promise.race([homeSummary(env).catch(() => null), new Promise((r) => { setTimeout(r, ms, null); })]);
  // "<" can't end the script, or open a comment, whatever anyone called themselves
  return s ? `<script>window.MCS_HOME=${JSON.stringify(s).replace(/</g, '\\u003c')}</script>` : '';
}

const shared = (value, seconds) => (value
  ? new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${seconds}` } })
  : json({ error: 'The example server’s stats can’t be reached right now.' }, 503));

// As this account, one of the server's own routes: what a member of it could do on its own pages, no more.
function asAccount(env, row, url, email, path, init) {
  const headers = { ...init?.headers, Origin: url.origin, 'X-MCS-Who': JSON.stringify({ viewer: false, email }) };
  return tenantStub(env, row.id).fetch(new Request(new URL(path, url), { ...init, headers }));
}

// Whether they may talk from here: only as a player of their own on that server. Someone who'd show as [Admin] there talks
// from its own pages instead.
export async function homeMe(request, env, url) {
  const row = await homeServer(env);
  if (!row) return { state: 'offline' };
  const account = await accountOf(request, env);
  if (!account) return { state: 'signed_out' };
  const res = await asAccount(env, row, url, account.email, '/api/chat/me');
  if (!res.ok) return { state: 'offline' };
  const me = await res.json();
  if (me.refused) return { state: me.refused };
  if (!me.ign || me.admin) return { state: 'unlinked' };
  return { state: me.linked ? 'ok' : 'offline', ign: me.ign, max: me.max };
}

const WHY = {
  signed_out: 'Sign in to your mcstats account to talk.',
  not_member: 'This account hasn’t joined the server’s page on mcstats yet, so it can’t talk here.',
  blocked: 'This account isn’t allowed to send messages to the server.',
  unlinked: 'Link your Minecraft player on the server’s page first, then you can talk here.',
  offline: 'The server isn’t connected right now, so messages can’t reach the game.',
};

async function say(request, env, url) {
  const r = await body(request, url);
  if (r instanceof Response) return r;
  const text = typeof r.b.text === 'string' ? r.b.text.trim() : '';
  if (!text) return json({ error: 'Type a message first.' }, 400);
  // no commands from the home page, not even whispers: only chat
  if (text.startsWith('/')) return json({ error: 'Commands don’t work here. Messages go to the game’s chat.', reason: 'command' }, 400);
  const me = await homeMe(request, env, url);
  if (me.state !== 'ok') return json({ error: WHY[me.state], reason: me.state }, me.state === 'offline' ? 503 : 403);
  const few = await limit(env, [[`home-say:${await ipKey(env, request)}`, 30, 300]]);
  if (!few.ok) return tooMany(few.retry);
  const account = await accountOf(request, env);
  const row = await homeServer(env);
  // the server's own route has the last word: who they are, how fast they may talk, what's a fair message
  return asAccount(env, row, url, account.email, '/api/chat/send', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }),
  });
}

export async function handleHome(request, env, url) {
  const p = url.pathname.slice('/api/site/home'.length);
  if (p === '/say') return say(request, env, url);
  if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405);
  if (p === '') return shared(await homeSummary(env), 30);
  if (p === '/now') return shared(await homeNow(env), 3);
  if (p === '/me') return json(await homeMe(request, env, url));
  return json({ error: 'not found' }, 404);
}
