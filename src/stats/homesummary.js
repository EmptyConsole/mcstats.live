// What the site's home page shows of one server: the public server it uses as its example (HOME_SERVER in
// wrangler.jsonc, src/site/home.js). Worked out here, inside that server's own object, because the dashboard's own
// reads are far too big for a front page (every death this season is megabytes), and made of nothing but what those
// reads give someone who isn't signed in: each part below asks the server's API as a stranger would and keeps a little of
// the answer. A server that isn't public gives nothing at all (src/core/tenant.js homeNow, homeRest).
import { handleApi } from '../core/api.js';
import { readChatLink } from '../accounts/chatlink.js';
import { cached } from '../core/cache.js';
import { playerGroup } from './aliases.js';
import { fightCounts } from './combat.js';
import { currentSeason, seasonFor } from './seasons.js';
import { groupUseOf } from './groups.js';
import { teamUseOf } from './teamsync.js';

const CHAT_LINES = 60; // how much of the chat log the page starts with
const FEED_LINES = 12; // joins, leaves, deaths and advancements, for the box under Liveview
const DEATH_LINES = 14;
const FIGHTERS = 5;
const FIGHT_DAYS = 7;
const HOUR = 3600, DAY = 86400;
const PLAIN = { red: ['#d93a33', '#f27a72'], blue: ['#2a6fe3', '#6ea8f5'] };
const FEED_KINDS = ['join', 'leave', 'death', 'advancement'];

// One of the server's own GET routes, answered as it is for someone signed out.
function asker(env) {
  return async (path) => {
    const url = new URL(path, 'https://home');
    const res = await handleApi(new Request(url), env, url, null);
    if (!res.ok) throw new Error(`${url.pathname}: ${res.status}`);
    return res.json();
  };
}

// The teams (or LuckPerms groups) the server's pages color names by, as { list: [[id, color, dark page's color]], of:
// { lowercased name: team id } }: its teams where it has them and colors names by them, else its groups, as app.js nameHue.
// None when its admins have names colored by neither (Admin → Groups and Teams).
function teamsOf(env, get) {
  return cached(env.DB, 'home:teams', 60, async () => {
    const r = await get(`/api/roster?season=${currentSeason(env)}`);
    const of = {};
    const onTeams = r.players.some((p) => p.team) && teamUseOf(env).names;
    if (onTeams) for (const p of r.players) { if (p.team) of[p.ign.toLowerCase()] = p.team; }
    else if (groupUseOf(env).names) for (const [name, id] of r.members) { if (id) of[name.toLowerCase()] = id; }
    for (const a of r.aliases) if (of[a.name.toLowerCase()]) of[a.alias.toLowerCase()] ??= of[a.name.toLowerCase()];
    const list = (onTeams ? r.teams : groupUseOf(env).names ? r.groups : []).map((t) => [t.id, t.color, t.color_dark || null]);
    // (a team players are on that was never set up has the color the pages give it: app.js TEAM_DEFAULTS)
    for (const id of new Set(Object.values(of))) if (!list.some((t) => t[0] === id)) list.push([id, ...(PLAIN[id] ?? ['#7a7f87', null])]);
    return { list, of };
  });
}

// Who's on, and the newest of the chat log: asked for every few seconds while someone has the page open.
export async function homeNow(env) {
  const get = asker(env);
  const [status, chat, teams, link] = await Promise.all([get('/api/status'), get('/api/chat?limit=200'), teamsOf(env, get), readChatLink(env.DB)]);
  return {
    now: status.now,
    up: !!status.last?.up,
    online: status.last?.up ? status.last.online : 0,
    max: status.last?.max ?? null,
    // team: whose color their name is in; afk: since when they've been away from their keyboard, if they are
    players: status.online.map((p) => ({ name: p.name, uuid: p.uuid, since: p.start_ts, team: teams.of[p.name.toLowerCase()], afk: p.afk })),
    seen: status.players_total,
    minutes: status.played_minutes,
    mod_ago: status.mod_ago,
    chat: chat.messages.slice(-CHAT_LINES),
    linking: link.on, // players can link themselves there, for what the message box says
    feed: chat.messages.filter((m) => FEED_KINDS.includes(m.kind)).slice(-FEED_LINES),
  };
}

