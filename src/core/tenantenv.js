// The `env` every request handler gets is one server's own: built here from the Worker's real env, that
// server's settings and its database. The code written for one server (api.js, chat.js, …) reads
// env.DB, env.MC_SERVER, env.LINK and so on as before, and gets this server's.
//
//   DB                      this server's SQLite (sql.js: local inside its Tenant object, remote elsewhere)
//   LINK, PRESENCE, LIVEVIEW, REWINDS the Durable Object namespaces, scoped: idFromName('server') is this server's
//                           instance (named by the server's id), never another's
//   MC_SERVER, TZ_NAME, CURRENT_SEASON, SEASONn_START, SEASONn_OPENS, CHAT_RESETS, PUBLIC, INDEXABLE, ACCENT, TAB_STYLE, LAYOUT, ABOUT, ABOUT_SHORT, BANNER, BANNER_BG
//                           this server's settings (ACCENT and TAB_STYLE are how its pages look: src/pages/look.js;
//                           LAYOUT how they're arranged and ABOUT its description, ABOUT_SHORT the one phones show: src/pages/layout.js)
//   LANG                    the language its pages are in: '' English, 'auto' each viewer's own, or a code (src/pages/lang.js)
//   COMMANDS_OFF, COMMANDS_FOLD  which /mcstats commands are switched off, and whether the Activity page's
//                           commands box starts closed (src/mod/commands.js)
//   CHAT_LINK               whether players can link their own Minecraft account to chat, and which, as JSON (src/accounts/chatlink.js)
//   WHISPERS                which whispers are switched off, of all, send and receive, and admins when they see every one (src/stats/whisper.js); '' none
//   BROADCAST_ASK           '0' when the Chat log doesn't ask its admins before a message goes to every server of a network (src/live/broadcast.js)
//   MOD_AUTO_UPDATE         '1' when its owners let the mod update itself (src/live/link.js offers it the jar); off otherwise
//   EXTENSIONS, EXTENSION_OPTS      which extensions it has switched on, and their options (src/pages/extensions.js)
//   GROUP_SOURCE            where its players' groups come from: '' LuckPerms, 'classes' MMOCore classes, 'hand' its admins
//                           (src/stats/groups.js)
//   GROUP_USE               what its groups are used for: names, activity (src/stats/groups.js groupUseOf)
//   TEAM_SOURCE             with the Teams extension, where its teams come from: '' the roster, 'groups' LuckPerms groups,
//                           'guilds' MMOCore guilds, 'classes' MMOCore classes (src/stats/teamsync.js)
//   TEAM_USE                what its teams are used for: names, activity, combat (src/stats/teamsync.js teamUseOf)
//   TZ_VIEWER               '0' when every viewer sees times in TZ_NAME rather than their own browser's zone (the default)
//   TZ_PICK                 '0' when viewers can't pick their own zone in the footer (on unless switched off)
//   DATA_NOTE               '0' when the leaderboard says the season rather than where the data starts (a server
//                           new to the world when it was linked: /new's "This is a new server"); else, by default,
//                           a range reaching back before the data says “Data starts …”
//   AFK                     '0' when its admins turned AFK time off: none is recorded or shown (src/stats/afk.js); on otherwise
//   AFK_LAST                '0' when AFK players stay in with everyone else in Online now; else they're at the end of it
//   ADMIN_EMAIL             not used: who's an admin is in this server's user_perms (roles)
//   CHAT_INGEST_TOKEN       not passed on: the mod's key is checked before a request gets here,
//                           and INGEST_OK says it was
//   WEB_CHAT_OFF            when an upload from the mod last said its web chat is switched off (src/core/tenant.js
//                           noteWebChat; read by src/live/link.js webChatOff). Not a setting anyone can change
//   CHAT_UNRECORDED         the backends whose mod says record_chat=false, as a JSON list (src/core/tenant.js noteRecordChat).
//                           Not a setting anyone can change, and not passed on
//   CHAT_LOG_OFF, COMBAT_OFF, LIVEVIEW_OFF   '1' when its admins switched that page off, for everyone (Admin → Chat and deaths,
//                           Admin → Liveview; src/core/tenant.js pagesOff). With the Chat log off, nothing players said is given out
//   LIVEVIEW_MOD_OFF        the backends whose mod says Liveview is off, { backend: since when } as JSON (src/core/tenant.js
//                           noteLiveviewMod). Not a setting anyone can change, and not passed on
//   PING_SOFTWARE           the server software the status ping last named, { edition, name } as JSON (src/core/tenant.js
//                           noteSoftware; read by src/admin/admin.js modEdition). Not a setting anyone can change
//   PARTNER                 its tier: '1' a partner, '0' Basic, missing until it has been looked up (src/usage/limits.js). Only the
//                           site's operators change it, on /internals/servers
//   MODERATION              the server's choices on Admin → Moderation, as JSON (src/moderation/plan.js settingsOf)
//   LIVE_PLACES             Liveview's locations, public and each account's own, as JSON (src/live/places.js). Coordinates, so only for whoever may use Liveview
//   LIVE_VISITORS           whether its visitors have a Liveview tab, and what's in it, as JSON (src/live/democonfig.js, src/live/places.js)
//   MOD_VERSIONS            the mod version each backend last uploaded with, as JSON (src/core/tenant.js noteAgent)
//   LAST_UPLOAD_AT          when the mod last uploaded anything (unix seconds), for telling admins it has gone quiet
//   SEASONn_BACKEND         the one backend season n applies to on a network ('' or unset: every backend; src/stats/seasons.js)
//   LOCKED_KEYS             '1' when only backends' own keys may upload, not the server's shared one (src/stats/backends.js)
//   NETWORK_TINT            '0' when a network's top bar stays plain with one of its servers picked (src/stats/backends.js)
//   GEAR_SERVER             whose gear a player's 3D model shows first on a network: '=<backend>', or '' for the one they've played on
//                           most (src/stats/gear.js)
//   BACKEND                 for the mod's uploads and connections: which backend of a network sent it ('' for the
//                           unnamed one: every single server). For a backend's own ServerLink and LiveRelay, theirs
//   TENANT                  { id, slug, name }
import { remoteDb } from './sql.js';

