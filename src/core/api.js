import { serveWorn, serveWornHead } from '../stats/eaglerskins.js';
import { signedIn } from '../accounts/auth.js';
import { POLL_SECONDS } from '../stats/poll.js';
import { chatPlayers, ingestChat, playerChat, readChat, searchChat } from '../stats/chat.js';
import { combatData, combatLog } from '../stats/combat.js';
import { backendSpan, chatSeason, clampRange, currentSeason, readSpan, scopeBounds, seasonFor } from '../stats/seasons.js';
import { backendParam, extensionScope, shownBackends, shownParam, sqlBackend } from '../stats/backends.js';
import { modOnline } from '../stats/online.js';
import { gearByServer, gearFor, gearStyles, ingestGear } from '../stats/gear.js';
import { advancementsFor, advancementsSummary, ingestAdvancements } from '../stats/advancements.js';
import { EXTENSIONS, extensionOptions, extensionServers, hasExtension } from '../pages/extensions.js';
import { ingestPack, servePack, serveSkull } from '../stats/pack.js';
import { ingestOnline } from '../stats/online.js';
import { serveFont, serveItem, serveSkin, serveTexture } from '../pages/mcassets.js';
import { ownSkins } from '../pages/heads.js';
import { connectLink, playerFor, sendWebChat, webChatMe } from '../live/link.js';
import { setBroadcastAsk } from '../live/broadcast.js';
import { answerConnect, connectedPlayer } from '../accounts/connect.js';
import { noteLink } from '../accounts/chatlink.js';
import { notePlayer, playerOfEmail } from '../accounts/picture.js';
import { ADMIN_SENDER, readWhispers, searchWhispers } from '../stats/whisper.js';
import { canonName, canonUuid, marks, playerGroup } from '../stats/aliases.js';
import { hiddenAfk, hiddenSessions, hourlyWithoutHidden, minPlaytime, notHidden, shortPlayers, withoutHidden } from '../stats/hidden.js';
import { afkAt, afkFor, afkOn, afkRows, afkState, afkTotals } from '../stats/afk.js';
import { decoded, json, UUID_RE, RARE } from './util.js';
import { adminAction, adminState, isAdmin, me } from '../admin/admin.js';
import { cached } from './cache.js';
import { accountMode } from '../stats/cracked.js';
import { presence } from '../live/presence.js';
import { groupState } from '../stats/groups.js';
import { teamRows } from '../stats/teams.js';
import { analytics, recordHit } from '../admin/analytics.js';
import { funnel } from '../admin/funnel.js';
import { serverAnalytics } from '../admin/serveranalytics.js';
import { handleVisit } from '../live/demo.js';
import { connectLiveview, handleLiveview, serverAccess } from '../live/liveview.js';
import { handleRoles, loadPerms } from '../accounts/roles.js';
import { blocksBoard, mobKillHours, playerBlocks } from '../stats/gamestats.js';
import { insights } from '../stats/insights.js';
import { adminOnlySections } from '../pages/layout.js';
import { readJoins } from '../stats/joins.js';
import { readPerf } from '../stats/perf.js';
import { currentImport, handleImport } from '../admin/imports/plan.js';
import { handleExport } from '../admin/export.js';
import { silences } from '../stats/silences.js';
import { handleModeration } from '../moderation/moderation.js';
import { ingestModeration, ingestRewind } from '../moderation/ingest.js';
import { handleStaff } from '../moderation/staff.js';

const DAY = 86400;
// The "Players seen" tile's periods besides the whole season, in days (players_recent in /api/status).
const RECENT_DAYS = { '30d': 30, '7d': 7, '1d': 1 };

// What the dashboard needs to know of an import: where from, and the time it covers (unix seconds), or null.
function importedSpan(env) {
  const i = env.STORAGE ? currentImport(env.STORAGE.sql) : null;
  return i && i.from != null ? { source: 'plan', from: Math.floor(i.from / 1000), to: Math.ceil(i.to / 1000) } : null;
}

function range(url, defaultDays, maxDays) {
  const now = Math.floor(Date.now() / 1000);
  let to = Number(url.searchParams.get('to')) || now;
  let from = Number(url.searchParams.get('from')) || to - defaultDays * DAY;
  if (maxDays && to - from > maxDays * DAY) from = to - maxDays * DAY;
  return [Math.floor(from), Math.floor(to)];
}

// Each season's teams and players' real names, from the roster table (filled by npm run roster:remote,
// so the names stay out of this public repository).
async function roster(db, season) {
  if (!season.n) return [];
  const { results } = await db.prepare('SELECT ign, name, team, egg FROM roster WHERE season = ? ORDER BY team, ign COLLATE NOCASE')
    .bind(season.n).all();
  return results;
}

// The season's teams in their order (src/stats/teams.js); [] before that table exists.
export const teams = (db, season) => (season.n ? teamRows(db, season.n) : []);

// Players' earlier teams (migrations/0017_team_history.sql): [{ ign, until, team }], oldest first.
export async function teamHistory(db, season) {
  if (!season.n) return [];
  try {
    return (await db.prepare('SELECT ign, until, team FROM team_history WHERE season = ? ORDER BY ign, until').bind(season.n).all()).results;
  } catch {
    return [];
  }
}

// Other accounts' names and the player each belongs to (src/stats/aliases.js), so the page can give them the same team.
async function aliases(db) {
  return (await db.prepare('SELECT alias, name FROM player_aliases').all()).results;
}

