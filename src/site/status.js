// The landing page's server status lookup: anyone types a Minecraft server's address and sees whether it's up, its
// message of the day, version, players and so on, and whether it has a public page on mcstats (public/js/home/home.js
// "server status"). The ping itself is api.mcstatus.io's, as for every server's once-a-minute check (src/stats/poll.js);
// this only asks it, keeps what the page shows, and looks the address up in the directory.
//
//   GET /api/site/status?address=play.example.net[:port]&edition=java|bedrock
//     { status: { online, host, port, … } (below), mcstats: { exact: [{ slug, name }], maybe: [{ slug, name }] } }
//     exact: public servers whose address (MC_SERVER, kept in the directory by src/core/tenant.js syncDirectory) is this one.
//     maybe: when there's none, public servers whose name or page address has the address's own name in it
//     ("wysterncraft" for play.wysterncraft.xyz), since a server's page may not have its address set.
//   GET /api/site/skin/<name>?uuid=…
//     a player's skin, for the heads of who's on (public/js/home/home.js crops the face out): the same as a server's own
//     /api/skin (src/pages/mcassets.js serveSkin, cached an hour), here for any server's players. Counted per visitor.
//
// Where its picture comes from: the ping; for a Bedrock server, which has none, the Java server at the same address if
// there is one; for one that's offline, the picture it last had (kept 30 days). The page then tries the one on its
// mcstats page, and at last shows the game's own picture for a server without one.
//
// Some big servers turn the status service away now and then (Hypixel does), and it calls them offline; and it can be busy.
// So before a server is said to be offline, a second service (https://api.mcsrvstat.us) is asked as well.
//
// Private servers and closed ones are never named: that an address belongs to a private mcstats server is theirs to
// say. Answers are cached for a minute (the status service caches as long) and counted per visitor.
import { ipKey, limit, tooMany } from '../core/limiter.js';
import { json } from '../core/util.js';
import { serveSkin } from '../pages/mcassets.js';

const HOST_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
const DEFAULT_PORT = { java: 25565, bedrock: 19132 };
const CACHE_SECONDS = 60;
const ICON_SECONDS = 30 * 86400;
const ASK_MS = 12_000; // how long a service may take

// An address as people write it ("Play.Example.net:25565", "https://play.example.net/") the one way it's kept:
// lowercased, without a scheme, a path, a trailing dot or the edition's default port. null when it isn't an address.
export function cleanAddress(raw, edition = 'java') {
  let s = String(raw ?? '').trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/\/.*$/, '');
  const m = /^(.+?)(?::(\d{1,5}))?$/.exec(s);
  if (!m) return null;
  const host = m[1].replace(/\.$/, '');
  const port = m[2] == null ? null : Number(m[2]);
  if (!host || host.length > 253 || !HOST_RE.test(host)) return null;
  if (port != null && (port < 1 || port > 65535)) return null;
  s = port == null || port === DEFAULT_PORT[edition] ? host : `${host}:${port}`;
  return s;
}

// The part of a host name that names the server: "wysterncraft" in play.wysterncraft.xyz or mc.wysterncraft.co.uk.
// null for an IP address, or a name too short to search by.
export function nameOf(address) {
  const host = address.replace(/:\d+$/, '');
  if (/^[\d.]+$/.test(host)) return null;
  const parts = host.split('.');
  // a two-letter country code under a short second level (co.uk, com.au) takes one more part off the end
  const cut = parts.length > 2 && parts.at(-1).length === 2 && parts.at(-2).length <= 3 ? 2 : 1;
  const name = parts.length > cut ? parts[parts.length - cut - 1] : parts[0];
  return name && name.length >= 4 ? name : null;
}

const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : null);
const int = (v) => (Number.isFinite(v) ? Math.trunc(v) : null);

// A server's picture as it sends it: a 64×64 PNG as a data: address (some break it over several lines).
function iconOf(d) {
  const icon = typeof d?.icon === 'string' ? d.icon.replace(/\s+/g, '') : '';
  return /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(icon) && icon.length < 120_000 ? icon : null;
}

// What the page shows, from the status service's answer (https://mcstatus.io/docs), and nothing else of it.
function shape(d, edition) {
  const out = {
    edition,
    online: !!d.online,
    host: str(d.host, 253),
    port: int(d.port),
    ip: str(d.ip_address, 64),
    eula_blocked: !!d.eula_blocked,
    checked_at: int(d.retrieved_at),
  };
  if (!d.online) return out;
  out.motd = { raw: str(d.motd?.raw, 1000) ?? '', clean: str(d.motd?.clean, 1000) ?? '' };
  out.players = { online: int(d.players?.online) ?? 0, max: int(d.players?.max) ?? 0 };
  if (edition === 'java') {
    out.version = { name: str(d.version?.name_clean, 120), raw: str(d.version?.name_raw, 300), protocol: int(d.version?.protocol) };
    out.players.list = (Array.isArray(d.players?.list) ? d.players.list : []).slice(0, 100)
      .map((p) => ({ uuid: str(p?.uuid, 36), name: str(p?.name_clean, 64) ?? '' }))
      .filter((p) => p.name);
    out.srv = d.srv_record ? { host: str(d.srv_record.host, 253), port: int(d.srv_record.port) } : null;
    out.software = str(d.software, 120);
    out.icon = iconOf(d);
    const named = (list) => (Array.isArray(list) ? list : []).slice(0, 300)
      .map((x) => ({ name: str(x?.name, 80) ?? '', version: str(x?.version, 60) })).filter((x) => x.name);
    out.mods = named(d.mods);
    out.plugins = named(d.plugins);
  } else {
    out.version = { name: str(d.version?.name, 120), protocol: int(d.version?.protocol) };
    out.gamemode = str(d.gamemode, 40);
    out.server_id = str(d.server_id, 40);
    out.edition_name = str(d.edition, 10);
  }
  return out;
}