export const SETTING_RE = /^(MC_SERVER|TZ_NAME|MIN_PLAYTIME|TZ_VIEWER|TZ_PICK|LANG|CURRENT_SEASON|CHAT_RESETS|PUBLIC|INDEXABLE|ACCENT|TAB_STYLE|LAYOUT|ABOUT|ABOUT_SHORT|BANNER|BANNER_BG|EXTENSIONS|EXTENSION_OPTS|EXTENSION_SERVERS|CHAT_LINK|WHISPERS|BROADCAST_ASK|CHAT_LOG_OFF|COMBAT_OFF|LIVEVIEW_OFF|COMMANDS_OFF|COMMANDS_FOLD|MOD_AUTO_UPDATE|DATA_NOTE|AFK|AFK_LAST|TEAM_SOURCE|TEAM_USE|GROUP_SOURCE|GROUP_USE|SEASON\d{1,2}_(START|OPENS|BACKEND)|LOCKED_KEYS|NETWORK_TINT|GEAR_SERVER)$/;

// The site-wide values every server shares.
const SHARED = ['ASSETS', 'MC_VERSION', 'SUPER_ADMIN_EMAIL', 'SESSION_SECRET', 'RESEND_API_KEY', 'EMAIL_FROM', 'EMAIL_DEV_LOG', 'LIMITER', 'DEV_NO_AUTH', 'DEV_EMAIL'];

// A namespace whose instances all belong to one server. The code names instances 'server' (one per
// server); that becomes the server's id, so two servers can never reach the same instance.
export function scoped(ns, serverId) {
  if (!ns) return ns;
  return {
    idFromName: (name) => ns.idFromName(name === 'server' ? serverId : `${serverId}:${name}`),
    get: (id) => ns.get(id),
  };
}

export const tenantStub = (env, serverId) => env.TENANT.get(env.TENANT.idFromName(serverId));

export function tenantEnv(raw, tenant, db, settings = {}, extra = {}) {
  const out = {};
  for (const k of SHARED) if (raw[k] !== undefined) out[k] = raw[k];
  for (const [k, v] of Object.entries(settings)) if (SETTING_RE.test(k)) out[k] = v;
  if (settings.WEB_CHAT_OFF) out.WEB_CHAT_OFF = settings.WEB_CHAT_OFF;
  if (settings.PING_SOFTWARE) out.PING_SOFTWARE = settings.PING_SOFTWARE;
  if (settings.PARTNER) out.PARTNER = settings.PARTNER;
  if (settings.MODERATION) out.MODERATION = settings.MODERATION;
  if (settings.LIVE_PLACES) out.LIVE_PLACES = settings.LIVE_PLACES;
  if (settings.LIVE_VISITORS) out.LIVE_VISITORS = settings.LIVE_VISITORS;
  if (settings.MOD_VERSIONS) out.MOD_VERSIONS = settings.MOD_VERSIONS;
  if (settings.LAST_UPLOAD_AT) out.LAST_UPLOAD_AT = settings.LAST_UPLOAD_AT;
  out.TZ_NAME ||= 'UTC';
  out.CURRENT_SEASON ||= '1';
  return {
    ...out,
    DB: db,
    LINK: scoped(raw.LINK, tenant.id),
    PRESENCE: scoped(raw.PRESENCE, tenant.id),
    LIVEVIEW: scoped(raw.LIVEVIEW, tenant.id),
    REWINDS: scoped(raw.REWINDS, tenant.id),
    TENANT_NS: raw.TENANT,
    RAW: raw,
    TENANT: tenant,
    ...extra,
  };
}

// For a server's other objects (ServerLink, Presence, LiveRelay), which are named by the server's id: its
// env, with the database reached through its Tenant object. They don't need its settings.
// A network's backends each have their own ServerLink and LiveRelay, named '<server id>:link:<backend>' and
// '<server id>:live:<backend>' (src/stats/backends.js linkName); BACKEND says which, '' for the server's own.
export function siblingEnv(raw, ctx) {
  const m = /^([0-9a-f]{16})(?::(?:link|live):([a-z0-9_-]{1,24}))?$/.exec(ctx.id.name || '');
  if (!m) {
    // an instance from before servers had their own (named 'server'): nothing to reach
    return { ...raw, DB: null, LINK: null, PRESENCE: null, LIVEVIEW: null, REWINDS: null, TENANT: null };
  }
  return tenantEnv(raw, { id: m[1] }, remoteDb(tenantStub(raw, m[1])), {}, { BACKEND: m[2] || '' });
}
