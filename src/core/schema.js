// Each server's own database: the migrations every Tenant object runs on its SQLite when it starts.
//
// The version reached is kept in _meta (schema_version). A migration runs in one transaction together with
// raising that number, so it either happens completely or not at all, and each is also written to be
// harmless if it ran again (IF NOT EXISTS, and columns added only when missing).
//
// Version 1 is the D1 database's tables as migrations/0001-0023 left them, in one step. Two of those
// migrations also put rows in for the first server (a hidden player, an alias); those are that server's data,
// so they aren't here: its rows arrive with the rest of its data (scripts/legacy/copy-tenant.mjs). The data repairs
// (0002, 0010, 0022) have nothing to repair in a new database and aren't here either.
// test/core/schema.test.js checks that version 1 gives every table the same columns as the D1 migrations do.
//
// To change the schema later: add { v: next number, up(sql) { ... } } at the end. Never edit one that's out.

import { unmark } from './util.js';

const V1 = `
CREATE TABLE IF NOT EXISTS snapshots (
  ts      INTEGER PRIMARY KEY,
  up      INTEGER NOT NULL,
  online  INTEGER NOT NULL,
  max     INTEGER,
  listed  INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS hourly (
  hour_ts     INTEGER PRIMARY KEY,
  samples     INTEGER NOT NULL,
  up_samples  INTEGER NOT NULL,
  online_sum  INTEGER NOT NULL,
  peak        INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS players (
  uuid        TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  first_seen  INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id        INTEGER PRIMARY KEY,
  uuid      TEXT NOT NULL,
  start_ts  INTEGER NOT NULL,
  end_ts    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_end ON sessions(end_ts);
CREATE INDEX IF NOT EXISTS sessions_uuid ON sessions(uuid, start_ts);

CREATE TABLE IF NOT EXISTS chat (
  id        INTEGER PRIMARY KEY,
  event_id  TEXT NOT NULL UNIQUE,
  ts_ms     INTEGER NOT NULL,
  kind      TEXT NOT NULL,
  uuid      TEXT,
  name      TEXT,
  display   TEXT,
  text      TEXT NOT NULL,
  rich      TEXT,
  via       TEXT,
  hidden    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS chat_ts ON chat(ts_ms, id);
CREATE INDEX IF NOT EXISTS chat_uuid ON chat(uuid, ts_ms);
CREATE INDEX IF NOT EXISTS chat_kind ON chat(kind, ts_ms);

CREATE TABLE IF NOT EXISTS roster (
  season INTEGER NOT NULL,
  ign TEXT NOT NULL COLLATE NOCASE,
  name TEXT NOT NULL,
  team TEXT NOT NULL,
  egg TEXT,
  PRIMARY KEY (season, ign)
);
CREATE TABLE IF NOT EXISTS gear (
  name TEXT PRIMARY KEY COLLATE NOCASE,
  uuid TEXT,
  ts INTEGER NOT NULL,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS roster_email (
  season INTEGER NOT NULL,
  email TEXT NOT NULL COLLATE NOCASE,
  ign TEXT NOT NULL COLLATE NOCASE,
  PRIMARY KEY (season, email)
);

CREATE TABLE IF NOT EXISTS deaths (
  id          INTEGER PRIMARY KEY,
  ts_ms       INTEGER NOT NULL,
  victim      TEXT NOT NULL COLLATE NOCASE,
  victim_uuid TEXT,
  killer      TEXT COLLATE NOCASE,
  killer_uuid TEXT,
  mob         TEXT,
  cause       TEXT,
  weapon      TEXT,
  uncounted   INTEGER NOT NULL DEFAULT 0,
  attr_note   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS deaths_ts ON deaths(ts_ms);
CREATE INDEX IF NOT EXISTS deaths_todo ON deaths(id) WHERE cause IS NULL;

CREATE TABLE IF NOT EXISTS advancement_tree (
  id   INTEGER PRIMARY KEY CHECK (id = 1),
  ts   INTEGER NOT NULL,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS advancements (
  name TEXT PRIMARY KEY COLLATE NOCASE,
  uuid TEXT,
  ts   INTEGER NOT NULL,
  data TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hidden_players (
  name TEXT PRIMARY KEY COLLATE NOCASE,
  note TEXT
);
CREATE TABLE IF NOT EXISTS player_aliases (
  alias TEXT PRIMARY KEY COLLATE NOCASE,
  name  TEXT NOT NULL COLLATE NOCASE
);
CREATE TABLE IF NOT EXISTS server_online (
  id       INTEGER PRIMARY KEY CHECK (id = 1),
  ts       INTEGER NOT NULL,
  players  TEXT NOT NULL,
  stopping INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS deleted_chat (
  event_id   TEXT PRIMARY KEY,
  id         INTEGER NOT NULL,
  ts_ms      INTEGER NOT NULL,
  deleted_at INTEGER NOT NULL,
  chat       TEXT NOT NULL,
  death      TEXT
);
CREATE TABLE IF NOT EXISTS cache (
  key   TEXT PRIMARY KEY,
  ts    INTEGER NOT NULL,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS whispers (
  id      INTEGER PRIMARY KEY,
  ts_ms   INTEGER NOT NULL,
  sender  TEXT NOT NULL COLLATE NOCASE,
  target  TEXT NOT NULL COLLATE NOCASE,
  text    TEXT NOT NULL,
  via     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS whispers_sender ON whispers (sender, ts_ms);
CREATE INDEX IF NOT EXISTS whispers_target ON whispers (target, ts_ms);

CREATE TABLE IF NOT EXISTS teams (
  season        INTEGER NOT NULL,
  id            TEXT NOT NULL,
  name          TEXT NOT NULL,
  short         TEXT NOT NULL,
  color         TEXT NOT NULL,
  color_dark    TEXT,
  sort          INTEGER NOT NULL DEFAULT 0,
  show_bar      INTEGER NOT NULL DEFAULT 1,
  show_chart    INTEGER NOT NULL DEFAULT 1,
  show_activity INTEGER NOT NULL DEFAULT 1,
  activity_with TEXT,
  PRIMARY KEY (season, id)
);
CREATE TABLE IF NOT EXISTS team_history (
  season INTEGER NOT NULL,
  ign    TEXT NOT NULL COLLATE NOCASE,
  until  INTEGER NOT NULL,
  team   TEXT NOT NULL,
  PRIMARY KEY (season, ign, until)
);

CREATE TABLE IF NOT EXISTS site_visits (
  day     TEXT    NOT NULL,
  visitor TEXT    NOT NULL,
  page    TEXT    NOT NULL,
  views   INTEGER NOT NULL DEFAULT 0,
  minutes INTEGER NOT NULL DEFAULT 0,
  mobile  INTEGER NOT NULL DEFAULT 0,
  last_ts INTEGER NOT NULL,
  PRIMARY KEY (day, visitor, page)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS site_visits_visitor ON site_visits (visitor, day);

CREATE TABLE IF NOT EXISTS chat_rules (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  action     TEXT NOT NULL,
  kind       TEXT,
  match      TEXT NOT NULL,
  text       TEXT NOT NULL DEFAULT '',
  from_ms    INTEGER,
  to_ms      INTEGER,
  enabled    INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user_perms (
  email       TEXT PRIMARY KEY,
  view        INTEGER NOT NULL DEFAULT 1,
  chat        INTEGER NOT NULL DEFAULT 1,
  admin       INTEGER NOT NULL DEFAULT 0,
  liveview    INTEGER NOT NULL DEFAULT 0,
  liveview_op INTEGER NOT NULL DEFAULT 0,
  updated_at  INTEGER NOT NULL,
  updated_by  TEXT
);
`;

// What only a server of its own needs: who belongs to it (user_perms gains a role: owner, admin, member),
// its settings (what used to be the Worker's vars and secrets), its mod keys, and sign-in codes.
const V2 = `
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- The mod's key, as a SHA-256 hash. Making a new one deletes the old row in the same transaction.
CREATE TABLE IF NOT EXISTS api_keys (
  key_hash   TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);
-- Sign-in codes sent by email, hashed; one waiting code per address.
CREATE TABLE IF NOT EXISTS login_codes (
  email      TEXT PRIMARY KEY,
  code_hash  TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  tries      INTEGER NOT NULL DEFAULT 0
);
`;

