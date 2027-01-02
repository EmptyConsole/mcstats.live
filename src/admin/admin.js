// The admin page: who may use it, and what it can change. Admins are this server's members with the
// "admin" permission (src/accounts/roles.js); being one on another server counts for nothing here.
//   GET  /api/me     { email, admin, super, role, perms } for the page
//   GET  /api/admin  the lists the admin page edits
//   POST /api/admin  { action, ... } one change (see ACTIONS). The page's settings (teams, roster,
//                    each player's teams over time, hidden players, merged accounts) are saved
//                    together by config.save, when the page's Save button is pressed; the rest
//                    (restoring a message, counting a death again, …) happen at once.
import { canModerate } from '../moderation/moderation.js';
import { json } from '../core/util.js';
import { canManage } from '../accounts/roles.js';
import { fillGaps } from '../stats/gapfill.js';
import { clearCache } from '../core/cache.js';
import { tellPresence } from '../live/presence.js';
import { linkProbe, linkStatus } from '../live/link.js';
import { EDITIONS, autoJar, compareVersions, modJar, modJars, modUpdate } from '../mod/modupdate.js';
import { MOD } from '../mod/modinfo.gen.js';
import { teamRows } from '../stats/teams.js';
import { gameGroups, groupSourceOf, groupState, moveStmts } from '../stats/groups.js';
import { groupCatalog } from '../stats/teamsync.js';
import { applyRules, cleanRule, MAX_RULES, rulesState } from '../stats/chatrules.js';
import { addFormat, deleteFormat, formatsState } from '../stats/killformats.js';
import { rewordDeaths } from '../stats/chat.js';
import { broadcastState } from '../live/broadcast.js';
import { whisperRules } from '../stats/whisper.js';
import { EMAIL_RE } from '../accounts/session.js';
import { connectedList, disconnectPlayer } from '../accounts/connect.js';
import { forgetLink, readChatLink } from '../accounts/chatlink.js';
import { forgetPlayer } from '../accounts/picture.js';
import { COMMANDS_MOD, commandsOf, commandsSupported } from '../mod/commands.js';
import { tellDeleted } from '../discord/relay.js';

const IGN_RE = /^[A-Za-z0-9_.]{1,32}$/; // (a Bedrock player's name starts with a dot, through Floodgate)
const TEAM_RE = /^[a-z0-9][a-z0-9-]{0,23}$/; // (as wide as the ids made from the game's groups and guilds: teamsync.js teamSlug)
const EGG_RE = /^[a-z][a-z0-9_]{0,23}$/;
const COLOR_RE = /^#[0-9a-f]{6}$/i;
const MAX_TEAMS = 12, MAX_GROUPS = 24, MAX_MEMBERS = 5000;
const MAX_ROSTER = 500;
const MAX_PERIODS = 2000;
// Teams from the game (src/stats/teamsync.js) can run past these, and saving what's already there has to keep working:
// a list may always be as long as the one it replaces.
const roomFor = (max, have) => Math.max(max, have);
const MAX_BODY = 4096, MAX_CONFIG_BODY = 512 * 1024;
const MAX_EMAILS = 1000;
const ADMIN_IGN = '@admin'; // roster_email's stand-in IGN for an admin chatting from the website (src/live/link.js)

// Whether this sign-in may use this server's admin page: its "admin" permission here (src/accounts/roles.js, loaded
// by every /api/ request first). Nobody without an email, and nobody whose permissions weren't loaded.
export const isAdmin = (env, who) => !!who?.email && !!who?.perms?.admin;

// Which edition of the mod the server needs (Fabric, Paper or Forge), so admins are handed the jar that will load:
//   { edition: 'fabric' | 'paper' | 'forge' | null (not known: the page asks), from: 'mod' | 'ping' | null,
//     software: what the status ping says the server runs ("Paper 1.21.4"), or null }
// The mod connected now says for sure. Otherwise the status ping wins when it names the software, since the server
// may have changed software since its mod last said (or never ran the mod that suits it); failing that, what the mod
// said when it last connected.
export function modEdition(env, link) {
  let ping = null;
  try { ping = JSON.parse(env.PING_SOFTWARE || 'null'); } catch { /* none */ }
  const software = ping?.name || null;
  const pinged = EDITIONS.includes(ping?.edition) ? ping.edition : null;
  if (link?.linked && link.edition) return { edition: link.edition, from: 'mod', software };
  if (pinged) return { edition: pinged, from: 'ping', software };
  if (link?.edition) return { edition: link.edition, from: 'mod', software };
  return { edition: null, from: null, software };
}

// Whether the mod has gone quiet while the server is up: nothing from it in 15 minutes (it sends who's online every
// 20 seconds, even with nobody on) though the status ping found the server online in the last five. Most often it's
// a jar for the wrong software (a Fabric jar on a Paper server loads as nothing), or one that failed to start.
//   { since (unix seconds, its last upload), edition, from, software, jars (every edition's newest) }, or null
const QUIET_SECS = 15 * 60;
export async function modQuiet(env, link, ed = modEdition(env, link)) {
  const last = Number(env.LAST_UPLOAD_AT) || 0;
  const now = Math.floor(Date.now() / 1000);
  if (!last || now - last < QUIET_SECS || link?.linked) return null;
  const snap = await env.DB.prepare('SELECT ts, up FROM snapshots ORDER BY ts DESC LIMIT 1').first().catch(() => null);
  if (!snap?.up || now - snap.ts > 300) return null;
  return { since: last, ...ed, jars: modJars(link?.minecraft) };
}