export async function handleApi(request, env, url, ctx) {
  // The server mod posts chat here. Its key was checked before the request got here (src/index.js,
  // src/core/tenant.js); each of these refuses unless it was (util.js ingestDenied).
  if (url.pathname === '/api/ingest/chat') {
    if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
    return ingestChat(request, env);
  }
  if (url.pathname === '/api/ingest/gear') {
    if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
    return ingestGear(request, env);
  }
  if (url.pathname === '/api/ingest/online') {
    if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
    return ingestOnline(request, env);
  }
  if (url.pathname === '/api/ingest/advancements') {
    if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
    return ingestAdvancements(request, env);
  }
  // files from the server's resource pack, for custom items and armor (src/stats/pack.js)
  // who was flagged, and how their recording is going (src/moderation/ingest.js); the recording itself is ingestRewind's
  if (url.pathname === '/api/ingest/moderation') {
    if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
    return ingestModeration(request, env);
  }
  if (url.pathname.startsWith('/api/ingest/rewind/')) return ingestRewind(request, env, url);
  if (url.pathname === '/api/ingest/pack') {
    if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
    return ingestPack(request, env);
  }

  // The server mod's WebSocket, which carries chat sent from the dashboard into the game.
  if (url.pathname === '/api/ingest/link') return connectLink(request, env);
  // And its Liveview connection, open only while an admin watches (src/live/liveview.js).
  if (url.pathname === '/api/ingest/liveview') return connectLiveview(request, env);

  // Who's asking, on this server (src/accounts/auth.js): a member who signed in, or someone who can only look.
  const who = await signedIn(request, env);
  if (!who) return json({ error: 'unauthorized', reason: 'join' }, 401);
  // What they may do here (src/accounts/roles.js). A member whose "view" an owner has switched off gets only
  // /api/me, so the page can say so.
  who.perms = await loadPerms(env, who);
  if (url.pathname === '/api/me') return me(env, who);
  if (!who.perms.view) return json({ error: 'no_access' }, 403);
  // Roles: the server's owners set its members' roles and permissions.
  if (url.pathname === '/api/admin/staff') return handleStaff(request, env, url, who, () => env.STAFF_CHANGED?.());
  if (url.pathname === '/api/moderation' || url.pathname.startsWith('/api/moderation/')) return handleModeration(request, env, url, who, env.TENANT_SELF ?? null);
  if (url.pathname === '/api/admin/roles') return handleRoles(request, env, url, who, () => serverAccess(env));

  // Chat from the dashboard, for accounts Roles lets chat: as their player (Admin → Players), or as Admin.
  if (url.pathname === '/api/chat/send') {
    if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
    return sendWebChat(request, env, url, who);
  }
  // Whether this account is asked before a message goes to every server of a network (src/live/broadcast.js).
  if (url.pathname === '/api/chat/broadcast-ask') return setBroadcastAsk(request, env, url, who);
  // A player asked in game to connect this account (/mcstats connect): its yes or no (src/accounts/connect.js).
  if (url.pathname === '/api/chat/connect') {
    if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) return json({ error: 'wrong origin' }, 403);
    if (!(request.headers.get('Content-Type') || '').startsWith('application/json')) return json({ error: 'expected JSON' }, 415);
    const email = who.email ?? who.account;
    if (!email) return json({ error: 'Sign in to connect a player.', reason: 'signed_out' }, 403);
    const b = await request.json().catch(() => null);
    if (!b || (typeof b.accept !== 'boolean' && b.elsewhere !== true)) return json({ error: 'expected { accept }' }, 400);
    const r = await answerConnect(env, who, b);
    // connected: the account's picture can be that player's head from now on (src/accounts/picture.js)
    if (b.accept && r.status === 200) {
      await notePlayer(env, email, await playerOfEmail(env, email, currentSeason(env)).catch(() => null));
      await noteLink(env, email, await connectedPlayer(env.DB, email));
    }
    return json(r.body, r.status);
  }
  // Liveview for whoever may see the server's pages, once its admins switched that on (src/live/demo.js).
  if (url.pathname === '/api/visit' || url.pathname.startsWith('/api/visit/')) return handleVisit(request, env, url, ctx);
  // Liveview: admins watching the world live, behind the server's own keys (src/live/liveview.js).
  if (url.pathname === '/api/liveview' || url.pathname.startsWith('/api/liveview/')) return handleLiveview(request, env, url, who, ctx);
  // Website analytics (src/admin/analytics.js): the page reports views, and admins read them (Admin → Analytics, Page),
  if (url.pathname === '/api/hit') return recordHit(request, env, who);
  if (url.pathname === '/api/admin/analytics') return analytics(env, url, who);
  // and how the Minecraft server's playerbase is doing, for the same page's Server view (src/admin/serveranalytics.js)
  if (url.pathname === '/api/admin/analytics/server') return serverAnalytics(env, url, who);
  if (url.pathname === '/api/admin/analytics/funnel') return funnel(env, url, who); // new players' stages (src/admin/funnel.js)
  // Who's online, pushed over a WebSocket as players join and leave (src/live/presence.js).
  // The page says who's signed in, so whispers reach them and the server knows they're on the website, and so that
  // this server's admins (staff) are told who's vanished.
  if (url.pathname === '/api/live') {
    const player = await playerFor(env, who.email, who.perms).catch(() => null);
    const watch = new Request('https://presence/watch', request);
    watch.headers.set('X-Viewer', JSON.stringify({ ...(player?.admin ? { admin: true } : player?.ign && !player.elsewhere ? { ign: player.ign } : {}), ...(isAdmin(env, who) && { staff: true }), access: env.LIVE_ACCESS }));
    return presence(env).fetch(watch);
  }
  // The admin page: this server's admins only.
  if (url.pathname === '/api/admin') {
    if (!isAdmin(env, who)) return json({ error: 'forbidden' }, 403);
    const season = seasonFor(env, url);
    if (!season) return json({ error: 'bad season' }, 400);
    if (request.method === 'POST') return adminAction(request, env, url, season);
    if (request.method === 'GET') return adminState(env, season, who);
    return json({ error: 'method not allowed' }, 405);
  }
  // Admin → Import data and Export data (src/admin/imports/plan.js, src/admin/export.js): this server's admins only.
  if (url.pathname === '/api/admin/import' || url.pathname.startsWith('/api/admin/import/')) {
    if (!isAdmin(env, who)) return json({ error: 'forbidden' }, 403);
    return handleImport(request, env, url, who);
  }
  if (url.pathname.startsWith('/api/admin/export/')) {
    if (!isAdmin(env, who)) return json({ error: 'forbidden' }, 403);
    if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405);
    return handleExport(env, url);
  }
  if (request.method !== 'GET') return json({ error: 'method not allowed' }, 405);
  // How the server itself runs (mod 2.19.0, src/stats/perf.js): Admin → Performance, this server's admins only.
  if (url.pathname === '/api/admin/perf') return isAdmin(env, who) ? readPerf(env, url) : json({ error: 'forbidden' }, 403);
  if (url.pathname === '/api/chat/me') return webChatMe(env, who);
  // Your own whispers, and everyone's for the server's admins when they've switched that on (src/stats/whisper.js).
  const findWhispers = url.pathname === '/api/chat/search' && url.searchParams.get('kind') === 'whisper';
  if (url.pathname === '/api/chat/whispers' || findWhispers) {
    const season = seasonFor(env, url);
    if (!season) return json({ error: 'bad season' }, 400);
    const player = await playerFor(env, who.email, who.perms);
    const me = player?.admin ? ADMIN_SENDER : player?.elsewhere ? null : player?.ign ?? null;
    return findWhispers ? searchWhispers(env, url, me, chatSeason(env, season), isAdmin(env, who)) : readWhispers(env, url, me, season, isAdmin(env, who));
  }

  // Game textures and skins, for the 3D player model.
  if (url.pathname.startsWith('/api/mc/item/')) return serveItem(env, url.pathname.slice(13));
  if (url.pathname === '/api/mc/font.json') return serveFont(env);
  if (url.pathname.startsWith('/api/mc/')) return serveTexture(env, url.pathname.slice(8));
  const skin = url.pathname.match(/^\/api\/skin\/([^/]+)$/);
  if (skin) return serveSkin(env, decoded(skin[1]), (url.searchParams.get('uuid') || '').replace(/-/g, '').toLowerCase());
  // custom items: the server's resource pack's own textures and models, and the skins player heads show (src/stats/pack.js)
  const pack = url.pathname.match(/^\/api\/pack\/([0-9a-f]{40})$/);
  if (pack) return servePack(env, pack[1]);
  // the skins players wear in Eaglercraft, and the heads on them (src/stats/eaglerskins.js)
  const worn = url.pathname.match(/^\/api\/worn\/([0-9a-f]{40})\.png$/);
  if (worn) return serveWorn(env, worn[1]);
  const wornHead = url.pathname.match(/^\/api\/worn\/head\/([0-9a-f]{40}|preset-\d{1,2})\.png$/);
  if (wornHead) return serveWornHead(env, wornHead[1]);
  const skull = url.pathname.match(/^\/api\/skull\/([0-9a-f]{16,80})$/);
  if (skull) return serveSkull(skull[1]);

  // Everything below is limited to one season's time span when ?season=N is given.
  const season = seasonFor(env, url);
  if (!season) return json({ error: 'bad season' }, 400);
  const { lo, hi } = season;

  const db = env.DB;
  const path = url.pathname;

  if (path === '/api/status') {
    const last = await db.prepare(
      'SELECT ts, up, online, max, listed, afk FROM snapshots WHERE ts >= ? AND ts < ? ORDER BY ts DESC LIMIT 1'
    ).bind(lo, hi).first();
    // whether this server has AFK time at all, and after how long its mod calls a player AFK (src/stats/afk.js)
    const afk = await afkState(env);
    let online = [];
    // a network's backends (src/stats/backends.js): [] on a single server, so its page shows nothing of them
    const backends = await shownBackends(db);
    if (last) {
      // (backend: where each one was at that check, on a network)
      const { results } = await db.prepare(
        `SELECT ${canonUuid('p.name', 'p.uuid')} AS uuid, ${canonName('p.name')} AS name, MAX(s.start_ts, ?2) AS start_ts${backends.length
          ? ', (SELECT st.backend FROM stints st WHERE st.uuid = s.uuid AND st.end_ts = ?1 ORDER BY st.start_ts DESC LIMIT 1) AS backend' : ''}
         FROM sessions s JOIN players p ON p.uuid = s.uuid
         WHERE s.end_ts = ?1 AND ${notHidden('p.name')} ORDER BY s.start_ts`
      ).bind(last.ts, lo).all();
      online = results;
      const hidden = await hiddenSessions(db, last.ts, last.ts);
      last.listed = withoutHidden(hidden, last.ts, last.listed);
      last.online = withoutHidden(hidden, last.ts, last.online);
      // who of them is AFK (afk: since when), and how many that makes
      if (afk.on) {
        const away = await afkAt(db, last.ts);
        for (const p of online) if (away.has(p.uuid)) p.afk = away.get(p.uuid);
        last.afk = Math.min(last.online, hidden.length ? withoutHidden(await hiddenAfk(db, last.ts, last.ts), last.ts, last.afk) : last.afk);
      } else last.afk = 0;
    }
    // "Seen this season" and the peak read every session and hour of the season, so they're kept for
    // a few minutes (src/core/cache.js); the current hour's peak is always read fresh. From the start of
    // tracking, "seen" is everyone first seen before it ended; later seasons count who has a session in them.
    const hourNow = Math.floor(Date.now() / 3600_000) * 3600;
    // (players with little playtime, when that's switched on, aren't counted: src/stats/hidden.js)
    const slow = await cached(db, `status2:${season.n ?? 'all'}:${hourNow}:${minPlaytime(env)}`, 300, async () => {
      const short = await shortPlayers(env, POLL_SECONDS);
      const seen = lo === 0
        ? await db.prepare(`SELECT DISTINCT lower(${canonName('p.name')}) AS n FROM players p WHERE first_seen < ? AND ${notHidden('p.name')}`).bind(hi).raw()
        : await db.prepare(
          `SELECT DISTINCT lower(${canonName('p.name')}) AS n FROM sessions s JOIN players p ON p.uuid = s.uuid
           WHERE s.end_ts >= ? AND s.start_ts < ? AND ${notHidden('p.name')}`
        ).bind(lo, hi).raw();
      const totals = { players: short.size ? seen.filter(([n]) => !short.has(n)).length : seen.length };
      // the tile's other periods: who played in the last 30 days, 7 days and 24 hours (only while the season runs;
      // a window never reaches back past the season's start)
      const nowTs = Math.floor(Date.now() / 1000);
      let recent = null;
      if (hi > nowTs) {
        const lastSeen = await db.prepare(
          `SELECT lower(${canonName('p.name')}) AS n, MAX(s.end_ts) AS last FROM sessions s JOIN players p ON p.uuid = s.uuid
           WHERE s.end_ts >= ? AND s.start_ts < ? AND ${notHidden('p.name')} GROUP BY 1`
        ).bind(Math.max(lo, nowTs - 30 * DAY), hi).raw();
        const counted = short.size ? lastSeen.filter(([n]) => !short.has(n)) : lastSeen;
        recent = Object.fromEntries(Object.entries(RECENT_DAYS).map(([k, d]) => [k, counted.filter(([, last]) => last >= nowTs - d * DAY).length]));
      }
      const done = await hourlyWithoutHidden(db, await db.prepare(
        'SELECT hour_ts, samples, up_samples, online_sum, peak FROM hourly WHERE hour_ts > ? AND hour_ts < ? ORDER BY hour_ts'
      ).bind(lo - 3600, Math.min(hi, hourNow)).raw());
      // online_sum is player-minutes: everyone's time on the server, added up
      return { players: totals?.players ?? 0, recent, peak: done.reduce((n, r) => Math.max(n, r[4]), 0), minutes: done.reduce((n, r) => n + r[3], 0) };
    });
    // one backend of a network (?backend=): the season's totals below are its own; the rest is the whole network's
    const only = await shownParam(db, url);
    const own = only != null ? await backendTotals(env, season, only) : null;
    const totals = { players: slow.players };
    const first = await db.prepare('SELECT MIN(ts) AS ts FROM snapshots WHERE ts >= ? AND ts < ?').bind(lo, hi).first();
    const nowRows = hi > hourNow ? await hourlyWithoutHidden(db, await db.prepare(
      'SELECT hour_ts, samples, up_samples, online_sum, peak FROM hourly WHERE hour_ts >= ? AND hour_ts < ?'
    ).bind(Math.max(hourNow, lo - 3600), hi).raw()) : [];
    const peak = { n: nowRows.reduce((n, r) => Math.max(n, r[4]), slow.peak) };
    // The mod logs "Server stopped" when the server shuts down (it sleeps while nobody's on).
    const serverEvent = await db.prepare(
      `SELECT ts_ms AS ts, text FROM chat WHERE kind = 'server' AND ${RARE} AND ts_ms >= ? AND ts_ms < ? ORDER BY ts_ms DESC LIMIT 1`
    ).bind(lo * 1000, hi * 1000).first();
    return json({
      tz: env.TZ_NAME || 'America/Los_Angeles',
      poll_seconds: POLL_SECONDS,
      now: Math.floor(Date.now() / 1000),
      last: last ?? null,
      online,
      players_total: own ? own.players : totals?.players ?? 0,
      // players seen in the last 30 days, 7 days and 24 hours ({ '30d', '7d', '1d' }), null once the season is over
      players_recent: (own ?? slow).recent ?? null,
      data_start: first?.ts ?? null,
      peak_ever: own ? own.peak : peak?.n ?? 0,
      played_minutes: own ? own.minutes : nowRows.reduce((n, r) => n + r[3], slow.minutes ?? 0), // the whole season so far
      server_event: serverEvent ?? null,
      season: season.info,
      afk,
      // 'cracked' or 'premium' (src/stats/cracked.js), null until players have joined
      accounts: await accountMode(db),
      // a network's backends, each with whether it's up and how many are on it now (src/stats/backends.js); [] otherwise
      backends: backends.length ? await backendsNow(db, backends) : [],
      // stretches nothing was recorded, and stretches the server is known to have been off (src/stats/silences.js)
      ...(await cached(db, `silences:${season.n ?? 'all'}`, 300, () => silences(db, lo, hi, Math.floor(Date.now() / 1000)))),
      // history brought in from elsewhere (src/admin/imports/plan.js): { source, from, to } (unix seconds), or null
      imported: importedSpan(env),
      // seconds since the mod last uploaded anything (it sends who's online every 20 seconds), null if it never has:
      // the page says the mod isn't connected when the server is up and this is old or missing
      mod_ago: Number(env.LAST_UPLOAD_AT) ? Math.max(0, Math.floor(Date.now() / 1000) - Number(env.LAST_UPLOAD_AT)) : null,
    });
  }

  // the players whose heads are drawn from the skin this server gives them
  if (path === '/api/skins') return ownSkins(db);

  if (path === '/api/roster') {
    // (without the Teams extension nobody's on a team here, whatever the roster still has for when it's switched on again)
    const sides = hasExtension(env, 'teams');
    const players = await roster(env.DB, season);
    const { groups, members, history } = await groupState(env);
    return json({
      players: sides ? players : players.map((p) => ({ ...p, team: '' })), aliases: await aliases(env.DB),
      teams: sides ? await teams(env.DB, season) : [], history: sides ? await teamHistory(env.DB, season) : [],
      // players' groups (src/stats/groups.js): the groups, [[name, group id]], and the ones they were in before
      groups, members: members.map(([name, id]) => [name, id]), group_history: history,
    });
  }

  if (path === '/api/leaderboard') {
    // one backend of a network (?backend=), or a network with seasons for one backend: time on each backend (stints)
    const only = backendParam(url);
    if (only != null || season.by) return stintBoard(env, url, season, only);
    const [from, to] = clampRange(season, ...range(url, 36500));
    if (from >= to) return json({ from, to, players: [] });
    const piece = await boardPiece(db, url, 'sessions', from, to);
    const { results } = await db.prepare(
      `SELECT ${canonUuid('p.name', 'p.uuid')} AS uuid, ${canonName('p.name')} AS name, MIN(p.first_seen) AS first_seen,
              SUM(MIN(s.end_ts + ?3, ?2) - MAX(s.start_ts, ?1)) AS secs,
              COUNT(*) AS sessions,
              MIN(MAX(s.end_ts), ?2 - ?3) AS last_seen,
              SUM(COALESCE(s.afk_secs, 0)) AS imported_afk
       FROM sessions s JOIN players p ON p.uuid = s.uuid
       WHERE s.end_ts > ?1 - ?3 AND s.start_ts < ?2 AND ${notHidden('p.name')}${endsIn('s', piece)}
       GROUP BY lower(${canonName('p.name')}) ORDER BY secs DESC`
    ).bind(from, to, POLL_SECONDS).all();
    // how much of each one's time was AFK (src/stats/afk.js), for the leaderboard's active time and its split bars; an
    // import's AFK time is only known per session (src/admin/imports/plan.js), so it's added in whole
    const away = afkOn(env) ? await afkTotals(db, from, to, POLL_SECONDS, endsIn('a', piece)) : new Map();
    if (piece) {
      // a piece's AFK time goes along by itself: a stretch can end in another piece than the session it's in, so only
      // the page, with all of them, can say how much of someone's time it was
      for (const p of results) {
        p.afk = afkOn(env) ? p.imported_afk : 0;
        delete p.imported_afk;
      }
      return json({ from, to, players: await withoutShort(env, results), away: [...away] });
    }
    for (const p of results) {
      p.afk = afkOn(env) ? Math.min(p.secs, (away.get(String(p.name).toLowerCase()) || 0) + p.imported_afk) : 0;
      delete p.imported_afk;
    }
    return json({ from, to, players: await withoutShort(env, results) });
  }

  if (path === '/api/snapshots' && backendParam(url) != null) {
    // one backend of a network: its own count at each check (src/stats/backends.js), with nobody AFK split out
    const [from, to] = clampRange(season, ...range(url, 1, 8));
    const rows = await db.prepare('SELECT ts, 1, online, 0 FROM snapshot_backends WHERE backend = ? AND ts >= ? AND ts < ? AND ts <= ? ORDER BY ts')
      .bind(backendParam(url), from, hi, to).raw();
    return json({ from, to, cols: ['ts', 'up', 'online', 'afk'], rows });
  }

  if (path === '/api/hourly' && backendParam(url) != null) {
    // one backend's hours, from its checks (src/stats/backends.js): only from when the network began, to the end of the
    // hour `to` is in, as the whole server's are below, but never past the season's end
    const [reqFrom, reqTo] = range(url, 371, 800);
    const from = Math.max(reqFrom, Math.floor(lo / 3600) * 3600);
    const to = Math.min(reqTo, hi - 1);
    const rows = await db.prepare(
      `SELECT ts - ts % 3600 AS h, COUNT(*), COUNT(*), SUM(online), MAX(online), 0, MAX(online) FROM snapshot_backends
       WHERE backend = ? AND ts >= ? AND ts < ? GROUP BY h ORDER BY h`
    ).bind(backendParam(url), from, Math.min((Math.floor(to / 3600) + 1) * 3600, hi)).raw();
    return json({ from, to, cols: ['hour_ts', 'samples', 'up_samples', 'online_sum', 'peak', 'afk_sum', 'active_peak'], rows });
  }

  if (path === '/api/sessions' && backendParam(url) != null) {
    // one backend's stretches (time on it), shaped as sessions are
    const [from, to] = clampRange(season, ...range(url, 1, 120));
    const rows = await db.prepare(
      `SELECT ${canonUuid('p.name', 'p.uuid')}, ${canonName('p.name')}, MAX(s.start_ts, ?4), MIN(s.end_ts, ?5 - ?3) FROM stints s JOIN players p ON p.uuid = s.uuid
       WHERE s.backend = ?6 AND s.end_ts > ?1 - ?3 AND s.start_ts < ?2 AND ${notHidden('p.name')} ORDER BY s.start_ts`
    ).bind(from, to, POLL_SECONDS, lo, hi, backendParam(url)).raw();
    return json({ from, to, poll_seconds: POLL_SECONDS, cols: ['uuid', 'name', 'start_ts', 'end_ts'], rows });
  }

  if (path === '/api/stints') {
    // everyone's time on each backend of a network (src/stats/backends.js), shaped as sessions are with the backend at the
    // end, for the Players online chart's By server view; a single server has none to tell apart
    const [from, to] = clampRange(season, ...range(url, 1, 120));
    const shown = new Set((await shownBackends(db)).map((b) => b.id));
    const rows = shown.size ? await db.prepare(
      `SELECT ${canonUuid('p.name', 'p.uuid')}, ${canonName('p.name')}, MAX(s.start_ts, ?4), MIN(s.end_ts, ?5 - ?3), s.backend FROM stints s JOIN players p ON p.uuid = s.uuid
       WHERE s.end_ts > ?1 - ?3 AND s.start_ts < ?2 AND ${notHidden('p.name')} ORDER BY s.start_ts`
    ).bind(from, to, POLL_SECONDS, lo, hi).raw() : [];
    // the ones anyone was on at all this season (it reads every stretch, so it's kept for an hour)
    const used = shown.size ? await cached(db, `backends_used:${season.n ?? ''}`, 3600, async () => (await db.prepare(
      'SELECT DISTINCT backend FROM stints WHERE end_ts >= ? AND start_ts < ?').bind(lo, hi).raw()).map((r) => r[0])) : [];
    return json({ from, to, poll_seconds: POLL_SECONDS, cols: ['uuid', 'name', 'start_ts', 'end_ts', 'backend'], rows: rows.filter((r) => shown.has(r[4])), backends: used.filter((b) => shown.has(b)) });
  }

  if (path === '/api/snapshots') {
    // Minute-level data is only offered for short ranges to keep database reads low.
    const [from, to] = clampRange(season, ...range(url, 1, 8));
    const rows = await db.prepare('SELECT ts, up, online, afk FROM snapshots WHERE ts >= ? AND ts < ? AND ts <= ? ORDER BY ts')
      .bind(from, hi, to).raw();
    const hidden = rows.length ? await hiddenSessions(db, rows[0][0], rows[rows.length - 1][0]) : [];
    const away = hidden.length ? await hiddenAfk(db, rows[0][0], rows[rows.length - 1][0]) : [];
    const keepAfk = afkOn(env);
    for (const r of rows) {
      if (hidden.length) r[2] = withoutHidden(hidden, r[0], r[2]);
      // afk: how many of the players counted were AFK at that check (never more than were on)
      r[3] = keepAfk ? Math.min(r[2], withoutHidden(away, r[0], r[3])) : 0;
    }
    return json({ from, to, cols: ['ts', 'up', 'online', 'afk'], rows });
  }

  if (path === '/api/hourly') {
    const [reqFrom, reqTo] = range(url, 371, 800);
    // An hour that a season starts partway through still belongs to it.
    const from = Math.max(reqFrom, Math.floor(lo / 3600) * 3600);
    const to = Math.min(reqTo, hi - 1);
    const rows = await hourlyWithoutHidden(db, await db.prepare(
      'SELECT hour_ts, samples, up_samples, online_sum, peak, afk_sum, active_peak FROM hourly WHERE hour_ts >= ? AND hour_ts <= ? ORDER BY hour_ts'
    ).bind(from, to).raw());
    // afk_sum: the AFK player-minutes in the hour; active_peak: the most players on and not AFK at once (the peak
    // itself for an hour with no AFK time recorded)
    const keepAfk = afkOn(env);
    for (const r of rows) {
      r[5] = keepAfk ? Math.min(r[3], r[5] ?? 0) : 0;
      r[6] = keepAfk && r[6] != null ? Math.min(r[4], r[6]) : r[4];
    }
    return json({ from, to, cols: ['hour_ts', 'samples', 'up_samples', 'online_sum', 'peak', 'afk_sum', 'active_peak'], rows });
  }

  if (path === '/api/sessions') {
    // Everyone's sessions overlapping a window, for "who was online" lookups.
    const [from, to] = clampRange(season, ...range(url, 1, 120));
    const rows = await db.prepare(
      `SELECT ${canonUuid('p.name', 'p.uuid')}, ${canonName('p.name')}, MAX(s.start_ts, ?4), MIN(s.end_ts, ?5 - ?3) FROM sessions s JOIN players p ON p.uuid = s.uuid
       WHERE s.end_ts > ?1 - ?3 AND s.start_ts < ?2 AND ${notHidden('p.name')} ORDER BY s.start_ts`
    ).bind(from, to, POLL_SECONDS, lo, hi).raw();
    return json({ from, to, poll_seconds: POLL_SECONDS, cols: ['uuid', 'name', 'start_ts', 'end_ts'], rows });
  }

  if (path === '/api/afk') {
    // Everyone's AFK stretches overlapping a window (src/stats/afk.js), shaped as /api/sessions' rows are, for telling who
    // was AFK at a moment and each team's active time.
    const [from, to] = clampRange(season, ...range(url, 1, 120));
    const rows = afkOn(env) ? await afkRows(db, from, to, POLL_SECONDS, lo, hi) : [];
    return json({ from, to, poll_seconds: POLL_SECONDS, cols: ['uuid', 'name', 'start_ts', 'end_ts'], rows });
  }

  // The chat log starts over at each chat reset (CHAT_RESETS); what came before stays in the database.
  const chat = chatSeason(env, season);
  if (path === '/api/chat') return readChat(env, url, chat);
  if (path === '/api/chat/search') return searchChat(env, url, chat);
  if (path === '/api/chat/players') return chatPlayers(env, chat);
  if (path === '/api/chat/player') return playerChat(env, url, chat);
  if (path === '/api/advancements') return advancementsFor(env, url, season);
  // the Advancements extension's page (src/pages/extensions.js): only on a server that has it
  if (path === '/api/advancements/summary') return hasExtension(env, 'advancements') ? advancementsSummary(env, season, await extensionScope(db, url, extensionServers(env).advancements)) : json({ error: 'not found' }, 404);
  // extensions' own routes (src/pages/extensions.js `server`): only on a server that has the extension
  for (const [id, a] of Object.entries(EXTENSIONS)) {
    const route = a.server?.routes?.[path];
    // (where: what narrows its stats to the server of a network that's picked, src/stats/backends.js extensionScope)
    if (route) return hasExtension(env, id) ? route(env, url, { season, opts: extensionOptions(env)[id] || {}, where: await extensionScope(db, url, extensionServers(env)[id]) }) : json({ error: 'not found' }, 404);
  }
  if (path === '/api/combat') return combatData(env, url, season);
  // New and returning players, this week against last, retention and regulars (src/stats/insights.js). What the
  // Activity page's admin-only sections show (Admin → Layout & UI, src/pages/layout.js ADMIN_ONLY) is left out for
  // everyone but the server's admins.
  if (path === '/api/insights') return insights(env, url, season, isAdmin(env, who) ? null : adminOnlySections(env, 'home'));
  // Everyone's mob kills in each hour, from the game's own counts (mod 2.19.0, src/stats/gamestats.js), or one backend's.
  // who has mined the most blocks, for Activity (?backend=: on one server of a network)
  if (path === '/api/blocks/top') {
    const r = await blocksBoard(db, { backend: await shownParam(db, url), shown: await shownBackends(db) });
    return json({ ...r, players: await withoutShort(env, r.players) });
  }
  if (path === '/api/mobkills') {
    const [from, to] = clampRange(season, ...range(url, 30, 3660));
    return json({ from, to, cols: ['hour_ts', 'mob_kills'], ...(await mobKillHours(db, Math.floor(from / 3600) * 3600, to, backendParam(url), [lo, hi])) });
  }
  // The addresses players joined with (mod 2.19.0, src/stats/joins.js): admins only, since a server may have ones it doesn't advertise.
  if (path === '/api/joins') return isAdmin(env, who) ? readJoins(env, url, season) : json({ error: 'forbidden' }, 403);
  if (path === '/api/combat/log') return combatLog(env, url, season);

  const m = path.match(/^\/api\/player\/([^/]+)$/);
  if (m) {
    const uuid = decoded(m[1]);
    if (!UUID_RE.test(uuid)) return json({ error: 'bad uuid' }, 400);
    // all of their accounts (src/stats/aliases.js), shown as the main one
    const group = await playerGroup(db, { uuid: uuid.toLowerCase() });
    const hidden = group && await db.prepare('SELECT 1 FROM hidden_players WHERE name = ?').bind(group.name).first();
    if (!group || hidden) return json({ error: 'not found' }, 404);
    const player = { uuid: group.uuid, name: group.name, first_seen: group.first_seen };
    // ([start, end, source]: source is null for mcstats's own, 'plan' for an imported one, src/admin/imports/plan.js)
    const sessions = await db.prepare(
      `SELECT MAX(start_ts, ?1), MIN(end_ts, ?2 - ?3), source FROM sessions
       WHERE uuid IN (${marks(group.uuids)}) AND end_ts > ?1 - ?3 AND start_ts < ?2 ORDER BY start_ts`
    ).bind(lo, hi, POLL_SECONDS, ...group.uuids).raw();
    // what of theirs was imported, so the page can say so: { source, from, to, secs, only (nothing of mcstats's own) },
    // and the nicknames Plan saw them use
    const imp = await db.prepare(`SELECT COUNT(*) AS own FROM sessions WHERE uuid IN (${marks(group.uuids)}) AND source IS NULL`)
      .bind(...group.uuids).first();
    const fromPlan = await db.prepare(
      `SELECT COUNT(*) AS n, MIN(start_ts) AS a, MAX(end_ts) AS b FROM sessions WHERE uuid IN (${marks(group.uuids)}) AND source IS NOT NULL`
    ).bind(...group.uuids).first();
    if (fromPlan?.n) player.imported = { source: 'plan', from: fromPlan.a, to: fromPlan.b + POLL_SECONDS, only: !imp.own };
    const nicks = await db.prepare(`SELECT DISTINCT nickname FROM import_nicknames WHERE uuid IN (${marks(group.uuids)}) ORDER BY last_used DESC`)
      .bind(...group.uuids).raw().catch(() => []);
    if (nicks.length) player.nicknames = nicks.map((r) => r[0]);
    // first seen this season (null if they haven't played in it)
    player.first_seen = season.n ? (sessions[0]?.[0] ?? null) : player.first_seen;
    // what they last wore and carried (not limited to the season: it's their latest)
    const gear = await gearFor(db, group.names);
    // their named weapons and tools as the game styles them, from the chat log
    if (gear) gear.styles = await gearStyles(db, gear, group.names).catch(() => ({}));
    // the stretches of those sessions they were AFK for (src/stats/afk.js)
    const afk = afkOn(env) ? await afkFor(db, group.uuids, POLL_SECONDS, lo, hi) : [];
    // on a network, their time on each backend this season (src/stats/backends.js), most first
    const shown = await shownBackends(db);
    let backends = [];
    if (shown.length) {
      const { lo: slo, hi: shi } = readSpan(season);
      const [blo, bhi] = scopeBounds(season, 's.backend');
      backends = (await db.prepare(
        `SELECT s.backend AS id, SUM(MAX(0, MIN(s.end_ts + ?3, ${bhi}) - MAX(s.start_ts, ${blo}))) AS secs FROM stints s
         WHERE s.uuid IN (${group.uuids.map((_, i) => `?${i + 4}`).join(', ')}) AND s.end_ts > ?1 - ?3 AND s.start_ts < ?2 GROUP BY s.backend ORDER BY secs DESC`
      ).bind(slo, shi, POLL_SECONDS, ...group.uuids).all()).results.filter((r) => r.secs > 0);
    }
    // and what they last had on each, with the one their 3D model starts on (src/stats/gear.js)
    const servers = shown.length ? await gearByServer(env, group.names, shown, backends) : null;
    for (const g of servers?.gears || []) g.styles = gear && g.backend === gear.backend && g.ts === gear.ts ? gear.styles : await gearStyles(db, g, group.names).catch(() => ({}));
    // blocks mined and placed, from the game's own counts (mod 2.19.0, src/stats/gamestats.js): all time, and since
    // ?today= (when the viewer's day began); null until the mod has sent theirs
    // (on a network, the picked server's, or all of them together)
    const blocks = await playerBlocks(db, group.uuids, url.searchParams.get('today'), { backend: await shownParam(db, url), shown }).catch(() => null);
    return json({ player, poll_seconds: POLL_SECONDS, sessions, afk, gear, ...servers, backends, blocks });
  }

  return json({ error: 'not found' }, 404);
}