// The rest, which changes slowly: the charts, the example player's page, the fights and the death log.
export async function homeRest(env, player) {
  const get = asker(env);
  const now = Math.floor(Date.now() / 1000);
  const [snaps, sessions, hourly, deaths, combat, teams] = await Promise.all([
    get(`/api/snapshots?from=${now - DAY - HOUR}&to=${now}`),
    get(`/api/sessions?from=${now - DAY - HOUR}&to=${now}`),
    get(`/api/hourly?from=${now - 90 * DAY}&to=${now}`),
    get(`/api/combat/log?limit=${DEATH_LINES}`),
    cached(env.DB, `home:fights:${player}`, 600, () => fights(env, now, player)),
    teamsOf(env, get),
  ]);
  const names = [...new Map(sessions.rows.map(([uuid, name]) => [name, uuid]))];
  // (only the players named on the page: a server can have thousands)
  const named = [...names.map((n) => n[0]), ...combat.top.map((p) => p.name), ...[...(combat.me?.victims ?? []), ...(combat.me?.killers ?? [])].map((p) => p[0])];
  const at = new Map(names.map(([name], i) => [name, i]));
  return {
    // how many were on at each minute from `from` (unix seconds), null where nothing was recorded
    minutes: series(snaps.rows.filter((r) => r[1]), 60, (r) => r[2]),
    // whoever was on in that time, and [which of them, from, to], so the chart can say who
    // the teams names are colored by, and which of them each player named here is on
    season: currentSeason(env), teams: teams.list, team_of: Object.fromEntries(named.map((n) => [n.toLowerCase(), teams.of[n.toLowerCase()]]).filter((x) => x[1])),
    names, sessions: sessions.rows.map(([, name, a, b]) => [at.get(name), a, b]),
    // each hour's average and most on at once, for the longer ranges and the busiest times
    hours: series(hourly.rows.filter((r) => r[1]), HOUR, (r) => Math.round((r[3] / r[1]) * 10) / 10),
    peaks: series(hourly.rows.filter((r) => r[1]), HOUR, (r) => r[4]),
    week_minutes: hourly.rows.reduce((n, r) => n + (r[0] >= now - 7 * DAY ? r[3] : 0), 0),
    deaths: deaths.results,
    fights: combat.top,
    player: player ? await playerOf(get, player, combat) : null,
  };
}

// Rows whose first column is a time, as { from, v: [one value per step] }: a third the size of [time, value] pairs.
function series(rows, step, value) {
  if (!rows.length) return { from: 0, v: [] };
  const from = Math.floor(rows[0][0] / step) * step;
  const v = [];
  for (const r of rows) v[Math.floor((r[0] - from) / step)] = value(r);
  return { from, v: Array.from(v, (x) => x ?? null) };
}

// The week's top fighters, and the example player's own record this season and where it puts them, from
// src/stats/combat.js fightCounts. uuids: of the players named, by lowercased name. (Exported for its tests.)
export function fightsOf({ recent, deaths, kills, victims, killers, other }, name, uuids) {
  const uuid = (n) => uuids[n.toLowerCase()] ?? null;
  const by = (list) => {
    const m = new Map();
    const of = (n) => m.get(n.toLowerCase()) ?? m.set(n.toLowerCase(), { name: n, kills: 0, deaths: 0, pvp: 0 }).get(n.toLowerCase());
    list(of);
    return [...m.values()];
  };
  const top = by((of) => {
    for (const [victim, killer] of recent) {
      of(victim).deaths++;
      if (killer) { of(victim).pvp++; of(killer).kills++; }
    }
  }).filter((p) => p.kills).sort((a, b) => b.kills - a.kills || a.deaths - b.deaths).slice(0, FIGHTERS).map((p) => ({ ...p, uuid: uuid(p.name) }));
  const everyone = by((of) => {
    for (const [n, count, pvp] of deaths) Object.assign(of(n), { deaths: count, pvp });
    for (const [n, count] of kills) of(n).kills = count;
  });
  const me = name && everyone.find((p) => p.name.toLowerCase() === name.toLowerCase());
  if (!me) return { top, me: null };
  const kd = (p) => p.kills / Math.max(1, p.deaths);
  const people = (list) => list.map(([n, times]) => [n, times, uuid(n)]);
  return {
    top,
    me: {
      kills: me.kills, deaths: me.deaths, pvp: me.pvp, of: everyone.length,
      kills_rank: 1 + everyone.filter((p) => p.kills > me.kills).length,
      kd_rank: 1 + everyone.filter((p) => kd(p) > kd(me)).length,
      victims: people(victims), killers: people(killers),
      other, // [mob, cause, times]
    },
  };
}

async function fights(env, now, uuid) {
  const url = new URL('https://home/api/combat');
  const known = uuid && await playerGroup(env.DB, { uuid });
  const counts = await fightCounts(env, url, seasonFor(env, url), (now - FIGHT_DAYS * DAY) * 1000, known?.name);
  const names = [...new Set([...counts.recent.flat(), ...counts.victims.map((r) => r[0]), ...counts.killers.map((r) => r[0])].filter(Boolean).map((n) => n.toLowerCase()))];
  const uuids = {};
  for (let i = 0; i < names.length; i += 80) {
    const part = names.slice(i, i + 80);
    // (of two accounts under one name, the newer)
    const { results } = await env.DB.prepare(`SELECT lower(name) AS n, uuid FROM players WHERE lower(name) IN (${part.map(() => '?').join(',')}) ORDER BY first_seen`).bind(...part).all();
    for (const r of results) uuids[r.n] = r.uuid;
  }
  return fightsOf(counts, known?.name, uuids);
}

// The example player's page. Null when the server doesn't know them (or hides them): the page then leaves it out.
async function playerOf(get, uuid, fights) {
  try {
    const [page, chat] = await Promise.all([get(`/api/player/${uuid}`), get(`/api/chat/player?uuid=${uuid}`)]);
    return {
      name: page.player.name, uuid, first_seen: page.player.first_seen, poll: page.poll_seconds,
      sessions: page.sessions.map(([a, b]) => [a, b]),
      gear: page.gear,
      chat: { total: chat.total, start: chat.data_start },
      fights: fights.me,
    };
  } catch {
    return null;
  }
}