// How the server's mod is updating itself to `u.latest` (mod 2.14.0, src/live/link.js 'update_state'): { state, version,
// error } as it last said, or null when it hasn't said (a mod older than 2.14.0, or one that isn't connected) or it
// was about an older release than the newest.
//   state  'off' (auto_update=false in its config), 'downloading', 'staged' (in place; starts at the next restart),
//          'live' (mod 2.15.0: starting now, without a restart), 'failed' (it will try again later; error says why),
//          'manual' (it can't replace its own jar on this server)
//   note   why a staged one waits for a restart (mod 2.15.0); restart: 'when_empty' when the mod restarts the server
//          for it once nobody's on (auto_restart=when_empty)
export function autoState(link, u) {
  const a = link?.auto_update;
  if (!a || !u) return null;
  if (a.state !== 'off' && a.state !== 'manual' && a.version !== u.latest) return null;
  return { state: a.state, version: a.version, error: a.error ?? null, note: a.note ?? null, restart: a.restart ?? null };
}

// Whether a mod from 2.15.0 can be left to update itself to `u.latest` for now, so admins aren't asked to (the
// banner and Admin → Mod and commands say nothing yet). From 2.15.0 the mod downloads a new release and starts it
// without a restart as soon as it's offered, which is when its web chat connection opens, and a deploy closes every
// connection, so it's offered within seconds of the release. Fifteen minutes covers it all with room to spare: the mod
// reconnecting (it waits 5 seconds at first, two minutes at most), the download (seconds; it gives up after five
// minutes), the new version taking over and reconnecting, and its next upload, 20 seconds later at most, saying the
// new version. Past that, or as soon as the mod says it can't (off, manual, failed) or needs a restart (staged), the
// update is shown as before. Never on a server whose owners haven't let the mod update itself (Admin → Mod,
// MOD_AUTO_UPDATE: it isn't offered the jar), nor for a mod that doesn't open that connection (web_chat=false with Liveview off), or
// one with no jar built for its Minecraft version and software: those can't update themselves.
const SELF_UPDATE_FROM = '2.15.0';
const SELF_UPDATE_GRACE_MS = 15 * 60 * 1000;
const SERVER_OFF_MS = 5 * 60 * 1000;
export function updatingItself(env, link, u, now = Date.now()) {
  if (!selfUpdateOn(env) || !u || !link || compareVersions(u.current, SELF_UPDATE_FROM) < 0) return false;
  if (!autoJar(link.minecraft, link.edition)) return false;
  const a = autoState(link, u);
  if (a && a.state !== 'downloading' && a.state !== 'live') return false;
  if (link.linked_version !== u.current) return false; // the version it runs has never opened the connection
  const offered = link.update_offered?.version === u.latest ? link.update_offered.at : 0;
  const seen = link.release_seen?.version === u.latest ? link.release_seen.at : 0;
  if (link.linked) return now - Math.max(offered, seen) < SELF_UPDATE_GRACE_MS;
  // Not connected. With the server off too (no uploads for five minutes), it updates as it next starts; otherwise it's
  // reconnecting, which the grace covers from when the connection closed.
  const up = (Number(env.LAST_UPLOAD_AT) || 0) * 1000;
  if (!up || now - up > SERVER_OFF_MS) return true;
  return now - Math.max(offered, seen, link.closed_at || 0) < SELF_UPDATE_GRACE_MS;
}
// Whether the server's owners let the mod update itself (Admin → Mod, src/live/link.js offers it the jar only then).
export const selfUpdateOn = (env) => env.MOD_AUTO_UPDATE === '1';

// The update's auto field for the page: { state: 'soon', version } while the mod is left to update itself
// (updatingItself), otherwise how its update of itself is going (autoState). With updating itself switched off, only
// what's already happened counts (a new jar in place, or starting), not a try from before it was switched off.
const autoField = (env, link, u) => {
  if (updatingItself(env, link, u)) return { state: 'soon', version: u.latest };
  const a = autoState(link, u);
  return selfUpdateOn(env) || a?.state === 'staged' || a?.state === 'live' ? a : null;
};

// The mod update admins are told about, as the dashboard has it (modUpdate with the edition the server needs, and
// autoField), for the Discord bot's /mcstats status (src/discord/commands.js). Null when the mod is up to date or
// its version isn't known. `link` is linkStatus(env). self_update: whether the server lets the mod update itself.
export function modUpdateNotice(env, link) {
  const ed = modEdition(env, link);
  const u = modUpdate(link?.last_version, undefined, link?.minecraft, ed.edition);
  return u && { ...u, from: ed.from, software: ed.software, auto: autoField(env, link, u), self_update: selfUpdateOn(env) };
}