// The public servers on mcstats this address belongs to, or may.
async function onMcstats(env, address) {
  const exact = await env.DIRECTORY.prepare(
    'SELECT slug, name FROM servers WHERE address = ? AND public = 1 AND closed_at IS NULL ORDER BY created_at LIMIT 5',
  ).bind(address).all();
  if (exact.results.length) return { exact: exact.results, maybe: [] };
  const name = nameOf(address);
  if (!name) return { exact: [], maybe: [] };
  // the name is letters, digits and dashes only (cleanAddress), so it needs no escaping in LIKE
  const maybe = await env.DIRECTORY.prepare(
    `SELECT slug, name FROM servers WHERE public = 1 AND closed_at IS NULL
       AND (slug LIKE ?1 OR replace(lower(name), ' ', '') LIKE ?1) ORDER BY created_at LIMIT 3`,
  ).bind(`%${name}%`).all();
  return { exact: [], maybe: maybe.results };
}

// A service's answer, or null when it doesn't give one.
async function ask(url) {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'mcstats.live (server status lookup)' }, signal: AbortSignal.timeout(ASK_MS) });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}
const inPath = (address) => encodeURIComponent(address).replace(/%3A/g, ':');
const first = (edition, address) => ask(`https://api.mcstatus.io/v2/status/${edition}/${inPath(address)}`);

// The second service's answer, put the way the first one says it.
async function second(edition, address) {
  const d = await ask(`https://api.mcsrvstat.us/${edition === 'bedrock' ? 'bedrock/' : ''}3/${inPath(address)}`);
  if (!d) return null;
  const lines = (v) => (Array.isArray(v) ? v.join('\n') : '');
  const at = d.debug?.cachetime ? d.debug.cachetime * 1000 : Date.now();
  return {
    online: d.online, host: address.replace(/:\d+$/, ''), port: d.port, ip_address: d.ip, eula_blocked: d.eula_blocked, retrieved_at: at,
    motd: { raw: lines(d.motd?.raw), clean: lines(d.motd?.clean) }, icon: d.icon, software: d.software,
    players: { online: d.players?.online, max: d.players?.max, list: d.players?.list?.map((p) => ({ uuid: p.uuid, name_clean: p.name })) },
    version: { name: d.version, name_clean: d.protocol?.name ?? d.version, name_raw: d.version, protocol: d.protocol?.version },
    mods: d.mods, plugins: d.plugins, gamemode: d.gamemode, server_id: d.serverid,
    srv_record: d.debug?.srv && d.hostname ? { host: d.hostname, port: d.port } : null,
  };
}

// What the page is told of an address: its status, with a picture. null when neither service answers.
async function lookUp(address, edition) {
  let d = await first(edition, address);
  if (!d?.online) {
    const other = await second(edition, address);
    if (other?.online || !d) d = other;
  }
  if (!d) return null;
  const status = shape(d, edition);
  const kept = new Request(`https://status.cache.mcstats/icon/${edition}/${encodeURIComponent(address)}`);
  if (status.online && edition === 'bedrock') status.icon = iconOf(await first('java', address.replace(/:\d+$/, '')));
  if (status.icon) await caches.default.put(kept, new Response(status.icon, { headers: { 'Cache-Control': `public, max-age=${ICON_SECONDS}` } }));
  else if (!status.online) status.icon = await caches.default.match(kept).then((r) => r?.text()) ?? null;
  return status;
}

export async function serverStatus(request, env, url) {
  if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405);
  const edition = url.searchParams.get('edition') === 'bedrock' ? 'bedrock' : 'java';
  const address = cleanAddress(url.searchParams.get('address'), edition);
  if (!address) return json({ error: 'That isn’t a server address. It’s a host name or IP, like play.example.net, with :port if it needs one.' }, 400);

  const lim = await limit(env, [[`status:${await ipKey(env, request)}`, 30, 60]]);
  if (!lim.ok) return tooMany(lim.retry);

  // the same address asked again within the minute is answered from the cache (the ping, not the directory's part)
  const cache = caches.default;
  const cacheKey = new Request(`https://status.cache.mcstats/${edition}/${encodeURIComponent(address)}`);
  let status = null;
  const hit = await cache.match(cacheKey);
  if (hit) status = await hit.json();
  else {
    status = await lookUp(address, edition);
    if (!status) return json({ error: 'The status service didn’t answer. Try again in a minute.' }, 502);
    await cache.put(cacheKey, new Response(JSON.stringify(status), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${CACHE_SECONDS}` },
    }));
  }
  // the directory's part is extra: if it can't be read, the status is still worth showing
  const mcstats = await onMcstats(env, address).catch((err) => {
    console.error('status lookup directory:', err.message);
    return { exact: [], maybe: [] };
  });
  return new Response(JSON.stringify({ address, status, mcstats }), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export async function statusSkin(request, env, url) {
  if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405);
  let name = '';
  try { name = decodeURIComponent(url.pathname.slice('/api/site/skin/'.length)); } catch { /* not a name */ }
  if (!/^[A-Za-z0-9_]{1,16}$/.test(name)) return json({ error: 'bad name' }, 400);
  const lim = await limit(env, [[`skin:${await ipKey(env, request)}`, 240, 60]]);
  if (!lim.ok) return tooMany(lim.retry);
  return serveSkin(env, name, (url.searchParams.get('uuid') || '').replace(/-/g, '').toLowerCase());
}