// Each of a network's backends now: { id, name, color, up, online } (src/stats/backends.js). Up when its own list from
// the mod is recent and it isn't stopping; online, how many it has on.
async function backendsNow(db, list) {
  const mod = await modOnline(db, Math.floor(Date.now() / 1000));
  const now = new Map((mod?.backends || []).map((b) => [b.id, b]));
  return list.map((b) => ({ ...b, up: !!now.get(b.id)?.up, online: now.get(b.id)?.players ?? 0 }));
}

// A long leaderboard range can be asked for in pieces (?piece=0&pieces=10, then piece=1, …), so the page can show how far
// along it is; it adds them up itself (app.js mergeBoard). They're cut by when a session ended, which puts each one
// in exactly one piece, so the pieces come to what the whole range would. The first and last have no outer edge.
// Returns { after, until } in unix seconds (null: no edge), or null when the whole range was asked for.
async function boardPiece(db, url, table, from, to) {
  const n = Number(url.searchParams.get('pieces')), i = Number(url.searchParams.get('piece'));
  if (!Number.isInteger(n) || !Number.isInteger(i) || n < 2 || n > 20 || i < 0 || i >= n) return null;
  const first = (await db.prepare(`SELECT MIN(end_ts) AS ts FROM ${table}`).first())?.ts ?? from;
  const lo = Math.min(Math.max(from, first), to);
  const cut = (k) => Math.floor(lo + ((to - lo) * k) / n);
  return { after: i ? cut(i) : null, until: i < n - 1 ? cut(i + 1) : null };
}
const endsIn = (t, piece) => (piece?.after != null ? ` AND ${t}.end_ts > ${piece.after}` : '') + (piece?.until != null ? ` AND ${t}.end_ts <= ${piece.until}` : '');