// GET /api/me: who's signed in and what they may do (the page shows or hides things by it).
//   super  may use the Roles tab and the owner-and-admin things (src/accounts/roles.js canManage)
//   owner  may make owners (this server's owners)
export async function me(env, who) {
  const admin = isAdmin(env, who);
  // admins are told on every page when the server's mod has a newer version (the admin page has the details)
  const status = admin ? await linkStatus(env) : null;
  const ed = admin ? modEdition(env, status) : null;
  const u = admin ? modUpdate(status?.last_version, undefined, status?.minecraft, ed.edition) : null;
  const quiet = admin ? await modQuiet(env, status, ed) : null;
  return json({
    email: who.email, admin, super: canManage(who.perms), owner: !!who.perms?.owner,
    role: who.perms?.role ?? null, perms: who.perms ?? null,
    // Admin → Moderation: whether they may open it, which a mod may with nothing else of the admin page (src/moderation/)
    moderate: canModerate(who.perms),
    server: env.TENANT ? { slug: env.TENANT.slug, name: env.TENANT.name } : null,
    // edition null: the page asks which software the server runs before offering a jar; from/software say how it knows
    // auto: how the mod's update of itself is going (autoField: 'soon' while it's left to do it), so a jar already in
    // place, or one about to be, isn't asked for
    mod_update: u && { current: u.current, latest: u.latest, urgent: u.urgent, behind: u.behind, jar: u.jar, jar_url: u.jar_url, jars: u.jars, edition: u.edition, from: ed.from, software: ed.software, auto: autoField(env, status, u) },
    // the mod has gone quiet while the server is up (modQuiet): the page says so, with the jar for each software
    mod_quiet: quiet && { ...quiet, latest: MOD.version },
    // limits it's close to or past, for the banner on its admins' pages (src/usage/meter.js), or null
    usage: admin ? env.TENANT_SELF?.meter.warnings() ?? null : null,
  });
}

export async function adminState(env, season, who = null) {
  if (!season.n) return json({ error: 'pick a season' }, 400);
  const db = env.DB;
  const [roster, hidden, aliases, players, uncounted, deleted, history, emails] = await db.batch([
    db.prepare('SELECT ign, name, team, egg FROM roster WHERE season = ? ORDER BY team, ign COLLATE NOCASE').bind(season.n),
    db.prepare('SELECT name, note FROM hidden_players ORDER BY name COLLATE NOCASE'),
    db.prepare('SELECT alias, name FROM player_aliases ORDER BY name COLLATE NOCASE, alias COLLATE NOCASE'),
    db.prepare('SELECT name FROM players GROUP BY lower(name) ORDER BY name COLLATE NOCASE'),
    db.prepare(`SELECT d.id, d.ts_ms AS ts, c.text FROM deaths d JOIN chat c ON c.id = d.id
                WHERE d.uncounted = 1 ORDER BY d.ts_ms DESC LIMIT 500`),
    db.prepare(`SELECT event_id, ts_ms AS ts, deleted_at, json_extract(chat, '$.kind') AS kind,
                json_extract(chat, '$.name') AS name, json_extract(chat, '$.text') AS text, death IS NOT NULL AS death
                FROM deleted_chat ORDER BY deleted_at DESC LIMIT 500`),
    db.prepare('SELECT ign, until, team FROM team_history WHERE season = ? ORDER BY ign COLLATE NOCASE, until').bind(season.n),
    // the sign-in emails that chat from the website as each player (an admin's own stand-in, @admin, isn't edited here)
    db.prepare("SELECT email, ign FROM roster_email WHERE season = ? AND ign != ? ORDER BY ign COLLATE NOCASE, email").bind(season.n, ADMIN_IGN),
  ]);
  const link = await linkStatus(env); // the server mod's web chat connection (src/live/link.js)
  const ed = modEdition(env, link); // which edition it needs (Fabric, Paper or Forge), or null when not known
  return json({
    // emails players connected from in game (/mcstats connect, src/accounts/connect.js): confirmed_at null while waiting
    connected: await connectedList(db),
    season: season.n,
    // a name the same as the IGN is no real name (that's what a new player gets until one is given)
    roster: roster.results.map((r) => ({ ...r, name: r.name && r.name.toLowerCase() !== r.ign.toLowerCase() ? r.name : '' })),
    emails: emails.results,
    lo: season.lo, // when the season's data begins (unix seconds), for the teams-over-time bars
    teams: await teamRows(db, season.n),
    history: history.results,
    // players' groups (src/stats/groups.js): the groups, [[name, group id, set by hand]], and what the game says of each
    // player, [[name, group id]], where they come from it
    ...(await (async () => {
      const { groups, members } = await groupState(env);
      return { groups, members, game_groups: await gameGroups(env) };
    })()),
    hidden: hidden.results,
    aliases: aliases.results,
    players: players.results.map((r) => r.name),
    uncounted: uncounted.results,
    deleted: deleted.results,
    link,
    // the mod's uploads (chat, stats, who's online every 20 seconds), which arrive whatever web chat is set to:
    // ago is seconds since the last one this object saw (null since it started), last_at the last one stored
    uploads: await (async () => {
      const h = env.MOD_HEARD ? await env.MOD_HEARD(0) : null;
      return { ago: h ? Math.round((Date.now() - h.at) / 1000) : null, last_at: Number(env.LAST_UPLOAD_AT) || null };
    })(),
    // a newer mod to install, with what changed (src/mod/modupdate.js), for the edition the server needs (modEdition)
    mod_update: (() => {
      const u = modUpdate(link?.last_version, undefined, link?.minecraft, ed.edition);
      return u && { ...u, auto: autoField(env, link, u) };
    })(),
    mod_edition: ed,
    mod_quiet: await modQuiet(env, link, ed),
    // whether the server's owners let the mod update itself (Admin → Mod; off unless switched on)
    mod_auto_update: selfUpdateOn(env),
    // every jar the site has, for the Mod and commands page's download picker
    // suggested: the newest jar of the server's edition (Fabric, Paper or Forge) for the Minecraft version its mod last said it runs on
    mod: { version: MOD.version, minecraft_built: MOD.minecraft_built, downloads: MOD.downloads, server_minecraft: link?.minecraft ?? null, server_edition: ed.edition, suggested: ed.edition ? modJar(link?.minecraft, null, MOD, ed.edition).file : null },
    // which /mcstats commands are switched off and whether the Activity page's box starts closed (src/mod/commands.js);
    // supported: whether the server's mod is new enough to take them away (null: it has never connected)
    commands: { ...commandsOf(env), needs: COMMANDS_MOD, supported: commandsSupported(link?.last_version) },
    // whether players can link their own account to chat (src/accounts/chatlink.js), and the LuckPerms groups to pick from
    chat_link: await readChatLink(db),
    // whether people can whisper from the website, and be whispered to there (src/stats/whisper.js)
    whispers: whisperRules(env.WHISPERS),
    // on a network, whether whoever is looking is asked before their message goes to all its servers (src/live/broadcast.js)
    broadcast: await broadcastState(env, who?.email),
    chat_groups: (await groupCatalog(db)).map((g) => ({ id: g.id, name: g.name || g.id })),
    kill_formats: await formatsState(db), // the server's own wording of kills and deaths (src/stats/killformats.js)
    chat_rules: await rulesState(db), // which chat log lines are left out (src/stats/chatrules.js)
  });
}

