# How mcstats works

The technical side of [mcstats.live](https://mcstats.live): how the site is built, deployed and kept apart per server,
and what each feature does underneath. For what mcstats is and how to use it, see the [README](../README.md).

[mcstats.live](https://mcstats.live/?utm_source=github-readme) (mcstats for short) gives your Minecraft server a free stats page: who played and for how long, the full chat log, deaths and advancements, a live view of the world, and a Discord bot, for admins and players alike.

Beyond its accessible, browser-based statistics dashboard, mcstats offers several advanced features. These include Liveview, which allows admins to inspect players' inventories directly through their browser; a chat log that gives users on the website the ability to view and interact with the in-game chat; and a fully integrated Discord bot that makes server stats accessible to the entire community.

Many servers use one site at the same time; each has its own page (`/<server>`), its own password, its own data and its own
members. None can see or change another's (see [How servers are kept apart](#how-servers-are-kept-apart)).
It runs on Cloudflare (Workers, Durable Objects, D1), so nothing needs to stay on at home.

- **Collector**: each server's Durable Object sets its own alarm to ask [mcstatus.io](https://mcstatus.io) about its Minecraft server every minute, and records the player count plus each named player's session in its own SQLite. The server mod's own list of who's online is added to it, and a server with no address set (it's optional) is checked from the mod's list alone, from its first upload on.
- **Dashboard**: static files in `public/`, served by the same Worker. It shows players online over time, a GitHub-style daily heatmap, a leaderboard, busiest hours, and a page for each player.
- **Chat log, combat, gear and advancements** (optional): a server mod in `mod/`, as a Fabric mod, a Paper plugin and a
  Forge mod built from the same source, for every Minecraft version from 1.20.1, posts public chat, every death
  (who died, who or what did it, and how), what each player wears and carries, and their advancements, to the Worker,
  which stores them in that server's own database. It also shows chat typed on the dashboard in game (web chat).
  See [mod/README.md](../mod/README.md) for setup, and [mod/CHANGELOG.md](../mod/CHANGELOG.md) for what each of its
  versions added.
- **Liveview** (for admins, and visitors if they switch that on; optional): a tab that shows the world as it is right now, in 3D, straight from
  the server mod: fly a camera through the terrain, follow a player, open inventories and chests, read what's
  happening. Who may is set on Admin → Roles (see [Liveview](#liveview)).
- **Discord bot** (optional): one bot for the whole site. An owner adds it to their Discord server from
  Admin → Discord in two clicks. It answers `/online`, `/player`, `/top`, `/seen`, `/deaths` and `/server` from that
  server's stats, and posts a live status message, joins, deaths, advancements, a daily summary and (if the owner
  shares it) the game's chat. Players can talk into the game with `/say`. A Discord server sees only the
  mcstats server it's linked to, and only what that server's owner shares. See [DISCORD.md](../DISCORD.md).
- **Seasons**: a server's main page shows its current season; `/<server>/s1` is its season 1 archive. Seasons split
  the recorded data by time, so nothing is copied or deleted (see [Seasons](#seasons)).
- **Privacy**: looking at a server needs its join password (or the owner can make it public); chatting from the
  website and the admin pages need an mcstats account (email and password) that's a member of that server. The mod's uploads need that server's key.
  Every page also loads the Google tag for Google Analytics (`GTM-P48FXVKN`, GA4 `G-1J0SWWSYH3`), so Google sets its
  own cookies and doesn't honour Do Not Track; mcstats's own counting stays cookie-free (see
  [Site analytics](#site-analytics) and [Analytics events](#analytics-events)).
- **Terms and privacy**: the [Terms of Service](../public/terms.html) (`/terms`) and [Privacy Policy](../public/privacy.html)
  (`/privacy`) are linked from the homepage's footer and from the Discord app. The Privacy Policy lists what's collected,
  who it goes to and how long it's kept, so a change to any of those should change it too (and its date).
- **Security page**: [`/security`](../public/security.html), linked beside those two, tells server owners in plain words what the
  website can do to their server and the config lines that decide it, how updates are signed, what each role starts with, and how
  accounts and data are kept. A change to any of those should change it too; test/site/legal.test.js checks its roles against
  `PRESETS` and its lines against the mod's config file.

The look of the dashboard (colors, type, the 2px pixel shapes, spacing, components) is written down in [DESIGN.md](../DESIGN.md).

## Where the code is

| Folder | What's in it |
| --- | --- |
| `src/` | The Worker. `index.js` is its entry; the rest is in a folder per part of the site: `core/` (a server's object, its database and API), `accounts/` (accounts, cookies, roles), `site/` (the site's own API, site analytics), `stats/` (what's recorded and read back, feature by feature), `live/` (the objects holding WebSockets: web chat, the live list, Liveview), `admin/` (the Admin page), `pages/` (what's put on a page before it's drawn: layout, look, language, extensions), `mod/` (what the Worker knows about the mod's versions), `usage/` (the weekly limits), `moderation/` (flagged players and their recordings) and `discord/` (the bot). |
| `public/` | What's served as it is. Pages at its top (a file's name is its address), with `style.css`. Scripts under `js/`: `dashboard/` (a server's pages), `home/` (the landing page), `site/` (join, new, account, servers, and the operators' pages), `shared/` (used by more than one) and `analytics/`. Then `icons/`, `i18n/` (the dictionaries), `extensions/<id>/`, `downloads/` (the mod's jars), `partners/` and `trims/`. |
| `mod/` | The Fabric mod, Paper plugin and Forge mod ([mod/README.md](../mod/README.md)). |
| `test/` | The tests, in folders named like `src/`'s, plus `extensions/`. |
| `scripts/` | At its top, what the tests, the build and a mod release run. `dev/` makes test servers and previews, `discord/` sets the Discord app up, `legacy/` is the old single-server database's tools. |
| `directory-migrations/`, `migrations/` | The directory database's migrations; the old single-server database's (frozen). |
| `brand/` | Images for outside services (the Discord app, Modrinth, Google's sign-in screen). Not served. |
| `docs/` | This file, and [BENCHMARKS.md](BENCHMARKS.md): what the mod costs a server, with the raw numbers in `benchmarks/`. |

## Deploy

```bash
npm install
npx wrangler login
npx wrangler d1 create mcstats-directory     # paste its database_id into wrangler.jsonc (DIRECTORY)
npm run dir:migrate:remote
openssl rand -base64 48 | npx wrangler secret put SESSION_SECRET
npx wrangler secret put RESEND_API_KEY        # sends account codes; EMAIL_FROM's domain must be verified in Resend
npx wrangler secret put SUPER_ADMIN_EMAIL     # you: runs the site's own pages (/internals); on a server you're only what its list says
npm run build:mod                             # the Fabric, Paper and Forge jars that /new offers (needs Java 25; Java 21 is fetched for the 1.21.x Paper jars)
npm run deploy
```

The Discord bot is optional: without its settings it's off and Admin → Discord says so. To switch it on, make a
Discord app and follow "Operator setup" in [DISCORD.md](../DISCORD.md). In short: `DISCORD_APP_ID` and
`DISCORD_PUBLIC_KEY` in `wrangler.jsonc`, the secrets `DISCORD_BOT_TOKEN` and `DISCORD_CLIENT_SECRET`, the
Interactions Endpoint URL `https://<site>/api/discord/interactions`, the OAuth2 redirect
`https://<site>/api/discord/oauth`, and `npm run discord:commands` once.

Signing in with Google is optional too: without its settings the Google button isn't shown. To switch it on, see
[Sign in with Google](#sign-in-with-google-srcaccountsgooglejs): in short, an OAuth client in Google Cloud Console with the redirect
`https://<site>/api/account/google/callback`, its Client ID as `GOOGLE_CLIENT_ID` in `wrangler.jsonc` and its secret
as the `GOOGLE_CLIENT_SECRET` secret.

Then open the site, choose **Link a server**, and follow the steps: create your mcstats account (or sign in), name the server, pick
its address (`/<address>`, checked as you type; names the site uses or may come to use, like `/settings`, can't be taken) and whether its stats are **private** (players need its join
password) or **public** (anyone with the address can look; no password needed), install the mod (two steps once the
server's software is picked: download it, put it in the folder and restart; a third is only for networks: do the same on every server; /mod has the longer version), then paste
the mod's file the next step shows, key and all (a server that has never had a key gets one as that step opens); the
same step turns green when the mod's first upload arrives (it uploads within about 20 seconds of reading the key, with
nobody on the server). The last of the five steps says how players get in, with the optional settings below it and
inviting admins, web chat and Liveview folded away under them. The first time an owner gets there, a small dialog says the
page is ready, with two ways on: **Import data** (Admin → Import data, for history from Plan) and **Check out admin
settings** (Admin → Server); closing it leaves them on the last step. For a network of several Minecraft servers,
the install and connect steps each have a part headed “Only if you run a network”: the mod and the same file go on every server, each with its own
`backend=` name. Names, colours and separate keys are on Admin → Network (see Networks). Players of a private server get in with its **join
link** (the last step offers to make one: a single address that lets in whoever opens it), or at `/join` with the
server's name and password; a public server's stats are simply at its address. A public server can be made private
later once it has a password.

Updating an existing deployment: mcstats.live is connected to Cloudflare Workers Builds, so every push to `main` is
built and deployed by itself, usually within two minutes (the commit's "Workers Builds: mcstats" check on GitHub says
how it went). A new file in `directory-migrations/` is applied first, with `npm run dir:migrate:remote`, so new code
never meets an old database: without it every request that looks a server up fails with HTTP 500 (`no such column`).
Each server's own database needs nothing: its migrations run when its object next starts. By hand, `npm run deploy`
does both (it runs `wrangler d1 migrations apply mcstats-directory --remote`, then `wrangler deploy`); a copy of the
site without Workers Builds is updated that way.

Nothing else is set per deployment: each server's address, time zone, seasons and chat resets are its own settings
(the **Optional setup** step on `/new`, or `POST /api/site/servers/<server>/settings` with `MC_SERVER`, `TZ_NAME`,
`CURRENT_SEASON`, `SEASONn_START`, `SEASONn_OPENS`, `CHAT_RESETS`, `PUBLIC`). Its name, address, join password and
look are changed from its own dashboard (Admin → Server, below).

`npm test` runs the tests (Vitest inside the Workers runtime), including the ones that check servers stay apart.

### Moving from the single-server version

This has been done for mcstats.live, and is kept for the record. The single-server version kept everything in the
`mcstats` D1 database and was behind Cloudflare Access. It was moved into the first server (`LEGACY_SLUG`, `eggsmp`)
without stopping the mod like this:

1. Do the [Deploy](#deploy) steps above, and also `openssl rand -base64 48 | npx wrangler secret put OPS_TOKEN`.
   Keep the `CHAT_INGEST_TOKEN`, `MC_SERVER` and `ADMIN_EMAIL` secrets: the old shared token keeps working for the
   first server, the address and the admins are copied into it.
2. Remove the Cloudflare Access application from the Worker's address (Zero Trust → Access → Applications), or it
   keeps asking everyone, players and the mod included, for an Access login first.
3. Copy the data and check it:
   `OPS_TOKEN=… JOIN_PASSWORD=… npm run copy-tenant -- --url https://<worker address> --owner you@example.org`.
   Uploads from the mod wait (it keeps them) until the copy is checked; the script prints each table's row count
   on both sides and only finishes if they all match.
4. Give players `/join`, the name `eggsmp` and the join password. Old links to `/s1/` go to `/eggsmp/s1`.
5. When you're ready, link the first server with the command on `/new` (signed in to the owner's account), which gives it a
   key of its own; then the old `CHAT_INGEST_TOKEN` secret can be deleted.

## How servers are kept apart

- **One object per server.** Every server's data (stats, chat, deaths, gear, roster, members, settings, its mod key)
  lives only in its own Durable Object's SQLite (`src/core/tenant.js`), named by a random id. Its migrations
  (`src/core/schema.js`) run inside it when it starts; a stored version number says which have run. Its web chat,
  live updates and Liveview objects are named by the same id, so they can't reach another server's either.
- **What a server's mod sends isn't trusted.** Anyone can make a server and connect a mod of their own. A Liveview asset's
  type comes from its name, `.png` or `.json` (`assetHeaders` in `src/core/util.js`), never from what the mod calls it, or
  it could be a web page on the site's own address. The emails `/mcstats connect` sends are counted by address (5 a day)
  and by server (200 a day), not only by player, since the mod says who the player is (`src/accounts/connect.js`).
- **The directory** (`DIRECTORY`, a D1 database: `directory-migrations/`) says which servers exist (slug, name,
  hashed join password, hashed mod key, hashed setup code, owner, created date, when it was linked) and holds the mcstats accounts (email, hashed password,
  hashed session tokens, Google sign-in links and account pictures: see [Sign-in](#sign-in)). No stats. A D1 database rather than one directory object,
  because every page load looks a server up and one object would make every request in the world wait in one line.
- **Which server** a request is for is decided once, in the Worker (`src/index.js`): from the address (`/<server>`)
  for pages, and only from the key (`mcs_<server id>_…`) for the mod, which gets that key for a setup code
  ([Linking a server](#linking-a-server)). A server named in a body or query string is ignored.
- **Addresses**: servers sit at the top of the site (`/<server>`), beside its own pages (`/join`, `/new`, …:
  `SITE_PATHS` in `src/core/directory.js`, which always win). They used to be at `/s/<server>/`: those addresses redirect
  for good (301, or 308 for a request with a body), keeping the rest of the address, and a viewer cookie made at the
  old address is moved to the new one on the way. `www.mcstats.live` and the site's old `mcstats.<account>.workers.dev` address redirect to
  `SITE_ORIGIN` the same way, except `/api/ingest/*` and `/downloads/*`: mods set up before the domain still upload
  there, and the mod doesn't follow redirects.
- **The site's own files**: pages are at the top (`/join` is `public/join.html`), with `style.css`, `favicon.ico`,
  `robots.txt` and `og.png`; scripts are under `/js/` by the part of the site they're for (`public/js/dashboard/`,
  `home/`, `site/`, `shared/`, `analytics/`) and the other icons under `/icons/`. Until 2026-12-20 the scripts and icons
  sat at the top too (`/app.js`, `/favicon.svg`): those addresses redirect for good (`OLD_FILES` in `src/index.js`),
  so a page left open or cached from before still finds them. `/downloads/*` never moved: the mod fetches its updates
  there and doesn't follow redirects.
- **The viewer cookie** (from joining with a server's password) is signed with a key derived from `SESSION_SECRET` and
  the server's id, and sent only to that server's pages (`Path=/<server>`, HttpOnly, Secure, SameSite=Lax). Joining A
  gives nothing on B. An mcstats **account** is signed in site-wide, but it's nobody on a server until it's a member
  there: being a member of A makes you nobody on B.
- **Roles** are per server: `owner`, `admin`, `mod`, `member` (src/accounts/roles.js), each a starting set of the six permissions
  (see the dashboard, chat, admin, Liveview, Liveview's commands, Moderation).
  Owners and admins can do the same things (the Roles tab, the address, password and visibility, Discord linking),
  except that only an owner makes owners, and no one changes or removes an owner.
  Every admin check asks "is this email an admin *of this server*".
- **Caches** are per server: the `cache` table is in each server's own database, and Liveview's assets are cached
  under the server's id. Only the game's own textures and Mojang skins are shared, keyed by version and name.
- **Joining** gives the same answer for a wrong password and a server that doesn't exist, takes the same time
  (PBKDF2 runs either way), and is rate limited the same way: per server and address, per server, and per address.
  Passwords are PBKDF2-SHA256 with a per-server salt and 100,000 iterations (the most the Workers runtime allows).

## Seasons

Each server has its own seasons. A season is only a stretch of time: season 1 runs from the first thing recorded,
and season `n` from its start to the start of season `n+1`. Nothing is copied or deleted by changing them; a moment
just counts towards whichever season it falls in. A new server is in season 1 and stays there until its admins say
otherwise.

Admins manage them on **Admin → Server → Seasons** (`src/admin/seasonadmin.js`, `/api/admin/seasons`):

- **Start a new season**: now, or at a set time. The main page becomes the new season at once; if it starts later, the
  page says when and the season before keeps recording until then. It asks for the season's name to be typed
  ("Season 3") before it does anything, and can bring over the teams, players and sign-in emails, which are per season.
  A season that hasn't started yet can't be followed by another.
- **Move a start** (and so the end of the season before): any time after the previous season's start and before the
  next one's. Moving it across time that's already recorded asks first, since that time changes season.
- **Officially opens** (optional): see below.
- **Remove the newest season**: its time counts as the season before again, which goes back to being the main page.
  Typed confirmation too; its teams and players stay in the database in case it's made again.

Underneath these are the server's settings `CURRENT_SEASON`, `SEASONn_START` and `SEASONn_OPENS`.

**Switching seasons** on the page is the **Season** menu at the far right of the footer, apart from the footer's
links; it's only there once a server has more than one season. Earlier seasons live at `/<server>/s1`, `/s2`, ….

**Recording before the official start**: to test before a season opens, set the season's start to when recording
should begin and "officially opens" (`SEASON2_OPENS`) to the official start. Everything from `SEASON2_START` on is season 2 and counts; charts hatch
the time before `SEASON2_OPENS` ("Season starts Sun 7:30 PM", then "Before the season") with what was recorded drawn
over it, and a line at the top says the season hasn't started. To drop the test data once the season is on, move
`SEASON2_START` to the official time (it then counts as the end of season 1) and remove `SEASON2_OPENS`.

From then on `/s1/` is frozen at the end of season 1: its charts show its final days, the tiles show its length, peak and
total, the leaderboard opens on All, and it stops refreshing.

**Chat resets**: `CHAT_RESETS` (a server setting) is a list of times, separated by commas, like
`"2026-11-15T18:00:00-08:00"`. At each one the chat log starts over: messages from before the latest reset that has
passed are no longer shown, searched or counted (the unread badge and each player's message count included). Nothing is
deleted: they stay in the database, and removing the time brings them back. A time in the future takes
effect by itself when it arrives. Deaths on the Combat page are not affected.

**Teams**: each season's teams, players' real names, their eggs and their login emails live in the server's own
database (the `roster` and `roster_email` tables), so they stay out of this public repository. Admins change them on
Admin → Players and Admin → Teams. Before servers had their own databases they were kept in a `roster-s2.json` file
and loaded with `npm run roster:remote` (`scripts/legacy/roster-sql.mjs`, format in `scripts/legacy/roster.example.json`);
that writes to the old single-server database, which nothing reads any more.
A player's emails are who may send chat from the dashboard as them, whether or not the player is on a team yet. They stay off the public pages; admins set them on Admin → Players.
Who sends chat as **Admin** (a yellow Admin tag instead of a name; in game: `[Web] [Admin] message`) is picked on
Admin → Roles, under **Chats as**.

**Sample data**: `/?dummydata` fills the main page with made-up activity for the season's real players (from the roster), to
see the page full before there's real data. It's generated in the browser (`public/js/dashboard/dummy.js`) and never stored; the chat
log is left empty.

## Admin page

`#/admin` (the **Admin** tab, for admins only) is one page with a menu down the left: **Players**, **Groups**, **Teams** (with the Teams extension),
**Layout & UI**, **Server**, **Extensions**, **Liveview**, **Discord**, **Network**, **Roles** (owners and admins only),
**Moderation** (all a mod sees), **Chat and deaths**, **Mod and commands**, **Connection and data**, **Analytics**,
**Performance**, **Usage**, **Import data** and **Export data**. On a
phone the menu is a strip that scrolls sideways. One Save bar at the bottom covers every section. It only
appears when something is unsaved, lists each change, and puts a count on the section it belongs to. Reset
puts that draft back. Nothing on the site changes until Save, and Save applies all of it or none of it.
Unsaved changes stay while you look at other pages, and the browser warns before the tab is closed with some.

### Server (the server's own details)

Admin → **Server** (`src/admin/serveradmin.js`, `GET`/`POST /api/admin/server`) changes the server itself. Like the rest of
Admin it is a draft on the Save bar; nothing changes until Save.

| What | Who | Notes |
| --- | --- | --- |
| **Name** | admins | Shown at the top of its pages and in emails. |
| **Icon** | admins | A square picture, dropped on the box or picked with the button, cropped to a 128px PNG. The game's own 64×64 `server-icon.png` stays sharp. It sits beside the name in the About header on Activity, and it becomes the browser tab's icon. |
| **Description** | admins | Up to 280 characters under the name in that header. A line break starts a new line. The header stays hidden until there is an icon or a description, and Admin → Layout & UI can switch it off altogether. |
| **Short description** | admins | Up to 100 characters, on one line (`ABOUT_SHORT`): what phones (600px and under) show in that header instead, beside the icon. Empty, it's the description's first sentence, cut at a word with … when that's over 100 (`shortAbout` in app.js); the field's placeholder shows it. |
| **Config file builder** | admins | Not a setting: the mod's config file (`MOD.config_template`, sent with `GET /api/admin/server`) as a form, written out to copy or download. Nothing is saved or sent; the key stays blank unless typed in. |
| **AFK time** | admins | On unless switched off. Off, nothing is recorded as AFK and the pages show none of it; what was recorded before comes back when it's switched on again. The note says after how long the server's mod calls a player AFK (its `afk_after_minutes`). Under it, **Move AFK players to the end of Online now** (`AFK_LAST`, on unless switched off), on Activity and along the bottom of the Chat log. See [AFK time](#afk-time). |
| **Little playtime** | admins | Off unless switched on (`MIN_PLAYTIME`, in minutes; 5 when first ticked, up to 600). On, anyone whose time on the server in all, across every season and under their main account, is less than that is left out of the leaderboard, the player search (which reads the leaderboard) and the "Players seen" count. Nothing is deleted and nothing else changes: their time still counts in the charts and totals, they show in Who's online while they're on, and their page still opens. Unlike hidden players it's worked out when read (`shortPlayers` in `src/stats/hidden.js`, cached 5 minutes), so a player shows up once they've played long enough. |
| **Search engines** | owners and admins | On for a server made public on /new, off otherwise. Only a public server can turn it on, after a warning: its pages then say `index, follow` with a canonical address, a description, structured data (`serverHead`) and its name and description for crawlers that don't run scripts (`serverText`), its Activity page is titled "<name>: Minecraft Server Stats, Players & Playtime" (`seo_title`, kept by app.js), and it's listed in `/sitemap.xml` (src/site/seo.js). Making the server private turns it off, and it stays off if it's made public again. Every other server page says `noindex`. |
| **Address** (`/<address>`) | owners and admins | Moves the server: the old address stops existing (its join link too) and everyone joins again at the new one (cookies are per address). It can't be a name the site uses or may come to use (`RESERVED` in `src/core/directory.js`). Whoever moves it is let in at the new address straight away. The first server can't be moved while the old shared `CHAT_INGEST_TOKEN` is still set, because that token finds it by its address. At most 5 moves a day. |
| **Private or public** | owners and admins | New servers start public (the owner can pick private on /new). A public server can only be made private once it has a join password. |
| **Join password** | owners and admins | 8 characters or more. A new one makes everyone who joined with the old one join again. |
| **Join link** | admins | One address (`/<server>/join/<token>`) that lets in whoever opens it, with no name or password to type: made, copied, replaced and turned off here, at once (not with the Save bar). A new link stops the old one working; people it already let in stay in until the join password changes. Not offered while the server is public. |
| **Language** | admins | What visitors see the server's pages in, unless they pick their own with the language menu at the bottom of the page: English (the default), one of 16 other languages, or **Each viewer's own language** (their browser's, else English). See Languages, below. |
| **Before the data** (Seasons card) | admins | On by default: a leaderboard range reaching back before mcstats started recording says "Data starts Nov 20" (red) instead of naming the season, for a server that was running before it was linked. Off names the season, as for a server whose stats began with it; /new's "This is a new server" switches it off from the start (`DATA_NOTE`). |
| **Accent color**, **Tab style**, **Header**, **Header backdrop** | admins | Moved to Admin → **Layout & UI**, below. The backdrop (`BANNER_BG`) is what's behind the About header: Plain (the card as it was), Icon art (the icon blown up behind it with square pixels, like the home page's partner banners), Accent or Night; the three backdrops make the header taller with light words, and Icon art shows as Plain until there's an icon. |
| **Extensions** | owners and admins | Have their own section, Admin → **Extensions**; see Extensions below. |

#### Languages

Every visitor can pick their own language with the language menu: at the bottom of a server's pages, beside the time
zone menu, and at the right of the landing page's top bar. The pick is kept in the site-wide cookie `mcs-lang` (one of
the codes in `LANGS`, `en` included; `mcstatsUI.setLang` in `public/js/shared/ui.js` writes it) and wins everywhere: over a
server's own setting on its pages, and over English on the landing page. Picking the server's default in a footer (or
English on the landing page) forgets it. The footer's menu is told what was picked and what the server would show
instead (`MCS.lang_menu`).

The `LANG` setting (`src/pages/lang.js`) is what a server's pages are in for a visitor who hasn't picked: `''` English, `auto` each viewer's own, or one of the codes in `LANGS`: Arabic,
Chinese (Simplified), French, German, Hindi, Indonesian, Italian, Japanese, Korean, Polish, Portuguese (Brazil),
Russian, Spanish, Turkish, Ukrainian and Vietnamese. When the page is served, the Worker picks the language (for
`auto`, the first one in the browser's `Accept-Language` the site has; Traditional Chinese isn't matched to
Simplified), sets `<html lang>` (and `dir="rtl"` for Arabic) and puts that one dictionary, `public/i18n/<code>.js`,
on the page before app.js. The dictionaries are keyed by the English they replace; app.js says its words through
`L()` and counts through `Ln()` (each language's plural forms, by `Intl.PluralRules`), translates the words in
stats.html once at the start, and shows dates and numbers the language's way. `npm test` runs
`scripts/i18n-check.mjs`, which fails when a dictionary is missing something the page asks for, has something it no
longer asks for, or gets a `{placeholder}` wrong.

What's translated: the top bar, the Activity, player, chat log and combat pages, the admin pages, and the landing
page. Liveview, extensions, the sign-in box, the Discord bot and the site's other pages (/join, /new, /account…) stay
in English, and chat and death messages stay as the game wrote them.

The admin pages' words are a dictionary of their own, `public/i18n/admin/<code>.js` (`window.MCS_ADMIN_I18N`), so
members and viewers don't download them: the Worker puts it on the page only when the visitor is an owner or admin of
that server (the Tenant's `gate()` says so as `admin`) and the language isn't English. app.js says the admin pages'
words through `LA()` and `LAn()`, which look in the admin dictionary first and then the dashboard's, so a word both
use (Save, Cancel, Off…) is translated once. Admin search finds settings by their translated words.
`scripts/i18n-check.mjs` checks the admin dictionaries the same way.

The landing page (`/`) is served by the Worker (`homePage` in `src/index.js`) so it can be in the visitor's language:
for one other than English it gets that language's dashboard dictionary (the example dashboard says the same words as
the real one) and its own, `public/i18n/home/<code>.js` (`window.MCS_HOME_I18N`), ahead of its scripts. `public/js/home/home.js`
puts index.html's words in place at the start (all but what's marked `data-l10n-skip`: the Liveview example, names,
addresses) and says the rest through its own `L()` and `Ln()`; the top bar's account words come through `TL()` in
`public/js/site/site.js`. Because the same address is in every language, it's sent with no ETag, `Cache-Control: private,
no-cache` and `Vary: Cookie`. `scripts/i18n-check.mjs` checks the landing page's words too, and that the menu in
index.html lists `LANGS`.

**The home page's example is a real server**: a public one, with its owner's agreement, named by `HOME_SERVER` in wrangler.jsonc
(and `HOME_PLAYER`, the player whose page it shows). The Worker puts a small summary of it on the page (`window.MCS_HOME`;
`src/site/home.js`), worked out inside that server's own object from what its pages show someone who isn't signed in
(`src/stats/homesummary.js`), with the teams or groups its pages color names by, kept for a couple of minutes, with who's on and the newest chat asked for again every few seconds. A
copy a little older than that (up to ten minutes, or a minute for who's on) is answered with at once while the new one is
worked out after the answer (`ctx.waitUntil`); older, it's worked out while the request waits. Each request does its own
work: a promise is never kept between requests, since the Workers runtime won't let one request await another's. If the
server can't be read the last good copy stands in for up to a week; if it stops being public it stops being shown. Talking in
its chat goes through the same checks as on its own page, and only as the account's own linked player (never `[Admin]`, no
`/` commands). Its Liveview is under [Liveview for visitors](#liveview-for-visitors).

The look (on Layout & UI) is tried on the page as you pick, and put back if you leave without saving. Once saved, the Worker writes it
on the page's `<html>` before anything is drawn (`data-accent`, `data-tabs`; `src/pages/look.js`), so there's no flash of
another color. DESIGN.md has the tokens.

### Extensions

Features only some servers have are kept out of the dashboard every server gets. They're called **extensions**,
in the code too (`src/pages/extensions.js`, `public/extensions/`, the `EXTENSIONS` and `EXTENSION_OPTS` settings,
`extensions`/`extension_options` in the API, `window.MCS_EXTENSIONS`). They used to be called add-ons, and everything
from then still works: a server's old `ADDONS`, `ADDON_OPTS` and `ADDONS_AUTO` settings become the new ones when its
Tenant starts (schema v11), a saved layout's `addon` and `addonwide` sections are read as `extension` and
`extensionwide`, `/addons/<id>/addon.js` (and the rest of `/addons/`) redirects to `/extensions/<id>/extension.js`,
the admin API still takes `addons` and `addon_options`, an old script pushing onto `window.MCS_ADDONS` is still found,
and `#/admin/addons` opens Admin → Extensions.

- `public/extensions/<id>/` holds the extension: `extension.js` (registers itself on `window.MCS_EXTENSIONS`), its stylesheet and its
  data, and, if it has a part in the Worker, `server.js` (its own API routes, answered only where it's on, and what
  it keeps from each gear upload), which is bundled into the Worker and kept out of the site's files by
  `public/.assetsignore`.
- `src/pages/extensions.js` lists the extensions the site has.
- A server's `EXTENSIONS` setting names the ones it has. The Worker puts only those on its page (`src/index.js`), ahead
  of `app.js`, which asks them at a handful of named places (search `app.js` for "extensions" for the list of hooks:
  a tag beside a player's team, a line under their name, a line under their 3D model, what the model holds in its
  off hand, which weapon it holds, a card beside Combat, a full-width section after it, a page of its own with a tab,
  a column on the roster, and options for the sample data). With no extensions those places are simply empty. Its options are on the
  page too (`MCS.extension_options`).
- **Admin → Extensions** (`#/admin/extensions`): the extensions by name, with a search of their names and descriptions above them,
  switched on and off with the Save bar like the rest of the server's settings; then a card for each extension the server has, headed by its name, with its settings sorted under
  small headings. A setting is on/off, a line of text (with a placeholder for what it is when left empty, and for
  some a list of ids) or a choice of a few (`options` in `src/pages/extensions.js`; checked in `cleanOption`), kept in the
  server's `EXTENSION_OPTS` and given to the page as `MCS.extension_options`. Saving extensions or their settings reloads the
  page, since they change what it draws.
- **Who switches them**: a server's owners and admins. The settings of the extensions a server has are its admins' too.

**Nueva Eggs** (`public/extensions/eggsmp/`, for servers with Egg SMP's egg datapack): each player's egg on their page, in their model's
hand with its particles, and an Egg column on the roster. The first server (the one copied in from the single-server
version) has it switched on; servers made on `/new` don't. The roster's `egg` column and the gear report's `egg`
field are still stored for every server (they're simply empty elsewhere), so switching the extension off and on loses nothing.

**Advancements tab** (`public/extensions/advancements/`): a page for all-advancements runs (see the extension's file).

**LuckPerms groups** (`luckperms`, no folder of its own; `src/stats/groups.js`): puts players in [groups](#groups) by their LuckPerms primary group.
Switched on by itself (`auto` in `src/pages/extensions.js`, `autoExtension` in `src/core/tenant.js`) the first time the mod (2.9.0, any
edition) reports players' groups, and never again once an admin switches it off (`EXTENSIONS_AUTO` remembers). Off, only the groups admins set by hand show.

**Teams** (`teams`, no folder of its own): for servers with sides that play against each other. Off unless an admin switches it on; everything
about [teams](#teams), on the pages and on Admin, is only there with it. Switching it off hides the teams and keeps them for later.

**WysternCraft Combat** (`public/extensions/wysterncombat/`: `extension.js` and `extension.css` for the page, `server.js`
for the Worker): for servers with the WysternKills plugin. The Paper plugin (2.10.0, with PlaceholderAPI) sends each
online player's bounty (as a number and as the plugin writes it), board rank, kill streak and PvP kills, deaths and K/D
with their gear (`rpg.pvp`; [mod/README.md](../mod/README.md)). It's kept for every server (`pvp_backends`, the latest per
player, and `pvp_history`, a row whenever one of the numbers changed; schema v12 and v40), and the extension switches itself on
with the first upload that has it (`auto`, through the extension's `wants` hook in `src/stats/gear.js`). With it on:

- **The Combat page** gets five sections between Teams and the chart (each one Admin → Layout & UI can move, size or
  hide): **Bounties now** (tiles: the total on everyone's heads, the hottest streak, the most kills, PvP kills in all),
  the **Bounty board** (the most wanted large at the top, then everyone with a bounty, largest first), **Kill streaks**
  (one list: who's on one now, longest first, then the best seen in the history, each row saying its best),
  **Bounty activity** (raised, claimed, taken off, streak milestones and ended streaks, worked out by comparing each
  history row with the one before it) and **Bounty hunters** (who claimed the most); those last two only once they
  have something in them. In the **Kills and deaths over time** chart, kills that claimed a bounty are a gold part of
  each bar (app.js's `combatSeries` hook; the summary's `claims` are those deaths' ids). A bounty that went down while its owner's PvP deaths went up was claimed; who claimed it is the killer the
  death log has for them between the two uploads (the mod sends at most once a minute).
- Without teams in the chart, every kill by a player is its own part of the chart's bars, in the accent, on every
  server; and in the death log a kill's sword and the line beside it are red, whatever the killer's team.
- **The Combat leaderboard** gets a switch: *This range* (the death log, as before) or *WysternKills* (the plugin's
  all-time kills, deaths, K/D, streak and bounty, each sortable). Admins pick which it opens on; a visitor's pick is
  remembered. This is app.js's `combatBoard` hook; `combatLoad` and `combatSection` are the Combat page's others.
- **A player's page** gets a **Bounty** card after Combat: their bounty, place on the board, bounty over the last 90
  days, streak (and best), the plugin's K/D, the bounties they've claimed and their latest bounty news.
- Numbers ignore the range picked at the top (WysternKills counts all time), and an offline player's are as of their
  last time on (cards and tooltips say "as of …"). Past seasons don't show them.
- Admin → Extensions: what the leaderboard opens on, a currency symbol (blank: the one in the plugin's
  `bounty_formatted`), short or full amounts, and **No bounty activity** (no feed, no hunters).
- `GET /api/pvp/summary` (everyone, the currency, the feed, the hunters) and `GET /api/pvp/player?name=` (one player,
  their history, place and claims), only where it's on; hidden players are left out.

**Bolt Practice Stats** (`public/extensions/boltpractice/`): for practice servers with Refine Development's Bolt. The Combat leaderboard gets
**Bolt** beside the death log's count: Elo, wins, ranked wins, win streak, kills and K/D, all time. Bolt's duels aren't ordinary deaths, so they never
reach the chat or the death log. It opens on Bolt when the practice server is picked, and on the death log with All servers. The Paper plugin
(mod 2.40.0) reads Bolt's own placeholders through PlaceholderAPI and sends them as `rpg.bolt` with the gear report; they're kept in
`bolt_backends`, by server, and never added up across servers. Player pages get a **Practice** card with all of them, and where their Elo and wins
rank. Switches itself on for the server that sends them. `GET /api/bolt/summary`, `GET /api/bolt/player?name=`.

**Vault Money** (`public/extensions/vaultmoney/`): for servers with a Vault economy. Activity gets a **Most money** board and player pages a
**Money** card, on a network one server's at a time (money is never added up across servers), with a button for each of the owner's own
currencies (`money_1` … `money_6`). It reads what MMOCore RPG's part keeps (`rpg_backends`) and stores nothing itself, so it has everyone's balance
as soon as it's on; only an admin switches it on. Settings: the currency's symbol and name, and short or full amounts. Needs the Paper plugin,
PlaceholderAPI and its Vault expansion. `GET /api/money/top`, `GET /api/money/player?name=`.

**WysternCraft Fishing** (`public/extensions/wysternfishing/`): for servers with the WysternFishing plugin. The Paper
plugin (2.11.0, with PlaceholderAPI) sends each online player's catches, unique catches and sea creatures with their
ranks (`rpg.fishing`), and one player's report carries the plugin's top ten of each ([mod/README.md](../mod/README.md)).
It's kept for every server (`fishing_backends`, `fishing_history` a row whenever a count changed, `fishing_top_backends`;
schema v13 and v40), and the extension switches itself on with the first upload that has it. With it on, a player's page gets a
**Fishing** card after Combat (and the Bounty card): their three counts, each with their place on the server, a bar to #1
and how many behind; a click on one picks what the rest follows: that count over 90 days, and the top fishers (the
plugin's own list, which counts players the site hasn't seen; until the mod has sent it, one worked out from the
players reported, said underneath), with them highlighted and their own row added when they're further down. A rank
the plugin didn't give is worked out the same way. `GET /api/fishing/player?name=`, only where it's on; hidden players
are left out.

**EssentialsX Vanish**: hides vanished players ([Vanished players](#vanished-players)).

**WysternCraft Classes** (`public/extensions/wysternclasses/`): for servers with the WysternClasses plugin. The Paper
plugin (2.12.0, with PlaceholderAPI) sends each online player's class (`rpg.wysternclass`, `""` for none). It's kept
with their gear report (`gear.wysternclass`, src/stats/gear.js), so there's no table or route of its own, and the extension
switches itself on with the first upload from a server with the plugin. With it on, a player's page shows their class
under their name, a badge with the class in the game's aqua, first on that line; a player with no class has none. The MMOCore RPG
extension then shows this class instead of its own: no MMOCore class badge under the name, and on its Character card
this class (cyan, no icon) beside the level, or none. MMOCore's class still gives the level cap and the XP bar's colour
there, and its RPG tab and groups or teams from classes still use MMOCore's.

**Teams from the game** (with the Teams extension: Admin → Teams → **Teams come from**, `TEAM_SOURCE`): the roster (as always), **LuckPerms
groups**, **MMOCore guilds** or **MMOCore classes** (named and coloured as MMOCore has them, read from
`rpg_backends`). With any of the last three, `src/stats/teamsync.js` keeps the current season's roster and
teams in step with what the mod last said (`player_groups`, `group_catalog`; schema v10): a team for each group or
guild (named after it; a group's coloured by its prefix, heaviest first), everyone on theirs, a `team_history` row when
someone moves (so what they did before stays with the old team), and no team for a player in no guild or class. New ones are on
the Combat scoreboard and chart from the start (hidden from the Teams card). Admins still set the teams' colours, names and
where they show; who's on which follows the game, so the team picks on Players and the roster are greyed out.

**MMOCore RPG** (`public/extensions/mmocore/`: `extension.js` and `extension.css` for the page, `server.js` for the Worker): for RPG servers built on MMOCore (and MMOItems). It reads
whatever the server's placeholders give, so any classes, professions, attributes and stats a server has made show up
without setting anything here. It needs the Paper plugin (2.5.0 or newer) and PlaceholderAPI on the server; the
plugin then sends each player's RPG profile with their gear: `%mmocore_level%` and its progress, `%mmocore_class%`
(with its icon and highest level from MMOCore's `classes/` files), the most health and mana (or whatever the class
calls it) they can have, unspent points, every attribute (`attributes.yml`) and profession (`professions/`),
the stats in its list (`%mmocore_stat_<id>%`, else `%mythiclib_stat_<id>%`), bound skills, guild, party, quest,
and any placeholders of the server owner's own (`plugins/mcstats/mcstats-rpg.properties`; see
[mod/README.md](../mod/README.md)). With the extension on:

- **A player's page**: their class and level (and guild) under their name; a **Character** card beside Combat
  (level and how far to the next, class, health, mana, stamina, unspent points, guild, party, quest, the owner's own
  stats, and their equipment as the game's inventory slots (enchanted pieces with the game's glint, leather in its
  dye), each with its in-game tooltip in the game's font, MMOItems' stats and lore included); and an **RPG profile** section after it (called that in Admin → Layout & UI, over "Extension details"; the extension's `layoutNames`): professions with their
  progress, attributes with the points spent, stats, bound skills, their level (or any profession's) over time, and
  their milestones. It opens short (the top professions, the key stats, the last few milestones); **Show more** opens
  all of it, with the stats grouped into offense, defense, resources and utility, and the browser remembers which.
  Each profession, attribute and kind of stat has a color of its own, the same on every page.
- **Money** (needs mod 2.9.0: the balance through PlaceholderAPI's Vault expansion, Sky Banker's bank, and up to six
  currencies of the owner's own): a **Money** section on each player's page beside the Character card, with each
  currency and their net worth (exact and short), where they rank for each, Sky Banker's account (tier, level, limit
  and how full it is, the next interest, the next tier's cost), and their money over time (`rpg_money_backends`: one row per
  player and hour, schema v9 and v40). Totals are added up here, since PlaceholderAPI Math can't read Sky Banker's numbers.
- **Collections** (needs mod 2.9.0 and a collections plugin with Wystern Collections' placeholder names, listed in
  the plugin's mcstats-rpg.properties): a **Collections** section on each player's page after the RPG profile, a tab
  per category with each collection's roman level, its progress to the next level, what they've collected and the
  ones maxed (the ones not started a click away), and the tiers, started, maxed and overall rank above.
- **Guilds**: a player's guild badge (its tag in white on the guild's color) after their name around the site (the
  `nameTag` hook: leaderboards, the online list, player cards, the extension's boards; `GET /api/rpg/tags`; the *No
  guild tags* setting) and on their page. The chat log has the game's own prefixes, so there it's two settings of its
  own: *Guild badges in the chat log* (in place of the game's [TAG]) and *Names in their guild's color*. Also an "All
  guilds" filter on Top levels, and the Guilds board's members, average and total level and money (a row picks the
  guild for Top levels and scrolls up to it; a third wide, the heads go under the name and the column names onto two
  lines, and a board too narrow for its columns scrolls sideways). Guilds can also be the server's teams (above).
- **The RPG tab** (its name is the *Tab name* setting, also on Layout & UI): characters, average and highest level,
  levels gained this week (and, to switch on, money in total and the richest player); the top levels (all or one
  class); how many play each class; **Richest** (a column per currency and the total, sortable); a board per
  currency; the best at each profession; **Total profession level** (everyone's profession levels added up, with
  their best); **Average profession level** (that total divided by how many professions the server has; both boards
  can show each player's highest and lowest profession, switched on Layout & UI, the layout's `t`; the average is also
  the first row of Professions on a player's page); **Collections** (the top 10 for any collection, or the most tiers); the latest level-ups; guilds by
  members. Every board is a block on Layout & UI's page for it: moved, sized, renamed or hidden, so two can sit side
  by side (the boards for one currency start hidden), and a board with bars can have them in a color of its own
  (the layout's `c`, one of `ACCENTS` in src/pages/layout.js; Auto keeps its own: a class's, a currency's, …).
- **Settings** (Admin → Extensions → MMOCore RPG): *RPG tab*: no tab at all, or its name ("Classes", the RPG's own
  name). *Player pages*: whether the RPG profile opens short or with everything (each visitor's own pick wins), and
  leaving out equipment, quests, or guilds and parties (quests and guilds are left out of what the Worker sends too).
  *Stats*: the key stats a short profile shows, in order, and stats never shown, by id. *Money*: leave it out, what
  the balance and the bank are called, a currency symbol, and amounts short (1.2M) or in full, everywhere or
  place by place (a fold under it, by page: each tile, Richest, the one-currency boards, Guilds, the Money card, the
  bank's room and next tier; with WysternCraft Combat's bounty places in the same list, each kept by its extension). Amounts
  listed together read alike: all with cents, or none when (nearly) all are whole. (WysternCraft Combat's bounties
  work the same way, with their own places.) *Names*: what stamina
  and stellium are called (mana already takes each class's own name). And leaving out collections.
- **Tracking**: the latest profile is kept per player (`rpg_backends`), and a row in `rpg_history` each time their level,
  class or a profession level changes, which is what the chart, milestones and recent level-ups read. Both are kept
  on every server whose plugin sends them, whether or not the extension is on, so switching it on shows what was
  already reported. `GET /api/rpg/player?name=` and `/api/rpg/summary` answer only where it's on.
- **Weapons**: an MMOItems weapon (the plugin sends its type) counts before any of the game's own for the model's
  hand, whatever item it's made from (sticks, hoes, bows), so a mage holds their staff (the extension's `weaponRank` hook).
- **Where it is**: all of it is in `public/extensions/mmocore/`: `extension.js` and `extension.css` for the page, `server.js`
  for the Worker (bundled in through `src/pages/extensions.js`, never served: `public/.assetsignore`). What's outside is what
  any extension or server can use: the page's hooks (`public/js/dashboard/app.js`), extensions' routes and gear hook (`src/core/api.js`,
  `src/stats/gear.js`), the tables (`src/core/schema.js` v8, v9), extensions' places in the layout (`src/pages/layout.js`,
  `LAYOUT_PAGES` in `public/js/dashboard/app.js`), and custom items (`src/stats/pack.js`, `public/js/shared/player3d.js`).

### Players

Admin → **Players** is a list beside an editor for one player. The list searches by in-game name or real name and
filters to hidden players and to one group (or nobody's). With the Teams extension it filters by team instead, and to who's on the roster or not. Under the filters, three
actions work on everyone listed at once: **Hide** them all (out of Activity and Combat), **Unhide** them, or **Take them
off the roster** (only with the Teams extension, and not while the game decides the teams). Like every edit there, nothing changes until Save. The editor sets their group, real name, team (with the Teams extension), any extension
fields, the teams they were on earlier, which sign-in emails can send chat from the site as them, whether they
are hidden (and the note that goes with that), and which accounts merge into them. Typing a name the server has
not seen yet offers to add that player. On a phone, picking a player hides the list; **All players** brings it back.

### Layout & UI

Admin → **Layout & UI** arranges the Activity, Player and Combat pages, and any page an extension brings (the
MMOCore extension's tab). It also has the **Look** (the accent color, the tab style, and whether the Activity page's
header shows) and **Tabs**: the top bar's tabs in any order (Admin stays last; `tabs` in the layout), with extensions'
tabs renamed there too (an extension setting marked `tabName` in `src/pages/extensions.js`). **Pinned admin pages** gives admin
pages a tab of their own before Admin, for admins only (`pins` in the layout). Their names there say which page it is
(`PIN_NAMES` in app.js: "Liveview settings" beside the Liveview tab).

Extensions can add sections to the site's pages (`layout` in `src/pages/extensions.js` for the Worker, the same with names on
the extension's registration in its extension.js): a section put in after one of the page's own, which the extension
fills (the `playerSection` hook), and a page of its own whose sections and tiles it builds with `data-sec` and
`data-tile` and arranges with `arrangeLayout`. A section or tile can start hidden. A section new since a layout was
saved goes between the nearest two it sits between by default.

The layout itself: Each section is a block: drag it, or use its
arrows, to reorder; set it to a third, a half, two thirds or full width; hide it; and, where the page allows,
rename its heading. The number tiles (Online now, and the ones on a player page) reorder and hide the same way.
Some sections have **Show** boxes for a part of what they show (the layout's `t`): Right now has Names (off, who's
online is just heads), and on a server with AFK time Right now, Players online, Daily activity and Leaderboard each
have AFK time (off, that section looks as it did before AFK time existed). Right now also has AFK count, off unless
an admin ticks it: how many of the players on are AFK, in amber under the Online now number.
New and returning players, Retention and Regulars who stopped have an **Admin only** box (the layout's `admin`,
always set on those three, ticked by default; `ADMIN_ONLY` in `src/pages/layout.js`): ticked, only the server's admins
see the section, its title is gold on the layout and the Activity page tags it "Only admins see this", and
`/api/insights` leaves out what it shows (`retention`, `cohorts`, `regulars`) for anyone who isn't an admin. Join
addresses are always admin only (`ALWAYS_ADMIN`), so its box is ticked and can't be changed. The page is given
`admin` (whether the viewer is one of the server's admins) so those sections show from the start; `/api/me` settles it.
Widths are a row of six columns, and the last block in a row stretches so a hidden section leaves no gap. On a
phone every section is full width whatever width it was given. The real pages show the draft as you edit, with a
note that it is not saved yet; everyone else still sees the saved layout. It is one server setting (`LAYOUT`,
`src/pages/layout.js`) and the Worker puts it on the page before the dashboard draws, so the pages are already arranged.

### Chat and deaths

At `#/admin/chatlog` (it was `#/admin/moderation`, which still leads there).

**Web chat**, saved as it's clicked: **Linking accounts** (whether players can link themselves to chat: "Sending chat"
under Roles and accounts) and **Whispers** (`WHISPERS`, `src/stats/whisper.js`): sending them from the website, receiving them
there, or none at all. With receiving off the mod is told nobody is on the website, so `/w` in game finds only
players in game. Off altogether, none is passed on or kept, and the ones kept before aren't shown until it's on again. **Admins can
see all whispers** is off to start with: see [Whispers](#whispers).

**Kill and death messages** (`src/stats/killformats.js`, tables `kill_formats` and `kill_format_reads`): a plugin that words deaths its own way sends
them as plain server messages. A format is that wording with `{subject}` (who died), `{killer}` and `{weapon}` in it; it's a kill when there's a
`{killer}`, else a death, unless the admin picks. A line that fits is stored as a death: its players linked, its weapon with the tooltip of the killer's own
item by that name (`gear`, else an earlier death message; not found, it's filled in when the killer next carries it, `fillWeapons`), and a row in `deaths`, so everything that reads deaths has it, Discord too.
- **Only what the server itself says is read** (kind `system`), never chat, `/say`, `/me` or anything from the website or Discord, so nobody can fake a kill
  by typing one. The whole line has to fit, and `{subject}` has to be a player the server has seen.
- A `{killer}` that isn't a player but reads like a creature ("Zombie Villager") makes it a death by that creature. The format with the most words of its own is tried first.
- If the game logs the same death too, within 3 seconds on the same server, only the game's counts.
- A new format goes back over the log (`readOld`), some at once and the rest a part a minute from the Tenant's alarm. Deleting one puts its lines back as they were.

**Done right away**: the deaths left out of Combat and the deleted chat messages (so either can be undone), filling
gaps, and testing the mod's connection. Admins can also right-click a chat line or a death (or press and hold it on a phone): **Delete message**
takes it out of the chat log (and Combat), and **Don't count in combat** leaves a death out of Combat while the chat
log keeps it. Shift + right-click opens the browser's own menu. Deleted lines are kept in `deleted_chat` and come
back with Restore; a copy the mod resends stays out.

### Groups

A group is what kind of player someone is: a rank like VIP, staff, a class. Every server can have them (`src/stats/groups.js`; tables `group_defs`,
`group_members`, `group_history`, schema v44). They color names and can split the Activity page. They aren't teams: the Combat page
knows nothing of them, and they don't end with a season. Until v44 they were kept as teams; that migration moved them, and switched the
Teams extension on for servers whose teams were really teams.

- **The groups**: their names, colors and order, and for each what the by-group charts do with it: *Show*, *Hide* or *Count with* another (its
  players' time is the other group's there). A group can be removed once nobody's in it. At most 24.
- **Who's in which group**: everyone the server knows, with a menu each; search, filter to a group, and put everyone listed in one at once. The same pick is
  on Players. Someone an admin puts in a group by hand stays in it whatever the game says (`hand`), until they're set back to what it says.
- **Groups come from** (`GROUP_SOURCE`, `groupSourceOf`): **LuckPerms** (`''`, each player's primary group, while the LuckPerms extension is on; picking it switches
  that on), **MMOCore classes** (`classes`) or **set by hand** (`hand`). Going to *set by hand* keeps everyone where they are. `syncGroups` keeps the groups in step as the mod's
  uploads come in, making one for each the game names, colored by its prefix, heaviest first.
- **Use groups for** (`GROUP_USE`, `groupUseOf`): **Color names by group** and **Split Activity by group**. Both are on until changed.
- A move counts from now on: `group_history` has the group someone was in before, so their playtime then stays with it.

**One split at a time.** Where a server has teams that are used for names or for Activity, the pages use those; otherwise its groups (`namesBy()` and
`splitBy()` in app.js). So there's never a set of tabs for each.

### Teams

Teams are an extension (Admin → Extensions → **Teams**), for servers with sides, like factions. Without it there's no Teams page, no team in Combat,
and the API gives none.

**The teams** (table `teams`): the Teams card makes new teams, renames them, picks each one's color (a dark page
uses a lighter shade of it), and orders them with the arrows; that order is the one they're listed and stacked in
everywhere. Three settings per team say how much of the dashboard it's part of:

- **Combat scoreboard**: *Shown* (two teams shown make the tug-of-war bar; one, or three or more, get a block
  each), *In the middle*, or *Hidden*. A team in the middle sits between the two sides of the tug-of-war bar with no
  kills and deaths headline of its own: its deaths as one segment, its kills of the first side to their left and of
  the second side to their right. Segments that would be empty aren't drawn, so with nothing in the middle the bar
  is the plain two-team one.
- **Kills chart**: its kills as their own color in the Combat chart, otherwise with the other deaths.
- **Activity charts** (Players online by team and share, Daily activity's stacks, Busiest times): *Show*, *Hide*, or
  *Group with* another team: the team has no series of its own there and its players' time counts as the other
  team's (`teams.activity_with`). In Daily activity a team with no time that day isn't in the bar or its tooltip.

A team left out of a chart still has its players, in their color, everywhere else. A team can be removed once
nobody's on it.

**Use teams for** (`TEAM_USE`, `teamUseOf` in src/stats/teamsync.js) switches whole parts of the dashboard apart from the
teams themselves, for every team at once, saved as soon as it's ticked: **Colour names by team** (names everywhere;
off, they're in their group's), **Split Activity by team** (the By team and Team share views; off, those charts are by
group), and **Teams in Combat** (the scoreboard and the kills chart's team colours). All are on until changed.

**Teams over time** (table `team_history`): changing a player's team counts from now on. What they did before stays
with the team they were on then: their playtime in the by-team charts and their kills and deaths in Combat (names
show the team they're on now). Each player's row opens an editor of their earlier teams, oldest first, with a bar of
the season in the teams' colors: move the moment a stretch ended (to the minute), change which team (or no team)
they were on in it, add a stretch, or remove one. Removing the earlier team makes the new one count for everything.

### Roles (who may do what)

`#/admin/roles` (**Roles**, owners and admins) is a table of everyone the site knows about (whoever has
opened it, is on the roster, or was added there by email) with six permissions each, ticked independently and
saved at once (table `user_perms`, `src/accounts/roles.js`):

| Permission | Lets them |
| --- | --- |
| **View** | See the dashboard at all. Without it every page says the account has no access. |
| **Chat** | Send chat and whispers from the Chat log, as whoever the row's **Chats as** says (below). |
| **Admin page** | The admin page, except Roles. |
| **Moderation** | Review [rewinds](#moderation), and nothing else of the admin page. |
| **Liveview** | Watch through Liveview. |
| **Liveview controls** | Run commands (as the server console) and move items from Liveview. |

Everything here is per server. Each member has a **role**, which sets their ticks: **Owner** (all six, and this
section), **Admin** (all six), **Mod** (View, Chat and Moderation) and **Member** (View and Chat). Anyone who can look at the server becomes a member by
signing in on it; owners add admins and members here (or on `/new`), switch single ticks, and remove members.

**Making an owner**: the role dropdown's **Owner…** opens a dialog that says what an owner can do and asks for the
account password of whoever is doing it (checked by the server; 5 tries in 10 minutes). An owner can't be changed
back or removed from the page afterwards.

**Chats as** is who each member's messages from the Chat log come from: their **player** (the one Admin → Players
links their email to) or **Admin** (the yellow Admin tag instead of a name). It's a dropdown wherever there's a
choice: anyone can be set to chat as Admin, whatever their role and whether or not they have a player, and set back
(`user_perms.chat_admin`; the player stays linked). Owners and admins with no player always send as Admin; a member
with none can't send until they're linked or set to Admin.
"Changed" means someone's ticks differ from their role's; **Reset** puts them back. The last column shows what the account can do in Liveview right now. With a mod older than 2.22.0 that's the Minecraft
server's own say, which a tick here can't give (see [Liveview](#liveview)).

**Super admins** are the account emails in the `SUPER_ADMIN_EMAIL` secret (comma-separated): the site's operators.
They run the [internal pages](#internal-pages). On a server they're like any other account: they have the role its own list gives them, and none if it doesn't have them (a private one
they haven't joined doesn't let them in).

```bash
npx wrangler secret put SUPER_ADMIN_EMAIL
```

For local development, add `SUPER_ADMIN_EMAIL=` with your `DEV_EMAIL` to `.dev.vars`. To run a local server, make it at `/new` signed in to that account.

**Staff by Minecraft name** (the card under the table, `src/moderation/staff.js`) sets mods and admins by the name they play under. In
game they can use `/mcstats flag` without the hour's wait and, on partner servers, `/mcstats record`. On the site they get
[Moderation](#moderation), once an mcstats account is connected to that player (`/mcstats connect`), and only that, whichever of the two
they are: a name is easier to come by than an account an owner picked, so it never gives Liveview or commands. An admin by name can also delete
rewinds and change Moderation's settings. Players are kept by uuid once they've been on the server, so a new name
doesn't lose them the role or give it to whoever takes the old one. On a [cracked](#cracked-or-premium) server a name proves
nothing, so there it only counts in game.

The old `ADMIN_EMAIL` secret only matters once: `scripts/legacy/copy-tenant.mjs` makes those emails admins of the first
server. Players, teams, real names, chat emails and eggs are changed on the page; there is no roster file to keep in step any more.

### Mod and commands

This section has the mod's download (every jar, starting on the one for the Minecraft version the server
runs), what changed when a newer one is out, and its in-game commands (`src/mod/commands.js`). Each `/mcstats`
command has a switch, saved as it's clicked: one that's off is gone in game for everyone (it doesn't run, and
leaves tab completion, `/mcstats help`, the menus and the list on the Activity page). `/mcstats help` always stays,
and the `/liveview` commands are listed to read. The mod hears at once over its connection, and again every time it
connects; it needs mod 2.4.0, and an older mod keeps every command. Both lists show what the server's own mod has: its
uploads say which version it is (`MOD_VERSIONS`; the oldest, on a network), commands newer than that are left out, and
`/mcstats page` shows as `/mcstats link` before 2.32.0. The same section decides whether the **In-game
commands** box on the Activity page starts closed (it does unless switched off; its heading opens it).

### Connection and data

The Mod connection card shows both halves of the server mod's connection: its uploads (chat, stats, and who's online,
sent every 20 seconds whatever web chat is set to) and its live link (web chat and Liveview's handshake). **Test
connection** checks all of it with nothing shown in game: it waits up to 30 seconds for the mod's next upload (the
Tenant notes each one in memory, `modHeard()` in src/core/tenant.js), sends a round trip over the live link when it's open,
and says whether the status check finds the server up; with the server up and the mod silent it offers the jar for
the server's software, since a jar for the wrong edition is the usual cause. So a server with web chat off can still
be tested. With web chat off and the live link closed on a mod from 2.8.0, Liveview is off in its config too
(`liveview=false`), and the card and the Liveview tab say that, with the steps to turn it on (`lv_off` in
src/live/liveview.js), rather than that the mod is too old. When the server's admin has switched web chat
off in the mod's config (`web_chat=false`), mods from 2.8.0 still open that link for Liveview and say so when they
connect (`X-MCS-Web-Chat: off`; the card shows "Connected, web chat off", and ServerLink refuses chat with reason
`off`). Older mods never open it, but from 2.7.0 say so with each upload (`X-MCS-Web-Chat: off`). The card, the Chat log's message box, Liveview and the Discord bot's status then say web chat
was turned off on the server, rather than that the server isn't connected (`webChatOff()` in src/live/link.js; it lapses
5 minutes after the last upload that said so). Every upload that gets in is answered with the server's page
(`X-MCS-Page`, src/index.js `ingest()`), as the link's hello is: mod 2.7.1 and newer link to it in their "stats are
tracked by mcstats" notice and `/mcstats` menus, so those work with web chat off too.

From 2.31.0 each upload also says whether the mod records chat (`X-MCS-Record-Chat`). With `record_chat=false` the
Chat log page is off (`noteRecordChat()` in src/core/tenant.js; see [Pages that are off](#pages-that-are-off)). The chat API still answers, since Liveview's recent activity reads it.

### Pages that are off

The Chat log, Combat and Liveview pages can be off for everyone, admins included: no tab, no links to it, and Activity at its
address (`pagesOff()` in src/core/tenant.js, sent to the page as `MCS.pages_off`; `pageOff()` in app.js). Either of two things does it:

- **The website**: **Pages** on Admin → Chat and deaths (Chat log, Combat) and **Liveview page** on Admin → Liveview, for the server's
  admins (`POST /api/admin/server` with `{ pages: { chat_log, combat, liveview } }`; the settings `CHAT_LOG_OFF`, `COMBAT_OFF`, `LIVEVIEW_OFF`).
- **The mod's config**: `record_chat=false` and `liveview=false`. The Admin pages stay, and say so. It stays that way while the server is down, and
  on a network it takes every backend that isn't hidden having it off. The mod says whether Liveview is on over its live link (`noteLiveviewMod()`); with web chat
  off too it never opens that, so uploads that say web chat is off, with no link, count as Liveview off (`noteUnlinked()`). It counts
  after a minute, since a mod that's starting says it's off until Liveview is ready.

With the Chat log switched off on the website, chat is still recorded, but what players said is left out wherever the log is read (`unsaid()` in src/stats/chat.js:
the log, search, player pages, Liveview for visitors, the home page, rewinds), and whispers are off. Discord channels that get the chat still do, and Liveview's own
log, which comes straight from the mod, still has it. With Combat off, player pages keep their combat card. With Liveview switched off, its API refuses everyone, admins who
are watching are let go within 15 seconds, and visitors have no worlds; rewinds go on.

**Fill gaps now** looks for checks that were missed and fills in what can be known, as the hourly job does
(see [Missed checks](#missed-checks-outages)).

### Analytics

`#/admin/analytics` (**Analytics**, this server's admins only) has two views, picked with the **Server / Page** switch at
its top right (kept in the browser, `analyticsMode`); the range (7, 30 or 90 days or a year) is the same for both.

**Server** (`GET /api/admin/analytics/server?days=&tz=`, `src/admin/serveranalytics.js`) is how the Minecraft server's
players are doing, worked out from `sessions` and `players` the way the Activity page's playerbase sections are
(`src/stats/insights.js`, whose day and player helpers it uses): other accounts merged into their player, hidden players
left out, days in the page's time zone, and kept five minutes in the `cache` table. It reads the range and enough before
it for the 30-day active count, the range before (up to 90 days) and the cohort table's twelve whole weeks or months.
The parts about people are worked out from the same reading in `src/admin/engagement.js`. On the page the cards are in
five groups (Growth, New players, Who's still here, Regulars, When and from where), under the tiles and **What stands
out**: up to six sentences the page picks from the figures (`anFindings` in app.js), each leading to its card. It says
nothing about fewer than about ten players. When the range or its new players reach back to the first session recorded, a line
says that whoever already played then counts as new.

- Tiles: players, new players, players on a typical day (with the most on at once), and time played (with the sessions
  and the median session), each with ▲/▼ against the same length of time before, for ranges up to 90 days.
- **Players each day**: returning at the bottom, new on top, as on Activity. **Active players**: each day's players and
  how many played in the 7 and 30 days up to it (daily, weekly, monthly), with the average daily share of the
  monthly count. **Online at once**: the most on together each day (a sweep over everyone's sessions) and the average.
- **How far new players get**: a funnel whose stages the admin picks, from a request of its own
  (`GET /api/admin/analytics/funnel?days=&tz=&cuts=1,7,30&time=10&chat=1&often=3-7`, `src/admin/funnel.js`; kept in the browser as
  `analyticsFunnel`, except stages that come ready made). Asked without `cuts`, as the page does until the admin picks some, it takes the longest of
  **First week**, **First two weeks**, **First month** and **Three months** that the server has enough days of data for: 30 days of new players (the
  whole range, for 7 days), and the time all of them must have had since. `presets` says which are `ready`; the others are greyed, but can be picked.
  `cuts` are the days each stretch begins on (1,7,30 is days 1–6, days 7–29 and day 30 on, day 1 being the day
  after they joined), so stretches never overlap or leave a gap; the last has no end. Before them can come minutes played and a chat message on
  the first day, and after the first stretch, playing on some number of days. Nobody has to go through the stages in order: each
  counts who did it (solid), who didn't but did a later one (striped), and by what's missing, who had gone. Solid and striped together only
  go down, and what they lose from one stage to the next is who was last seen in it. Every stage follows the same players: those
  who joined over a stretch as long as the range, ending far enough back for all of them to have had a whole week of the last
  stage. ▲/▼ is against the same stretch before, judged as it stood then (ranges up to 90 days, ten players or more in each).
  The big figures, in a card of their own under it, are of the same players: how many were on at all from day 1, 7, 15, 30 or 90 on. The one under **Of everyone, new
  or not** isn't about them: of all who played in the range before, how many played in this one (`carried`). Picking a stage
  lists the newest five who were last seen in it and the newest five who missed it. Only the stages that come ready made are kept in `cache`.
- **Session lengths** in seven bands, and the median. **Retention by week joined** (by month for a year): each of the
  last twelve weeks' (months') new players and the share who played in each of the 8 weeks (6 months) after the one
  they joined in; the period still going is marked "so far". **When players are on**: the average number on at each
  hour of the day. **Join addresses** comes from `/api/joins`, as on Activity, with the share of the new players who
  first came in by each address and were back within a week.
- **New players' first week** (`newcomers`). It follows those who joined over a stretch as long as the range, ending eight days
  ago, so each has had seven whole days to come back in, and the range before can be compared fairly. (They can be newer players
  than the funnel's, whose stages reach further; the card says when they joined.) A day, here and in the funnel, is the one a session *began* on, so an evening that
  runs past midnight isn't coming back. **Which new players come back** says how many of them did, and then splits the same
  players by what their first day had in it: somebody on when they joined, a chat message of theirs, a death, and how long they played. Each bar is the share of that
  group who came back, with a line where the share of them all is. Beside each question is whether it makes a big (15 points or more), some or little
  difference, or that there are too few players to tell (under ten in a group, or a gap that could be chance); the biggest comes first. Fewer
  than five players show a dash, and a question everyone answered the same way is left out. **Who new players meet**:
  who was on with at least three of them for five minutes or more of their first visit, and how many of those came back.
- **Players gained and lost** (`flow`): for each of the last twelve weeks (months, for a year), its players who were on the period before
  too, who came back after missing it, and who were new; and those from the period before who weren't on.
- **Regulars** (`people`, as of now whatever the range): **Usually on by now** is anyone on five days or more in the 60 up
  to their last who has now been away for four days to 30, and over 1.5 times as long as nearly all their breaks in that
  time (the 90th percentile). Days when nobody at all played don't count towards that, so a server that was off isn't everyone
  staying away. **Becoming regulars**: joined in the last 30 days, on three days or more and in the last week. **Back after a break**: on in
  the last 7 days after 21 or more away.
- **Who the playtime comes from** (`shares`): how much of the player-hours of the last 24 hours, 7 days or 30 days (Daily, Weekly, Monthly; up to now,
  whatever the range) the top players make up: a line that adds one player at a time from whoever played most, against a dashed one for everyone playing equally, and
  the share of the top 1, 5, 10, 25, 50, 100 and so on. The sentence above it is about the group nearest to half.
- **How often people play** (`habits`): players by how many days of the range they were on, each group's share of all the
  time played, and the fewest players who make up half of it. **Best times for an event** (`slots`): the three hours of the
  week with the most on, on average, over the range (28 days at least, 90 at most), at least three hours apart. The quietest hour is the
  one with the fewest on in and around it.
- **Retention** is the Activity page's chart (`/api/insights`), drawn here too.

`scripts/dev/fake-analytics.mjs` fills a test server with months of players who come and go, to see all this with something in it.

**Page** (`GET /api/admin/analytics`, `src/admin/analytics.js`) is website analytics kept in our own database
(table `site_visits`), with no outside service. The page sends `POST /api/hit` with only its route (home, chat, combat,
admin, or `player:<uuid>`) on each page view, and once a minute while a page is open and visible. Rows are per visitor
(the mcstats account they're signed in to), page and UTC day, so storage stays small. The view shows visitors, page
views, time on the site and the share on phones, a chart of each day and the most viewed pages. Who visited is never
sent to the page: each visitor is only a number in the answer, with the day they first came and whether they're one of
this server's admins, so **Leave out admins** (on by default) can hide the admins' own visits. (Until 2026-12-20 it
also listed each visitor by their account or IGN.)

### Import data

`#/admin/import` (**Import data**, this server's owners and admins only; `src/admin/imports/plan.js`, the page in
`public/js/dashboard/admin-data.js`, which is loaded only when an admin opens it) brings in history another plugin recorded before
mcstats came. Each source is a card; Plan (Player Analytics) is the first.

- **The file.** The owner makes a copy with Plan's `plan db backup` (`planproxy db backup` on a proxy since Plan 5.1;
  it copies MySQL into a SQLite file too, so there is one kind of file) and drops it on the page. sql.js
  (`sql.js@1.17.0` from jsDelivr, pinned like three.js) opens it **in the browser**; the file never goes to the Worker.
  The page reads Plan's real schema (`sqlite_master`, `PRAGMA table_info`): sessions keyed by `user_id`/`server_id`
  or, before Plan's sessions patch, by `uuid`/`server_uuid`; kills by `killer_uuid` (or the old `killer_id`), and
  optional columns such as `death_cause`, `mspt_*`, `is_proxy` and `join_address_id`. A file with none of Plan's tables,
  or a layout it can't read, is refused in plain words.
- **Servers.** On a network each of Plan's servers is matched to a backend by name (case, `-` and `_` ignored) and the
  admin can change it, or choose "Don't import"; the proxy's samples of who was online stand for the whole network.
  A single server picks one of Plan's servers. Sessions Plan recorded on the proxy are used only when no backend has
  any, since they would count the backends' time twice.
- **Staged preview.** The rows taken out of the file (never IPs, geolocation or ping) go to
  `POST /api/admin/import/plan/stage` in chunks of 5,000, three requests at a time, with a progress bar. The Tenant
  checks each one and keeps them in `import_stage_*` tables nothing else reads (cleared by Cancel, by the import, and
  after 24 hours by the hourly alarm). `preview` runs the same code as `commit` without writing, so the numbers shown
  are the numbers added.
- **Big files.** One upload may stage up to 10 million rows (`MAX_STAGED`). The preview and the import each run in
  one request in the Tenant, so `run()` reads every table once, a page at a time in index order, and holds nothing in
  memory that grows with the file (names come from the database with each page; who has something kept is a byte per
  Plan player). From 50,000 sessions on, the import takes the indexes of `sessions`, `stints`, `deaths` and
  `import_mob_kills` off while it writes them and makes them again afterwards in the same transaction (the sessions
  are read a player at a time, so the indexes on time would otherwise be written at random). wrangler.jsonc's
  `limits.cpu_ms` gives a request 5 minutes of CPU, the most Workers Paid allows. In a local test 10 million rows took
  about 20 s to preview and 2 minutes to import. A failure comes back as a sentence the page shows; nothing is changed.
- **mcstats wins.** mcstats was tracking wherever it has its own minute checks (`snapshots` with `source IS NULL`):
  checks 180 seconds apart or less join into one stretch, and a stretch runs to its last check plus a minute. Plan's
  sessions are cut at those edges to the second (a Plan session from 2:10 to 4:00 with mcstats from 3:00 imports as
  2:10 to 3:00); kills and samples of who was online are kept or dropped by their own time, and a kill is also dropped
  when mcstats has a death of the same player within 10 seconds of it. **When a session is cut, the deaths and mob
  kills Plan counted for it are cut in proportion to the part kept, rounded** (and its PvP deaths, which Plan also
  logged as kills, are taken out of its death count first, so nothing counts twice).
- **What it becomes.** Every imported row has `source = 'plan'`, in the same tables mcstats uses, so hidden players,
  merged accounts, seasons (by time), teams and backends treat it like any other data:
  - players: new ones with Plan's name and first join; for players mcstats knew, `first_seen` moves earlier and
    `import_players` keeps the old value to put back;
  - sessions: each backend's as `stints`, a player's stints 2 minutes apart or less merged into `sessions`, with the
    join address (`host`) and Plan's AFK total (`afk_secs`);
  - PvP kills: `deaths` rows with killer, victim, time, the weapon as an item and the cause (negative ids, so they
    never meet the mod's);
  - deaths Plan only counted per session: `deaths` rows with cause `unknown`, `time_unknown = 1` and the session's
    span (`span_from`, `span_to`); they count on the middle of it and show as "Unknown time (during a session, …)";
  - mob kills Plan only counted per session: `import_mob_kills` (mob "Unknown"), read by the mob-kill charts and the
    week comparison;
  - samples of who was online: `snapshots` and `snapshot_backends`, with `hourly` rebuilt for every hour touched;
    TPS and the rest go to `perf` for the 90 days it keeps;
  - nicknames: `import_nicknames`, shown on the player's page.
- **Again, and away.** A new import replaces the last one in the same transaction, so nothing counts twice.
  **Remove imported Plan data** deletes every `source = 'plan'` row, puts `first_seen` back, and rebuilds the hours.
  A minute check from the mod that lands on an imported minute replaces it. The gap fill (`src/stats/gapfill.js`) ignores
  imported minutes.
- **What Plan doesn't know.** The dashboard says "Unknown" (never 0 or blank) for what Plan never records: the chat
  log says where its recorded chat begins, a player known only from Plan has Unknown gear, advancements, chat and blocks, an export writes Unknown for a
  per-session death's time, killer, cause and weapon, and
  imported rows carry a quiet "from Plan" tag on the player page, sessions and deaths.

### Export data

`#/admin/export` (**Export data**, owners and admins only; `src/admin/export.js`) downloads what mcstats holds for the
server, imported history included: players, playtime (totals, per day in the server's zone, sessions, time on each
backend), deaths and kills, mob kills, the chat log (with lines moderators hid), advancements, gear, teams and roster,
and every minute's count of who was online. `GET /api/admin/export/counts` gives roughly how many rows each holds;
`GET /api/admin/export/<item>?cursor=…` returns a page of rows (5,000; 300 players at a time for per-player items),
read with a cursor, never all at once. Filters: all time, a season or dates; hidden players left out unless asked;
merged accounts combined unless asked. Every row has a `source` column (`mcstats`, `Plan`, or both for a player), and
what an import couldn't know is written `Unknown`. The browser writes the file as the pages arrive, with fflate
(`fflate@0.8.4`, pinned): CSV in a ZIP (the default), Excel (a sheet per item, continued on a second sheet past
1,048,576 rows) or one JSON file, streamed to disk where the browser can (`showSaveFilePicker`), else gathered in
`Blob` parts. Keys, password hashes, sessions, tokens, permissions, Discord settings and email addresses are never
read. File names are `<slug>-mcstats-export-<date>.<ext>`.

### Performance

`#/admin/performance` (**Performance**, admins only, `GET /api/admin/perf`, `src/stats/perf.js`): how the Minecraft server
itself is running, from mod 2.19.0. Every 15 seconds the mod counts the ticks since its last figures (ticks per second,
at most 20; a stretch with nobody on that the server spent paused isn't counted as lag), reads the game's average
tick time, memory in use and the most it may use, and counts the entities and loaded chunks; each report of who's
online carries the latest. The Tenant keeps one row a minute per backend in `perf` (the lowest ticks per second and
the slowest tick of the minute's reports win), for 90 days (dropped by the hourly clean-up). The page shows the last
hour, 6 or 24 hours, 7 days or 30 days (a minute a point up to two days, then ten minutes, then an hour), and its four
charts zoom and scroll as the Activity page's do (`pinchZoom` with a range control, `PERF_PRESETS`; at most 31 days,
`data-no-swipe` so a sideways scroll doesn't go Back), one server of a network at a time, with tiles for
what it's doing now, four charts and **Lag spikes**: the stretches below 15 ticks per second (minutes 3 or fewer
apart join into one), with the players on, entities and chunks at the time. The tiles' big numbers are the latest report as it
came (`backend_online.perf`; nothing for 75 seconds, or a server that said it was stopping, shows as offline), asked for
every 15 seconds while the page is open (`?live=1`), with the picked range's average under each.

## Liveview

`#/live`, the **Liveview** tab, is only there for accounts with the **Liveview** permission (see
[Roles](#roles-who-may-do-what); by default, the server's owners and admins). It shows the Minecraft world
live: the terrain around your camera with the game's own textures, every online player, the mobs around them, and
a feed of what happens. The server mod (2.0.0 or newer) does the work; nothing about the world is stored here.
It used to be a separate mod with its own web page and passwords, and is now part of this one.

**Turning it on**:

1. The dashboard needs nothing: Liveview is part of every server's page, shown to its admins, unless [it's off](#pages-that-are-off).
2. The server runs the mod, 2.0.0 or newer ([Getting the mod](#getting-the-mod)). If the standalone Liveview mod
   from before was installed, remove it (see [mod/CHANGELOG.md](../mod/CHANGELOG.md)).
3. Open the Liveview tab: everyone with the Liveview tick on Admin → Roles gets straight in (mod 2.22.0; an older one
   asks for a key first, below).

**Watching** (the World, Players and Log sections):

- Click the view to fly (WASD, Space and Shift for up and down, Ctrl to go faster, Esc to stop), or drag to look
  around. **Keys** on the view lists everything; **Settings** has fly speed and how much
  scrolling changes it, mouse sensitivity, field of view, render distance, sky and weather. Render distance goes up to what the
  server sends (`liveview_camera_chunks` in the mod's config: 8 chunks unless changed, 12 at most); a shorter one is easier on the
  browser. With nobody online the camera starts over the world spawn.
- **Players** (or M) lists who's on: go to one, follow them in first person or from behind, open their inventory
  or ender chest, and switch between the two there. Clicking a player in the world opens their inventory too. Clicking a chest while flying
  looks inside, and right-clicking does for any container, flying or not: a click that starts flying never opens a chest. Each has its own screen (`SCREENS` in liveview.js; the pictures the mod
  doesn't send come from `/api/mc/textures/gui/container/`), and an ender chest asks whose to show. None of it needs controls on: what's under the crosshair while flying, or under the cursor otherwise. Closing it goes back to flying. Items show the game's own tooltips.
  A shulker box's or bundle's preview stands still beside the screen (`openBox` in liveview.js): the mouse can go to it and hover
  what's inside, and a click on the box (with controls off) or on the preview pins it.
- A player's page there has their health, food, game mode and position as they change, and their inventory.
- **Keys** can be changed: click an outlined one there and press another. They're kept on the mcstats account
  (`/api/account/keys`, `accounts.liveview_keys`: only what differs from the usual ones), with a copy in the browser for
  anyone who isn't signed in to one. If another action had the key, it's left without one. The home page and rewinds keep the usual keys.
- Flying into a nether portal or an end portal comes out of the other side (mod 2.30.0), where a player would, or at the world spawn from the End. The
  mod finds the way (`mc/Portals.java`) and never makes one: with no portal to link to, or an End nobody has been to, you fly past it. Not for visitors.
- The dimension buttons list every world the server has (mod 2.34.0): up to three besides the game's own are buttons, more are in an **Other worlds** menu. Each keeps where the
  camera last was in it. The first time, the mod finds a place (`mc/Arrivals.java`): where you are, 8 blocks to 1, between the Overworld and the Nether, the platform in the End, else that
  world's spawn, or the nearest saved land to it. With an older mod the page guesses, and only knows the worlds somebody is in or a location is saved in.
- Around a camera the mod only loads chunks that are saved, which it reads from each world's region files. Where those are differs: Paper up to 1.21.11 gives every world a folder of its
  own (`Compat.regionFolder`).
- Clicking the coordinates in the corner lets you type where to go (`X Y Z`, or `X Z`; `~` works as in `/tp`).
- T or Enter types a chat message, sent the same way as from the Chat log (`[Web] <you> message`).
- Watching never changes the world.

**Who gets in** is set on Admin → [Roles](#roles-who-may-do-what): the **Liveview** permission to watch, whatever the
account's role, and **Liveview controls** for the controls. Owners and admins have both unless someone unticks them.
The mod says it works this way when it connects (`roles`, mod 2.22.0). Since the ticks are all there is, the relay
looks at them again every 15 seconds while someone watches (`recheck` in src/live/liveview.js): losing Liveview
closes the view, losing Liveview controls switches the controls off.

**With a mod older than 2.22.0** the permission isn't enough: the server keeps its own list of dashboard accounts it
lets in (in the mod's `config/mcstats-liveview.json`), and the dashboard can read that list but not add to it. An
account gets on it with a key (`/liveview key viewer` or `/liveview key control` in game, entered once on the page) or
by name (`/liveview access viewer <email>` or `control <email>`), and comes off with `/liveview access remove <email>`.
A new viewer key empties the list; a new control key puts everyone back to watching only.

**Controls** (running commands as the server console from the Console section or the in-view chat with `/`,
moving items in an open chest, and the buttons that change a player: game mode, heal, teleport, kick…) are a
second step: the **Liveview controls** permission. Even
then controls are off every time the page opens: the button at the top says **Watching only** until you switch it
to **Controls on** (amber), and nothing switches it on for you. Without controls the page can't change anything:
the Worker and the mod both refuse.

- `/liveview who` (operators) lists the accounts watching and which have controls on. Every command and item move
  from the dashboard is written to the server log with the account that made it.
- On the server, `liveview=false` in `config/mcstats-chat.properties` turns it all off, and
  `liveview_control=false` turns off only the controls, which are off on a new server (mod 2.36.0). Console commands also need
  `liveview_commands=true` there (mod 2.35.0; off on a new server too). A server from before keeps what it had. Without
  commands the page keeps item moves and shows a note where the console and the player buttons would be. See [mod/README.md](../mod/README.md).

**How the view gets here.** The mod can't be reached from the internet, so, as with web chat, it dials out: one
WebSocket to `/api/ingest/liveview` (same token as chat), opened only while someone watches; the Worker asks for it
over the web chat connection (which mods from 2.8.0 open for Liveview even with `web_chat=false`). It lands in a Durable Object, `LiveRelay`, with the pages' own WebSockets
(`/api/liveview/ws`), which passes frames between them (`src/live/liveview.js`). The game's textures and models (the mod
packs them from Mojang's client jar the first time someone watches) come through the same socket once and are
kept in Cloudflare's cache and the browser after that. Mobs' shapes are code in that jar, which the mod runs apart from the
server's to read them; before 26.1 it takes Mojang's published mappings too, since the jar's names are scrambled
(`ClientClasses.java` and `OldModels.java` in `mod/`; mod 2.26.2). Armor and which look
an animal has are read from wherever that version kept them, and sent the same way (mod 2.26.3).

**Only what's looked at (mod 2.25.0).** The mod reads and sends what's near each viewer's camera: the terrain once and then
the sections that change, the mobs and particles around it, players there as they move and everyone else about once a
second. While a page shows the player list, the log or the console it says so, and no terrain or mobs are
sent. Older mods sent the terrain, mobs and actions around every player to everyone watching, which on a
busy server was megabytes a second (mod/PROTOCOL.md → Only what's being looked at).

**Cost.** Nothing while nobody watches. While someone does, the relay is awake and the mod sends it one frame every
50 ms for all viewers together (a Durable Object is billed per frame received, 20 frames to a request): about
3,600 requests and 460 GB-seconds per hour of watching, against the free plan's 100,000 requests and 13,000
GB-seconds a day. A page left on another tab of the dashboard lets go of its connection after 30 seconds, and one
in a background browser tab after 2 minutes; both pick it up again when you come back. At most 8 pages can watch
at once.

**Locations.** The Locations button (or L) jumps to places you saved: **Save this spot** there takes where the
camera is, or type them on **Admin → Liveview** (`#/admin/liveview`, `GET/POST /api/admin/liveview`, `src/live/places.js`). Each belongs to the
account that saved it and no other admin sees it, unless it's made public: then it's the server's, for everyone who may use Liveview, and its visitors have it by name
([Liveview for visitors](#liveview-for-visitors)). Whoever makes one private again has it as their own. Ones saved before 2026-12-25 have no account, so the server's owners have
them. They're all in the server's `LIVE_PLACES` setting (`by` is the account), each for one server of a network, 16 public ones and 16 for each account at most.
When an account is taken off the server, its own go the next time anyone changes a location.

**Movement** (`public/js/dashboard/motion.js`). A tick's work and the network both take longer one time than the next, so positions
drawn as they come in speed up and slow down twenty times a second. Their times are evened out first, and everyone is drawn just far
enough behind that the next position is nearly always there: about 0.15 seconds with mod 2.27.0, which sends where players are every tick,
says when, and sends it ahead of any terrain; about 0.35 seconds with an older one. The rider and what they ride keep the same clock. Rewinds
are played with the same evening-out. **Following from behind or in front**, the camera comes round after them over a moment and only
sways a little with how far up or down they look; first person is exactly their view.

**The ground this device has kept** (`public/js/dashboard/livecache.js`). An admin's page keeps the terrain it was sent in the browser (IndexedDB,
at most 128 MB, 21 days), and draws it at once the next time the camera is near. It then tells the mod (2.27.0) a hash of each section it has, and is
sent only those that differ. An older mod sends everything again, over what's already on screen. What's kept is per server, and
deleted when the account may no longer use Liveview. Drawing itself is done off the page's main thread (`meshing.js`).

**Keeping frames even.** New ground goes in a little per frame, less while the camera moves (`breathe`), and is sent to the graphics card then rather than when
it's first looked at, after which most of it is let go of here (`letGo`). Players and mobs out of the picture aren't posed (`outOfSight`), and shadows find
the ground from each section's list of what faces up (`groundBelow`). Shaders are held on to once made (`keepShaders`). If frames still come slower than 48 a second, the picture's resolution is lowered in steps,
and put back if that doesn't help (`sharpness`).

**On a phone.** Where a finger is the pointer, and from the first touch anywhere else, `useTouch` adds a stick to move with (`stick`,
added to what the keys say, so half a push is half the speed). Its forward is where the camera looks, up and down included, where the W key stays level. The chat is drawn smaller (`chatScale`). Dragging the view looks around, with another finger on the stick if you like; a tap is a click and holding
a finger still is a right-click. On the home page and for visitors a finger scrolls the page past the view until they've tapped it or dragged sideways (`.touching`). iPhones have no
fullscreen for anything but videos, so there (and wherever the browser refuses) the view is laid over the whole page instead (`.filled`).

### Liveview for visitors

Once a server's admins tick **Liveview for visitors** on **Admin → Liveview**, whoever can open the server's page has a Liveview tab too
(`public/js/dashboard/visit.js`), with the locations marked public and nothing else of the world. The home page shows the world of its example
server (above) the same way, to anyone, and it's one line for both. Visitors can look, read the chat, follow players and look into
inventories and chests; the server's mod (2.23.0 or newer) ignores everything else they could send (mod/PROTOCOL.md → The home page's demo).
On a network they pick among the servers that have a public location.

- **Live unless there's a reason not to be.** The page says **Live** or **Cached**, and pointing at Cached says why. Someone looking at the view and using the page is
  on the real server; they see the copy when they aren't, when the places are taken, or when the server is struggling or can't be reached.
- **Eight live places**, beside the server's own eight for its admins (`src/live/demoseats.js`, in the same `LiveRelay`). Everyone
  after that sees a copy, in line, and changes over by themselves when a place opens. A place is let go when the page
  closes, 5 seconds after its tab is hidden, 30 seconds after the view is scrolled off the screen (3 once it's more than a screen away), and after 3 minutes
  in which nobody touched the page; it's asked for again as soon as they're back. One internet
  connection gets two at most. If the server is offline or its ticks run over 55 ms for 30 seconds, everyone sees the copy (over 45 with a mod before 2.28.1, or for a
  visitor whose ground the mod has to send). They're let back after 2 minutes, and twice as long each time it's busy still, up to 15.
- **The copy** (`src/live/democopy.js`): the terrain around each location as the mod drew it, in a Durable Object for each
  (`LiveCopy`), with no players, mobs, inventories or chest contents. It grows in two ways, both set on Admin → Liveview:
  - **Keep what visitors look at** (on unless switched off): whatever a visitor on the real server is sent of the terrain goes in the copy too, so the next
    one gets it from Cloudflare.
  - **Ahead of time**, a location at a time from the middle outward, as far as its admins set (at most as far as visitors may go): once, when they press **Cache now**, or by
    itself whenever the server's ticks take under 25 ms (what the home page's server does). It waits while more than four
    visitors are watching live, and goes on from where it was. The distance is the server's default (`cache.area`), or a location's own
    (its `area`, under **Edit**; 0 is never by itself), and **Cache now** on one location takes a distance for that once.

  **Unload** lets go of one location's copy, all of it or what's past a distance, which becomes that location's own so it isn't filled in again
  by itself. What's left stays in the same object, but its tiles get new addresses, since the old ones are cached for a year. Locations
  that had stopped because the server's copies were full can go on then. What visitors look at is still kept, unless that's switched off.

  A server's copies may take 500 MB together, a partner's 2,000 MB (**World caching**, [Usage limits](#usage-limits)). Once they do, what's there is still kept up to date and nothing is added.
- **The ground is only sent once** (`src/live/demokeep.js`, mod 2.25.0). Someone on the real server gets players, mobs and
  particles from it, and the terrain from the copy's tiles, which come out of Cloudflare's cache. While anyone
  watches a location, one more viewer, the relay's own, looks from wherever its visitors are: it tells the mod a hash of each section
  the copy has around there, and the mod sends those that differ or are missing and then those that change, once
  however many are watching. They go to the visitors near them at once and into the copy within 30 seconds, and the tile's
  address gets a new number, so tiles can be cached for a year. (Before mod 2.27.0 each group of visitors needs a viewer of its own for this.)
  With a mod before 2.25.0, or a server whose textures aren't the ones a finished copy was made
  with (a Minecraft or mod update, say), the mod sends visitors the terrain itself, as before. A copy that was only begun is begun again.
- **Each copy keeps the textures it was made with.** A section of terrain says where on the game's texture sheet (the atlas) each
  face is, so it can only be drawn with that same sheet. The sheet's address is saved with each location's copy and the page
  loads that one. If the server's changes while a copy is being made, that copy is begun again.
  Copying stops for ten minutes whenever the server's ticks take over 45 ms, so a full server gets its copies at a quieter time. **Cache again** on Admin →
  Liveview makes one afresh; raising `"rev"` in the setting below does it for all of them.
- **The server's admins decide what visitors get**, on **Admin → Liveview** (whoever may manage the server and use Liveview): whether there are any, which
  locations are public, how far from one they may go (50 to 1000 blocks, the mod's own limit), and whether they may watch the real
  server, fly through blocks, follow players, open inventories, open chests and see coordinates (off unless switched on). What gives something away asks
  first, and stays marked amber. A change reaches everyone watching at once. The relay holds visitors to it
  (`src/live/demoseats.js`), but for following a player and flying through blocks, which only the page can refuse. Commands and item moves aren't there: the mod never takes one from a visitor.
- **Solid blocks** (`public/js/dashboard/solid.js`), with **Fly through blocks** switched off: walls, floors, leaves and glass stop the camera, which slides
  along them; water, plants, crops and torches don't. It goes by the faces the ground is drawn from, so it works with any mod that has visitors.
  A face only stops what comes from its front, so nobody gets stuck inside something. Where the ground hasn't come yet the camera waits for it, 4 seconds at most.
  It's for how a tour feels and keeps nothing secret: the browser has the ground behind the walls, a cached copy leaves out unlit caves' walls,
  and following a player goes wherever they are.
  A location in the Nether or the End can be public too, but only live: a copy leaves out what no daylight reaches.
- **Where the locations are is private.** They're in the server's own `LIVE_PLACES` setting, with the rest of this in `LIVE_VISITORS`; the home page's server has
  both in the directory database's `site_settings` instead, key `home_demo` (`src/live/democonfig.js` has their shape). They go only to that server's mod and its admins' own pages. Everything a visitor's page is sent is
  measured from the location itself, unless those admins switch coordinates on. Never write them in the repository.
- **Without the setting**, on a dev server for example, or until there's a mod or a copy to show, the page has a small
  made-up world instead (`public/js/home/homelive.js`). It's worked out in a worker (`public/js/home/homeworld.js`), so the page doesn't stall meanwhile.
- The page draws with the dashboard's own `public/js/dashboard/liveview.js`, given hooks by `public/js/home/homelivedemo.js`.

## Moderation

`#/admin/rewinds` (**Moderation** on the admin page) lists the players who were flagged for cheating. Each has a **rewind**: a
3D recording of the moment, from some seconds before the flag to some after, that can be paused, slowed down and
looked at from anywhere. It needs mod 2.26.0 or newer with Liveview on in its config (`liveview`), since the recorder is part of Liveview.

**What makes one** (`kind` in the `rewinds` table):

- **An anticheat** (`anticheat`). The mod listens to the ones it knows by itself, and to Minecraft's own movement checks; for any
  other there's a console command and a line to match. [mod/README.md](../mod/README.md#moderation-2260) has the list. Each can be switched off.
- **A player** (`player`, or `staff` for a mod or admin) using `/mcstats flag <player> [why]`. A player can do that once an
  hour; mods and admins as often as they like. It can be for staff only, or off.
- **A recording** (`record`): mods and admins of a partner server record someone for 1 to 15 minutes, from the page or with
  `/mcstats record <player> <minutes>`.

Another flag on someone who's being recorded already is added to that rewind and never starts a second one.

The list scrolls in a box of its own. Its menu narrows it to one type of violation: every check that rewinds were flagged for (`checks`, so one flagged for two is under both),
flags by players, and recordings, each with how many there are among what's shown and searched for. On a network each rewind
says which server it happened on (`rewinds.backend`), in the list and at the top of its own page, by the name set on Admin → Network.

**Basic and partner servers** (`src/moderation/plan.js`). Which a server is goes by its tier, set on `/internals/servers` ([Usage limits](#usage-limits)):

| | Basic | Partner |
| --- | --- | --- |
| Length | 5 s before the flag, 5 s after | up to 120 s, split any way |
| Recording a player | no | 1 to 15 minutes |
| Kept | 7 days, 50 at most | 30 days, 500 at most |
| Size of one, at most | 12 MB | 64 MB |

A **saved** rewind is kept until someone deletes it (40 at most, or 450). Past the cap the oldest unsaved ones go first.

**Who can use it**: whoever has the **Moderation** permission ([Roles](#roles-who-may-do-what)), and staff by Minecraft name whose
account is connected. They review: say whether the player was cheating, leave a note, save a rewind, record a player. Deleting one and the
settings are for the server's admins (`canRun`). A mod gets this page and nothing else of the admin page. Nothing here
punishes anyone, and the player isn't told.

**Coordinates are hidden** unless an admin switches that off (`coords_hidden`), so a mod can't use a rewind to find a base. A
recording's own positions are measured from a point near where it was made. Where that point is in the world is a separate
field, which the API leaves out while coordinates are hidden, for everyone.

**How it's recorded** (`mod/src/main/java/dev/mcserverstats/rewind/`). The mod always keeps the last seconds in memory
(`Tape`: where everyone is every tick, as plain numbers in one ring, and for the last 30 seconds at most the mobs and things near them every
fourth tick, looked for once for players who stand together). On
a flag it opens a `Recording`, which is a viewer of Liveview's own hub whose camera is the player, and so gets the terrain, players, mobs,
particles and actions a Liveview page would, plus every inventory nearby and what's in every chest around (`Contents`: read a few slots
a tick, within one share of the tick for all recordings together, and again only where something changed). The server's thread only
reads the game; one worker thread writes it all down, the seconds before the flag first. It's sent
here in zipped parts of about a megabyte while it's made. [mod/PROTOCOL.md](../mod/PROTOCOL.md#rewinds-2260) has the format.

**LuckPerms groups** (`src/moderation/groups.js`). A rewind keeps the player's groups as they were (`ctx.groups`): all the ones they were put in from mod
2.28.0, their primary one, as last sent with who's online, from an older mod. A rewind made before groups were kept shows the one they're in now. The tags are in
the list, beside the name on a rewind's page, over players' heads and in its list of players (everyone else's is their primary group now). They don't need the LuckPerms
extension to be on. **What their group can do** lists each group's own permissions and then those of the groups it inherits from, as they are now; the mod (2.28.0) sends
them when they change, and they're kept in `group_perms`, for each backend apart. Only the Moderation API ever answers with them.

**Where it's kept.** The list, flags, verdicts and notes are in the server's own database (`rewinds`, `flags`, `staff`). The recordings
are in a **RewindStore**, a Durable Object of their own for each server (`src/moderation/store.js`), so megabytes of terrain never slow
down the pages' own database. The textures they're drawn with are kept there once and shared by every rewind.
Uploads come in on `/api/ingest/moderation` and `/api/ingest/rewind/*` with the mod's key; what a server may keep is checked again there.

**How it's played** (`public/js/dashboard/rewind.js`). The page unpacks the parts in the browser, then draws them with a second copy of
Liveview's renderer (`liveview.js?rewind=N`), told by hooks where everyone is at the moment being shown. There's one such copy, handed
from one rewind to the next, so going through a list of them is quick and their memory is let go. Under the picture a strip shows what a moderator
looks for: how far the player turned each tick, their clicks, their hits (red past 3.3 blocks, measured from
the eyes to the nearest edge of whoever was hit), their speed, and when they were off the ground. These are for a person to
judge: a laggy connection can make an honest player look strange, which is why ping and tick time are beside them.

## Usage limits

So that one server can't run up the Cloudflare bill for everyone, each has limits (`src/usage/limits.js`), by its **tier**: Basic, or Partner. There's no paid
plan. An ordinary server doesn't come near them, and a partner reaching one means something unusual is going on. They're counted in things an owner knows, each
standing for what it costs:

| | Basic | Partner | At the limit | What it costs |
| --- | --- | --- | --- | --- |
| **World caching** (stored now) | 500 MB | 2,000 MB | nothing is added; what's there is kept up to date | storage |
| **Liveview hours** | 50 | 400 | Liveview pauses: visitors see the cached world, admins are told why | an awake Durable Object, frames |
| **Page visits** | 50,000 | 1,000,000 | visitors' pages don't update by themselves (`MCS.slow`); members' do | requests, rows read |
| **Chat log lines** | 100,000 | 1,000,000 | what players say isn't kept; joins, deaths and the rest are | rows written |
| **Hours played** | ∞ | ∞ | no limit: playtime is always recorded, and only counted here | rows written |
| **Rewinds** | 300 | 5,000 | new ones are refused | rows, storage |

- **Weeks** run from Monday 00:00 UTC. World caching isn't weekly: it's what's stored now. Liveview hours are the time the mod's Liveview connection was open, however many
  watched, so one world can't have more than 168. Pages count when the page itself is opened by someone who may see it.
- **Counting** (`src/usage/meter.js`) is in the server's own object: `usage_days`, a number a day for each. Hours played come from `hourly.online_sum`, and the relays say
  what their copies take. A server with no Liveview socket or no visits writes nothing.
- **The tier and any limits of its own** are in the DIRECTORY (`server_limits`), changed only on [`/internals/servers`](#internal-pages); the object keeps a copy (`PARTNER`, `LIMITS`)
  and looks again every ten minutes, when it also puts what it has used in `server_usage`. `PARTNER` missing means it hasn't looked yet; the two first partners count as partners
  until then, since a Basic server's older rewinds are deleted.
- **Admin → Usage** (`#/admin/usage`, `src/usage/page.js`) shows all of it to the server's admins, with earlier weeks, and how to reach us: to become a partner, or for a higher limit.
- **Alerts**: an email at 90% and one at the limit, once a week for each (for World caching, once until it has been under 80%). To the owner, unless its admins pick everyone who's an admin, or
  switch them off (`USAGE_ALERTS`). On every page its admins have a note at the top (`#usage-note`), and once a week a box over the page when something has actually stopped.

## Live online list

The charts and totals come from the once-a-minute check (mcstatus.io plus the server mod's list, below). What's online
*right now* is live instead: the online badges, the **Online now** count and the pill at the top (on the Activity page,
and the Chat log's online bar) change within a second or two of someone joining or leaving (`src/live/presence.js`).

- The server mod sends each join, leave and server start/stop line with the chat log, and its full tab list whenever it
  changes (and every 20 seconds regardless). The server's own object hands both to another, `Presence`, which pushes the
  result to every open page over a WebSocket (`GET /api/live`, signed in like the rest of `/api/`).
- Each call from one Durable Object to another is a billed request, so `src/live/tell.js` only passes on what someone would notice: a list
  that changed at once, an unchanged one every other time, none while no page is open (`Presence` reads the stored lists when one opens, or when a
  whisper needs to know who's on), and whether the mod's web chat connection is up is asked once a minute while it is.
- New chat goes to open pages over the same connection, with the lines in it, so they don't ask for them: with joins, leaves and server
  lines at once, otherwise at most every 3 seconds, and not at all while no page is open. Only pages let in during the last half hour,
  and since the server's visibility, password or anyone's role last changed, are sent lines. Others are told to connect again, which checks who they are.
- A join line puts the badge up at once, with the time the player actually joined; a leave line takes it down. The tab
  list is the final word: whatever a line got wrong (one lost or sent late) the next list puts right.
- Hidden players are left out and other accounts are shown as the player they belong to, as everywhere else; the admin
  page's changes reach open pages at once.
- With no list for 75 seconds (the server asleep, the mod not running, or the connection down) a page goes back to the
  minute check's numbers, and keeps trying to reconnect (up to a minute apart). A shutdown shows as *Offline* at once.
- Cost: no database reads per page. The object sleeps between updates and keeps what it knows in its own storage; it reads
  the hidden players and aliases at most every 5 minutes and a newcomer's session start when there's no join line for
  them. A tab in the background lets go of its connection after 15 minutes (whispers reach it until then).
- The same connection also tells pages at once when new chat is logged (they fetch it then, with the 10-second check
  as a fallback), and when the server mod's web chat connection comes up or goes down (the message box says so).

## AFK time

The site tells the time players were really playing from the time they were on the server but away from their
keyboard, and shows who's AFK now (`src/stats/afk.js`; mod 2.17.0).

- **Who decides.** The server mod (`AfkTracker`), once a second for everyone online. A player is AFK after
  `afk_after_minutes` (5 unless the config says otherwise, 1 to 60) with no input of their own: the camera turning, a
  movement key, jump, sneak or sprint pressed or let go (Minecraft 1.21.2 and newer tell the server which keys are
  down; older versions only sneak), the hotbar slot or the stack on the cursor changing, a chat message or a command.
  Joining counts. Position doesn't, nor a key held down, nor swinging and clicking, so water streams, pistons,
  minecarts, a weighted key and an auto-clicker all leave a player AFK. (The game's own idle timer resets on movement
  and on every swing, which is why it isn't used.) Nobody is kicked or told anything in game.
- **How it reaches the site.** With the mod's list of who's online (`/api/ingest/online`): `afk_after` (seconds), and
  on each AFK player `afk: true` and `idle`, the seconds since their last input. `src/stats/online.js` turns that into the
  moment they stopped and keeps the same moment for as long as the mod goes on saying they're AFK. The Presence object
  passes it to open pages, so a badge turns to AFK, and back, within a second or two.
- **How it's recorded.** The minute check (`src/stats/poll.js`) writes each AFK player's stretch to the Tenant's `afk` table,
  shaped like `sessions` (`uuid, start_ts, end_ts`, both checks), and counts the AFK players in `snapshots.afk`,
  `hourly.afk_sum` (AFK player-minutes) and `hourly.active_peak` (the most on and not AFK at once). A stretch starts at
  the first check after the player's last input, not when the mod noticed five minutes later, so the checks already
  recorded since then are counted again with them AFK and those hours' figures rebuilt. Nothing else is changed:
  sessions, playtime and player counts are what they always were, and active time is worked out when read (a
  player's sessions less their AFK stretches; a check's players less its AFK ones). Hidden players' AFK time is left
  out as their playtime is, and the hourly gap fill rebuilds the AFK counts for the minutes it fills.
- **What reads it.** `/api/status` (`afk: { on, after, last }`, each online player's `afk` since-when, `last.afk`),
  `/api/leaderboard` (each player's `afk` seconds), `/api/snapshots` and `/api/hourly` (the columns above),
  `/api/afk` (everyone's stretches in a window, like `/api/sessions`), `/api/player/<uuid>` (`afk`), and the combat
  log (`afk` on a death whose victim was AFK then).
- **Turning it off.** Three places, from the whole server down to one chart. In the mod's config,
  `afk_detection=false`: the mod reports nothing. On the site, Admin → Server → **AFK time** (the `AFK` setting, `'0'`
  for off): nothing is recorded while it's off and every answer above is as if nobody was ever AFK; what was recorded
  before comes back when it's turned on again. And Admin → Layout & UI has an **AFK time** box on Right now, Players
  online, Daily activity and Leaderboard, which leaves it out of that section only. A server whose mod doesn't
  report AFK and never did has `afk.on` false, and its pages show none of this.
- **On the page.** Online now: "AFK" in place of "since …" on the chip, the name greyed (as heads, the head), after everyone
  who isn't AFK unless an admin switched that off (`AFK_LAST`), and, where
  an admin switched it on, the Online now tile's count. Leaderboard, Find a player, the player card and the player page: "AFK" in amber where
  "online" was. Leaderboard: **Hide AFK** (each viewer's own pick, kept in their browser, on at first) ranks by active
  time under "Played (active)"; off, each bar's paler end is the AFK part and each part says its length on hover.
  Players online: **Hide AFK** beside the key (off at first) draws active players only, and the tooltip always lists
  the AFK players apart. Daily activity as **Active vs AFK**, and a player's Activity chart: the paler top of each bar, with
  "active" and "AFK" in the tooltip (split by team or server, only the tooltip says it, so a bar never has two shades of every color). A player's page: AFK stretches on the Online strip, the total split under the tile, and each
  recent session's AFK time. The landing page doesn't show it.

## Vanished players

Someone vanished in game (`/vanish` in EssentialsX, or another plugin's) is hidden on the site too (mod 2.33.0, on Paper
and its forks).

- **An extension.** All of it is the EssentialsX Vanish extension (`essentialsvanish` in `src/pages/extensions.js`; it has no folder), switched on by
  itself by the first list with someone vanished on it. Where an admin has switched it off, `ingestOnline` drops the marks, and
  vanished players show and count like anyone else. What the mod does in game, their gear not being sent, and Liveview
  for visitors leaving them out stay the same either way.
- **Who decides.** The mod (`compat/Vanish`), by the "vanished" mark such plugins set on a player. It's looked at every
  second. A list with someone new on it waits half a second, as EssentialsX vanishes a silent joiner just after they join.
- **How it reaches the site.** `vanished: true` on their entry in the list of who's online. `modOnline` (`src/stats/online.js`)
  gives them apart from everyone else, so whatever counts or names who's on leaves them out without having to know.
- **What's recorded.** Nothing, for that time: no session, stint, AFK time or place in a check's count. The minute check keeps when it
  last left each one out (the `vanished` table), so coming back within a few minutes starts a new session instead of
  carrying the old one on. Blocks and mobs move their totals on but go in no hour (`src/stats/gamestats.js`), and the mod
  sends no gear until they're back. Chat, deaths, advancements, joins and leaves are logged when the game says them.
- **Who sees them.** This server's owners and admins, on the live list only: `Presence` sends their pages a `vanished` list beside the
  players, drawn as faded chips marked **Vanished** and in no count. Other pages aren't sent it, or told that it changed.
  Someone who comes back is "since" that moment. An admin's whisper from the site reaches them; anyone else's says there's no such player.

## Cracked or premium

Beside the status at the top of a server's pages is a tag saying whether players need a paid Minecraft account to join:
**Cracked** (anyone can, with an open padlock) or **Premium** (only paid Java Edition accounts, a shut one). Hovering,
focusing or tapping it opens a card that says what that means. `/api/status` gives it as `accounts` (`'cracked'`,
`'premium'` or `null`), from `src/stats/cracked.js`, kept 10 minutes in the cache table.

It's read from the players' UUIDs, not from the server's `online-mode` setting, so no mod change is needed and it's
right behind a proxy (where every backend says offline while Velocity or BungeeCord checks accounts). A server in
online mode gives each player their Mojang account's UUID, a random one (version 4); one in offline mode makes it up
from the name (version 3). One version-3 player among those seen in the last 30 days makes the server cracked; only
version-4 ones make it premium; Bedrock players through Floodgate (version 0) count as neither. With nobody seen in 30
days it goes by everyone it has seen, and with nobody at all there's no tag. Hidden players are left out.

## Networks

A network is several Minecraft servers behind a proxy (Velocity, BungeeCord) on one mcstats server; each of them is a
**backend** (`src/stats/backends.js`). Every backend runs the mod (2.18.0 or newer) with the server's key and names itself
with `backend=<name>` in `mcstats-chat.properties` (lowercase letters, digits, `_` and `-`, at most 24), which the mod
sends as the `X-MCS-Backend` header on every upload and connection. A server that never names one is the unnamed
backend `''` ("Main" on the page): every single server, and every mod before 2.18.0. More than one backend that
isn't hidden makes the server a network; with one, the pages show nothing of any of this.

- **Keys.** The server's key (made in setup) is the **shared key**: any backend may use it, and its `backend=` line says
  which it is. An owner can also make a **locked key** for one backend on Admin → Network (`api_keys.backend`); it
  sends as that backend whatever the config says, and can be replaced or removed alone. "Only servers with their own
  key" (`LOCKED_KEYS`, set only from that page) turns the shared key off. Making a new shared key in setup deletes only
  the shared key (`backend IS NULL`), never the locked ones. A key still names its server (`mcs_<server id>_…`), so
  the Worker finds the server the same way; `Tenant.verifyKey` says which backend.
- **What's kept per backend.** Who's on (`backend_online`, one row per backend; the merged list is what the minute
  check and the pages read, `modOnline` in `src/stats/online.js`); time on each (`stints`, alongside network-wide `sessions`,
  so moving from the lobby to survival doesn't end a session, and lobby time is playtime); each minute's count
  (`snapshot_backends`); and which backend each chat line, death, gear upload and advancement came from (a `backend`
  column on each). The table `backends` has each one's name and colour on the page, whether it's hidden, when it was
  first and last heard from, and whether it used the shared or a locked key.
- **Extensions' stats per backend.** What the extensions keep from the gear uploads (RPG profiles and money, PvP numbers, fishing) is
  each backend's own (`rpg_backends`, `rpg_money_backends`, `pvp_backends`, `fishing_backends`, `fishing_top_backends`, and a
  `backend` column on the history tables; schema v40), so a player's balance on one server doesn't replace another's. A player's page
  shows the latest, with the history from that same server. With a server picked in the top bar, an extension's routes read only that
  one's (`?backend=`), and never a hidden one's (`extensionScope` in `src/stats/backends.js`, the routes' `where`). Rows from before v40 that can't be matched to a server say `?`
  (`UNKNOWN_BACKEND`). The tables they came from (`rpg`, `pvp_stats`, …) are left as they were and no longer used.
- **Extensions for some servers only.** Under each extension that's on, Admin → Extensions has **Show for**: a button for each server,
  all on to start with (`EXTENSION_SERVERS`, `{ extension: [backends] }`; `extensionServers` in `src/pages/extensions.js`). It then reads only those
  servers' numbers, and with another server picked in the top bar it shows nothing: no tab, cards, Combat sections or leaderboard
  (`extHere` and `askExtension` in app.js). For several servers, its Combat leaderboard is one server's at a time, with a button for each
  that has numbers (`combatBoard`'s `servers`). What it reads from a player's gear comes from a server it's for (`fromGear`). One that switches itself on starts with the
  server that sent what it's for, and each other one is added the first time it sends the same; one an admin takes off stays off
  (`autoExtension`, `id@backend` in `EXTENSIONS_AUTO`). LuckPerms groups and EssentialsX Vanish are about the whole network
  (`everywhere: true`) and have no such choice.
- **Moving between servers.** The answer to a backend's online list names the players on it who came from another (`moved`;
  `movedHere` in `src/stats/online.js`): those another backend still lists, or said had left within the last minute (`backend_online.gone`).
  The mod (2.38.0) doesn't send them the "tracked by mcstats.live" message again. Without an answer within its 5 seconds, it does.
- **Messages from the whole network.** The mod's message to everyone every 15 minutes goes out on every backend at once (2.38.0:
  15-minute rounds of the clock, starting at a moment worked out from the page's address), logged by each under the same id
  (`notice-<round>`). The chat log so keeps it once, with `*` as its backend (`EVERYWHERE` in `src/stats/backends.js`), tagged **All**,
  and every backend's own chat has it too (`backendWhere`'s `everywhere`). A message sent from the website or Discord to all of them is kept the
  same way: only one backend logs it, and the server's object remembers for a minute that it went to all (`noteBroadcast`, `wasBroadcast`).
- **Reading one backend.** `?backend=<id>` on `/api/leaderboard` (from `stints`), `/api/snapshots`, `/api/hourly`,
  `/api/sessions`, `/api/chat`, `/api/chat/search`, `/api/combat` and `/api/combat/log` gives that backend's figures. On `/api/status`
  it does for the season's totals (players seen, time played; `backendTotals`), and on `/api/insights` for all of it (this week vs last week, new and
  returning players, the calendar, retention, regulars), where a player is new the first time they're on that backend. Both are kept in
  the cache by the backend's name, so they take only one the pages show (`shownParam`), and any other name is no filter.
  The top bar's server menu, beside the network's name in place of the status (app.js `setupBackendPick`; `syncServerPick` says how
  many are on each), sets it for the whole page, kept in the browser. With one picked the menu is in its colour and the bar is
  of its hue, about as dark or light as ever (`syncServerTint`; `NETWORK_TINT` is `'0'` when an admin switched that off on Admin → Network). The
  Activity page's cards are drawn in its colour in place of the accent (`.one-server` in style.css). The
  online list, chat log, death log and chips tag each thing with its backend, a player's page shows their time on
  each, and a leave on one backend followed within 15 seconds by a join on another is one "went from … to …" line.
  Online now as heads has a row for each server with anyone on (`syncOnlineList`). With all servers shown, Players online and Daily activity have a **By server** view: each backend stacked in its colour, from
  `/api/stints` (everyone's time on each backend that isn't hidden), and the Combat page's teams card, Kills and deaths over
  time, Leaderboard, Over time and Top PvP weapons each have **Total** and a button for each backend, which counts only what happened there (app.js `serverSwitch`).
  Players online also has **Server share**: each one's share of who's on, out of 100%, beside the **Group share** or **Team share** there may be.
  Which of these tabs Players online has is set in Admin → Layout & UI (the section's toggles): By server, Server share, By team and Team share are on to begin with, By group and Group share are off.
  Split like that, its key and tooltip give only the names; that they're 1-hour averages is said once, beside the range.
  Daily activity starts on By server on a network, else on By team or By group where there are some, else on Active vs AFK (`dailyMode`).
  A card offers only the backends with something to show on it this season, in the range picked or not.
- **The Chat log's tabs.** Between Players online and the log is a tab for each backend with how many are on it, and at the far right **All servers**
  (app.js `renderServerTabs`). They're the same pick as the top bar's menu (`BK`, `pickServer`), but switch in place, keeping to the time being
  read (`switchChat`). Opened with no backend picked, the Chat log shows the one with the most players (`openOnServer`); that isn't kept as a pick, so the other
  pages still show every server, and someone who picks All servers keeps it until they close the tab. Players online has that backend's players in its
  colour; on All servers it has each backend stacked (**By server**) or one line (**All**). Lines and chips have their server's tag only on All servers.
- **Web chat and Liveview.** Each backend has its own `ServerLink` (`link:<id>`) and `LiveRelay` (`live:<id>`); the
  unnamed backend keeps `server`, so a single server's objects are what they always were. A message from the website
  goes to the backend picked on the Chat log, or watched in Liveview (`backend` in `POST /api/chat/send`). On All servers only the server's admins can send:
  theirs goes to every connected backend, with `log: false` to all but the first so the chat log has it once. They're asked first
  (app.js `askBroadcast`), until they tick "Do not warn me again" or switch it off on Admin → Chat and deaths, where it can be set for every admin too
  (`src/live/broadcast.js`: `user_perms.broadcast_ask` over the `BROADCAST_ASK` setting). `/to <backend>
  <message>` sends to one from anywhere, unasked, and a whisper goes to the backend the player is on (Presence's `where`). Liveview shows
  one backend's world, picked in its bar (`?backend=` on every `/api/liveview` request). Two servers sending under
  one name keep replacing each other's link; `ServerLink` counts those swaps, and Admin → Network warns.
- **Seasons.** A season applies to every backend unless Admin → Server → Seasons sets "Applies to" one
  (`SEASONn_BACKEND`): that backend starts afresh in it, and the others carry on in the season before
  (`scopeSql`/`scopeBounds` in `src/stats/seasons.js` bound each backend's rows by its own season).
- **Discord.** On a network, relayed chat and event lines say which server they came from.
- **Admin → Network** (`#/admin/network`, `GET/POST /api/admin/network`): every backend with whether it's up, how
  many are on, its mod version and key; the top bar's tint; rename, colour, hide (still counted, not listed), forget (its data stays, and
  it comes back if it sends again) and add (to make its key before it's set up) for admins; keys and "only own keys"
  for owners.

## Server status lookup

The front page has a lookup anyone can use, like mcstatus.io's: type a Java or Bedrock server's address and see whether
it's up, its message of the day, players, version, software, mods and plugins. `GET /api/site/status?address=…&edition=java|bedrock`
(`src/site/status.js`) asks api.mcstatus.io, as each server's minute check does (`src/stats/poll.js`), keeps only what the page shows,
caches it a minute per address and allows 30 lookups a minute per visitor. The page (`public/js/home/home.js` "server status")
shows it in the dashboard's own parts: the Activity page's header (`.about-card` with the server's icon blown up behind it,
the message of the day in the game's § colors), tiles, who's on as head chips (faces cut from `GET /api/site/skin/<name>`,
the same as a server's own `/api/skin`, 240 a minute per visitor; lines of text a server puts in its player list are left
out) and cards for the details, mods and plugins. When the address has a public mcstats page, that page's own
`/api/status` and last week's `/api/leaderboard` add what it has recorded: players seen, hours played, the most at once,
cracked or premium, and the week's most played, with **View their page** beside it.

mcstatus.io sometimes calls a big server offline that isn't (they turn it away), so before saying so, or when it's busy,
api.mcsrvstat.us is asked too. The picture is the ping's; for a Bedrock server the Java server's at the same address; for one that's
offline the last it had (kept 30 days); then the one on its mcstats page; then the game's own for a server without one
(`textures/misc/unknown_server.png`). `/?server=<address>[&edition=bedrock]#status` opens the page with that
server looked up.

It also says whether the server has a public page here. The directory keeps a copy of each server's game address
(`MC_SERVER`, lowercased, without the default port: `cleanAddress`) in `servers.address` (directory migration 0015),
beside `servers.public` (0014, for /join). The server's object writes the address whenever it changes, when the server
is made, and once the first time it starts after the column was added (`syncDirectory` in `src/core/tenant.js`, which then
sets `DIR_SYNC`). A public, open server with that address is named outright; with none, public servers whose page address
or name holds the address's own name ("wysterncraft" in play.wysterncraft.xyz, `nameOf`) are offered as maybes. A
private or closed server is never named. test/site/status.test.js covers both, and the refusals.

## Whispers

Players typing in the Chat log can whisper with `/w <player> <message>` (or `/msg`, `/tell`, as in game); the box turns to
italics while typing one, and `/` then Tab suggests the command, then the names (in their team colors), the way the game
does. Whispers to you and the ones you send show in your log as the game shows them ("You whisper to …", "… whispers to
you: …"), and only to the two people in each (`src/stats/whisper.js`, table `whispers`).

- To a player in game: through the server mod (1.8.0 or newer), shown to them as `[Web] Name whispers to you: text`.
- To someone not in game who has the dashboard open: straight to their page (this works even when the server is off).
- In game, a `/w` to someone who's only on the dashboard reaches them there instead of "No player was found"; the mod
  knows who's on the dashboard because the `Presence` object sends it the list whenever it changes, and suggests those
  names (marked `<web>`) when you press Tab after `/w` in game. Whispers between two
  players in game are untouched, and not recorded unless admins see them all (below).
- **Admins can see all whispers** (`admins` in `WHISPERS`, off by default): everyone with the admin permission (not mods) gets every whisper in
  their Chat log, as "Alex → Bert: …". The mod (2.29.0) is told over the link (`{ type: 'whispers', log }`) and only then sends the ones between
  players in game (`players_whisper`, `PlayersWhispers.java`; kept with `via` `players`). Each whisper is kept with whether admins may see it
  (`whispers.admins`), so ones from before the switch stay between the two people in them, and switching it off hides them all from admins.
  `/api/live` only tells admins' pages there's a new one; they fetch it, which checks who they are again. Whoever whispers from the website is
  told admins see it, in the message box and on the whisper.
- A whisper that arrives while you're on another page shows as a note at the bottom of the screen.

## Missed checks (outages)

If a minute's check can't be recorded (the database refusing queries, or the status API and the server mod both
unreachable), that minute is lost: nothing else keeps it. The server mod keeps the chat it couldn't send and sends it
later, though, so once an hour (at :07) the Worker fills such gaps in from the chat log's joins, leaves and server
starts/stops (`src/stats/gapfill.js`): a check for each missing minute with whoever was on, sessions carried across the gap,
and the hourly figures recomputed. It waits until the chat log has caught up past the gap and the gap ended at least
15 minutes before, and looks back 2 days. The admin page's **Fill gaps now** runs it at once.

## Time nothing was recorded

`/api/status` carries `unrecorded` and `offline`, lists of `[from, to]` (`src/stats/silences.js`, cached for 5 minutes; past ones are remembered until something changes the past). A
*silence* is 10 minutes or more with no minute check from either mcstats or an import, from the earliest record on,
including the time since the last check. Part of a silence is **known offline** when every backend's latest `server`
line in the chat log at the start of it said the server was stopping, within 5 minutes of the last check: it stays
offline until a line says it started again, or until checks come back. (The mod sends "Server stopped" when the server
shuts down cleanly and keeps it on disk if it can't be sent, so a clean stop is reliable; a crash sends nothing.)
Everything else is **unrecorded**: a crash, the mod losing its connection, mcstats itself being down, the time after
a start while mcstats is still silent, and the gaps around and inside imported history (Plan never says when a
server stopped). Charts hatch unrecorded time and label it "Nothing recorded", the way they hatch the time before
the data starts; known-offline time is drawn as offline.

## Database reads

Each server's data is in its own object's SQLite, where Cloudflare counts every row read (and bills for them past
the plan's allowance). Each open dashboard tab refreshes once a minute, so those queries must read only what changed:
sessions by the `end_ts` index, combat updates by row number, the latest server start/stop by `chat_rare`, and the
season's player total and peak kept for 5 minutes in the `cache` table. A refresh reads under ~100 rows, however long
the season gets. New chat, asked for by pages and read for what's pushed to them, is read by row number too: left to choose, SQLite goes by the time or
kind index and reads the whole log each time, so those columns are written `+ts_ms` and `+kind` there, which rules their indexes out.
The [silences](#time-nothing-was-recorded) take every check ever made, so the ones found are kept in `cache` and only the checks since
are read, all of them again once a day. The two calculations that go through a year of sessions (`/api/insights` and Admin → Analytics,
Server) read them 5,000 at a time by the `end_ts` index, the last to end first (`eachSession` in `src/stats/insights.js`): in the order they
began, SQLite would sort them, and each row sorted counts as another row read. `test/stats/rowsread.test.js` counts the rows; [Performance](#performance) shows them for the live site.

## Hiding a player

A name in the `hidden_players` table is left out of the Activity and Combat pages as if it had never been on the
server: its playtime, its place in player counts, peaks and lists, its player page, its deaths. It covers everything
already recorded, and nothing more is recorded for it while it's listed. The chat log still shows its messages.
Nothing is deleted, so taking the name off brings back what was recorded before it was added.

Admins do this on Admin → Players (a player's **hidden** tick and its note). There's no command for it: the table is
in the server's own object, which only the dashboard reaches.

## Merging a player's accounts

On a server in offline mode a player who changes their name gets a new account (a new UUID). A row in
`player_aliases` merges the other account into the main one everywhere: playtime, player counts and lists, the player
page (both accounts' sessions, chat, gear and advancements), Combat and team colors. Like hidden players it applies to
everything already recorded and nothing is rewritten; delete the row and the accounts show apart again. Chat log
messages still show the name they were sent under (with the main account's team color). Admins do this on
Admin → Players, where a player's row lists the accounts that merge into it.

## Linking a server

`/new` has four steps: an account, naming the server (which makes it), linking, and sharing. The Link step has everything on one
page: the mod's download, where it goes, and a command to run on the Minecraft server, `/mcstats setup ABCD-1234`. It stays
there, the same each time, until the mod has sent something; then the page moves on by itself.

- **The code** (`src/accounts/linking.js`) is worked out from `SESSION_SECRET`, the server's id and a number (`setup_codes.n` in the
  directory), so it can always be shown again though only a keyed hash of it is stored. It works for as long as the server isn't
  linked, and for 24 hours after (`LINKED_FOR`), for a network's other servers. Then its owner can make another on the same step.
- **The mod** (2.39.0, `Setup.java`) sends it to `POST /api/ingest/setup` and gets `{ key, name, page, backend }`. Each Minecraft
  server gets a key of its own (`Tenant.addKey`), so a second one doesn't stop the first; the key it had before is sent along
  and stops working, unless it's a network's shared one. Only wrong codes are rate limited (30 in 10 minutes an address),
  since hosts put many servers behind one address. `POST /api/site/servers/<server>/key` still makes a key to put in the
  file by hand, for scripts and older mods.
- **Until then there's no page** (`isLinked` in `src/accounts/expiry.js`): a server's address shows its admins the server's own
  top bar with one tab, **Link mcstats.live mod**. Under it its owner has the Link step from `/new` (`linkPage`), and its other
  admins the command. Anyone else who may see it is told that it isn't linked yet (`src/pages/unlinked.js`). It isn't in the sitemap. The directory's
  `servers.linked_at` is when the mod first sent something, said by the server's own object (`syncLinked`).

To try the steps without signing in, run `wizard-preview` (`scripts/dev/wizard-preview.mjs`).

## Pages nobody uses

`src/accounts/expiry.js`, run by the hourly cron. Any upload from the mod stops it.

| | First email | Second email | Deleted |
| --- | --- | --- | --- |
| **Never linked** | 48 hours after the page was made | a day before | 7 days after it was made, and at least 5 after the first email |
| **Mod not heard from** | after 23 days | a day before | after 30 days, and at least 7 after the first email |

- The emails go to the owners who have accounts (`src/accounts/expirymail.js`), and replies to consoleempty@gmail.com (`REPLY_TO`). One that can't be sent is tried again each hour,
  and the date moves with it: nothing is deleted that wasn't emailed about twice.
- The server's own object keeps how far it has got (the `EXPIRY` setting), and checks for itself before it empties itself
  (`Tenant.expire`).
- The date is on `/new` and `/servers`, and for an inactive server's admins at the top of its pages from 7 days on (`MCS.expiry`).
- A server can be made **exempt** on `/internals/servers/all` (`server_limits.exempt`, and the object's own copy, `EXPIRY_KEEP`).
  It's then never emailed about or deleted; one that stops being exempt gets both emails first. The server from before servers had
  their own (`LEGACY`) is exempt until someone unticks it. One still being copied in is never deleted.

**Servers from before this** aren't emailed or deleted, and no date is shown for them, until someone who runs the site says so.
Those are the ones made before `expiry_from` (in the directory's `site_settings`) and never linked, and the ones whose mod had
already been quiet for 23 days then. To start with the first kind, which are all emailed on the next hourly run and deleted 5 days
later, or 7 after they were made if that's later:

```bash
npx wrangler d1 execute mcstats-directory --remote --command "INSERT INTO site_settings (key, value, set_by, set_at) VALUES ('expiry_old', 'unlinked', 'operator', unixepoch()) ON CONFLICT (key) DO UPDATE SET value = excluded.value, set_at = excluded.set_at"
```

`'unlinked,inactive'` starts both (an inactive one is deleted 7 days after its first email, as if it were on day 23). Both were started on 2027-01-01. Taking a kind out again stops new emails, but not servers already emailed.

## Getting the mod

The jars are in `public/downloads/` (kept in git, so a deploy from a push serves them): `mcstats-fabric-*.jar` is the
Fabric mod (`mcstats-chat-*.jar` up to 2.17.0, when it was renamed so the names say the edition), `mcstats-paper-*.jar` the Paper plugin and `mcstats-forge-*.jar` the Forge mod. People find them at
**`/mod`**: first "What does your Minecraft server run?" (Fabric, Paper or Forge, three cards; the pick is remembered in
the browser), then that edition's download, what
the server needs (read from the mod itself) and how it's linked. /new asks the same question on its Link step but
lists only the newest version's download and where it goes ([Linking a server](#linking-a-server)). On **Admin → Mod and commands** the edition starts on the one the
server needs (`modEdition` in `src/admin/admin.js`): what its mod says while connected (the WebSocket's User-Agent ends in
`Paper` or `Forge`; the uploads' names no edition and is never read as one), else what the status ping says the server
runs ("Paper 1.21.4", kept by `src/stats/poll.js softwareFrom`), else what the mod said when it last connected. Update notices
(on the page and in game) offer that edition's jar, with the other two a click away; when nothing says, the notice asks
which software the server runs. A jar for the wrong software doesn't load at all, so when the ping finds the server up
but nothing has come from the mod for 15 minutes (`modQuiet`), admins get a notice on every page saying so, with the jar
for each software. From mod 2.14.0 the mod can update itself, on a server whose owners or admins switched that on
(**Admin → Mod and commands → Updates**, the `MOD_AUTO_UPDATE` setting; off unless switched on, since it puts new code on
their server, and switching it either way re-sends the update message to a connected mod at once, `tellSelfUpdate` in
`src/live/link.js`) and whose config file allows it (`auto_update=true`; `false` in a new file from mod 2.37.0, so the website can't
switch it on by itself). Only then does the update message it's sent on connecting name the jar for exactly its Minecraft
version and edition, with its SHA-256 and the release's signature (`autoJar` in `src/mod/modupdate.js`, hashes from
`scripts/mod-info.mjs`, signatures from `scripts/sign-release.mjs`: mod/README.md → Signed releases), the mod downloads it and puts it in place of its own jar to start at the next restart, and
says how that went (`update_state`, kept by the link object), which the Admin page and the notice show instead of the
download steps (mod/README.md → Updating itself). From mod 2.15.0 it starts the new version at once, without a
restart, unless the release changes the mod's shell; then it waits for a restart, which `auto_restart=when_empty` lets
it do itself once nobody's on (the `note` and `restart` it reports say so). So a mod from 2.15.0 isn't shown the
update at all at first (`updatingItself` in `src/admin/admin.js`, the update's `auto.state` is then `soon`): for 15 minutes
from when the link object offered it the jar, or first knew of the release, or the connection last closed, or for as
long as the server is off, provided the version it runs has opened the web chat connection, a jar is built for its
game and software, and it hasn't said it can't. Switched off, the update is shown with the download steps, and
only what's already happened (a jar in place, starting now) is reported from what the mod said. Its downloads aren't counted. `/mod` is linked from the home
page (top bar, the closing section, the footer) and, on a server's page, from **Admin → Mod and commands** (for its admins)
and a small "Server owners: get the mod" link in the footer. Players never need it, and nothing else points them at it.
The Worker serves `/downloads/` itself so it can count jar downloads for the [site analytics](#site-analytics).

## Sign-in

Two things, separately:

- **Looking**: the server's join password, on `/join`, or its **join link** (`src/accounts/joinlink.js`). Either gives a
  cookie for that server's pages, good for 90 days from the last visit to them (`withViewRenewal` in
  `src/index.js` makes it again, once a day at most) or until the owner changes the password. An owner can make a
  server public instead. No account needed. `/join` is one form: the server's name (or its address) and a password,
  which is left empty for a public server (src/site/site.js `/join`, `serversForJoin` in src/core/directory.js, names before
  addresses, case and spaces at the ends aside). With no password it goes to the public server of that name (no two
  public servers may share a name: `publicNameTaken`, checked when a server is made, renamed or made public; the
  directory keeps a copy of each server's `PUBLIC` in `servers.public`, kept in step by the census), or to a private
  one the signed-in account is a member of. With a password it goes to the private server it's the password of:
  private servers' names needn't be unique, so the password picks among the few with that name, and a closed server
  is never found. If neither finds anything, it asks `GET /<server>/api/can-view` (src/index.js) at that address,
  which says yes when this browser joined with the password before (that cookie is only sent there). A private server
  nobody here may see gets the same answer as one that doesn't exist, and the form never shows a server's address. A join link is `/<server>/join/<token>`: opening it sets the cookie and
  goes on to `/<server>`, so the token doesn't stay in the address bar. A server has one link at a time; the token
  is kept as it is (not hashed) in the server's own object so admins can copy it again, and a link that no longer
  works leads to `/join`, which says so.
- **Being someone**: an **mcstats account**, an email address and a password (or a Google account: see
  [Sign in with Google](#sign-in-with-google-srcaccountsgooglejs)), signed in for the whole site at
  `/account` (**Sign in** at the top of any page leads there). One account is used on every server; what it may do on
  each is that server's own business (Roles, above). Someone who can look at a server becomes a **member** of it by
  choosing to (**Sign in** on its page, then "Continue as…"): it's asked for rather than automatic, because a server's
  owner can see its members' emails. People an owner added by email get in by signing in to an account with that
  address, without the join password.

**Your servers** (`/servers`, `src/accounts/myservers.js`): every account has its own list of servers, linked from the top of
the site's pages and from the account menu on a server's page. A server goes on it by itself when you make it, join it
with its password while signed in, or open it as a member; any server you can see can be added with **Add to my
servers** at the top of its page. Each row shows your role there and who's on now (asked of the server's own object,
which says nothing to an account that can no longer see it) and when you last opened it; the one you opened last is
at the top. The list is kept in the directory (`account_servers`); members from before it existed show up the next
time they open their server. **Saved** on a server's own page only takes it off the list, and it isn't put back by
itself afterwards.

**Removing** a server on `/servers` is leaving it (`src/accounts/closing.js`): your role there goes (owner, admin or member)
and it comes off your list. A server you only joined with its password, or a public one you added, just comes off the
list. Its only owner can't leave while other people are on it: they make someone else an owner first (Admin →
Roles). If the original owner leaves, the directory's `owner_email` moves to another owner. **The last person on a
server** (invitations nobody took up don't count) is shown a popup first, because removing it **closes the server**.
It stops at once: its pages, join link, mod key (and the mod's open connections) and the Discord bot. Its address
stays taken for 7 days, while whoever closed it can undo that from `/servers` (**Closing → Keep it**), getting back
the role they had. After that the hourly cron deletes it with everything it recorded, and its address is free for a
new server. Closed servers are left out of the site analytics. The server from before servers had their own
(`LEGACY`) can't be closed this way.

**Sending chat** also needs the email to be linked to a player on Admin → Players, or set to chat as Admin on
Admin → Roles (owners and admins without a player send as Admin anyway); anyone else sees the message box disabled with the reason.

**Players linking themselves** (`CHAT_LINK`, `src/accounts/chatlink.js`; Admin → Chat and deaths → Web chat) is off until an
admin switches it on. Servers where someone had already done it keep it on (Tenant migration 23). With it on, the message
box is a button for anyone with no player: signed out, it goes to `/account?next=/<slug>#/chat/link` and comes back;
signed in, it opens the steps: join the server, type `/mcstats connect <their email>` in game, click Connect when it
shows up here. That yes makes the account a member if it wasn't one. `#/chat/link` opens the chat log with the steps
showing, and `/account` lists each server's link and leads there. With it off, `/mcstats connect` is refused in game, except
for the server's staff by name (it's how they reach Moderation); links already made go on working. Who can chat is either:

- **Players who have been on this server** (as it comes): the command is typed on it, so linking proves it. It can be
  limited to some LuckPerms groups, by primary group; players an admin linked aren't held to that.
- **Anyone with a linked Minecraft account**: also the player an account linked itself to on *another* server. The
  directory's `player_links` has a copy of every link made in game, for this. It's looked up each time and never written into
  the server's own `player_accounts`, since that would let another server's word make someone staff. It gives only the
  chat log: no whispers. It never stands in for a player who's linked to someone else here, on the staff, or whose name a
  different player here has. Links from cracked servers (a made-up UUID, or a server with such players) count only with
  a second switch.

Making a member of someone shows the owners their email, and the page says so first. Making servers (`/new`) needs an account too.

### Accounts (`src/accounts/account.js`, `src/accounts/password.js`)

- **Making one** needs a 6-digit code emailed to the address (through Resend; it works once, for 10 minutes, and allows
  5 tries), with a link that carries the same code after the `#` of `/account`, which is never sent to a server. The
  code proves the address is yours; then you choose the password. This matters because access goes by email: an
  account for an address nobody proved would be someone else's access. **Forgot password** is the same thing: a code,
  then a new password, which also signs the account out everywhere.
- **Passwords** are never stored or logged. What's kept is PBKDF2-HMAC-SHA512 with a per-account random salt, 300,000
  iterations in all (three chained calls, because the Workers runtime allows 100,000 per call), then HMAC'd with a key
  derived from `SESSION_SECRET`, so a copy of the database alone isn't enough to start guessing. The parameters are
  written into each hash; a hash made with older ones is replaced at the next sign-in. A password needs 8 to 200
  characters and can't be one of the most common ones or the email itself.
- **Sessions**: the cookie (`__Host-mcs`: HttpOnly, Secure, SameSite=Lax) holds a random token and nothing
  else. It lasts 90 days from the last visit: opening a page or using the site renews it, in the directory and in the
  browser, once a day at most (`withRenewal` in `src/accounts/account.js`). The directory keeps the token's SHA-256 and which account it is, so nothing in the database can be used as a
  cookie, and a session can be ended from the server: **Sign out** deletes it, **Sign out everywhere** and a new
  password delete them all. (An ended session may still be honoured for up to 10 seconds, the time who's-signed-in is
  remembered in memory.)
- **Deleting it** (`src/accounts/deleting.js`): **Delete account** on `/account` first says what would happen, and a second
  button does it. The account leaves every server it's on, by the rules for removing a server: the only owner of a server
  with other people on it is refused until someone else is an owner, and a server it's the last one on closes and is
  deleted after 7 days (named before confirming, since with the account gone nobody can undo it). Every server is asked
  before anything changes, and the account's own rows go last. What a server recorded about the player stays; the role,
  the linked player and the email on its page views go.
- **Guessing** is slowed: a wrong password and an address with no account get the same answer, taking the same time;
  asking for a code says the same thing either way; sign-in tries are limited per email and address (10 in 10
  minutes), per email, and per address. Requests that change anything must come from the site's own pages (Origin and
  `Sec-Fetch-Site` are checked, and only JSON is taken).
- **Changing `SESSION_SECRET`** makes every password stop matching (it's part of the hash) and ends the viewer
  cookies. Everyone gets back in with **Forgot password**; nothing else is lost.
- **Before accounts**, signing in was an emailed code per server. Those cookies (`mcs_id`, `mcs_site`) aren't read any
  more, so everyone who was signed in that way is signed out and makes an account with the same email; their roles
  and servers are still theirs, since those go by email.
- **Signing in with Google** is the other way in (next section). An account made with Google has no password
  (`pw_hash` is NULL) until it sets one on `/account`, with an emailed code like "Forgot password"; a wrong password
  for it gets the same answer as any wrong password.

### Sign in with Google (`src/accounts/google.js`)

**Continue with Google** is on `/account` (signing in and making an account) and on the first step of `/new`. It's
OpenID Connect's authorization code flow, done by the Worker: no Google script is loaded on the pages.

- `GET /api/account/google/start?next=…` sends the browser to Google's account chooser, asking for `openid email
  profile` only, with PKCE (S256), a nonce, and a random state that's also kept in a signed, HttpOnly cookie for 10
  minutes (`mcs_g`, `Path=/api/account/google/`). Google sends the browser back to `/api/account/google/callback`,
  where the state has to match the cookie (so nobody can sign someone into an account of theirs with a link), the code
  is exchanged with Google (with the client secret and the PKCE verifier), and the ID token's issuer, audience, expiry
  and nonce are checked. It came straight from Google over TLS, which is why its signature needn't be.
- **Which account it opens**: the one that Google account is linked to (`account_logins`, by Google's `sub`, which
  never changes even if the Gmail address does); else the account with the same email, if Google says the email is
  verified, which then gets linked (and is told by email); else a new account with that email and no password. An
  unverified Google email is refused. A Google account is linked to one mcstats account at most, and an account has
  one Google account at most. Roles still go by the account's own email, whatever the Google account's email is.
- **On `/account`**, under **Ways to sign in**: **Link Google** (`?link=1`, signed in only) adds a Google account to
  the account that's signed in, even one with a different email; one another account already has is refused.
  **Remove** takes it off, once the account has a password. Linking emails the account, like a new password does.
- Afterwards the browser goes on to `next` (only ever a page of this site), or back to `/account?google=<what>` when
  something went wrong (cancelled, expired, unverified, taken…), which says it in words.
- GA4 gets a `login` or `sign_up` event with `method: google`: the Worker leaves a cookie for one page
  (`mcs_signed`, read and cleared by `public/js/analytics/track.js`), since it can't send the event itself.

**Setting it up** (once per site), in [Google Cloud Console](https://console.cloud.google.com). The name people see
on Google's screen is **mcstats.live** ("Sign in to continue to mcstats.live"):

1. Make a project (or use one), then **Google Auth Platform → Get started**: app name `mcstats.live`, a user support
   email, audience **External**, a contact email.
2. **Branding**: home page `https://mcstats.live`, Privacy Policy `https://mcstats.live/privacy`, Terms
   `https://mcstats.live/terms`, authorized domain `mcstats.live`. A logo is optional; adding one means Google reviews
   the branding first (it checks that you own `mcstats.live` in Google Search Console and that the home page names the
   app and links the Privacy Policy).
3. **Audience → Publish app**, so anyone can sign in (in Testing, only the test users listed there can). `openid`,
   `email` and `profile` are non-sensitive scopes, so publishing needs no app verification.
4. **Clients → Create client**: Web application, named `mcstats.live`. Authorized redirect URIs:
   `https://mcstats.live/api/account/google/callback` (and `http://localhost:8787/api/account/google/callback` to try it
   locally). No JavaScript origins are needed. Copy the client secret straight away: Google only shows it once.
5. Put the Client ID in `wrangler.jsonc` (`GOOGLE_CLIENT_ID`, it's public), and the secret in a secret:
   `npx wrangler secret put GOOGLE_CLIENT_SECRET`. Then push the `wrangler.jsonc` change, which deploys it.

Locally, add `GOOGLE_CLIENT_ID=…` and `GOOGLE_CLIENT_SECRET=…` to `.dev.vars`.

### Account pictures (`src/accounts/picture.js`)

The account's square in the top bar (and the top of `/account`) shows its picture instead of the first letter of its
email, when it has one. **Automatic** is the head of its Minecraft player (on a server's page, the player it is on that
server; elsewhere the one it was linked to most recently), else its Google profile picture, else the letter. Under
**Picture** on `/account` it can pick any of its players' heads, its Google picture, the letter, or **upload** one:
the browser crops it to a square and makes it 256×256 at most (WebP, or PNG/JPEG), and the Worker takes PNG, WebP or
JPEG only (checked by the file's first bytes) up to 200 KB, kept in the directory (`account_pictures`). Pictures are
only ever shown to the account itself: the uploaded one and the Google one (which the Worker fetches, so the browser
never asks Google) are served only to it.

Which player an account is on each server is that server's own business; the directory keeps a copy
(`account_players`) that's brought up to date when the account opens that server's Chat log or connects a player there,
and dropped when the player disconnects in game or an admin takes the connection away. Heads come from
`/api/discord/head/<uuid>.png` (src/discord/head.js), the same faces the Discord bot uses.

Cloudflare Access isn't used any more, and the mod no longer reads `access_client_id` / `access_client_secret`
(2.6.2); older config files may still have them, unused.

## Internal pages

`/internals/…` (`src/site/internal.js`, `src/site/insiders.js`, `public/internals.html`) are the pages for those who run the site, with a tab for each. Only the landing page's
top bar links to them (**Internals**, for accounts that may see one: `internals` in `/api/account/me`), and search
engines are kept out (`X-Robots-Tag`, a robots tag, and `/robots.txt`). `/site-analytics`, where the first of them was, goes on to `/internals/analytics`, and
everything at `/internal/…`, where they all were, to the same page at `/internals/…`.

| | |
| --- | --- |
| `/internals/analytics` | the site's own numbers ([Site analytics](#site-analytics)) |
| `/internals/performance` | how the site is doing on Cloudflare, and how much of the month's allowances is used ([Performance](#performance)) |
| `/internals/github` | who has been committing |
| `/internals/servers` | **Servers and limits**: every server with its tier and what it has used of its [limits](#usage-limits). Tier, single limits, and whether it's under **Our partners** on the landing page are changed here |
| `/internals/servers/all` | its second part, **Servers**: when each was made, linked and last heard from, its mod's version, and whether it's queued for deletion, why, and when its emails go ([Pages nobody uses](#pages-nobody-uses); asked of each server that could be, `withExpiry`). Ticking **Exempt** keeps one for good |
| `/internals/servers/partners` | its third, **Partners**: the order of the servers on the landing page, whether their banners have the cracked/premium lock, the addresses and links on them, and which are on `/join`. Seen and changed by the same accounts |
| `/internals/servers/messages` | its fourth, **Messages**: an email to a server's owners from mcstats.live (`src/site/messages.js`). Whoever writes it never sees their addresses, only how many it went to; replies go to consoleempty@gmail.com. Sending takes the right to change servers |
| `/internals/changelog` | **Changelog**: every commit, with its tags, and filters for time, website or mod, tag, and who. Whoever was given the page can change a commit's tags |
| `/internals/roles` | which accounts see which of these, and who may change servers: super admins only |

**Who gets in**: the super admins (`SUPER_ADMIN_EMAIL`), and the accounts they let in (`internal_access`), signed in to their mcstats account. Anyone else gets a plain **Not authorized** page
(403, with a link to sign in when nobody is), the scripts aren't served and the API says `not authorized`. `internals`, `internal`, `site-analytics` and `siteanalytics` can't be a server's address
(`src/core/directory.js`). With `DEV_NO_AUTH=1` on localhost, `DEV_EMAIL` counts as signed in, as everywhere else.

**Temporary links** (Roles → **Get a temporary link**; `/internals/link/<token>`) let anyone who opens one see every page but Roles, signed in or not, for 5 minutes to 48 hours from when it was made. They can't change
servers, limits, partners or the timeframes on Performance. The link is a random token, stored only as its hash with who made it and when it ends (`internal_links`, `src/site/insiders.js`). The token is kept in the `__Host-mcs-internal` cookie once opened, and checked on every request. An open page reloads itself when its link runs
out and gets **Not authorized**, as does anyone who opens the link after that. **Active links** under it lists every one that works, whichever super admin made it. **Revoke** ends one at once, and pages open from it notice within about 15 seconds (`/api/internal/link`). A link also stops when whoever made it is no longer a super admin.

**Private servers** are listed too, but by name, address and what they've used of their limits, which is all their objects send. Nothing else about them is there.

**The changelog** (`public/js/site/internal.js`) has each commit on `main`, those in a row by one person on one day in one panel, read from GitHub by the browser as GitHub stats does (no token, 60 requests an hour, kept in the browser and
asked for again after 5 minutes). **Changelog notes** under a commit are the bullets it added or changed in `CHANGELOG.md`, read from its diff when opened. Dates are in the reader's own time zone. A mod release links to its notes on GitHub. The filters are in the page's address, so a view can be linked to.

A commit's **tags** say which parts of the site it's about, each in a color of its own, and it can have several. **Edit tags** changes them for everyone who sees the page (`changelog_tags` in the DIRECTORY,
`src/site/changelogtags.js`); whoever only has a temporary link can't. Without a change there, commits up to 2027-01-01 have the tags they were given by hand (`REVIEWED` in that file), and later ones every part of the
site their first line mentions, or else the first one the rest of the message does (`TAGS` in `internal.js`). **Merge** and **Bug fixes** say what kind of commit it is, so they come last and only the first line counts for them.

**Our partners** on the landing page (`src/site/partners.js`): two banners were made by hand in `public/index.html`, marked with their server's id, and the Worker takes one out when it isn't
chosen. Their descriptions are the servers' own (Admin → Server), over the words in the page, which show only when a server has none; their icons, tags and links are the page's, and so are their addresses. Any other chosen server gets one made from its own name, icon, description and address, with its [cracked or premium](#cracked-or-premium) tag (none until players have joined). **Show cracked/premium locks** on the Partners page shows the tags on every banner; they're off until it's ticked (`site_settings` `partner_tags`). Only a public server's shows. Their order is `server_limits.position`. `/join` has them under its form, as small links to their pages: three, and the rest (12 in all at most) behind **View more…**. They're the landing page's, until others are picked (any public servers; `site_settings` `join_partners`). **Edit** beside a banner on the Partners page sets the addresses on it, each a label (any words, or none) and an address, 6 at most (`site_settings` `partner_ips:<server id>`), and its links beside **View their stats**, each its words and a web address, 4 at most (`partner_links:<server id>`); **Reset** goes back to the page's or the server's own. A change shows within a minute.

## Performance

`/internals/performance` ([Internal pages](#internal-pages); `src/site/performance.js`, `public/js/site/performance.js`) has what would otherwise take many pages of Cloudflare's dashboard. Every number is
Cloudflare's, from its GraphQL Analytics API. None of them is stored: answers are kept in memory for 1 to 10 minutes (the billing month for an hour), and an open page asks again every 2 minutes.

**The token**: the secret `CF_STATS_TOKEN`, a Cloudflare API token that can only read: **Account Analytics: Read** and **Billing: Read** on the account, and **Analytics: Read** on the mcstats.live zone. The account
and zone it asks about are `CF_ACCOUNT_ID` and `CF_ZONE_ID` in `wrangler.jsonc`. Set it with `npx wrangler secret put CF_STATS_TOKEN`, and in `.dev.vars` to see the page on a dev server (with the live
site's numbers, but no server names). Without the token the page says so. Without billing it goes by the calendar month, and without the zone it leaves out what failed.

- **24h allowances** are the limits on one request, object or database: the most reached in the last 24 hours, whichever range the charts show (a D1 database's size is what it is now). They come
  before the monthly ones because past them requests fail, however much of the month is left.
  Durable Objects' memory is measured for a whole isolate, which objects of one class can share (several servers' stats, say). The server named is the one whose object had the highest reading.
- **Monthly allowances** (`METERS`) are what Workers Paid includes and what more costs, copied from Cloudflare's pricing pages: when Cloudflare changes them, change them there. A Durable Object request is a call, an RPC or an
  alarm, or 20 incoming WebSocket messages. Worked out this way, the month to 2026-12-27 came to its invoice exactly ($5.15). Workers Logs' allowance isn't there, since the API doesn't say what's used.
- **Heading for** is what's used so far, and then the average of the last 7 full days for each day left. **Close** is 80% of the allowance by the end, or past it at the last 24 hours' pace. What's kept (storage) is billed by
  its average over the month, and is expected to stay as it is now.
- **An allowance's history** opens under its row: the last 31 days, 6 hours to a bar (Cloudflare gives them by the hour, at most 32 days at a time). Under it, a line of the share of the allowance used
  so far, by the hour, starts again at 0 with each billing month. What the oldest month had used before the chart begins is asked for apart (`before`); it isn't known for build minutes, so their line starts with the first month that begins in the chart.
  For what's kept the line is the share kept at the time. The two edges, the same on both charts, pick the timeframe the rate is worked out from (`frameOf`),
  to the hour and at least 3 hours. One dragged up to now keeps going until now. What's used then goes on at that timeframe's average, and the last 24 hours no longer make it **Close**; what's kept grows as much a day as it did
  in it. It's saved for everyone who sees the page (`performance_frames` in `site_settings`), and anyone given the page can change it or **Reset** it (not those who only have a temporary link). As the timeframe gets older than what Cloudflare gives, the part that's left
  counts; under 3 hours of it, it's the last 7 full days again.
- **Slow** is when the slowest 5% of requests took 1.5 times as long as the range's median, and at least 150 ms longer. **Failing** is 5 requests and 1% of them. What stood out happened at the same time, which doesn't prove it's the cause.
- **Failed** requests are those the Worker couldn't finish, or that got a 5xx. Only what visitors and mods asked for counts (`requestSource: "eyeball"`): Cloudflare logs a miss in the Worker's own cache as a 504, thousands a day.
- **By part and by server** goes by Durable Object. Cloudflare only gives a class's namespace id, so `PARTS` names them: a new class is "Other" until its id is added. An object's name can hold an address or an email, so
  names never leave the Worker, only the server's name that belongs to the id in them.

## Site analytics

`/internals/analytics` and `/internals/github` ([Internal pages](#internal-pages); `src/site/siteanalytics.js`, `src/site/census.js`, `public/js/site/site-analytics.js`) are mcstats's own
dashboard about itself, for the site's operators: the numbers a page-view tool like Google Analytics can't see,
because they live behind sign-in or inside each server's own objects. Nothing on the site links to it.

**Who can see it**: whoever was given the page on `/internals/roles`. They can look and press Refresh; only super admins set the time zone.

**What it shows**, over 30 days, 90 days, a year or all time:

| Section | What | Where it comes from |
| --- | --- | --- |
| Growth | The last 7 days against the 7 days before those, in percent: Minecraft players seen, about how many different ones, the same without imported history, active servers (a player was on), page views, accounts used, people (estimated) and devices. Players and servers are counted up to now; page views, accounts, people and devices are kept by the day, so theirs are the last 7 finished days, without today (`dayTile` in `public/js/site/site-analytics.js`); accounts and servers in total, as charts, servers split into active, never linked and inactive (as on Servers and limits; counts or shares, in an order kept in the browser; `servers_linked` and `servers_quiet` in `history`, which only know when each was last heard from); about how many different Minecraft players there had been by each day, as a chart, and again without imported history | players and active servers: each server's sessions, by the census (`d7` and `p7`, `week` in `aggregate`); different players: the census's sketches (`different`, with `own_d7` and `own_p7` for only what mcstats saw itself; the chart's `days` from each player's first day on each server, UTC); accounts: `accounts_active` in `site_snapshots`; page views: Cloudflare's daily count for the zone, UTC days, bots included (`pageViewWeeks` in `src/site/performance.js`, with `CF_STATS_TOKEN`); people: `gap:` counters in `site_counts`, and active accounts from each day's snapshot (`weekSeen`); devices: the same `gap:` counters (`weekDevices`); `accounts.created_at`, `servers.created_at` (whole history) |
| People | Devices by day, week and month (signed in, never signed in, opened a dashboard, new), an estimate of people, and devices on light vs dark (the site's theme and the system setting) | `site_counts` from `public/js/analytics/visit.js`; active accounts from `accounts.seen_day` |
| Accounts | Active today, this week, this month; what accounts are across servers (player only, admin only, owner only, mixed, in no server); servers per account; members invited by email with no account yet | the census, matched against `accounts` |
| Servers | Where setup stops: how far each server got in being linked: didn't get the mod, got it, ran the command, or linked (`setupStop` in `src/site/census.js`), for servers made in the last 7 or 30 days or all; from created to active (finished setup, mod connected, active in 30 days, 7 days, 24 hours, players on now); public or private, address set, Discord linked; members and Minecraft players per server; players (added up, and about how many different ones) and chat lines across the site | the census and the directory |
| Mod | Servers with the mod connected now and this week; versions in use (and how many are on the latest); Minecraft versions; downloads by day and by jar | the census (each server's mod connection), `site_counts` |
| Discord bot | Discord servers the bot is in (Discord's own count), how many are linked to a server, feeds switched on, Discord users linked to players | `GET /applications/@me`, `discord_guilds`, the census |
| Trends | Active servers, players this week, accounts active this month, servers with the mod connected, one point a day | `site_snapshots` |

"Active" for a server means the mod uploaded something or a player was seen (by the mod or by pinging its address)
in that time. Weeks run Monday to Sunday and months are calendar months, in UTC, everywhere on the page.

**GitHub**: the switch above the range goes from the site's numbers to the repository's: commits by person (a pie, by
day, week or month, added up over time, by weekday and by hour in the analytics' time zone), with stars and forks. By
day, the chart stops at 30+, and hovering over a day gives its real number. The
repository is public, so the page asks GitHub's API from the viewer's own browser, with no token and nothing going
through the Worker: 60 requests an hour from one address, 100 commits each. What it read is kept in that browser
(`sa-github` in localStorage), so opening it again only asks for the newest commits; it reads them all again once a week.
A commit counts for its author, and agents that commit as themselves are left out (`AGENT_LOGINS` in
`site-analytics.js`, and any GitHub bot). **Who committed** has a **People** / **Agents** switch: Agents splits every
commit by the agent it was made with, which is its author or the first agent among its `Co-Authored-By` lines
(`agentOf`), and a commit with neither is **Human**.

**The census**: every server's numbers are in its own Durable Object, so the site's totals are put together by
asking each one (`Tenant.census()`, plus its `ServerLink` for the mod's version and connection), 30 at a time,
oldest first, and keeping each answer in `server_census`. A cron runs it every hour (`17 * * * *`; servers not asked
in the last 50 minutes are asked again), reads the bot's Discord count, and saves the day's totals in `site_snapshots`. **Refresh**
on the page asks every server now; the page asks the stale ones by itself when it opens.

**Privacy**, which is the point of doing it this way:

- **Google Analytics** runs alongside this, on every page but the internal ones (the Google tag `GTM-P48FXVKN`, right after `<head>` in
  `public/*.html` and from `src/pages/gtag.js` on the pages the Worker writes; see [Analytics events](#analytics-events)). That's Google's tracking, not mcstats's: it sets Google's
  cookies, sends page views to Google and ignores Do Not Track and Global Privacy Control. Everything below is
  mcstats's own counting, which keeps none of that.

- **Devices** are counted without being told apart. Each browser keeps, in its own `localStorage` (`mcs_seen`), the
  day, week and month it was last counted (for any page, signed in, and a server's dashboard), and sends those back
  once a day to `POST /api/site/visit`; the Worker adds 1 to each period it's behind on and says what to remember.
  No id, cookie, IP address or user agent is stored, so nobody can be followed from one day to the next. Browsers with
  Do Not Track or Global Privacy Control, and automated ones, aren't counted. Whether a visit was signed in is
  checked from the account cookie, not taken from the browser.
- **Light and dark**: with its any-page count, a browser also says which theme the page is showing (dark, the
  default, or light, picked with the switch) and what the device's own system setting is. Each is counted once per
  browser per day, week and month, as `theme:<dark|light>:<d|w|m>` and `os:<dark|light>:<d|w|m>`, and shown on the
  page's "Light and dark" card. It's two words added to an already anonymous count, so it can't tell anyone apart.
- **People, estimated** = active accounts + devices never signed in ÷ devices per account (signed-in devices ÷ active
  accounts, at least 1). Private windows and cleared storage count as new devices; Do Not Track browsers don't count.
- **Active accounts**: the last UTC day each account used the site (`accounts.seen_day`, a day and not a time),
  updated on the first signed-in request of the day (`src/site/sitecounts.js`). The days before that were filled in once from the sign-ins
  still on record and the days accounts were made (`directory-migrations/0007_backfill_active_accounts.sql`), so active
  accounts reach back about 30 days further than devices, which can only be counted from the deploy on. The page marks
  periods where device counting began partway through with *, and its tiles say which period each number covers
  (accounts and servers all time; people and devices for the period picked beside Growth: today, the last 7 or 30
  days (the default), this week, this month or last month).
- **The last 7 and 30 days** count each device once, however many of those days it came back. With its first visit
  of the day a browser's stored day says when it was last counted, so the Worker counts how long it was away
  (`gap:<a|s>:<1..30>`, or `31` for longer or never); a browser seen in a window is one whose visit there reaches
  back past the window's start. Nothing new is sent or stored, and active accounts for those windows come from
  `accounts.seen_day`. Until the gaps cover the whole window (from 30 days after they began on 2026-12-02), the
  days before are filled in from the biggest day, week and month counters that fit, added up, and the tile says
  it's an estimate (a device seen in two of those is counted twice).
- **The census** has no names (of servers, players or members) and no emails: members come as keyed hashes of their
  emails (`emailTag` in `src/accounts/session.js`, keyed with `SESSION_SECRET`), matched against the accounts' own when the
  page is drawn and then forgotten.
- **Different players, estimated** (`src/site/playersketch.js`): someone on two servers counts twice in the players added
  up, so each server's census also has a HyperLogLog sketch of its players (ever, the last 7 days, and the 7 days before those),
  and what each day's new players changed in the first of them, which gives the Growth chart its whole history.
  A server with imported history sends those days a second time without it (`own_days`), for the chart of only the players mcstats saw itself, and
  sketches of the two 7 days without imported sessions (`own_d7`, `own_p7`), for the box that compares them.
  Their UUIDs are hashed with a key from `SESSION_SECRET` inside the server's own object, and only 4,096 small numbers
  leave it: no names, UUIDs or hashes, and nothing saying who plays where. Put together, the sketches give the number of
  different players, give or take about 1.6%. With the key, a small server's sketch could hint at whether one player is on
  it, so sketches stay in `server_census` and only the totals reach the page. An alt counts as another player, even where
  a server has merged them; on cracked servers the UUID comes from the name, so the same name on two of them is one
  player, and someone on a cracked and a premium server is two. The privacy policy describes this: change them together.
- **Downloads** of `/downloads/*.jar` count once per address and jar a day (browsers apart from curl, wget and the
  like); the address is only ever a hashed rate-limit key, never stored. Crawlers and resumed downloads aren't counted.

Counting starts when this is deployed: accounts, servers and Discord links have their whole history already, the rest
fills in from then on.

## Analytics events

Every page but the internal ones (`/internals/*`) loads the Google tag (`GTM-P48FXVKN`, first thing in `<head>`; `src/pages/gtag.js` for the pages the Worker
writes), except on a developer's machine: localhost, `.localhost`/`.test`/`.local` names and private LAN addresses
set `window.mcsDev`, which keeps the tag, `track.js` and `visit.js` quiet there (AGENTS.md). It's the tag Google Analytics made for the GA4 property `G-1J0SWWSYH3`, not a Tag Manager workspace, so
there's no Tag Manager account to set up: it sends page views, scrolls and outbound clicks by itself. `public/js/analytics/track.js`
sends the events below with `gtag('event', …)`, which the tag passes to GA4. The events say what kind of thing happened and where it
started, never who: no email, server name, server address, key or file name goes to Google.

| Event | When | Parameters |
|---|---|---|
| `cta_click` | a link to `/join`, `/new`, `/account` or `/mod` is clicked | `cta` (`join`, `create`, `sign_in`, `get_mod`), `ui_location`, `from_page` |
| `mod_download` | a mod jar's download button is clicked | `loader` (`fabric`, `paper`, `forge`), `mc_version`, `mod_version`, `ui_location`, `from_page` |
| `contact_click` | a way to reach us is clicked: the chips on the landing page and at the foot of a server's pages | `method` (`discord`, `email`), `ui_location` (`contact_admin_usage`, `contact_home`, …), `from_page` |
| `partner_click` | something on a partner's banner is clicked | `action` (`stats`, `website`, `address`), `ui_location`, `from_page` |
| `discord_add_click` | "Add to Discord" on Admin → Discord | `ui_location`, `from_page` |
| `usage_alert_click` | Admin → Usage is opened from a warning about a limit | `ui_location`, `from_page` |
| `login` | signing in works | `method` (`password`, `google`) |
| `sign_up` | an account is made (the code or the emailed link, then a password; or Google) | `method` (`email_code`, `email_link`, `google`) |
| `password_reset` | an existing account sets a new password the same way | `method` |
| `server_join` | the join form lets someone in | `method` (`password`, or `no_password` when the server's name was enough) |
| `server_create` | a server is made on `/new` | `server_visibility` (`public`, `private`) |

- **`ui_location`** is where the link was: a `data-where` on it or around it (`private_card` and `page_end` on the
  homepage), else `header`, `footer`, the section's id (`hero`), or `page`. **`from_page`** is `home`, `join`, `new`,
  `account`, `servers`, `mod` or `server` (any server's own pages).
- The last five events also carry the `cta`, `ui_location` and `from_page` of the last such link clicked in that tab
  (`sessionStorage` `mcs_from`), or `direct`. So a `sign_up` with `ui_location: header`, `cta: create` came from the
  header's "Link a server".
- Events fire after the server says yes, not on the button press, so a wrong password isn't a `login`. The page waits
  for the tag (at most 0.8 s) before moving on, and GA4 sends with a beacon, so the event isn't lost to the navigation.
- Not covered: join links (`/<server>/join/<token>` is a redirect from the Worker, before any page), and players added
  by email who sign in (that's a `login`). The site's own download count (Site analytics) also counts command-line
  downloads and browsers that block Google, so it's the one to trust for totals.

**In GA4** (analytics.google.com, property `G-1J0SWWSYH3`), the only setup there is:

1. **Admin → Custom definitions → Create custom dimension**, scope Event, for `ui_location`, `from_page`, `cta`,
   `method`, `action`, `loader`, `mc_version` and `server_visibility`. Parameters only show in reports once they're registered,
   and only from then on.
2. **Admin → Events** (after the events have arrived once, up to a day): mark `sign_up`, `server_create`,
   `mod_download` and `contact_click` as **key events**.
3. To watch events arrive: **Reports → Realtime** (a minute or so), or **Admin → DebugView** with the
   [Tag Assistant](https://tagassistant.google.com) extension on. Reports outside Realtime take up to a day.
4. Reports: **Explore → Free form**, rows `Event name` and `ui_location`, filtered to `sign_up` or `server_create`,
   shows which buttons lead to accounts and servers. A **Funnel exploration** of `cta_click` (cta `create`) →
   `sign_up` → `server_create` shows where people drop off.

## Local development

```bash
printf 'SESSION_SECRET=local-session-secret-0123456789abcdef\nEMAIL_DEV_LOG=1\nOPS_TOKEN=local-ops-token-0123456789abcdef0123\nCHAT_INGEST_TOKEN=local-dev-token-0123456789abcdef0123456789\n' > .dev.vars
npm run dir:migrate:local
npm run dev               # http://localhost:8787: Link a server; account codes are printed in this terminal
```

`EMAIL_DEV_LOG=1` prints emails instead of sending them. `DEV_NO_AUTH=1` (with an optional `DEV_EMAIL=`) lets
`localhost` into every server without a password or sign-in. To try the stats page with fake data: `npm run
db:migrate:local && npm run seed:local` fills the old single-server database, and `OPS_TOKEN=… JOIN_PASSWORD=… npm run
copy-tenant -- --url http://localhost:8787 --owner you@example.org --local` copies it into a server.

**Liveview locally**: add your `DEV_EMAIL` to `.dev.vars`, make the server at `/new` signed in to that account (so it's the owner's), then run the mod against the local
dashboard: in `mod/run/config/mcstats-chat.properties` set `url=http://localhost:8787/api/ingest/chat` and `token=`
to the `CHAT_INGEST_TOKEN` above, accept the EULA in `mod/run/eula.txt`, and `cd mod && ./gradlew runServer`. Then
open `http://localhost:8787/#/live`. Set
`pause-when-empty-seconds=0` in `mod/run/server.properties`, or the view freezes a minute after the server starts
with nobody on it. `wrangler dev` restarts the Worker whenever a file changes, which drops the view's
connections; the page reconnects by itself.

## Dashboard

**Wide mode** (`public/js/dashboard/wide.js`): the button at the end of the top bar, on screens of 1240px and up, lets a server's pages go from edge to
edge. It's kept for the browser tab (sessionStorage), on any page or server, until the tab is closed. An account can have it on by default at `/account`
(`accounts.wide`, `POST /api/account/wide`; the Worker puts it on the page as `window.MCS.wide`). The browser going fullscreen turns it on, and leaving fullscreen puts
it back; Liveview's own fullscreen doesn't count.

- **Header**: a tab for each page: Activity, Combat, Chat log, the extensions' own, Liveview for those who may see it, and Admin for
  admins, who can pin admin pages there too. When they don't fit, they scroll sideways and Admin stays in view. The footer has the
  **Season** menu. When the season has a roster, **IGN / Name** switches every player's name
  (leaderboard, online chips, charts' who-was-online, chat, player pages and cards) between their in-game name and their
  real name, with the other one on hover; the choice is remembered in the browser. On the leaderboard, names are in
  their team's color, and player pages show the team.
  **Find a player** (the search box beside it, or `/`) lists everyone seen this season, matching in-game or real
  names as you type (online players first when it's empty); picking one opens their player page.

- **Home**: an About header (the server's icon, name and description, once an admin has set one), live status and online players, stat tiles, players online over time, daily activity bars,
  leaderboard (bars in each player's team color; beside Busiest times it ends where that card does and scrolls in place past that, the next row fading out), and busiest hours as a week calendar (days across, hours down)
  that can show everyone, one group (or team) in its color, or all of them blended by their share, with everyone's average by hour of day as bars under it. How its switch offers them is
  Admin → Layout & UI's (the section's `v`, src/pages/layout.js `VIEWS`): automatic (the default: a button for each up to three, `HEAT_FEW`, and one
  menu between All and Mix with more), always a button for each, only All and Mix, always the menu, or no switch (everyone together). In Heads, a player on a team
  has their head's shadow in its colour. The players online chart adds a 1-hour moving-average trend line
  for ranges over 6 hours, switches to hourly average/peak for longer ranges, and its
  tooltip lists who was online. Its y-axis always reaches at least the most players ever online at once,
  so every range is drawn on the same scale. On a server whose mod reports it, all of these tell AFK time apart
  ([AFK time](#afk-time)).
- **Home, over weeks and months** (`src/stats/insights.js`, `GET /api/insights`, cached 5 minutes): **This week vs last
  week** (players, newcomers, sessions, time played, PvP kills, deaths and mob kills, the last 7 days against the 7
  before, or with Day picked, kept in the browser, the last 24 hours against the 24 before); **New and returning players** each day (a newcomer is someone on for the first time that day, merged
  accounts counted as one and hidden players left out), with how many of the last 7 and 30 days' newcomers came back
  another day; a **Calendar** of the past year's players a day; **Retention**: for each of the last six months'
  newcomers, the share still playing 1, 2 … 12 weeks on (each week is a share of those who joined at least that
  long ago, and pointing at it says how many they are; while a month still has newer players, a week needs at least 10
  who've got that far, so a line can move, or rise a little, until the whole month has); and **Regulars who stopped**: players who were on 8 or more of their
  last 30 days on, but not in the last 14. Days are counted in the viewer's zone. **Join addresses** (admins only,
  `GET /api/joins`, `src/stats/joins.js`): each session keeps the address its player typed to connect (mod 2.19.0, kept
  lower case without a port), and the card counts players, newcomers and sessions by address.
- **Player pages**: the name as chat shows it, totals, chat messages sent (total or today), **blocks mined and
  placed** (total or today; mod 2.19.0, `src/stats/gamestats.js`: the mod sends each player's totals from the game's own
  statistics every 5 minutes; `player_stats` keeps the latest and `stat_hours` what they grew by each hour, so
  "today" is counted from the viewer's midnight; the first numbers only set the starting point, and a total that goes
  down starts it again), an activity chart (hourly bars
  on a fixed 0–60 min scale for 24h, daily bars for longer ranges) with an Online strip and a Chat strip underneath, when they
  usually play, and recent sessions. The Chat strip has an orange line per message, a red diamond per death and a yellow star
  per advancement; clicking one previews it, with a button to open the chat log there. It opens on the last 24 hours. Player data is fetched when you
  hover a leaderboard row or online chip, so pages usually open instantly; otherwise placeholders show until it loads.
  On a network, blocks are what they have on every server added up (never a hidden one), or the picked server's. Some networks share the
  game's statistics between servers, which would count them once for each: `sharedStats` in `src/stats/gamestats.js` tells from the
  numbers, and then the highest one is the total.
- **Most blocks mined** (Activity, `GET /api/blocks/top`, `blocksBoard`): everyone's all-time count, in all and on each server of a network. Off
  until an admin shows it in Layout & UI, and hidden while the picked server has nobody who's mined.

- **Combat** (its own page): every death the mod logs, for the range picked at the top (all time by default; up to two
  days is drawn by the hour, longer by the day, and all time by the week once it's more than 400 days).
  `/api/combat` gives the season's deaths 50,000 at a time, and the page asks until it has them all.
  - **Teams** (with the Teams extension): with two teams on the scoreboard, one bar headed with both names ("Red vs Blue"). Left of the divider is every
    death of one: the ones no enemy caused (hatched), its own team kills, then the other's kills up to the divider. Right of it,
    mirrored, the other's deaths. With one team, or three or more, each gets a block of its own (see [Teams](#teams)).
  - **Kills and deaths over time**: stacked bars per hour or day (kills, other deaths), or running
    totals as lines. Kills are split by server while it shows all of a network's servers, and by team (with the Teams extension) while it shows
    one (or on a server that isn't a network). Admin → Layout & UI changes each: the section's `v` (by server, by team, not
    split) and `one` (by team, not split), `VIEWS` and `VIEWS_ONE` in src/pages/layout.js.
  - **Leaderboard**: each player's kills, deaths and K/D (kills ÷ deaths). Click a heading to sort by it,
    again to reverse; the sorted column is highlighted and the bar under each name follows it. The sort is remembered.
  - **Death log** (beside the page, foldable): every death message, newest at the bottom, as the game worded it, with a bar in
    the killer's team color; All / PvP / Other filters it, a row's time opens the chat log at that moment, and new
    deaths slide in as they're logged.
  - **Over time**: player kills, mob kills and deaths each day (or hour) on one chart, each on a scale of its own: the kills'
    on the left, mob kills' figures over player kills', and deaths' on the right, all counting in as many steps so they share their gridlines. Each line's key
    (Mob kills over Player kills at the left, Deaths at the right) switches it off and on, remembered in the browser;
    the last line on stays. Whether mob kills start on is **Mob kills by default** on Admin → Layout & UI (on unless it's unticked). Mob kills come from the game's statistics (mod 2.19.0, `GET /api/mobkills`, from
    `stat_hours`, or `backend_mob_hours` for one backend of a network, counted from that backend's last totals in `backend_stats`),
    so their line starts when the server first runs that version; on a server whose mod doesn't count
    them its key stays unticked and says why when pointed at.
  - **Top PvP weapons**: kills grouped by the item the killer held (`deaths.weapon_item`, mod 2.19.0: the item a
    death message names, else the killer's main hand, `air` for none, shown as Fists), with a weapon's custom names
    listed under it. Older kills, without an item, are counted in a note under the list.

  A kill is a death the game credits to another player (being knocked off a cliff counts). Deaths logged before mod
  1.4.0 are worked out from the message itself.

  A server that has never had the mod connected (`mod_ago` null in `/api/status`) and has no deaths recorded sees one
  message in place of the page: the mod records combat, with a link to /mod. The Chat log's empty state says the same
  there, or, once the mod has been connected, that messages show as players chat.
- **Player pages: egg and combat**: an **egg card** (servers with the Egg SMP extension only: what the player's egg does: passive, primary, secondary
  and their cost, from `public/extensions/eggsmp/eggdata.js`, plus its level and energy as the mod last reported them) and a **combat
  card** (kills, deaths, K/D and where that ranks, who they kill most, who kills them most, what else kills them, and
  their latest kills and deaths: like the chat log, the newest at the bottom with its time, a line where the day
  changes, and older ones loading as you scroll up).
  **Show the full in-game description** on the egg card unfolds the egg's item tooltip word for word as the game
  shows it, at the player's level and energy (either level can be looked at). It comes from `public/extensions/eggsmp/eggtips.js`,
  which `python3 scripts/egg-tooltips.py [path to the Egg SMP datapack]` writes from the datapack's own tooltip
  reader (`tools/generate_tooltips.py`); run it again when the datapack changes.
- **Custom items** (mod 2.5.0, any server with a resource pack): items and armor the server's resource pack draws
  its own way (a custom `item_model`, custom model data, a custom equippable asset, or a pack that replaces the
  game's own pictures) are drawn as players see them: the mod works out each one's look from the pack (the
  server.properties pack, Nexo, Oraxen or ItemsAdder's output, or `resource_pack=` in its config) and uploads just
  the pictures and models it needs, once each, when the dashboard asks (`POST /api/ingest/pack`, kept by SHA-1 in
  the server's own `pack_assets`, served at `/api/pack/<sha1>`: `src/stats/pack.js`). On the 3D model that means custom
  armor sets (including higher-resolution ones and dyeable layers), flat custom weapons and tools held as the pack
  holds them, full 3D item models (boxes, as the game reads them) in the hand or worn as hats, and player heads and
  mob heads on the head (a head's skin through `/api/skull/<id>`). Armor and named or MMOItems items also come with
  their in-game tooltips now.
- **Heads**: by name from minotar.net (mc-heads.net when that fails). A player whose uuid isn't a Mojang account's (version 4), as on a
  server that lets in cracked accounts, has the head of the skin their own server gives them instead: gear uploads keep its hash in
  `skins`, a page on a server with any asks for the list (`/api/skins`, `headImg` in app.js), and `/api/head/<hash>.png` cuts the head from
  the skin (`src/pages/heads.js`). That address is the same for every server, needs no sign-in and never reaches a server's object.
  An Eaglercraft player's skin (mod 2.41.0, `src/stats/eaglerskins.js`) is on no texture server, so its picture is kept in the server's
  own `skin_images` for as long as somebody wears it, and read at that server's address, with its access rules: `/api/worn/<sha1>.png`
  for the model and `/api/worn/head/<sha1>.png` for the head. The gear upload's answer asks for one that's missing, and it comes with the
  resource pack's files. One of Eaglercraft's built-in skins is `preset-<number>`, drawn as Steve or Alex: its picture isn't ours to serve.
- **3D player model**: player pages show the player in 3D with their skin, the armor they last wore (trims, leather dye
  and the enchantment shimmer included), their best weapon in the main hand (mace, then trident, sword, spear, axe,
  pickaxe, shovel; better material first) and, with the Egg SMP extension, their egg in the off hand (the one they carry, else their roster egg). It turns a
  little toward the mouse. Under it, the weapon's name is in the game's colors with its in-game tooltip on hover, and
  their egg is on the line below. With mod 1.9.0 or newer, each weapon and tool comes with its tooltip, enchantments
  included. Before that, a named item takes its colors and tooltip from the latest death message that named it (their
  own kills first), and other items use their rarity color (aqua when enchanted). The button next to the name lists every weapon and tool they carry; picking one puts it in
  the model's hand. On a network, the latest gear from each server is kept (`gear_backends`; `gearByServer` in `src/stats/gear.js`), and a
  menu in the corner of the model, with every server of the network, picks whose it wears (nothing, where none has come yet). It starts on the server picked on Admin → Network → Player pages (`GEAR_SERVER`:
  `=<backend>`, or `''`, as it comes, for the one the player has played on most); with no gear of theirs from it, on the most played that
  has any. Extensions' cards on the page go by the latest gear, whichever server it's from. Gear comes from the server mod (1.2.0 or newer); until a player has been on with it, the model
  shows just their skin and roster egg. Armor and item textures are read on demand from Mojang's official game client
  for `MC_VERSION` (in `wrangler.jsonc`; set it to the server's version) by `/api/mc/…`, so none of Mojang's files are in
  this repository. The skin is the one the server gives them (mod 2.13.0 sends its hash from their game profile, so a
  skin plugin's or an offline-mode server's skin shows as in game, through `/api/skull/<hash>`); with an older mod it
  comes from Mojang through `/api/skin/<name>`, by uuid only for a real Mojang account's (version 4) uuid and otherwise
  by name, since an offline-mode server's uuids mean nothing to Mojang. A head worn on the head is drawn in its skin
  (or, mod 2.13.0, the skin of the player it names), and a block worn there (a sea lantern) as the game's block model.
  Drawn with three.js, loaded only on player pages.
  Under the model is how many hearts they have, when it isn't the normal ten (`max_health` in the gear report, mod 2.40.0), for servers where
  a plugin gives and takes them. On a network it's the one on the server the model shows.
- **Advancements**: the last card on a player's page is the game's advancements screen for that player: a tab per
  category (Minecraft, Nether, The End, Adventure, Husbandry, plus any a data pack adds) with how many they have, and the
  tree laid out exactly where the game puts each advancement, with the game's frames (gold once earned), connecting
  lines, tab background and inventory-style icons, at twice the game's size. Hover (or tap) one for its title,
  description, and when it was earned or how far along it is; drag or scroll to move around. Every advancement shows,
  earned or not, except hidden ones, which appear once earned as in the game. The tree and progress come from the server
  mod (1.6.0 or newer; the card stays hidden until the mod has sent the tree). Icons are drawn in the browser from the
  game's own item models and textures (`public/js/shared/mcicons.js`, through `/api/mc/item/<id>.json` and `/api/mc/textures/…`),
  so blocks, chests, skulls and beds look as they do in an inventory. Trimmed armor shows its trim in its material's
  colors and in its own pattern's shape (the game draws every pattern alike in a slot): the shapes come from the
  Visual: Armor Trims resource pack by Thanos, CC BY-SA 4.0, served from `public/trims/` (credits in
  `public/trims/CREDITS.txt`).
- **Player cards**: clicking a player's name or head (in the chat log, the online chips, who was online) opens a small card:
  their name as chat shows it, online or last seen, messages and time played today, time played this week, a little
  graph of when they're usually on (the last two weeks, by hour), and a button to their page. The leaderboard still
  opens player pages directly, and ⌘/Ctrl-click opens the page in a new tab.
- **Time ranges**: each chart and the leaderboard has presets, a date picker (custom ranges show a temporary "Custom" option),
  and ‹ › to step back or forward by the current range (charts scroll sideways as they page). Players online
  defaults to the last 24 hours, and stepping back with ‹ pages through whole days (midnight to midnight).
  Its y-axis always reaches at least 10 players, so a quiet range doesn't stretch to fill the chart.
  A step scrolls the chart by exactly the time it moved, with the y-axis held still, also when that's less than a
  whole range (stepping forward to now after scrolling back a little).
  The leaderboard defaults to 1d (today since midnight; ‹ › steps a day at a time), and the other
  charts to the smallest preset that covers all the data so far. Anything before tracking began is hatched out.
- **Pinch to zoom**: on Players online, Daily activity, a player's Activity chart and the Chat log's graph, a trackpad
  pinch (or Ctrl+scroll, or two fingers on a phone) zooms the time range in or out around the point under the fingers,
  and scrolling sideways moves it along (`pinchZoom` in app.js). A scroll keeps the direction its first movement took
  until the wheel rests, so a sideways swipe that wobbles doesn't scroll the page and a page scroll passing over a
  chart doesn't move it. While the pointer is on such a chart, the page has `overscroll-behavior-x: none`
  (`html.no-swipe`), so a sideways swipe never turns into Chrome's or Firefox's Back/Forward gesture: Chrome lets
  only the first event of a swipe be cancelled, so cancelling the chart's own events isn't enough. The Chat log's
  graph zooms between half an hour and seven days; zoomed, it keeps its span as the chat scrolls past its edges,
  moving to put the chat's time in the middle, instead of going back to whole days.
- **Tooltips**: clicking what a tooltip is for (a bar, a cell, an item named in chat, an advancement) keeps it
  open where it is, so it can be read, scrolled and selected; a click anywhere else, or Escape, closes it.
- **Leaderboard**: keeps the height of the most rows seen for the current range size, so paging doesn't
  shift the page, and rows glide to their new ranks. Only the first 100 rows are drawn, and more as you scroll, since a big
  server's All time has thousands of players; the search looks through all of them. A range that takes longer than
  0.3 s to come dims the old rows under a bar ("Crunching the data…"). The bar is
  real: a range over two days is asked for in 4 pieces, over two weeks in 10 (`?piece=&pieces=`, cut by when sessions
  ended), two at a time; it fills as each one arrives, and the page adds them up. An answer for a range that's no longer picked is
  dropped.
- **Live updates**: about 20 seconds after each minute's check, the page refreshes in place (only while the
  tab is visible), with animations that are skipped when the system's reduce-motion setting is on.
- **Chat log**: the server's chat, newest at the bottom, loading older messages as you scroll up and new ones every
  10 seconds. Scrolled back to another day, that day's date floats at the top of the log (the Death log and a
  player's latest kills and deaths do the same). Accounts with the Chat permission can **send chat** from the box under the log, as their linked player or as Admin: it shows in game
  as `[Web] <name> message` (needs mod 1.3.0 and the server online; the box says when it can't send) and comes back into
  the log with a "web" tag. At most one message every 1.5 seconds and 8 per 30 seconds per player, 256 characters each.
  Above it, a players online graph follows the chat. Its cursor marks the time of the bottom message on screen,
  and the graph pages back a day when that time leaves its left edge. Beside it is who was online at that moment,
  as a grid of heads (name on hover, in the player's color) or a list of names; it starts on heads on a phone, and elsewhere on the list where the server is rarely above five players.
  Clicking the graph jumps the chat to that time. Names show as they do in game chat, with team prefixes and colors
  (exact on the light page, with a Minecraft-style shadow on pale ones; lightened where needed on the dark page). Deaths and advancements show the whole message in its
  game colors: a killer's name, a named weapon, the advancement's title. Deaths are highlighted in red, as are leaves.
  **Search** (at the head of the log, or ⌘F / Ctrl+F on the chat page) shows what it finds in the log itself, as you type: only the lines that match, newest at the bottom, with older
  ones loading as you scroll up and new ones added as they're said. Closing it (×, or Escape) takes the search and its filters off and puts the whole log back where it was. Its filters
  narrow it to message text or names only, one player, or one kind of message (chat, deaths, advancements, joins and
  leaves, or whispers for whoever can see some here: `searchWhispers` in `src/stats/whisper.js`). **Show in chat** on a line closes the search and goes to it in the whole log. When the server shuts down (the mod logs "Server stopped"), the status
  at the top says **Offline** until it's back. Chat, deaths and advancements you haven't seen yet are counted in red
  on the Chat log tab and in the page title, and on the jump button while you're scrolled up. The count is remembered in
  the browser, and a "New" line marks where they start when you open the page. Both the graph and the bar of who's online now
  (along the bottom, AFK players last and marked as in Online now on Activity) fold away, and the page remembers that. On a phone who's online starts folded into its count.
  **Need something custom?** under the log is only for the server's admins, and never on a phone; closed, it's back the next day, and a week
  after each later close. That's kept on the mcstats account (`/api/account/reach`, `accounts.reach_closed`), so one admin
  closing it doesn't close it for the others.
- **Liveview** (admins, and visitors if they're let in): see [Liveview](#liveview).
- **Theme**: dark by default on every device; the switch at the top picks light or dark and the choice is
  remembered in the browser.
- Times are shown in each server's `TZ_NAME` setting (UTC until it's set), or in each viewer's own browser zone
  unless `TZ_VIEWER` is switched off (it's on by default). Unless `TZ_PICK` is switched off, the footer has a Time zone menu where viewers pick the
  server's zone, their own or any place; the pick is kept in their browser (`localStorage` `mcs-tz`) for every server.
  Every time zone menu (the footer's, Admin → Server's, /new's) has a search box.
- What's "now" goes by the server's clock, not the device's: `/api/status` says the time (`now`), and app.js keeps how far
  the device is from it (`clockOff`), so a device set to the wrong time still shows who's online.

## Notes

- Who's online comes from two places, merged each minute: the server-list ping (through mcstatus.io), and the server
  mod's list of everyone in the tab list (mod 1.7.0 or newer, sent every 20 seconds and whenever it changes). The ping
  can leave players out: it names at most a sample, and players who turned off "Allow Server Listings" show as
  "Anonymous Player". Each check counts everyone either one names, once. While the mod's list is recent (75 seconds),
  the player count is that union and the server counts as up even if the ping fails; a mod shutdown report marks it
  down. Without a recent list it's the ping alone, as before, and while the server is up with nothing from the mod for
  3 minutes (`mod_ago` in `/api/status`, from `LAST_UPLOAD_AT`), the dashboard says the mod isn't connected and links
  to it.
- Minutes from before mod 1.7.0 where the server counted more players than it named can be filled in from the chat
  log's joins and leaves: `node scripts/legacy/backfill-presence.mjs` (a dry run that shows what it would do), then with
  `--apply`. It never names more players at a minute than the server counted then, pairs joins and leaves by name
  (ignoring case), skips hidden players, saves an undo file (`presence-undo-…-backup.sql`) first, and changes nothing
  on a second run.
- Time played is counted in 1-minute steps. A player missing for up to 3.5 minutes stays in the same session.
- Occasionally a check wrongly reports nobody online for a minute. When the same players are seen again within
  3.5 minutes, that empty (or offline) reading is replaced by the number of players whose sessions span it.
  Smaller dips are left alone, since someone may really have relogged.
- Usage on Cloudflare: each server's object wakes for its own alarm 1,440 times a day and writes a few rows per check (1 per player).
  The chat mod adds at most one request every 3 seconds while people are talking (one row per message), and an open
  Chat log page is sent new messages as they're logged, and checks that it missed none once a minute while it's visible (every 10 seconds while its live connection is down). The Combat page loads the season's deaths
  once, then only what's new each minute. Web chat uses one Durable Object holding
  the mod's WebSocket, which sleeps between messages (it wakes for the mod's ping every 30 seconds, about
  2,900 short wake-ups a day, so a connection lost in a deploy is noticed and remade).
  The live online list uses a second one (`Presence`), woken by the mod's reports (at least every 40 seconds or so while the
  server's up and a page is open) and holding the pages' WebSockets, which also sleep between updates. A page that hasn't pinged for 100 seconds is let go of, because messages waiting for
  one that stopped reading would keep the object awake. Liveview uses a third
  (`LiveRelay`), which only works while an admin or a visitor is watching (see [Liveview](#liveview) for what that costs).
  The Discord bot's posts (`DiscordRelay`), Moderation's recordings (`RewindStore`) and the copy of the world visitors see
  (`LiveCopy`) each have an object too, on the servers that use them.