// The leaderboard from time on each backend (stints): one backend's (only), or the whole network's where a season
// applies to one backend only, each backend counted within its own bounds (src/stats/seasons.js). AFK time isn't split
// out per backend, so it's left out here.
async function stintBoard(env, url, season, only) {
  const db = env.DB;
  const span = readSpan(season);
  const [from, to] = clampRange(span, ...range(url, 36500));
  if (from >= to) return json({ from, to, players: [] });
  const [blo, bhi] = scopeBounds(season, 's.backend');
  const lo = `MAX(?1, ${blo})`, hi = `MIN(?2, ${bhi})`;
  const piece = await boardPiece(db, url, 'stints', from, to);
  const { results } = await db.prepare(
    `SELECT ${canonUuid('p.name', 'p.uuid')} AS uuid, ${canonName('p.name')} AS name, MIN(p.first_seen) AS first_seen,
            SUM(MAX(0, MIN(s.end_ts + ?3, ${hi}) - MAX(s.start_ts, ${lo}))) AS secs,
            COUNT(*) AS sessions,
            MIN(MAX(s.end_ts), ?2 - ?3) AS last_seen
     FROM stints s JOIN players p ON p.uuid = s.uuid
     WHERE s.end_ts > ?1 - ?3 AND s.start_ts < ?2 AND ${notHidden('p.name')}${only != null ? ` AND s.backend = ${sqlBackend(only)}` : ''}${endsIn('s', piece)}
     GROUP BY lower(${canonName('p.name')}) HAVING secs > 0 ORDER BY secs DESC`
  ).bind(from, to, POLL_SECONDS).all();
  for (const p of results) p.afk = 0;
  return json({ from, to, players: await withoutShort(env, results), ...(only != null && { backend: only }) });
}