const bad = (msg) => json({ error: msg }, 400);
const ign = (v) => (typeof v === 'string' && IGN_RE.test(v.trim()) ? v.trim() : null);
const chatId = (v) => (Number.isSafeInteger(v) && v > 0 ? v : null);

// Each returns a Response on bad input, or nothing once it's done.
const ACTIONS = {
  // Everything the admin page's Save button saves, at once (all of it or none of it). Each part is
  // the whole of what it should be from now on, and a part that's left out isn't touched:
  //   teams:   [{ id, name, short, color, bar, middle, chart, activity, activity_with }] in their order
  //   roster:  [{ ign, team, egg, name? }] this season's players. name: their real name ('' for none: their IGN
  //            stands in); left out, it stays as it is (a new player gets their IGN)
  //   emails:  [{ email, ign }] the sign-in emails that chat from the website as each player (not @admin's)
  //   history: [{ ign, team, until }] players' earlier teams: on `team` (or '' for none) before `until` (unix seconds)
  //   hidden:  [{ name, note }]       aliases: [{ alias, name }]
  //   groups:  [{ id, name, short, color, activity, activity_with }] players' groups, in their order (src/stats/groups.js)
  // and, unlike the rest, only the players it's about:
  //   members: [{ ign, group, hand }] put in a group ('' none) from now on; hand: false leaves them to what the game says
  async 'config.save'(db, b, season, env) {
    const text = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
    const list = (v, max) => (Array.isArray(v) && v.length <= max && v.every((x) => x && typeof x === 'object') ? v : null);
    const lower = (v) => v.toLowerCase();
    const stmts = [];
    const [haveTeams, haveRoster, haveHidden, haveAliases, haveHistory] = await db.batch([
      db.prepare('SELECT id FROM teams WHERE season = ?').bind(season.n),
      db.prepare('SELECT ign, team FROM roster WHERE season = ?').bind(season.n),
      db.prepare('SELECT name FROM hidden_players'),
      db.prepare('SELECT alias FROM player_aliases'),
      db.prepare('SELECT COUNT(*) AS n FROM team_history WHERE season = ?').bind(season.n),
    ]);

    let roster = haveRoster.results; // as it will be, for checking the teams against
    if (b.roster !== undefined) {
      const rows = list(b.roster, roomFor(MAX_ROSTER, haveRoster.results.length));
      if (!rows) return bad('bad roster');
      const seen = new Set();
      roster = [];
      for (const r of rows) {
        const name = ign(r.ign);
        if (!name) return bad(`bad IGN: ${String(r.ign).slice(0, 40)}`);
        if (seen.has(lower(name))) return bad(`${name} is on the roster twice`);
        seen.add(lower(name));
        // ('' is on no team: someone whose guild or group they've left, src/stats/teamsync.js)
        if (r.team !== '' && (typeof r.team !== 'string' || !TEAM_RE.test(r.team))) return bad(`bad team for ${name}`);
        const egg = r.egg == null || r.egg === '' ? null : r.egg;
        if (egg != null && (typeof egg !== 'string' || !EGG_RE.test(egg))) return bad(`bad egg for ${name}`);
        roster.push({ ign: name, team: r.team });
        // undefined: leave the real name alone; '' or null: none (the IGN stands in)
        const real = r.name === undefined ? null : text(r.name, 60) || name;
        stmts.push(db.prepare(
          `INSERT INTO roster (season, ign, name, team, egg) VALUES (?1, ?2, COALESCE(?5, ?2), ?3, ?4)
           ON CONFLICT(season, ign) DO UPDATE SET team = excluded.team, egg = excluded.egg,
             name = CASE WHEN ?5 IS NULL THEN roster.name ELSE excluded.name END`
        ).bind(season.n, name, r.team, egg, real));
      }
      for (const r of haveRoster.results) {
        if (!seen.has(lower(r.ign))) stmts.push(db.prepare('DELETE FROM roster WHERE season = ? AND ign = ?').bind(season.n, r.ign));
      }
    }

    if (b.teams !== undefined) {
      const rows = list(b.teams, roomFor(MAX_TEAMS, haveTeams.results.length));
      if (!rows) return bad(`bad teams (at most ${MAX_TEAMS})`);
      const ids = new Set();
      for (const t of rows) {
        if (typeof t.id !== 'string' || !TEAM_RE.test(t.id)) return bad('a team needs an id: up to 24 lowercase letters, digits and dashes, not starting with a dash');
        if (ids.has(t.id)) return bad(`two teams are called ${t.id}`);
        ids.add(t.id);
        if (typeof t.color !== 'string' || !COLOR_RE.test(t.color)) return bad(`bad color for ${t.id}`);
      }
      // a team's playtime can count with another team that has a series of its own (not with one that's itself counted elsewhere)
      const ownSeries = (id) => { const t = rows.find((x) => x.id === id); return !!t && t.activity !== false && !t.activity_with; };
      rows.forEach((t, i) => {
        const name = text(t.name, 40) || t.id[0].toUpperCase() + t.id.slice(1);
        const withTeam = typeof t.activity_with === 'string' && t.activity_with !== t.id && ownSeries(t.activity_with) ? t.activity_with : null;
        stmts.push(db.prepare(
          `INSERT INTO teams (season, id, name, short, color, sort, show_bar, show_chart, show_activity, activity_with)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
           ON CONFLICT(season, id) DO UPDATE SET name = excluded.name, short = excluded.short,
             color_dark = CASE WHEN teams.color = excluded.color THEN teams.color_dark ELSE NULL END, color = excluded.color,
             sort = excluded.sort, show_bar = excluded.show_bar, show_chart = excluded.show_chart,
             show_activity = excluded.show_activity, activity_with = excluded.activity_with`
        ).bind(season.n, t.id, name, text(t.short, 16) || name.split(/\s+/)[0].slice(0, 16), t.color.toLowerCase(), i,
          t.bar === false ? 0 : t.middle === true ? 2 : 1, t.chart === false ? 0 : 1, withTeam || t.activity === false ? 0 : 1, withTeam));
      });
      for (const { id } of haveTeams.results) {
        if (ids.has(id)) continue;
        const on = roster.filter((r) => r.team === id).length;
        if (on) return bad(`${on} player${on === 1 ? ' is' : 's are'} still on ${id}; move them first`);
        stmts.push(db.prepare('DELETE FROM teams WHERE season = ? AND id = ?').bind(season.n, id));
      }
    }

    // the groups, and who's in them: what a player did before a move counts for the group they were in then
    if (b.members !== undefined || b.groups !== undefined) {
      const [haveGroups, haveMembers] = await db.batch([db.prepare('SELECT id, color, color_dark FROM group_defs'), db.prepare('SELECT ign, grp FROM group_members')]);
      const inGroup = new Map(haveMembers.results.map((m) => [lower(m.ign), m.grp])); // as it will be
      const ids = new Set(haveGroups.results.map((g) => g.id));
      let defs = null;
      if (b.groups !== undefined) {
        defs = list(b.groups, roomFor(MAX_GROUPS, haveGroups.results.length));
        if (!defs) return bad(`bad groups (at most ${MAX_GROUPS})`);
        ids.clear();
        for (const g of defs) {
          if (typeof g.id !== 'string' || !TEAM_RE.test(g.id)) return bad('a group needs an id: up to 24 lowercase letters, digits and dashes, not starting with a dash');
          if (ids.has(g.id)) return bad(`two groups are called ${g.id}`);
          ids.add(g.id);
          if (typeof g.color !== 'string' || !COLOR_RE.test(g.color)) return bad(`bad color for ${g.id}`);
        }
      }
      if (b.members !== undefined) {
        const rows = list(b.members, MAX_MEMBERS);
        if (!rows) return bad('bad group members');
        const byHand = groupSourceOf(env) === 'hand';
        const game = new Map(byHand ? [] : (await gameGroups(env)).map(([name, id]) => [lower(name), id]));
        const seen = new Set();
        for (const m of rows) {
          const name = ign(m.ign);
          if (!name) return bad(`bad IGN: ${String(m.ign).slice(0, 40)}`);
          if (seen.has(lower(name))) return bad(`${name} is in two groups`);
          seen.add(lower(name));
          const hand = m.hand !== false;
          const group = hand ? m.group : game.get(lower(name)) || '';
          if (hand && group !== '' && !ids.has(group)) return bad(`${name}’s group isn’t there any more`);
          stmts.push(...moveStmts(db, name, inGroup.get(lower(name)), group, hand && !(byHand && !group)));
          inGroup.set(lower(name), group);
        }
      }
      if (defs) {
        const own = (id) => { const g = defs.find((x) => x.id === id); return !!g && g.activity !== false && !g.activity_with; };
        defs.forEach((g, i) => {
          const name = text(g.name, 40) || g.id;
          const withGroup = typeof g.activity_with === 'string' && g.activity_with !== g.id && own(g.activity_with) ? g.activity_with : null;
          stmts.push(db.prepare(
            `INSERT INTO group_defs (id, name, short, color, sort, show_activity, activity_with) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(id) DO UPDATE SET name = excluded.name, short = excluded.short,
               color_dark = CASE WHEN group_defs.color = excluded.color THEN group_defs.color_dark ELSE NULL END, color = excluded.color,
               sort = excluded.sort, show_activity = excluded.show_activity, activity_with = excluded.activity_with`
          ).bind(g.id, name, text(g.short, 20) || name.slice(0, 16), g.color.toLowerCase(), i, withGroup || g.activity === false ? 0 : 1, withGroup));
        });
        for (const { id } of haveGroups.results) {
          if (ids.has(id)) continue;
          const on = [...inGroup.values()].filter((x) => x === id).length;
          if (on) return bad(`${on} player${on === 1 ? ' is' : 's are'} still in ${id}; move them first`);
          stmts.push(db.prepare('DELETE FROM group_defs WHERE id = ?').bind(id));
        }
      }
    }

    if (b.history !== undefined) {
      const rows = list(b.history, roomFor(MAX_PERIODS, haveHistory.results[0].n));
      if (!rows) return bad('bad team history');
      const seen = new Set();
      stmts.push(db.prepare('DELETE FROM team_history WHERE season = ?').bind(season.n));
      for (const h of rows) {
        const name = ign(h.ign);
        if (!name) return bad('bad IGN in the team history');
        if (h.team !== '' && (typeof h.team !== 'string' || !TEAM_RE.test(h.team))) return bad(`bad earlier team for ${name}`);
        if (!Number.isSafeInteger(h.until) || h.until <= 0 || h.until > 4102444800) return bad(`bad time for ${name}’s earlier team`);
        const key = `${lower(name)}:${h.until}`;
        if (seen.has(key)) return bad(`two of ${name}’s earlier teams end at the same time`);
        seen.add(key);
        stmts.push(db.prepare('INSERT INTO team_history (season, ign, until, team) VALUES (?, ?, ?, ?)').bind(season.n, name, h.until, h.team));
      }
    }

    if (b.hidden !== undefined) {
      const rows = list(b.hidden, MAX_ROSTER);
      if (!rows) return bad('bad hidden players');
      const seen = new Set();
      for (const h of rows) {
        const name = ign(h.name);
        if (!name) return bad('bad name among the hidden players');
        seen.add(lower(name));
        const note = typeof h.note === 'string' ? h.note.trim().slice(0, 200) || null : null;
        stmts.push(db.prepare('INSERT INTO hidden_players (name, note) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET note = excluded.note').bind(name, note));
      }
      for (const h of haveHidden.results) {
        if (!seen.has(lower(h.name))) stmts.push(db.prepare('DELETE FROM hidden_players WHERE name = ?').bind(h.name));
      }
    }

    if (b.aliases !== undefined) {
      const rows = list(b.aliases, MAX_ROSTER);
      if (!rows) return bad('bad merged accounts');
      const pairs = [];
      for (const a of rows) {
        const alias = ign(a.alias), name = ign(a.name);
        if (!alias || !name) return bad('bad name among the merged accounts');
        if (lower(alias) === lower(name)) return bad('an account can’t be its own alias');
        if (pairs.some((p) => lower(p.alias) === lower(alias))) return bad(`${alias} is merged twice`);
        pairs.push({ alias, name });
      }
      const others = new Set(pairs.map((p) => lower(p.alias)));
      const chained = pairs.find((p) => others.has(lower(p.name)));
      if (chained) return bad(`${chained.name} is itself merged into another account; merge ${chained.alias} into the main one`);
      for (const p of pairs) {
        stmts.push(db.prepare('INSERT INTO player_aliases (alias, name) VALUES (?, ?) ON CONFLICT(alias) DO UPDATE SET name = excluded.name').bind(p.alias, p.name));
      }
      for (const a of haveAliases.results) {
        if (!others.has(lower(a.alias))) stmts.push(db.prepare('DELETE FROM player_aliases WHERE alias = ?').bind(a.alias));
      }
    }

    if (b.emails !== undefined) {
      const rows = list(b.emails, MAX_EMAILS);
      if (!rows) return bad('bad sign-in emails');
      const seen = new Set();
      stmts.push(db.prepare('DELETE FROM roster_email WHERE season = ? AND ign != ?').bind(season.n, ADMIN_IGN));
      for (const r of rows) {
        const email = typeof r.email === 'string' ? r.email.trim().toLowerCase() : '';
        const name = ign(r.ign);
        if (!EMAIL_RE.test(email) || email.length > 254) return bad(`bad email: ${String(r.email).slice(0, 60)}`);
        if (!name) return bad(`bad IGN for ${email}`);
        if (seen.has(email)) return bad(`${email} is given to two players`);
        seen.add(email);
        // an email an admin chats with as Admin stays theirs
        stmts.push(db.prepare('INSERT OR IGNORE INTO roster_email (season, email, ign) VALUES (?, ?, ?)').bind(season.n, email, name));
      }
    }

    if (stmts.length) await db.batch(stmts);
  },
  // out of the chat log (and Combat, for a death), kept in deleted_chat so it can be put back
  // { uuid }: the player's in-game account connection ends (src/accounts/connect.js)
  async 'account.disconnect'(db, b, season, env) {
    if (!(await disconnectPlayer(db, b.uuid))) return bad('bad uuid');
    await Promise.all([forgetPlayer(env, b.uuid), forgetLink(env, b.uuid)]);
  },
  async 'chat.delete'(db, b) {
    const id = chatId(b.id);
    if (!id) return bad('bad id');
    const row = await db.prepare('SELECT * FROM chat WHERE id = ?').bind(id).first();
    if (!row) return json({ error: 'already gone' }, 404);
    const death = await db.prepare('SELECT * FROM deaths WHERE id = ?').bind(id).first();
    await db.batch([
      db.prepare('INSERT OR REPLACE INTO deleted_chat (event_id, id, ts_ms, deleted_at, chat, death) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(row.event_id, id, row.ts_ms, Date.now(), JSON.stringify(row), death ? JSON.stringify(death) : null),
      db.prepare('DELETE FROM deaths WHERE id = ?').bind(id),
      db.prepare('DELETE FROM chat WHERE id = ?').bind(id),
    ]);
  },
  async 'chat.restore'(db, b) {
    if (typeof b.event_id !== 'string') return bad('bad id');
    const saved = await db.prepare('SELECT chat, death FROM deleted_chat WHERE event_id = ?').bind(b.event_id).first();
    if (!saved) return json({ error: 'not found' }, 404);
    const insert = (table, row) => {
      const cols = Object.keys(row);
      if (!cols.every((c) => /^[a-z_]+$/.test(c))) throw new Error('bad saved row');
      return db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
        .bind(...cols.map((c) => row[c]));
    };
    const chatRow = JSON.parse(saved.chat);
    // a newer line may have taken its row number since; then it gets a new one (its time keeps its place)
    if (await db.prepare('SELECT 1 FROM chat WHERE id = ?').bind(chatRow.id).first()) delete chatRow.id;
    if (await db.prepare('SELECT 1 FROM chat WHERE event_id = ?').bind(chatRow.event_id).first()) {
      await db.prepare('DELETE FROM deleted_chat WHERE event_id = ?').bind(b.event_id).run();
      return;
    }
    const res = await insert('chat', chatRow).run();
    const stmts = [];
    if (saved.death) stmts.push(insert('deaths', { ...JSON.parse(saved.death), id: chatRow.id ?? res.meta.last_row_id }));
    stmts.push(db.prepare('DELETE FROM deleted_chat WHERE event_id = ?').bind(b.event_id));
    await db.batch(stmts);
  },
  // Chat log rules (src/stats/chatrules.js): each change is applied to the whole log at once.
  //   rule.add     { rule: { action, kind, match, text, from_ms, to_ms } }
  //   rule.update  { id, rule? (the same, to replace it), enabled? }
  //   rule.delete  { id }
  // Each answers { changed } (lines whose hidden state changed) and the rules as they are now.
  async 'rule.add'(db, b) {
    const r = cleanRule(b.rule);
    if (typeof r === 'string') return bad(r);
    const { n } = await db.prepare('SELECT COUNT(*) AS n FROM chat_rules').first();
    if (n >= MAX_RULES) return bad(`at most ${MAX_RULES} rules`);
    await db.prepare('INSERT INTO chat_rules (action, kind, match, text, from_ms, to_ms, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)')
      .bind(r.action, r.kind, r.match, r.text, r.from_ms, r.to_ms, Date.now()).run();
    return json({ ok: true, changed: await applyRules(db), chat_rules: await rulesState(db) });
  },
  async 'rule.update'(db, b) {
    const id = chatId(b.id);
    if (!id) return bad('bad id');
    if (b.rule !== undefined) {
      const r = cleanRule(b.rule);
      if (typeof r === 'string') return bad(r);
      await db.prepare('UPDATE chat_rules SET action = ?, kind = ?, match = ?, text = ?, from_ms = ?, to_ms = ? WHERE id = ?')
        .bind(r.action, r.kind, r.match, r.text, r.from_ms, r.to_ms, id).run();
    }
    if (b.enabled !== undefined) await db.prepare('UPDATE chat_rules SET enabled = ? WHERE id = ?').bind(b.enabled ? 1 : 0, id).run();
    return json({ ok: true, changed: await applyRules(db), chat_rules: await rulesState(db) });
  },
  async 'rule.delete'(db, b) {
    const id = chatId(b.id);
    if (!id) return bad('bad id');
    await db.prepare('DELETE FROM chat_rules WHERE id = ?').bind(id).run();
    return json({ ok: true, changed: await applyRules(db), chat_rules: await rulesState(db) });
  },
  // the server's own wording of kills and deaths (src/stats/killformats.js): { format, type? }, and taking one away
  async 'format.add'(db, b) {
    const r = await addFormat(db, b);
    return typeof r === 'string' ? bad(r) : json({ ok: true, ...r });
  },
  async 'format.delete'(db, b) {
    const id = chatId(b.id);
    if (!id) return bad('bad id');
    return json({ ok: true, back: await deleteFormat(db, id) });
  },
  // death lines that arrived without wording, or were worded plainly, written again (src/stats/chat.js wordDeath)
  async 'deaths.reword'(db) {
    return json({ ok: true, changed: await rewordDeaths(db) });
  },
  // a death left out of (or back in) the Combat page; it stays in the chat log either way
  async 'death.uncount'(db, b) {
    const id = chatId(b.id);
    if (!id) return bad('bad id');
    await db.prepare('UPDATE deaths SET uncounted = 1 WHERE id = ?').bind(id).run();
  },
  // fill in minutes an outage kept from being recorded now, instead of at the next :07 (src/stats/gapfill.js)
  async 'gaps.fill'(db, b, season, env) {
    return json({ ok: true, gaps: await fillGaps(env, Math.floor(Date.now() / 1000)) });
  },
  // Tests the whole mod connection, nothing shown in game: { probe, link, uploads, server_up, quiet }.
  //   uploads    whether the mod is getting uploads in: { ok, ago (seconds), path } when one arrived in the last 25 seconds
  //              or within 30 seconds of asking (it sends who's online every 20, web chat on or off), else
  //              { ok: false, last_at (unix seconds of the last one we know of, or null) }
  //   probe      a round trip over the web chat connection (src/live/link.js), when that's open
  //   server_up  whether the status ping found the server online in the last five minutes (null: no recent ping)
  async 'link.test'(db, b, season, env) {
    const [heard, probe] = await Promise.all([env.MOD_HEARD ? env.MOD_HEARD(30_000) : null, linkProbe(env)]);
    const link = await linkStatus(env);
    const now = Date.now();
    const uploads = heard && now - heard.at < 60_000
      ? { ok: true, ago: Math.max(0, Math.round((now - heard.at) / 1000)), path: heard.path }
      : { ok: false, last_at: Number(env.LAST_UPLOAD_AT) || null };
    const snap = await env.DB.prepare('SELECT ts, up FROM snapshots ORDER BY ts DESC LIMIT 1').first().catch(() => null);
    const server_up = snap && now / 1000 - snap.ts <= 300 ? !!snap.up : null;
    // the mod's silent while the server is up: most often a jar for the wrong software (what to download instead)
    const quiet = !uploads.ok && server_up && !link?.linked ? { ...modEdition(env, link), jars: modJars(link?.minecraft) } : null;
    return json({ ok: true, probe, link, uploads, server_up, quiet });
  },
  // credit a death to a player (it then counts as their kill), or to no one with killer: null
  async 'death.attribute'(db, b) {
    const id = chatId(b.id);
    if (!id) return bad('bad id');
    const killer = b.killer == null || b.killer === '' ? null : b.killer;
    if (killer !== null && (typeof killer !== 'string' || !/^[A-Za-z0-9_.]{1,20}$/.test(killer))) return bad('bad name');
    const d = await db.prepare('SELECT victim FROM deaths WHERE id = ?').bind(id).first();
    if (!d) return bad('not a death');
    if (killer && killer.toLowerCase() === d.victim.toLowerCase()) return bad('they can’t be credited with their own death');
    const note = killer && b.note ? 1 : 0;
    await db.prepare(
      `UPDATE deaths SET killer = ?2, attr_note = ?3,
              killer_uuid = (SELECT uuid FROM players WHERE name = ?2 COLLATE NOCASE ORDER BY first_seen DESC LIMIT 1),
              mob = CASE WHEN ?2 IS NULL THEN mob ELSE NULL END
       WHERE id = ?1`
    ).bind(id, killer, note).run();
    return json({ ok: true, killer, victim: d.victim });
  },
  async 'death.count'(db, b) {
    const id = chatId(b.id);
    if (!id) return bad('bad id');
    await db.prepare('UPDATE deaths SET uncounted = 0 WHERE id = ?').bind(id).run();
  },
};

export async function adminAction(request, env, url, season) {
  // Only this page may post here (a JSON body also can't be sent cross-site without CORS allowing it).
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return json({ error: 'wrong origin' }, 403);
  if (!(request.headers.get('Content-Type') || '').startsWith('application/json')) return json({ error: 'expected JSON' }, 415);
  let body;
  try {
    const raw = await request.text();
    if (raw.length > MAX_CONFIG_BODY) return json({ error: 'too large' }, 413);
    body = JSON.parse(raw);
    if (raw.length > MAX_BODY && body?.action !== 'config.save') return json({ error: 'too large' }, 413);
  } catch {
    return bad('bad json');
  }
  const run = body && Object.hasOwn(ACTIONS, body.action) ? ACTIONS[body.action] : null;
  if (!run) return bad('unknown action');
  if (body.action === 'config.save' && !season.n) return bad('pick a season');
  // a chat line deleted, or a death left out of Combat, comes off Discord too (src/discord/relay.js)
  const gone = body.action === 'chat.delete' || body.action === 'death.uncount'
    ? await env.DB.prepare('SELECT event_id FROM chat WHERE id = ?').bind(chatId(body.id) ?? -1).first('event_id').catch(() => null) : null;
  const out = (await run(env.DB, body, season, env)) || json({ ok: true });
  if (out.ok && gone) await tellDeleted(env, [gone]);
  if (out.ok) await clearCache(env.DB); // season totals may have changed
  if (out.ok && body.action === 'config.save' && (body.hidden !== undefined || body.aliases !== undefined)) await tellPresence(env, '/invalidate'); // the live badges
  return out;
}