const hasColumn = (sql, table, column) => sql.exec(`PRAGMA table_info(${table})`).toArray().some((c) => c.name === column);

export const MIGRATIONS = [
  { v: 1, up(sql) { sql.exec(V1); } },
  {
    v: 2,
    up(sql) {
      sql.exec(V2);
      if (!hasColumn(sql, 'user_perms', 'role')) sql.exec("ALTER TABLE user_perms ADD COLUMN role TEXT NOT NULL DEFAULT 'member'");
    },
  },
  {
    // Eggs became an add-on (src/addons.js). The first server (the one copied in from before servers had
    // their own) is Egg SMP, which had them all along: it keeps them. Any other server starts without.
    v: 3,
    up(sql) {
      sql.exec("INSERT OR IGNORE INTO settings (key, value) SELECT 'ADDONS', 'eggsmp' FROM settings WHERE key = 'LEGACY' AND value = '1'");
    },
  },
  {
    // The server's icon, uploaded on Admin → Server (src/pages/layout.js): one square PNG, served at /api/icon.
    v: 4,
    up(sql) {
      sql.exec('CREATE TABLE IF NOT EXISTS server_icon (id INTEGER PRIMARY KEY CHECK (id = 1), png BLOB NOT NULL, updated_at INTEGER NOT NULL)');
    },
  },
  {
    // Players connecting their mcstats account from in game (/mcstats connect, src/accounts/connect.js): one row per
    // player, with the email they typed. It counts once someone signed in with that email says yes on the
    // website (confirmed_at); until then it's only a request. tries/tries_day: requests made today.
    v: 5,
    up(sql) {
      playerAccounts(sql);
    },
  },
  {
    // Who chats from the dashboard as Admin is picked on Admin → Roles (src/accounts/roles.js): 1 here means this
    // member sends as Admin whatever player their email is linked to.
    // Both this and player_accounts were first written as version 5, on two branches: a database that ran
    // either one as its 5 gets the other here (each only adds what's missing).
    v: 6,
    up(sql) {
      playerAccounts(sql);
      if (!hasColumn(sql, 'user_perms', 'chat_admin')) sql.exec('ALTER TABLE user_perms ADD COLUMN chat_admin INTEGER NOT NULL DEFAULT 0');
    },
  },
  {
    // The Discord bot (DISCORD.md, src/discord/): the Discord server this server is linked to, the codes that
    // link one from Discord's side, what may be shared and where each feed goes, and Discord users linked to
    // players. Webhook tokens are secrets: they're only ever read inside the site, never sent to a page.
    v: 7,
    up(sql) {
      sql.exec(`CREATE TABLE IF NOT EXISTS discord_link (
        id          INTEGER PRIMARY KEY CHECK (id = 1),
        guild_id    TEXT NOT NULL,
        guild_name  TEXT,
        guild_icon  TEXT,
        linked_at   INTEGER NOT NULL,
        linked_by   TEXT NOT NULL,
        broken      TEXT
      )`);
      sql.exec('CREATE TABLE IF NOT EXISTS discord_codes (hash TEXT PRIMARY KEY, made_by TEXT NOT NULL, expires_at INTEGER NOT NULL)');
      sql.exec('CREATE TABLE IF NOT EXISTS discord_config (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
      sql.exec(`CREATE TABLE IF NOT EXISTS discord_feeds (
        feed           TEXT PRIMARY KEY,
        channel_id     TEXT NOT NULL,
        webhook_id     TEXT,
        webhook_token  TEXT,
        options        TEXT NOT NULL DEFAULT '{}',
        last_ok        INTEGER,
        last_error     TEXT,
        last_error_at  INTEGER
      )`);
      sql.exec(`CREATE TABLE IF NOT EXISTS discord_players (
        discord_id  TEXT PRIMARY KEY,
        uuid        TEXT NOT NULL,
        name        TEXT NOT NULL,
        how         TEXT NOT NULL,
        at          INTEGER NOT NULL
      )`);
      sql.exec('CREATE INDEX IF NOT EXISTS discord_players_uuid ON discord_players (uuid)');
    },
  },
  {
    // RPG servers (the MMOCore add-on, public/addons/mmocore/server.js): each player's latest RPG profile from the server mod
    // (2.5.0, Paper with PlaceholderAPI), and a row each time their level, class or a profession level changed,
    // for their level over time and the recent level-ups. Kept for every server, whether or not it has the add-on,
    // as gear is, so switching it on shows what was already reported.
    // pack_assets: textures and models from the server's resource pack, for custom items and armor (src/stats/pack.js),
    // keyed by their SHA-1.
    v: 8,
    up(sql) {
      sql.exec(`CREATE TABLE IF NOT EXISTS rpg (
        name   TEXT PRIMARY KEY,
        uuid   TEXT,
        ts     INTEGER NOT NULL,
        level  INTEGER,
        class  TEXT,
        data   TEXT NOT NULL
      )`);
      sql.exec(`CREATE TABLE IF NOT EXISTS rpg_history (
        name   TEXT NOT NULL,
        ts     INTEGER NOT NULL,
        level  INTEGER,
        class  TEXT,
        profs  TEXT
      )`);
      sql.exec('CREATE INDEX IF NOT EXISTS rpg_history_name ON rpg_history (name, ts)');
      sql.exec('CREATE INDEX IF NOT EXISTS rpg_history_ts ON rpg_history (ts)');
      sql.exec(`CREATE TABLE IF NOT EXISTS pack_assets (
        key   TEXT PRIMARY KEY,
        kind  TEXT NOT NULL,
        data  BLOB NOT NULL,
        ts    INTEGER NOT NULL
      )`);
    },
  },
  {
    // Money on RPG servers (the MMOCore extension, mod 2.9.0): each player's money as it stood at the end of each hour
    // they were on, { currency id: amount }, for their money over time. One row per player and hour, rewritten while
    // the hour lasts.
    v: 9,
    up(sql) {
      sql.exec(`CREATE TABLE IF NOT EXISTS rpg_money (
        name   TEXT NOT NULL,
        hour   INTEGER NOT NULL,
        data   TEXT NOT NULL,
        PRIMARY KEY (name, hour)
      )`);
    },
  },
  {
    // Teams from the game (src/stats/teamsync.js, mod 2.9.0): each player's LuckPerms group and MMOCore guild as the mod last
    // said, and the server's LuckPerms groups (display name, weight, prefix colour) as JSON.
    v: 10,
    up(sql) {
      sql.exec(`CREATE TABLE IF NOT EXISTS player_groups (
        name   TEXT PRIMARY KEY,
        uuid   TEXT,
        grp    TEXT,
        guild  TEXT,
        ts     INTEGER NOT NULL
      )`);
      sql.exec(`CREATE TABLE IF NOT EXISTS group_catalog (
        id    INTEGER PRIMARY KEY CHECK (id = 1),
        data  TEXT NOT NULL,
        ts    INTEGER NOT NULL
      )`);
    },
  },
  {
    // Add-ons became extensions in the code too (src/pages/extensions.js): the settings that kept them move to their new names
    // (a server that somehow has both keeps the new one), and a saved layout's player sections "addon" and "addonwide"
    // become "extension" and "extensionwide" (src/pages/layout.js also reads the old ids, for a layout sent by an old page).
    v: 11,
    up(sql) {
      for (const [from, to] of [['ADDONS', 'EXTENSIONS'], ['ADDON_OPTS', 'EXTENSION_OPTS'], ['ADDONS_AUTO', 'EXTENSIONS_AUTO']]) {
        sql.exec('INSERT OR IGNORE INTO settings (key, value) SELECT ?, value FROM settings WHERE key = ?', to, from);
        sql.exec('DELETE FROM settings WHERE key = ?', from);
      }
      const row = sql.exec("SELECT value FROM settings WHERE key = 'LAYOUT'").toArray()[0];
      if (row?.value) {
        try {
          const layout = JSON.parse(row.value);
          const ids = { addon: 'extension', addonwide: 'extensionwide' };
          if (Array.isArray(layout?.player)) {
            for (const s of layout.player) if (s && ids[s.id]) s.id = ids[s.id];
            sql.exec("UPDATE settings SET value = ? WHERE key = 'LAYOUT'", JSON.stringify(layout));
          }
        } catch { /* unreadable: src/pages/layout.js treats it as the default anyway */ }
      }
    },
  },
  {
    // Bounties and PvP (the WysternCraft Combat extension, public/extensions/wysterncombat/server.js; mod 2.10.0, Paper with
    // WysternKills): each player's latest bounty, kill streak and PvP kills, deaths and K/D, and a row whenever one of
    // them changed, for bounties over time, the bounty feed, claimed bounties and best streaks. Kept for every server,
    // whether or not it has the extension, as the RPG profiles are.
    v: 12,
    up(sql) {
      sql.exec(`CREATE TABLE IF NOT EXISTS pvp_stats (
        name    TEXT PRIMARY KEY,
        uuid    TEXT,
        ts      INTEGER NOT NULL,
        bounty  REAL,
        streak  INTEGER,
        kills   INTEGER,
        deaths  INTEGER,
        data    TEXT NOT NULL
      )`);
      sql.exec(`CREATE TABLE IF NOT EXISTS pvp_history (
        name    TEXT NOT NULL,
        ts      INTEGER NOT NULL,
        bounty  REAL,
        streak  INTEGER,
        kills   INTEGER,
        deaths  INTEGER
      )`);
      sql.exec('CREATE INDEX IF NOT EXISTS pvp_history_name ON pvp_history (name, ts)');
      sql.exec('CREATE INDEX IF NOT EXISTS pvp_history_ts ON pvp_history (ts)');
    },
  },
  {
    // Fishing (the WysternCraft Fishing extension, public/extensions/wysternfishing/server.js; mod 2.11.0, Paper with
    // WysternFishing): each player's latest catches, unique catches and sea creatures (with their ranks), a row whenever
    // one of the counts changed, for their catches over time, and the plugin's own top ten of each (one row per kind,
    // as the mod last sent it). Kept for every server, whether or not it has the extension.
    v: 13,
    up(sql) {
      sql.exec(`CREATE TABLE IF NOT EXISTS fishing_stats (
        name       TEXT PRIMARY KEY,
        uuid       TEXT,
        ts         INTEGER NOT NULL,
        catches    INTEGER,
        uniq       INTEGER,
        creatures  INTEGER,
        data       TEXT NOT NULL
      )`);
      sql.exec(`CREATE TABLE IF NOT EXISTS fishing_history (
        name       TEXT NOT NULL,
        ts         INTEGER NOT NULL,
        catches    INTEGER,
        uniq       INTEGER,
        creatures  INTEGER
      )`);
      sql.exec('CREATE INDEX IF NOT EXISTS fishing_history_name ON fishing_history (name, ts)');
      sql.exec(`CREATE TABLE IF NOT EXISTS fishing_top (
        kind  TEXT PRIMARY KEY,
        ts    INTEGER NOT NULL,
        data  TEXT NOT NULL
      )`);
    },
  },
  {
    // AFK time (src/stats/afk.js; mod 2.17.0). `afk` has a row for each stretch a player was on but away from their
    // keyboard, shaped like a session: start_ts and end_ts are checks (whole minutes), the first and the last one the
    // stretch covers, and it always lies inside one of that player's sessions. Each check also keeps how many of the
    // players it counted were AFK (snapshots.afk), and each hour the AFK player-minutes in it and the most players
    // who were on and not AFK at once (hourly.afk_sum, active_peak; active_peak stays NULL for hours from before
    // this, where it's simply the peak). server_online.afk_after is the mod's own setting as its last list had it:
    // the seconds without input that make a player AFK, NULL from a mod that doesn't say.
    v: 14,
    up(sql) {
      sql.exec(`CREATE TABLE IF NOT EXISTS afk (
        id        INTEGER PRIMARY KEY,
        uuid      TEXT NOT NULL,
        start_ts  INTEGER NOT NULL,
        end_ts    INTEGER NOT NULL
      )`);
      sql.exec('CREATE UNIQUE INDEX IF NOT EXISTS afk_span ON afk (uuid, start_ts)');
      sql.exec('CREATE INDEX IF NOT EXISTS afk_end ON afk (end_ts)');
      if (!hasColumn(sql, 'snapshots', 'afk')) sql.exec('ALTER TABLE snapshots ADD COLUMN afk INTEGER NOT NULL DEFAULT 0');
      if (!hasColumn(sql, 'hourly', 'afk_sum')) sql.exec('ALTER TABLE hourly ADD COLUMN afk_sum INTEGER NOT NULL DEFAULT 0');
      if (!hasColumn(sql, 'hourly', 'active_peak')) sql.exec('ALTER TABLE hourly ADD COLUMN active_peak INTEGER');
      if (!hasColumn(sql, 'server_online', 'afk_after')) sql.exec('ALTER TABLE server_online ADD COLUMN afk_after INTEGER');
    },
  },
  {
    // Networks (src/stats/backends.js; mod 2.18.0): one server for several Minecraft servers behind a proxy, each a
    // "backend". The unnamed backend '' is what every server had before, so everything already recorded is its.
    //   backends           each backend seen (or made on Admin → Network for its key): its name and colour on the
    //                      page, hidden, and which key it last uploaded with (keyed: 'shared' or 'locked')
    //   backend_online     each backend's own list of who's on, as server_online was for the whole server (that
    //                      table stays, unused, for a rollback); the minute check takes them all together
    //   stints             time on each backend, shaped like sessions: a session can span several stints as a
    //                      player moves between backends. Filled from sessions for what came before, as ''
    //   snapshot_backends  each check's count on each backend
    //   chat.backend, deaths.backend, gear.backend, advancements.backend   where each came from
    //   api_keys.backend   a locked key: it uploads as that backend only (NULL: the server's own key, any backend)
    v: 15,
    up(sql) {
      sql.exec(`CREATE TABLE IF NOT EXISTS backends (
        id         TEXT PRIMARY KEY,
        name       TEXT,
        color      TEXT,
        hidden     INTEGER NOT NULL DEFAULT 0,
        first_seen INTEGER,
        last_seen  INTEGER,
        keyed      TEXT
      )`);
      sql.exec(`CREATE TABLE IF NOT EXISTS backend_online (
        backend   TEXT PRIMARY KEY,
        ts        INTEGER NOT NULL,
        players   TEXT NOT NULL,
        stopping  INTEGER NOT NULL DEFAULT 0,
        afk_after INTEGER
      )`);
      sql.exec(`INSERT OR IGNORE INTO backend_online (backend, ts, players, stopping, afk_after)
        SELECT '', ts, players, stopping, afk_after FROM server_online WHERE id = 1`);
      sql.exec(`CREATE TABLE IF NOT EXISTS stints (
        id        INTEGER PRIMARY KEY,
        uuid      TEXT NOT NULL,
        backend   TEXT NOT NULL,
        start_ts  INTEGER NOT NULL,
        end_ts    INTEGER NOT NULL
      )`);
      sql.exec('CREATE INDEX IF NOT EXISTS stints_end ON stints (end_ts)');
      sql.exec('CREATE INDEX IF NOT EXISTS stints_uuid ON stints (uuid, start_ts)');
      if (!sql.exec('SELECT 1 FROM stints LIMIT 1').toArray().length) {
        sql.exec("INSERT INTO stints (uuid, backend, start_ts, end_ts) SELECT uuid, '', start_ts, end_ts FROM sessions");
      }
      sql.exec(`CREATE TABLE IF NOT EXISTS snapshot_backends (
        ts       INTEGER NOT NULL,
        backend  TEXT NOT NULL,
        online   INTEGER NOT NULL,
        PRIMARY KEY (ts, backend)
      )`);
      for (const t of ['chat', 'deaths', 'gear', 'advancements']) {
        if (!hasColumn(sql, t, 'backend')) sql.exec(`ALTER TABLE ${t} ADD COLUMN backend TEXT NOT NULL DEFAULT ''`);
      }
      sql.exec('CREATE INDEX IF NOT EXISTS chat_backend ON chat (backend, ts_ms)');
      if (!hasColumn(sql, 'api_keys', 'backend')) sql.exec('ALTER TABLE api_keys ADD COLUMN backend TEXT');
      // a server that has uploaded already has its unnamed backend
      sql.exec(`INSERT OR IGNORE INTO backends (id, first_seen, last_seen, keyed)
        SELECT '', CAST(value AS INTEGER), CAST(value AS INTEGER), 'shared' FROM settings WHERE key = 'FIRST_UPLOAD_AT'`);
    },
  },
  {
    // Chat lines stored with InteractiveChat's <chat=<uuid>:[i]:> markers (unmark, src/core/util.js) get back
    // what the player typed. Ingest does this for new lines; this does it once for the ones already kept.
    v: 16,
    up(sql) { unmarkChat(sql); },
  },
  {
    // and the mentions (<chat=<uuid>:<IC^@Name>:>), which 16 didn't know of yet
    v: 17,
    up(sql) { unmarkChat(sql); },
  },
  {
    // Mod 2.19.0: the game's own counts of blocks mined and placed and mobs killed (src/stats/gamestats.js), kept as each
    // player's latest totals and as what was added in each hour; the server's performance at each minute
    // (src/stats/perf.js); the address each session's player joined with (src/stats/joins.js); and the item a player killed with.
    v: 18,
    up(sql) {
      sql.exec(`CREATE TABLE IF NOT EXISTS player_stats (
        uuid       TEXT PRIMARY KEY,
        mined      INTEGER NOT NULL,
        placed     INTEGER NOT NULL,
        mob_kills  INTEGER NOT NULL,
        ts         INTEGER NOT NULL
      )`);
      sql.exec(`CREATE TABLE IF NOT EXISTS stat_hours (
        hour_ts    INTEGER NOT NULL,
        uuid       TEXT NOT NULL,
        mined      INTEGER NOT NULL DEFAULT 0,
        placed     INTEGER NOT NULL DEFAULT 0,
        mob_kills  INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (hour_ts, uuid)
      )`);
      sql.exec('CREATE INDEX IF NOT EXISTS stat_hours_uuid ON stat_hours (uuid, hour_ts)');
      sql.exec(`CREATE TABLE IF NOT EXISTS perf (
        backend   TEXT NOT NULL DEFAULT '',
        ts        INTEGER NOT NULL,
        tps       REAL,
        mspt      REAL,
        ram       INTEGER,
        ram_max   INTEGER,
        entities  INTEGER,
        chunks    INTEGER,
        PRIMARY KEY (backend, ts)
      )`);
      if (!hasColumn(sql, 'sessions', 'host')) sql.exec('ALTER TABLE sessions ADD COLUMN host TEXT');
      // what a player killed another with: the item they held (its id), alongside the named item the message gives
      if (!hasColumn(sql, 'deaths', 'weapon_item')) sql.exec('ALTER TABLE deaths ADD COLUMN weapon_item TEXT');
    },
  },
  {
    // Imported history (src/admin/imports/plan.js: Admin → Import data). Every row an import adds says where it came from
    // (source = 'plan'; NULL is mcstats's own), so it can be taken out again and exported as Plan's. What Plan only
    // counted per session is kept that way: deaths with no exact time (time_unknown, and the stretch they happened in,
    // span_from/span_to in ms) and mob kills (import_mob_kills). imports and import_players say what an import did, so
    // removing it puts everything back; the import_stage_* tables hold an upload while its admin looks at the preview.
    v: 19,
    up(sql) {
      for (const t of ['players', 'sessions', 'stints', 'deaths', 'snapshots', 'snapshot_backends', 'perf']) {
        if (!hasColumn(sql, t, 'source')) sql.exec(`ALTER TABLE ${t} ADD COLUMN source TEXT`);
        sql.exec(`CREATE INDEX IF NOT EXISTS ${t}_source ON ${t} (source) WHERE source IS NOT NULL`);
      }
      if (!hasColumn(sql, 'sessions', 'afk_secs')) sql.exec('ALTER TABLE sessions ADD COLUMN afk_secs INTEGER');
      if (!hasColumn(sql, 'deaths', 'time_unknown')) sql.exec('ALTER TABLE deaths ADD COLUMN time_unknown INTEGER NOT NULL DEFAULT 0');
      if (!hasColumn(sql, 'deaths', 'span_from')) sql.exec('ALTER TABLE deaths ADD COLUMN span_from INTEGER');
      if (!hasColumn(sql, 'deaths', 'span_to')) sql.exec('ALTER TABLE deaths ADD COLUMN span_to INTEGER');
      sql.exec(`CREATE TABLE IF NOT EXISTS import_mob_kills (
        id         INTEGER PRIMARY KEY,
        uuid       TEXT NOT NULL,
        backend    TEXT NOT NULL DEFAULT '',
        hour_ts    INTEGER NOT NULL,
        n          INTEGER NOT NULL,
        span_from  INTEGER NOT NULL,
        span_to    INTEGER NOT NULL,
        source     TEXT NOT NULL
      )`);
      sql.exec('CREATE INDEX IF NOT EXISTS import_mob_kills_hour ON import_mob_kills (hour_ts)');
      sql.exec(`CREATE TABLE IF NOT EXISTS import_nicknames (
        uuid       TEXT NOT NULL,
        nickname   TEXT NOT NULL,
        last_used  INTEGER,
        source     TEXT NOT NULL,
        PRIMARY KEY (uuid, nickname)
      )`);
      sql.exec(`CREATE TABLE IF NOT EXISTS imports (
        source  TEXT PRIMARY KEY,
        at      INTEGER NOT NULL,
        by      TEXT,
        info    TEXT NOT NULL
      )`);
      sql.exec(`CREATE TABLE IF NOT EXISTS import_players (
        uuid        TEXT NOT NULL,
        source      TEXT NOT NULL,
        added       INTEGER NOT NULL,
        first_seen  INTEGER,
        PRIMARY KEY (source, uuid)
      )`);
      stageTables(sql);
    },
  },
  {
    // Moderation (src/moderation/): rewinds, the flags in them, and the server's mods and admins by Minecraft name. The
    // recordings themselves are in the server's RewindStore (src/moderation/store.js), not here. x, y, z is where in the
    // world a rewind's own coordinates start from, only read when the server doesn't hide coordinates. permission
    // "moderation": the Moderation page (src/accounts/roles.js); whoever had the admin page has it.
    v: 20,
    up(sql) {
      if (!hasColumn(sql, 'user_perms', 'moderation')) {
        sql.exec('ALTER TABLE user_perms ADD COLUMN moderation INTEGER NOT NULL DEFAULT 0');
        sql.exec('UPDATE user_perms SET moderation = 1 WHERE admin = 1');
      }
      sql.exec(`CREATE TABLE IF NOT EXISTS staff (
        name      TEXT NOT NULL,
        uuid      TEXT,
        level     TEXT NOT NULL,
        added_by  TEXT,
        added_at  INTEGER NOT NULL
      )`);
      sql.exec('CREATE UNIQUE INDEX IF NOT EXISTS staff_name ON staff (lower(name))');
      sql.exec(`CREATE TABLE IF NOT EXISTS rewinds (
        id           TEXT PRIMARY KEY,
        at_ms        INTEGER NOT NULL,
        uuid         TEXT NOT NULL,
        name         TEXT NOT NULL,
        kind         TEXT NOT NULL,
        source       TEXT,
        source_name  TEXT,
        check_name   TEXT,
        detail       TEXT,
        reason       TEXT,
        by_uuid      TEXT,
        by_name      TEXT,
        backend      TEXT NOT NULL DEFAULT '',
        dimension    TEXT,
        x            REAL,
        y            REAL,
        z            REAL,
        ctx          TEXT,
        status       TEXT NOT NULL,
        why          TEXT,
        start_ms     INTEGER,
        end_ms       INTEGER,
        parts        INTEGER NOT NULL DEFAULT 0,
        bytes        INTEGER NOT NULL DEFAULT 0,
        flags        INTEGER NOT NULL DEFAULT 0,
        vl           REAL,
        verdict      TEXT,
        verdict_by   TEXT,
        verdict_at   INTEGER,
        note         TEXT,
        saved        INTEGER NOT NULL DEFAULT 0,
        touched_at   INTEGER NOT NULL
      )`);
      sql.exec('CREATE INDEX IF NOT EXISTS rewinds_at ON rewinds (at_ms)');
      sql.exec('CREATE INDEX IF NOT EXISTS rewinds_uuid ON rewinds (uuid, at_ms)');
      sql.exec(`CREATE TABLE IF NOT EXISTS flags (
        id           INTEGER PRIMARY KEY,
        rewind       TEXT NOT NULL,
        at_ms        INTEGER NOT NULL,
        source       TEXT NOT NULL,
        source_name  TEXT,
        check_name   TEXT,
        detail       TEXT,
        vl           REAL,
        by_name      TEXT,
        n            INTEGER NOT NULL DEFAULT 1
      )`);
      sql.exec('CREATE INDEX IF NOT EXISTS flags_rewind ON flags (rewind, at_ms)');
    },
  },
  {
    // Each backend's latest performance figures as its mod sent them (src/stats/perf.js), beside its list of who's on:
    // what Admin → Performance shows as "now". The perf table's rows are a minute's worst.
    v: 21,
    up(sql) {
      if (!hasColumn(sql, 'backend_online', 'perf')) sql.exec('ALTER TABLE backend_online ADD COLUMN perf TEXT');
    },
  },
  {
    // What each LuckPerms group may do, for the Moderation page (src/moderation/groups.js, mod 2.28.0): its permissions and
    // the groups it inherits from as JSON, one row per group for each backend.
    v: 22,
    up(sql) {
      sql.exec(`CREATE TABLE IF NOT EXISTS group_perms (
        backend  TEXT NOT NULL,
        id       TEXT NOT NULL,
        data     TEXT NOT NULL,
        ts       INTEGER NOT NULL,
        PRIMARY KEY (backend, id)
      )`);
    },
  },
  {
    // Players linking their own account became something a server's admins switch on (CHAT_LINK, src/accounts/chatlink.js).
    // It used to be open everywhere, so a server where someone has done it keeps it on.
    v: 23,
    up(sql) {
      playerAccounts(sql);
      if (!sql.exec('SELECT 1 FROM player_accounts WHERE confirmed_at IS NOT NULL LIMIT 1').toArray().length) return;
      sql.exec("INSERT INTO settings (key, value) VALUES ('CHAT_LINK', '{\"on\":true}') ON CONFLICT(key) DO NOTHING");
    },
  },
  {
    // Whether a server's admins may see a whisper (src/stats/whisper.js): the ones from while they'd switched that on. Not
    // the ones from before, which their senders were told only the two of them could see.
    v: 24,
    up(sql) {
      if (!hasColumn(sql, 'whispers', 'admins')) sql.exec('ALTER TABLE whispers ADD COLUMN admins INTEGER NOT NULL DEFAULT 0');
    },
  },
  {
    // What the server uses against its limits (src/usage/meter.js): a number for each metric and UTC day, and which alerts have
    // been sent. The chat log and the rewinds that are still there are counted back; page visits and Liveview start now (USAGE_SINCE).
    v: 25,
    up(sql) {
      sql.exec('CREATE TABLE IF NOT EXISTS usage_days (day TEXT, metric TEXT, n REAL NOT NULL, PRIMARY KEY (day, metric)) WITHOUT ROWID');
      sql.exec('CREATE TABLE IF NOT EXISTS usage_alerts (key TEXT PRIMARY KEY, at INTEGER NOT NULL)');
      const from = Date.now() - 56 * 86400_000;
      sql.exec("INSERT OR IGNORE INTO usage_days (day, metric, n) SELECT date(ts_ms / 1000, 'unixepoch'), 'chat', COUNT(*) FROM chat WHERE ts_ms >= ? GROUP BY 1", from);
      sql.exec("INSERT OR IGNORE INTO usage_days (day, metric, n) SELECT date(at_ms / 1000, 'unixepoch'), 'rewinds', COUNT(*) FROM rewinds WHERE at_ms >= ? GROUP BY 1", from);
      sql.exec("INSERT OR IGNORE INTO settings (key, value) VALUES ('USAGE_SINCE', ?)", String(Math.floor(Date.now() / 1000)));
    },
  },
  {
    // Each Discord channel has a setting of its own (src/discord/setup.js setChannel), so a feed can go to more than one:
    // a row for each feed in each channel, where there was one for each feed. What was set up stays as it was. A channel
    // that only answers commands has one row, with the feed 'commands'.
    v: 26,
    up(sql) {
      const key = sql.exec('PRAGMA table_info(discord_feeds)').toArray().filter((c) => c.pk).map((c) => c.name);
      if (key.includes('channel_id')) return;
      sql.exec('DROP TABLE IF EXISTS discord_feeds_new');
      sql.exec(`CREATE TABLE discord_feeds_new (
        feed           TEXT NOT NULL,
        channel_id     TEXT NOT NULL,
        webhook_id     TEXT,
        webhook_token  TEXT,
        options        TEXT NOT NULL DEFAULT '{}',
        last_ok        INTEGER,
        last_error     TEXT,
        last_error_at  INTEGER,
        PRIMARY KEY (feed, channel_id)
      )`);
      sql.exec(`INSERT INTO discord_feeds_new (feed, channel_id, webhook_id, webhook_token, options, last_ok, last_error, last_error_at)
        SELECT feed, channel_id, webhook_id, webhook_token, options, last_ok, last_error, last_error_at FROM discord_feeds`);
      sql.exec('DROP TABLE discord_feeds');
      sql.exec('ALTER TABLE discord_feeds_new RENAME TO discord_feeds');
    },
  },
  {
    // The last check each vanished player was left out of (src/stats/poll.js), kept for a few minutes: someone who vanishes and
    // comes back starts a new session, rather than having the time between counted as played.
    v: 27,
    up(sql) {
      sql.exec('CREATE TABLE IF NOT EXISTS vanished (uuid TEXT PRIMARY KEY, ts INTEGER NOT NULL) WITHOUT ROWID');
    },
  },
  {
    // On a network each Minecraft server has the game's own counts to itself (src/stats/gamestats.js): what each player's
    // totals were on each of them, and the mobs killed on each in every hour. A single server has nothing in either.
    v: 28,
    up(sql) {
      sql.exec(`CREATE TABLE IF NOT EXISTS backend_stats (
        backend    TEXT NOT NULL,
        uuid       TEXT NOT NULL,
        mined      INTEGER NOT NULL,
        placed     INTEGER NOT NULL,
        mob_kills  INTEGER NOT NULL,
        PRIMARY KEY (backend, uuid)
      ) WITHOUT ROWID`);
      sql.exec(`CREATE TABLE IF NOT EXISTS backend_mob_hours (
        backend    TEXT NOT NULL,
        hour_ts    INTEGER NOT NULL,
        uuid       TEXT NOT NULL,
        mob_kills  INTEGER NOT NULL,
        PRIMARY KEY (backend, hour_ts, uuid)
      ) WITHOUT ROWID`);
    },
  },
  {
    // One network's hourly counts from before the tables above, when moving between its servers was counted as play
    // (src/stats/gamestats.js): asked for by the site's operator, for the network with exactly these servers and no other. They're
    // set aside in stat_hours_v28, not deleted. The mobs counted on each server since are right, so those are kept.
    v: 29,
    up(sql) {
      const ids = sql.exec('SELECT id FROM backends ORDER BY id').toArray().map((r) => r.id).filter(Boolean).join();
      if (ids !== 'creative,genblock,lifesteal,lobby,practice,survival') return;
      sql.exec('CREATE TABLE IF NOT EXISTS stat_hours_v28 AS SELECT * FROM stat_hours');
      sql.exec('DELETE FROM stat_hours');
      sql.exec(`INSERT INTO stat_hours (hour_ts, uuid, mob_kills)
        SELECT hour_ts, uuid, SUM(mob_kills) FROM backend_mob_hours GROUP BY hour_ts, uuid`);
    },
  },
  {
    // Top PvP weapons goes above the Leaderboard by default (src/pages/layout.js). A saved layout has every page in it, so a
    // server that only arranged another one has the Combat page as it used to come: that gets the new order. One whose admins
    // arranged the Combat page keeps theirs.
    v: 30,
    up(sql) {
      const row = sql.exec("SELECT value FROM settings WHERE key = 'LAYOUT'").toArray()[0];
      let layout = null;
      try { layout = JSON.parse(row?.value || 'null'); } catch { /* not one we can read: left as it is */ }
      const was = 'score:full,pvpnow:full,bounties:wide,streaks:narrow,bountyfeed:half,hunters:half,chart:full,trend:full,leaderboard:full,weapons:full';
      const list = Array.isArray(layout?.combat) ? layout.combat : [];
      if (list.some((s) => !s || Object.keys(s).length !== 2) || list.map((s) => `${s.id}:${s.w}`).join() !== was) return;
      list.push(list.splice(list.length - 2, 1)[0]);
      sql.exec("UPDATE settings SET value = ? WHERE key = 'LAYOUT'", JSON.stringify(layout));
    },
  },
  {
    // Who left each of a network's servers in the last minute ({ uuid: unix seconds }), so the one they turn up on next can be
    // told they only moved (src/stats/online.js, movedHere).
    v: 31,
    up(sql) {
      if (!hasColumn(sql, 'backend_online', 'gone')) sql.exec('ALTER TABLE backend_online ADD COLUMN gone TEXT');
    },
  },
  {
    // Whether an admin is asked before their message goes to every server of a network (src/live/broadcast.js): 1, 0, or NULL
    // until they pick, which goes by the server's own setting.
    v: 32,
    up(sql) {
      if (!hasColumn(sql, 'user_perms', 'broadcast_ask')) sql.exec('ALTER TABLE user_perms ADD COLUMN broadcast_ask INTEGER');
    },
  },
  {
    // A server's own kill and death messages (src/stats/killformats.js): the formats its admins wrote, and which lines each one read. The
    // owner of one network asked for its first to be put in for them; it goes through the log it has already, as one added by hand does.
    v: 33,
    up(sql) {
      sql.exec(`CREATE TABLE IF NOT EXISTS kill_formats (
        id INTEGER PRIMARY KEY, format TEXT NOT NULL, type TEXT NOT NULL, created_at INTEGER NOT NULL, todo INTEGER
      )`);
      sql.exec('CREATE TABLE IF NOT EXISTS kill_format_reads (id INTEGER PRIMARY KEY, format INTEGER NOT NULL, was TEXT)');
      sql.exec('CREATE INDEX IF NOT EXISTS kill_format_reads_format ON kill_format_reads (format)');
      sql.exec(`INSERT INTO kill_formats (format, type, created_at, todo)
        SELECT '☠ {subject} was slain by {killer} using {weapon}', 'kill', ?, (SELECT MAX(id) FROM chat)
        FROM settings WHERE key = 'SLUG' AND value = 'pcsmp' AND NOT EXISTS (SELECT 1 FROM kill_formats)`, Date.now());
    },
  },
  {
    // The rest of that network's wordings, as its log has them, at its owner's request. Its "ran out of hearts and is gone for 7 days." isn't
    // one: it comes with another message for the same death, which would count twice.
    v: 34,
    up(sql) {
      const kills = ['was slain by {killer}', 'was blown up by {killer}', 'was blown up by {killer} using {weapon}', 'was shot by {killer}',
        'was shot by {killer} using {weapon}', 'was smashed by {killer}', 'was smashed by {killer} with {weapon}', 'was speared by {killer}',
        'was speared by {killer} using {weapon}', 'was doomed to fall by {killer}', 'was doomed to fall by {killer} using {weapon}',
        'tried to swim in lava to escape {killer}', 'was burned to a crisp while fighting {killer}', 'hit the ground too hard while trying to escape {killer}'];
      const deaths = ['fell from a high place', 'hit the ground too hard', 'fell out of the world', 'tried to swim in lava', 'burned to death',
        'went up in flames', 'drowned', 'suffocated in a wall', 'experienced kinetic energy', 'was killed by [Intentional Game Design]'];
      for (const [type, list] of [['kill', kills], ['death', deaths]]) {
        for (const words of list) {
          sql.exec(`INSERT INTO kill_formats (format, type, created_at, todo) SELECT ?1, ?2, ?3, (SELECT MAX(id) FROM chat)
            FROM settings WHERE key = 'SLUG' AND value = 'pcsmp' AND NOT EXISTS (SELECT 1 FROM kill_formats WHERE format = ?1)`, `☠ {subject} ${words}`, type, Date.now());
        }
      }
    },
  },
  {
    // Two more of its wordings, which turned up once the others had been read.
    v: 35,
    up(sql) {
      for (const words of ['was doomed to fall', 'was skewered by a falling stalactite']) {
        sql.exec(`INSERT INTO kill_formats (format, type, created_at, todo) SELECT ?1, 'death', ?2, (SELECT MAX(id) FROM chat)
          FROM settings WHERE key = 'SLUG' AND value = 'pcsmp' AND NOT EXISTS (SELECT 1 FROM kill_formats WHERE format = ?1)`, `☠ {subject} ${words}`, Date.now());
      }
    },
  },
  {
    // For a limit on how many chat messages a server keeps, with the oldest deleted to make room. It was taken out the day it came,
    // before anything was deleted: 37 clears away what this made.
    v: 36,
    up(sql) {
      sql.exec('CREATE TABLE IF NOT EXISTS usage_stored (metric TEXT PRIMARY KEY, n INTEGER NOT NULL, counted_at INTEGER NOT NULL)');
      sql.exec("INSERT OR IGNORE INTO settings (key, value) VALUES ('CHAT_ROLL_FROM', ?)", String(Math.floor(Date.now() / 1000) + 7 * 86400));
    },
  },
  {
    v: 37,
    up(sql) {
      sql.exec('DROP TABLE IF EXISTS usage_stored');
      sql.exec("DELETE FROM settings WHERE key IN ('CHAT_ROLL_FROM', 'CHAT_ROLL_OFF')");
      sql.exec("DELETE FROM usage_alerts WHERE key LIKE 'log:%'");
    },
  },
  {
    // The chat log's index by kind leaves out chat, joins and leaves, most of its lines: nothing looks for those by it, and each
    // cost a row more to write. The condition is RARE's (src/core/util.js), word for word.
    v: 38,
    up(sql) {
      sql.exec("CREATE INDEX IF NOT EXISTS chat_rare ON chat (kind, ts_ms) WHERE kind NOT IN ('chat', 'say', 'emote', 'join', 'leave')");
      sql.exec('DROP INDEX IF EXISTS chat_kind');
    },
  },
  {
    // A player's latest gear report from each of a network's servers, beside the latest from any (gear), so their 3D model can show
    // what they have on the one picked (src/stats/gear.js). What's known so far is where each was last. And the skin the server
    // itself gives each player Mojang doesn't know, for their head (src/pages/heads.js). One network's owner asked for its
    // main server to be the one shown first.
    v: 39,
    up(sql) {
      sql.exec(`CREATE TABLE IF NOT EXISTS gear_backends (
        name     TEXT NOT NULL,
        backend  TEXT NOT NULL,
        uuid     TEXT,
        ts       INTEGER NOT NULL,
        data     TEXT NOT NULL,
        PRIMARY KEY (name, backend)
      )`);
      sql.exec(`INSERT OR IGNORE INTO gear_backends (name, backend, uuid, ts, data)
        SELECT name, backend, uuid, ts, data FROM gear WHERE (SELECT COUNT(*) FROM backends) > 1`);
      sql.exec(`CREATE TABLE IF NOT EXISTS skins (
        name     TEXT PRIMARY KEY,
        hash     TEXT NOT NULL,
        backend  TEXT NOT NULL,
        ts       INTEGER NOT NULL
      )`);
      sql.exec(`INSERT OR IGNORE INTO skins (name, hash, backend, ts)
        SELECT name, json_extract(data, '$.skin.hash'), backend, ts FROM gear
        WHERE uuid IS NOT NULL AND substr(uuid, 15, 1) != '4' AND json_valid(data) AND json_extract(data, '$.skin.hash') IS NOT NULL`);
      sql.exec(`INSERT OR IGNORE INTO settings (key, value) SELECT 'GEAR_SERVER', '=lifesteal' FROM settings
        WHERE key = 'SLUG' AND value = 'pcsmp' AND EXISTS (SELECT 1 FROM backends WHERE id = 'lifesteal')`);
    },
  },
  {
    // What the extensions keep (RPG profiles and money, PvP numbers, fishing), by the server of a network it came from, as gear_backends
    // is: on one server's own plugins a player has other numbers than on another's, and each upload used to replace the last one's. A
    // single server's rows are all its only backend's. On a network, a row is the server's whose gear report it came with (the same
    // player and second), else '?' (src/stats/backends.js UNKNOWN_BACKEND). The tables from before (rpg, rpg_money, pvp_stats,
    // fishing_stats, fishing_top) stay as they were, no longer read or written. Money is only ever read 90 days back.
    v: 40,
    up(sql) {
      sql.exec(`CREATE TABLE IF NOT EXISTS rpg_backends (
        name     TEXT NOT NULL,
        backend  TEXT NOT NULL,
        uuid     TEXT,
        ts       INTEGER NOT NULL,
        level    INTEGER,
        class    TEXT,
        data     TEXT NOT NULL,
        PRIMARY KEY (name, backend)
      )`);
      sql.exec(`CREATE TABLE IF NOT EXISTS rpg_money_backends (
        name     TEXT NOT NULL,
        backend  TEXT NOT NULL,
        hour     INTEGER NOT NULL,
        data     TEXT NOT NULL,
        PRIMARY KEY (name, hour, backend)
      )`);
      sql.exec(`CREATE TABLE IF NOT EXISTS pvp_backends (
        name     TEXT NOT NULL,
        backend  TEXT NOT NULL,
        uuid     TEXT,
        ts       INTEGER NOT NULL,
        bounty   REAL,
        streak   INTEGER,
        kills    INTEGER,
        deaths   INTEGER,
        data     TEXT NOT NULL,
        PRIMARY KEY (name, backend)
      )`);
      sql.exec(`CREATE TABLE IF NOT EXISTS fishing_backends (
        name       TEXT NOT NULL,
        backend    TEXT NOT NULL,
        uuid       TEXT,
        ts         INTEGER NOT NULL,
        catches    INTEGER,
        uniq       INTEGER,
        creatures  INTEGER,
        data       TEXT NOT NULL,
        PRIMARY KEY (name, backend)
      )`);
      sql.exec(`CREATE TABLE IF NOT EXISTS fishing_top_backends (
        kind     TEXT NOT NULL,
        backend  TEXT NOT NULL,
        ts       INTEGER NOT NULL,
        data     TEXT NOT NULL,
        PRIMARY KEY (kind, backend)
      )`);
      const ids = sql.exec('SELECT id FROM backends LIMIT 2').toArray().map((r) => r.id);
      const old = ids.length > 1 ? '?' : ids[0] ?? '';
      const from = (t) => `COALESCE((SELECT g.backend FROM gear g WHERE g.name = ${t}.name AND g.ts = ${t}.ts), '${old}')`;
      sql.exec(`INSERT OR IGNORE INTO rpg_backends (name, backend, uuid, ts, level, class, data)
        SELECT name, ${from('rpg')}, uuid, ts, level, class, data FROM rpg`);
      sql.exec(`INSERT OR IGNORE INTO rpg_money_backends (name, backend, hour, data)
        SELECT name, ?, hour, data FROM rpg_money WHERE hour >= ?`, old, Math.floor(Date.now() / 1000) - 91 * 86400);
      sql.exec(`INSERT OR IGNORE INTO pvp_backends (name, backend, uuid, ts, bounty, streak, kills, deaths, data)
        SELECT name, ${from('pvp_stats')}, uuid, ts, bounty, streak, kills, deaths, data FROM pvp_stats`);
      sql.exec(`INSERT OR IGNORE INTO fishing_backends (name, backend, uuid, ts, catches, uniq, creatures, data)
        SELECT name, ${from('fishing_stats')}, uuid, ts, catches, uniq, creatures, data FROM fishing_stats`);
      sql.exec('INSERT OR IGNORE INTO fishing_top_backends (kind, backend, ts, data) SELECT kind, ?, ts, data FROM fishing_top', old);
      for (const t of ['rpg_history', 'pvp_history', 'fishing_history']) {
        if (hasColumn(sql, t, 'backend')) continue;
        sql.exec(`ALTER TABLE ${t} ADD COLUMN backend TEXT NOT NULL DEFAULT ''`);
        if (old) sql.exec(`UPDATE ${t} SET backend = ?`, old);
      }
    },
  },
  {
    // On a network, the blocks mined and placed on each server in every hour, beside the mobs killed there (src/stats/gamestats.js).
    // The hours from before this have none.
    v: 41,
    up(sql) {
      for (const c of ['mined', 'placed']) if (!hasColumn(sql, 'backend_mob_hours', c)) sql.exec(`ALTER TABLE backend_mob_hours ADD COLUMN ${c} INTEGER NOT NULL DEFAULT 0`);
    },
  },
  {
    // Practice stats from Bolt (the Bolt Practice Stats extension, public/extensions/boltpractice/server.js; mod 2.40.0, Paper with
    // PlaceholderAPI): each player's latest on each server of a network.
    v: 42,
    up(sql) {
      sql.exec(`CREATE TABLE IF NOT EXISTS bolt_backends (
        name     TEXT NOT NULL,
        backend  TEXT NOT NULL,
        uuid     TEXT,
        ts       INTEGER NOT NULL,
        data     TEXT NOT NULL,
        PRIMARY KEY (name, backend)
      )`);
    },
  },
  {
    // The pictures of skins Eaglercraft players uploaded, which only their own server has (src/stats/eaglerskins.js), by SHA-1.
    v: 43,
    up(sql) {
      sql.exec(`CREATE TABLE IF NOT EXISTS skin_images (
        sha   TEXT PRIMARY KEY,
        data  BLOB NOT NULL,
        ts    INTEGER NOT NULL
      )`);
    },
  },
  {
    // Groups and teams apart (src/stats/groups.js, src/stats/teamsync.js): a player's group is what LuckPerms (or MMOCore, or an
    // admin) says, and teams are an extension for servers with sides. Until now a server's groups were kept as its teams.
    v: 44,
    up(sql) {
      sql.exec(`CREATE TABLE IF NOT EXISTS group_defs (
        id            TEXT PRIMARY KEY,
        name          TEXT NOT NULL,
        short         TEXT NOT NULL,
        color         TEXT NOT NULL,
        color_dark    TEXT,
        sort          INTEGER NOT NULL DEFAULT 0,
        show_activity INTEGER NOT NULL DEFAULT 1,
        activity_with TEXT,
        game          INTEGER NOT NULL DEFAULT 0
      )`);
      sql.exec(`CREATE TABLE IF NOT EXISTS group_members (
        ign   TEXT PRIMARY KEY COLLATE NOCASE,
        grp   TEXT NOT NULL,
        hand  INTEGER NOT NULL DEFAULT 0
      )`);
      sql.exec(`CREATE TABLE IF NOT EXISTS group_history (
        ign    TEXT NOT NULL COLLATE NOCASE,
        until  INTEGER NOT NULL,
        grp    TEXT NOT NULL,
        PRIMARY KEY (ign, until)
      )`);
      groupsFromTeams(sql);
    },
  },
];

// Moves the teams that were really groups to the groups' own tables, and gives the Teams extension to the servers that have
// teams left. They were groups where they came from LuckPerms or were MMOCore classes, or where an admin called them
// groups, unless an admin said to call them teams. Earlier seasons go with the current one only if their teams were those
// groups too: a season of Red and Blue before the server took its teams from LuckPerms keeps them.
function groupsFromTeams(sql) {
  const get = (k) => sql.exec('SELECT value FROM settings WHERE key = ?', k).toArray()[0]?.value || '';
  const set = (k, v) => (v ? sql.exec('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, v) : sql.exec('DELETE FROM settings WHERE key = ?', k));
  const rows = (q, ...args) => sql.exec(q, ...args).toArray();
  const slug = (v) => String(v || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24); // (teamsync.js teamSlug, as it was)
  const source = get('TEAM_SOURCE'), word = get('TEAM_WORD') || (source === 'groups' || source === 'classes' ? 'groups' : 'teams');
  const extensions = new Set(get('EXTENSIONS').split(',').filter((id) => id && id !== '-'));
  const fromGame = source === 'groups' || source === 'classes';
  const groups = word === 'groups' && source !== 'guilds';
  if (groups) {
    // whose group or class the game said: lowercased name -> group
    const game = new Map((source === 'groups' ? rows('SELECT name, grp AS v FROM player_groups WHERE grp IS NOT NULL')
      : source === 'classes' ? rows('SELECT name, class AS v FROM rpg_backends WHERE class IS NOT NULL') : []).map((r) => [r.name.toLowerCase(), slug(r.v)]));
    const known = new Set(game.values());
    const current = Number(get('CURRENT_SEASON')) || 1;
    const seasons = rows("SELECT season FROM teams UNION SELECT season FROM roster WHERE team != ''").map((r) => r.season)
      .sort((a, b) => (b === current) - (a === current) || b - a);
    for (const season of seasons) {
      const teams = rows('SELECT * FROM teams WHERE season = ? ORDER BY sort, id', season);
      const people = rows("SELECT ign, team FROM roster WHERE season = ? AND team != ''", season);
      if (fromGame && season !== current && ![...teams.map((t) => t.id), ...people.map((p) => p.team)].some((id) => known.has(id))) continue;
      for (const t of teams) {
        sql.exec('INSERT OR IGNORE INTO group_defs (id, name, short, color, color_dark, sort, show_activity, activity_with, game) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          t.id, t.name, t.short, t.color, t.color_dark, t.sort, t.show_activity, t.activity_with, known.has(t.id) ? 1 : 0);
      }
      for (const p of people) {
        sql.exec("INSERT OR IGNORE INTO group_defs (id, name, short, color, sort) VALUES (?, ?, ?, '#7a7f87', 99)", p.team, p.team, p.team);
        sql.exec('INSERT OR IGNORE INTO group_members (ign, grp, hand) VALUES (?, ?, ?)', p.ign, p.team, game.has(p.ign.toLowerCase()) ? 0 : 1);
      }
      sql.exec("INSERT OR IGNORE INTO group_history (ign, until, grp) SELECT ign, until, team FROM team_history WHERE season = ? AND team != ''", season);
      sql.exec('DELETE FROM teams WHERE season = ?', season);
      sql.exec('DELETE FROM team_history WHERE season = ?', season);
      sql.exec("UPDATE roster SET team = '' WHERE season = ?", season);
      // (whoever was on the roster only for their group: no real name, no egg)
      sql.exec("DELETE FROM roster WHERE season = ? AND egg IS NULL AND (name = '' OR lower(name) = lower(ign))", season);
    }
    // what the teams were used for, the groups are
    const use = get('TEAM_USE');
    if (use) set('GROUP_USE', ['names', 'activity'].filter((k) => use.split(',').includes(k)).join(',') || '-');
    set('GROUP_SOURCE', source === 'classes' ? 'classes' : source === 'groups' ? '' : 'hand');
    if (source === 'groups') extensions.add('luckperms'); // (its groups are the LuckPerms extension's now)
    if (source) set('TEAM_SOURCE', '');
  }
  const left = rows("SELECT 1 FROM teams UNION ALL SELECT 1 FROM roster WHERE team != '' LIMIT 1").length > 0;
  if (left || get('TEAM_SOURCE')) extensions.add('teams');
  else {
    if (groups) set('TEAM_USE', '');
    // an admin who went back to the roster from the game's groups didn't want them on the pages
    else if (get('EXTENSIONS_AUTO').split(',').includes('luckperms')) set('GROUP_USE', '-');
  }
  if (extensions.size) set('EXTENSIONS', [...extensions].join(','));
  set('TEAM_WORD', '');
}

// An upload being looked at before it's imported (src/admin/imports/plan.js). Times are Plan's, in ms. backend: the
// mcstats backend it goes to ('' on a single server); proxy: 1 for a network's proxy, whose figures are the network's.
export function stageTables(sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS import_stage_info (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  sql.exec(`CREATE TABLE IF NOT EXISTS import_stage_users (
    uuid TEXT PRIMARY KEY, name TEXT NOT NULL, registered INTEGER NOT NULL
  )`);
  sql.exec(`CREATE TABLE IF NOT EXISTS import_stage_sessions (
    id INTEGER PRIMARY KEY, uuid TEXT NOT NULL, backend TEXT NOT NULL, proxy INTEGER NOT NULL,
    start_ms INTEGER NOT NULL, end_ms INTEGER NOT NULL, deaths INTEGER NOT NULL, mob_kills INTEGER NOT NULL,
    afk_ms INTEGER NOT NULL, host TEXT
  )`);
  sql.exec('CREATE INDEX IF NOT EXISTS import_stage_sessions_uuid ON import_stage_sessions (uuid, start_ms)');
  sql.exec(`CREATE TABLE IF NOT EXISTS import_stage_kills (
    id INTEGER PRIMARY KEY, killer_uuid TEXT NOT NULL, victim_uuid TEXT NOT NULL, backend TEXT NOT NULL,
    ts_ms INTEGER NOT NULL, weapon TEXT, cause TEXT
  )`);
  sql.exec('CREATE INDEX IF NOT EXISTS import_stage_kills_victim ON import_stage_kills (victim_uuid, ts_ms)');
  sql.exec(`CREATE TABLE IF NOT EXISTS import_stage_tps (
    id INTEGER PRIMARY KEY, backend TEXT NOT NULL, proxy INTEGER NOT NULL, ts_ms INTEGER NOT NULL, online INTEGER NOT NULL,
    tps REAL, mspt REAL, ram INTEGER, entities INTEGER, chunks INTEGER
  )`);
  sql.exec('CREATE INDEX IF NOT EXISTS import_stage_tps_ts ON import_stage_tps (proxy, ts_ms)');
  sql.exec(`CREATE TABLE IF NOT EXISTS import_stage_nicks (
    uuid TEXT NOT NULL, nickname TEXT NOT NULL, last_used INTEGER, PRIMARY KEY (uuid, nickname)
  )`);
}

// Puts InteractiveChat's markers in stored chat back to what was typed (unmark, src/core/util.js).
function unmarkChat(sql) {
  const rows = sql.exec("SELECT id, text, rich FROM chat WHERE instr(text, '<chat=') > 0 OR instr(rich, '<chat=') > 0").toArray();
  for (const r of rows) {
    let rich = r.rich;
    try {
      if (rich) rich = JSON.stringify(JSON.parse(rich).map((p) => ({ ...p, t: unmark(p.t) })).filter((p) => p.t));
    } catch { /* leave it */ }
    sql.exec('UPDATE chat SET text = ?, rich = ? WHERE id = ?', unmark(r.text), rich, r.id);
  }
}

// The table behind /mcstats connect (src/accounts/connect.js). Only adds what is missing.
function playerAccounts(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS player_accounts (
    uuid          TEXT PRIMARY KEY,
    name          TEXT NOT NULL,
    email         TEXT NOT NULL COLLATE NOCASE,
    requested_at  INTEGER NOT NULL,
    confirmed_at  INTEGER,
    tries         INTEGER NOT NULL DEFAULT 0,
    tries_day     INTEGER NOT NULL DEFAULT 0
  )`);
  sql.exec('CREATE INDEX IF NOT EXISTS player_accounts_email ON player_accounts (email)');
}

export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].v;

// Brings this object's database up to date. Returns the version it was at before.
export function migrate(storage) {
  const sql = storage.sql;
  sql.exec('CREATE TABLE IF NOT EXISTS _meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  const row = sql.exec("SELECT value FROM _meta WHERE key = 'schema_version'").toArray()[0];
  const from = row ? Number(row.value) : 0;
  for (const m of MIGRATIONS) {
    if (m.v <= from) continue;
    storage.transactionSync(() => {
      m.up(sql);
      sql.exec("INSERT INTO _meta (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", String(m.v));
    });
  }
  return from;
}

// Every table that holds the server's data (for copying it in and counting it), in an order where nothing
// refers to a table that comes later.
export const DATA_TABLES = [
  'snapshots', 'hourly', 'players', 'sessions', 'chat', 'roster', 'gear', 'roster_email', 'deaths',
  'advancement_tree', 'advancements', 'hidden_players', 'player_aliases', 'server_online', 'deleted_chat',
  'whispers', 'teams', 'team_history', 'site_visits', 'chat_rules', 'user_perms',
];