// One backend of a network's season in totals, as /api/status has the whole server's: { players, recent, peak, minutes }, from
// time on it (stints). Kept for a few minutes, like those. peak is only worked out once the season is over, which is the only
// time the page shows it: it reads every check there was.
async function backendTotals(env, season, backend) {
  const db = env.DB;
  const [lo, hi] = backendSpan(season, backend);
  const nowTs = Math.floor(Date.now() / 1000);
  return cached(db, `status_backend:${season.n ?? 'all'}:${backend}:${minPlaytime(env)}`, 300, async () => {
    const rows = await db.prepare(
      `SELECT lower(${canonName('p.name')}) AS n, MAX(s.end_ts) AS last, SUM(MAX(0, MIN(s.end_ts + ?1, ?3) - MAX(s.start_ts, ?2))) AS secs
       FROM stints s JOIN players p ON p.uuid = s.uuid
       WHERE s.backend = ?4 AND s.end_ts >= ?2 AND s.start_ts < ?3 AND ${notHidden('p.name')} GROUP BY 1`
    ).bind(POLL_SECONDS, lo, hi, backend).raw();
    const short = await shortPlayers(env, POLL_SECONDS);
    const counted = rows.filter(([n]) => !short.has(n));
    const over = hi <= nowTs;
    const peak = over ? await db.prepare('SELECT MAX(online) AS n FROM snapshot_backends WHERE backend = ? AND ts >= ? AND ts < ?').bind(backend, lo, hi).first() : null;
    return {
      players: counted.length,
      recent: over ? null : Object.fromEntries(Object.entries(RECENT_DAYS).map(([k, d]) => [k, counted.filter(([, last]) => last >= nowTs - d * DAY).length])),
      peak: peak?.n ?? 0,
      minutes: Math.round(rows.reduce((n, r) => n + r[2], 0) / 60),
    };
  });
}

// A leaderboard's rows without the players who have too little playtime to be listed, when the server's
// admins have switched that on (src/stats/hidden.js). It goes by their time on the server in all, not in this range.
async function withoutShort(env, players) {
  const short = await shortPlayers(env, POLL_SECONDS);
  return short.size ? players.filter((p) => !short.has(String(p.name).toLowerCase())) : players;
}
