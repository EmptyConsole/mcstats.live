# AGENTS.md

Notes for coding agents working on mcstats. README.md is for the people who use mcstats (what it is, its features);
docs/HOW-IT-WORKS.md explains how the site works underneath (features in detail, deploy, security model); CHANGELOG.md is what changed, site and mod, by date; DESIGN.md is how it looks; DISCORD.md is the Discord bot; mod/README.md and mod/PROTOCOL.md are the server
mod and Liveview's wire format. This file is the map: where things are, how they fit, and what's easy to get wrong.

## Finished means shipped

Five rules that are easy to forget at the end of a task (the steps are under Shipping, below):

- **A push to `main` is the deploy; check it landed.** Cloudflare builds and deploys every push by itself (see
  "Deploying"). A change people would notice isn't done when it's committed, or even when it's pushed: it's done when
  it's live on mcstats.live. If your work changed anything the Worker serves or runs, commit, push, wait for the build
  and check the live site before you call it finished. Don't leave it for someone else to remember.
- **Every new mod version goes on GitHub Releases and Modrinth.** A mod release isn't finished until its tag `vX.Y.Z`
  is pushed and `node scripts/github-release.mjs` has published it, with its notes and all its jars, at
  https://github.com/EmptyConsole/mcstats.live/releases, and the Modrinth Action that the tag starts has put its jars on
  https://modrinth.com/mod/mcstats.live (see "Releasing the mod"). Every version in mod/CHANGELOG.md is on GitHub;
  don't leave a gap. Modrinth gets only the newest version at the time it can be uploaded: one that a newer version
  overtakes before it's up is skipped, never uploaded late (Modrinth would list it as newer). Don't fill those in.
- **The notes on GitHub Releases and Modrinth always match mod/CHANGELOG.md.** Every new release goes out with its entry on
  both. If you change an entry after it's out (jars for a new Minecraft version, a correction), update both in the same
  task: push, then `node scripts/github-release.mjs X.Y.Z` and `gh workflow run modrinth.yml -f versions=X.Y.Z`. Each
  updates the notes that differ. Check that both really show the new text, and tell the user if either doesn't.
- **If you made the version, getting it onto Modrinth is your job.** The Action does the upload, but don't assume it
  worked: after pushing the tag, wait for the run (`gh run list --workflow modrinth.yml --limit 1`, then
  `gh run watch <id>`) and read its log. Every jar of the version should say `uploaded` or `on Modrinth already`. If it
  failed or skipped jars, fix the cause and run it again (`gh workflow run modrinth.yml`) until the whole version is
  there. A run that ends with "daily upload limit was reached" didn't fail: Modrinth takes about 250 new versions a
  day, and the Action, every 6 hours, carries on by itself with whatever is newest then; say when it's expected to
  be done. If yours was overtaken by a newer version before it got up, that's expected: the newer one is the job now. Tell the user it's on
  Modrinth, or what's stopping it; never end a release without saying.

- **Every mod release is signed, with no exceptions.** Never tag, publish, upload or hand anyone a mod jar that isn't signed with the
  release key. Before pushing a tag, `node scripts/mod-info.mjs --check` must pass on the commit you're tagging: the tag starts the
  Modrinth upload, which uploads nothing of a version with a jar that isn't signed. The rules for the key are under Releasing the mod → Signing.

## What it is

mcstats (mcstats.live) is a free stats site for Minecraft servers: playtime, who's online, the chat log, deaths,
advancements, gear, a live 3D world view (Liveview) and a Discord bot. One Cloudflare Worker serves many servers;
each server sends its data with a Fabric mod, Paper plugin or Forge mod (`mod/`) and has its own page at `/<slug>`.

Note: We currently have Cloudflare Workers Paid

Plain JavaScript everywhere: no framework, no bundler for the front end, no TypeScript. The pages in `public/` are
served as they are; the Worker is bundled by wrangler.

## Layout

```
src/index.js            the Worker's entry: decides which server a request is for, checks cookies, routes.
                        The only file at the top of src/: everything else is in the folder for its part of the site

src/core/               what every server's request runs on
  tenant.js             Tenant, the Durable Object holding ONE server's data (its own SQLite); fetch, alarm, RPC
  schema.js             the Tenant's migrations (MIGRATIONS, append-only)
  tenantenv.js          builds the per-server `env` (DB, settings, scoped DO namespaces) that handlers get
  api.js                a server's API (/<slug>/api/...), run inside its Tenant
  directory.js          the DIRECTORY lookups, SLUG_RE, SITE_PATHS (the site's own top-level paths)
  limiter.js            Limiter DO: rate limits
  sql.js, cache.js, util.js   a D1-shaped wrapper over a DO's SQLite; cached slow figures; small shared helpers

src/accounts/           who someone is and what they may do
  account.js, password.js, session.js, auth.js    mcstats accounts, cookies, signed tokens
  roles.js              per-server roles and permissions (owner/admin/member, user_perms)
  google.js, email.js, picture.js   Sign in with Google; email through Resend; account pictures
  joinlink.js, myservers.js, closing.js   join links; "Your servers"; leaving a server and what happens when nobody's left
  deleting.js           deleting an account: leaving all its servers first, then everything of its own
  connect.js            connecting an account from in game (/mcstats connect)
  linking.js            linking a Minecraft server: the setup code, and the mod trading it for a key (/mcstats setup)
  expiry.js, expirymail.js   deleting pages nobody uses, after two emails (EXPIRY, site_settings expiry_from and expiry_old); isLinked
  chatlink.js           whether players may link themselves to chat, and links made on other servers (CHAT_LINK)

src/site/               the site's own API and pages, not any one server's
  site.js               /api/site/*: joining, making servers (/new wizard), keys, discard (Start over)
  status.js             the landing page's server status lookup
  home.js               the landing page's real example server (HOME_SERVER): its summary, and its chat's "may I talk"
  seo.js                search engines: sitemap, robots, which server pages may be indexed (INDEXABLE)
  internal.js, insiders.js      /internals/*: the operators' pages (analytics, performance, github, servers, roles) and who gets into which
  performance.js        /internals/performance: Cloudflare's numbers for the site (CF_STATS_TOKEN), its monthly allowances and where they're heading.
                        A new Durable Object class gets its namespace id in PARTS there
  changelogtags.js      the tags on /internals/changelog: the ones gone through by hand, and changing a commit's
  messages.js           emailing a server's owners without seeing their addresses (/internals/servers/messages)
  partners.js           which partner banners the landing page shows (chosen on /internals/servers)
  siteanalytics.js, sitecounts.js, census.js      the site's own analytics (operators only), hourly cron
  ops.js                operator-only routes (OPS_TOKEN) for scripts/legacy/copy-tenant.mjs and scripts/dev/fake-*.mjs

src/stats/              what a server records and reads back: ingest + reads per feature
  poll.js, gapfill.js   the per-server minute check (Tenant alarm) and hourly gap fill
  chat.js, combat.js, gear.js, advancements.js, online.js, pack.js, whisper.js   the chat log, kills and deaths, gear, …
  afk.js, joins.js, gamestats.js, perf.js, insights.js   AFK time, join addresses, the game's own counts, performance, growth
  backends.js, cracked.js   networks (several Minecraft servers on one mcstats server); cracked or premium
  groups.js             players' groups (ranks, staff, classes): from LuckPerms or MMOCore, or set by hand. Not teams: Combat never uses them
  teams.js, teamsync.js   the season's teams, only with the Teams extension; teams from the game (LuckPerms groups, MMOCore guilds/classes)
  seasons.js            seasons (SEASONn_START settings split the data by time; nothing is copied)
  aliases.js, hidden.js   merging a player's accounts; hidden players (taken out of the numbers when read)
  chatrules.js          the chat log's hide and show rules
  killformats.js        a server's own wording of kills and deaths, read from server messages only
  homesummary.js        what the landing page shows of its example server, worked out in that server's own object
  silences.js           when nothing was recorded (hatched on charts) and when the server was known to be off

src/usage/              what a server may use in a week, by its tier (Basic or Partner), so none runs up the bill for all
  limits.js             the metrics, both tiers' limits, weeks, and which tier a server is (PARTNER, LIMITS)
  meter.js              counting inside the Tenant (t.meter), what's over, the ten-minute check with the DIRECTORY, alert emails
  page.js               Admin → Usage

src/live/               the Durable Objects that hold WebSockets
  link.js               ServerLink DO: the mod's WebSocket, web chat into the game (chatRefusal, sendWebChat)
  broadcast.js          whether an admin is asked before a message goes to every server of a network
  presence.js           Presence DO: live online list and new chat pushed to open pages
  tell.js               what the Tenant tells Presence and asks ServerLink as uploads come in, and how seldom (each call is a billed request)
  liveview.js           LiveRelay DO: Liveview between mod and admins
  demo.js, demoseats.js the landing page's Liveview: its routes; eight live places and the line for them (in LiveRelay)
  democopy.js           LiveCopy DO: the copy of the world everyone else sees, and making it
  demokeep.js           keeps that copy up to date and adds what visitors look at, so live visitors get their ground from it too
  democonfig.js         the private home_demo setting (where the locations are: never in the repo) and shared numbers
  places.js             Admin → Liveview: a server's locations, what visitors may do, and how the copy is filled in

src/moderation/         Admin → Moderation: players flagged for cheating, and a 3D recording (a rewind) of each
  plan.js               what a Basic and a partner server get, and the server's own settings (MODERATION)
  groups.js             LuckPerms groups on rewinds, and what they may do
  ingest.js, store.js   what the mod sends; RewindStore DO, where a server's recordings are kept, apart from its stats
  moderation.js         the page's API; coordinates only leave when the server doesn't hide them
  staff.js              mods and admins by Minecraft name (Admin → Roles)

src/admin/              the Admin page's own routes
  admin.js, serveradmin.js, seasonadmin.js        Admin page actions
  analytics.js          a server's own page-view analytics (Admin → Analytics, Page); not the site's
  serveranalytics.js    its players over time (Admin → Analytics, Server): active players, cohorts
  funnel.js             and how far new ones get: a funnel whose stages the admin picks
  engagement.js         and the people in them: new players' first week, gained and lost, who to look out for, event times
  imports/plan.js       Admin → Import data: Plan's rows staged, previewed, cut against mcstats's own time, imported, removed
  export.js             Admin → Export data: row counts and paged reads of everything a server holds (never secrets or emails)

src/pages/              what the Worker puts on a page before it's drawn
  layout.js, look.js    a server's page layout (LAYOUT) and look (ACCENT, TAB_STYLE), put on the page by index.js
  unlinked.js           what's at a server's address until a Minecraft server is linked to it
  lang.js               the languages a server's pages can be in (LANG), and picking one from Accept-Language
  extensions.js         the extension registry (EXTENSIONS)
  mcassets.js           game textures/items served from Mojang's jar (allowlists for the landing page)
  gtag.js               the dev-safe Google tag snippet for Worker-rendered pages

src/mod/                what the Worker knows about the mod (the mod itself is mod/, at the top)
  modinfo.gen.js        GENERATED by scripts/mod-info.mjs from mod/ (never edit by hand)
  modupdate.js          is a server's mod out of date (from modinfo.gen.js and mod/CHANGELOG.md, "Urgent:")
  changelog.js          mod/CHANGELOG.md as data, for mod-info.mjs and the dashboard
  commands.js           the mod's /mcstats commands (COMMANDS_OFF)

src/discord/            the Discord bot (relay.js is the DiscordRelay DO; gateway.js is DiscordGateway, its online status, off 6 hours a day);
                        DISCORD.md → Pieces says what each file does

public/                 served as it is. At its top only the pages and what must be at the site's top:
  *.html                the pages; a file's name is its address (join.html is /join). stats.html is the dashboard
                        page (only served inside a server, by the Worker); index.html is the landing page; mod,
                        privacy, terms, security, account, servers, join, new and internals are the site's own pages
  style.css             every page's CSS (tokens and components: DESIGN.md)
  favicon.ico, robots.txt, og.png   where browsers, crawlers and link previews look for them

public/js/dashboard/    a server's pages
  app.js                the whole server dashboard (~10k lines), one file, sections marked /* ---------- x ---------- */
  wide.js               wide mode: the top bar's button, fullscreen, and the page's width before it's drawn
  tenant.js             runs before app.js on a server's page (reads window.MCS, which the Worker puts there)
  admin-data.js         Admin → Import data and Export data (sql.js, fflate), loaded only when an admin opens them
  liveview.js           Liveview's page (three.js); also draws what visitors see and, as liveview.js?rewind=N, rewinds
  motion.js, meshing.js, livecache.js, solid.js   its parts: even movement; drawing sections in workers; the terrain a browser
                        keeps; walls that stop a visitor's camera
  visit.js              the Liveview tab for a server's visitors, around public/js/home/homelivedemo.js
  moderation.js, rewind.js   Admin → Moderation and the player for its recordings, loaded when they're opened
  dummy.js              made-up activity for /?dummydata
public/js/home/         the landing page: home.js, home3d.js, homefoot.js, and homesky.js, its sky (day and night), also
                        behind /join, which wears its footer too; homepixels.js, the colors of its click particles. Its Liveview: homedemo.js picks between the real
                        server's (homelivedemo.js) and a made-up world (homelive.js, homeworld.js, homeexample.js)
public/js/site/         site.js, the site pages (/join, /new, /account, /servers); site-analytics.js, performance.js and
                        internal.js, the operators' pages' scripts (served only to operators: wrangler.jsonc says how); internalpixels.js,
                        the colors of those pages' click particles
public/js/shared/       used by more than one of those: ui.js (shared helpers), particles.js (the pixels a click or drag gives off), player3d.js (the 3D player),
                        mcfont.js and mcicons.js (Minecraft's font and tooltips; items drawn as in an inventory slot)
public/js/analytics/    track.js and visit.js, on every page (Analytics, below)
public/icons/           the favicons and the home-screen icon (all but favicon.ico)
public/i18n/<code>.js   a language's dictionary for the dashboard, keyed by the English it replaces
public/partners/, trims/   partner banners on the landing page; armor trim patterns (credits in trims/CREDITS.txt)
public/extensions/<id>/     extensions: extension.js/.css for the page, optional server.js bundled into the Worker
public/downloads/       released mod jars (counted by the Worker, so not in run_worker_first's exclusions)

docs/BENCHMARKS.md      what the mod costs a server (CPU, memory, network), measured by scripts/dev/bench-mod.mjs; raw numbers in docs/benchmarks/
docs/HOW-IT-WORKS.md    how the site works underneath (was the README): deploy, isolation, every feature in detail
brand/                  images for outside services, not served: the logos (the 120×120 Google sign-in logo),
                        discord/ (the bot's banner, and emojis/ that scripts/discord/emojis.mjs writes),
                        modrinth/ (the mod page's screenshots)
directory-migrations/   D1 DIRECTORY migrations (servers, accounts, sessions, site analytics, site_settings)
migrations/             the OLD single-server D1 database's migrations. Frozen: nothing reads it at runtime
mod/                    the Fabric mod (mod/versions/<mc>/), Paper plugin (mod/paper/<mc>/) and Forge mod
                        (mod/forge/<mc>/, a Gradle build of its own), Java, Gradle
scripts/                what builds, checks and releases, at its top: mod-info, mod-release, sign-release, github-release,
                        modrinth-release, zip (reads a file out of a jar), i18n-check, egg-tooltips.py (their names are in the mod's source and every dictionary)
scripts/dev/            for trying things on a dev or test server: fake-network (+ fake-liveview), fake-analytics, fake-plan,
                        wizard-preview, test-chat-ingest,
                        bench-mod (+ BenchJfr.java: a real Paper server with and without the mod; about an hour)
scripts/discord/        setting the Discord app up: commands, emojis, setup (npm run discord:*)
scripts/legacy/         the old single-server database's tools: copy-tenant, roster-sql (+ roster.example.json),
                        seed-fake, backfill-presence. Kept for the record; nothing new goes here
test/                   vitest inside the Workers runtime; helpers.js (makes servers, cookies, keys) and setup.js at
                        its top, the tests in folders named like src/'s (core, accounts, site, stats, usage,
                        live, moderation, admin, pages, mod, discord) plus extensions/ for the extensions' own
.github/workflows/      modrinth.yml, the Action that puts a mod release on Modrinth
```

### Where a new file goes

Keep the tops of folders short: a new file goes in the folder for its part of the site, not beside index.js or the pages.

- **Worker code**: the `src/` folder for what it's for (the list above). A feature that records or reads a server's
  data is `src/stats/`; an Admin page's routes are `src/admin/`; anything about accounts or who may do what is
  `src/accounts/`. Make a new folder only for a new part of the site with several files of its own, as the Discord
  bot has. Durable Object classes are exported from src/index.js and named in wrangler.jsonc by class, so a file
  can move without a migration.
- **Tests**: `test/<the same folder name>/<what>.test.js`; an extension's in `test/extensions/`. helpers.js and setup.js
  stay at the top of `test/`.
- **Page scripts**: `public/js/<part>/`, and in `shared/` only when more than one part loads it. Add the folder to
  `run_worker_first` in wrangler.jsonc if it's new. A new top-level folder in `public/` also goes in `SITE_PATHS`
  (src/core/directory.js), after checking no server already has that address.
- **Pages** stay at the top of `public/`, since the file's name is the address, and need a line in `SITE_PATHS`.
- **Scripts**: `scripts/dev/`, `scripts/discord/` or `scripts/legacy/`; the top of `scripts/` is only for what
  `npm test`, the build and a release run.
- **Images for outside services** (store listings, the Discord app, sign-in screens): `brand/`. Nothing but the docs,
  the config files and the folders belongs at the top of the repository.
- Moving a file: update its imports, then every mention of its path in comments and docs (`git grep` the old path;
  CHANGELOG.md and mod/CHANGELOG.md are history and keep the old ones). A file in `public/` changes address when
  it moves: add the old address to `OLD_FILES` in src/index.js.

## How a request flows

1. `src/index.js` decides the server once: from the path (`/<slug>`) for pages, or from the mod key
   (`mcs_<server id>_…`) for `/api/ingest/*`. A server named in a body or query string is always ignored.
2. It checks cookies (`proof()`): the viewer cookie (joined with the server password, `Path=/<slug>`) and the
   site-wide account cookie `__Host-mcs`. What they prove goes to the Tenant as the `X-MCS-Who` header.
3. The Tenant (`src/core/tenant.js`) works out access (`access()`: an account is nobody on a server until it's a member),
   builds `env` with `tenantEnv`, and calls `handleApi` (src/core/api.js) with the `/<slug>` stripped.
4. WebSockets and game textures are handled in the Worker (`HERE` in index.js), passed straight to that server's
   Presence/LiveRelay/ServerLink object.
5. Everything else falls through to `public/` (wrangler `assets`). `run_worker_first` lists the static files that
   skip the Worker, a folder at a time; a file missing from that list still works, it just runs the Worker first.
   `/js/site/` is listed by file, never as a folder: site-analytics.js, performance.js and internal.js in it are only for operators, and the Worker
   must see the request to check. The scripts' and icons' old addresses (`/app.js`, `/favicon.svg`) redirect to
   where they are now (`OLD_FILES` in src/index.js); leave that in place.

Isolation is the core rule: every per-server DO is named by the server's id (`scoped()` in tenantenv.js turns
`idFromName('server')` into that id). Never add a code path that lets one server reach another's object or data.
test/core/isolation.test.js guards this.

## Data and migrations

Three different stores; know which one you're touching.

- **Tenant SQLite** (per server): stats, chat, deaths, gear, roster, members, settings. Schema in
  `src/core/schema.js`: add `{ v: next, up(sql) {...} }` at the end of MIGRATIONS, written to be harmless if
  re-run (IF NOT EXISTS, `hasColumn` checks). Never edit a migration that has shipped. They run when the object
  starts, so a deploy migrates each server lazily.
- **DIRECTORY D1**: which servers exist, accounts, sessions, Discord guilds, site analytics counters,
  `site_settings`. Add a new numbered file in `directory-migrations/`. Apply it to the live database with
  `npm run dir:migrate:remote` before pushing the code that needs it ("Deploying"); tests apply them in
  test/setup.js. Locally: `npm run dir:migrate:local`.
- **DB (old D1, `migrations/`)**: legacy single-server data. Don't add to it.

Server settings (`MC_SERVER`, `TZ_NAME`, `EXTENSIONS`, `EXTENSION_OPTS`, `LAYOUT`, `ACCENT`, …) live in the Tenant and are
whitelisted by `SETTING_RE` in src/core/tenantenv.js; a new setting must be added there. `PUBLIC_SETTINGS` in tenant.js
are the ones anyone with access sees.

Site-wide settings (e.g. `analytics_tz`) live in DIRECTORY `site_settings`. Site analytics days are counted in
that zone (`siteDay(env, ts)` in src/site/sitecounts.js, cached ~60 s; call `forgetSiteTz()` after changing it).

Real player names (rosters) never go in the repo. They're kept in each server's Tenant and edited on Admin →
Players. The `roster-*.json` files (gitignored) and `npm run roster:*` (scripts/legacy/roster-sql.mjs) wrote to the
old single-server database, which nothing reads any more.

## Who may do what

- Per-server roles: `owner`, `admin`, `mod`, `member`, each a starting set of permissions (src/accounts/roles.js). A mod has
  Moderation and nothing else of Admin; staff by Minecraft name (src/moderation/staff.js) never get more than that either. Admin checks
  always ask "admin *of this server*".
- Super admins (site operators) are `SUPER_ADMIN_EMAIL`. They see all of `/internals` and let others into its pages (`internal_access`); they alone make a server a partner.
  On a server they're like any account: only the role its own list gives them.
  Nobody can change or remove an owner.
- Chat from the dashboard: `chatRefusal()` in src/live/link.js distinguishes `signed_out`, `not_member` and `blocked`;
  the composer shows a different message for each.

## Front end conventions

- `public/js/dashboard/app.js` is one big script, no modules. DOM via `el(tag, attrs, ...kids)` and `sv()` for SVG. Hash
  routes: `#/` (Activity), `#/player/<uuid>`, `#/chat`, `#/combat`, `#/live`, `#/admin/<section>`, and extension
  pages `#/<extension id>`. Routing is near "routing & refresh".
- Times show in the server's zone (`TZ_NAME`), via the time helpers at the top of app.js. The place-based time zone
  picker (a searchable list by region, "Use mine", the time there now) is in "Admin → Server: the time zone"; the site
  analytics page has a copy.
- Languages (src/pages/lang.js, docs/HOW-IT-WORKS.md → Languages): visitor-facing words in app.js go through `L('English text', { vars })`,
  counts through `Ln(n, 'one form', 'other form')`, and stats.html's words are translated at startup. A new or
  changed string needs an entry in every `public/i18n/*.js`; `npm test` runs `scripts/i18n-check.mjs`, which lists
  what's missing, unused or has the wrong `{placeholders}`. Don't wrap user content (names, chat, server text) in
  `L()`, and keep `'en-US'` wherever formatted output is parsed back. The admin pages say theirs through `LA()`/`LAn()`, from
  `public/i18n/admin/<code>.js` (loaded only for a server's admins); Liveview isn't translated.
- Groups and teams are two things (docs/HOW-IT-WORKS.md → Groups, Teams). Charts and names are split by one of them, never both:
  `splitBy()` and `namesBy()` in app.js pick teams where the server has them, else groups. Those toggles appear only when there's more than one.
- Follow DESIGN.md for colours (tokens on `:root`, light and dark), the 2px shape system, type and motion.
  Respect `prefers-reduced-motion`.
- The logo is always square, never with rounded corners, to fit the rest of the design: on the pages (`.logo` in style.css), the favicons
  (`public/favicon.ico`, `public/icons/`), `public/og.png` and `brand/mcstats-logo.png`. Change them together.
- The landing page (`/`) shows one real public server (`HOME_SERVER` in wrangler.jsonc), with its owner's agreement:
  every number, chart, chat line and fight comes from one summary of it (src/stats/homesummary.js) holding only what a
  signed-out visitor sees on its own pages. It reuses app.js's classes and builds pieces the way app.js does, but never sets `window.MCS`
  (its data is `window.MCS_HOME`). Its Liveview is the dashboard's liveview.js in demo mode (`window.MCS_LIVE_DEMO`), so a
  change there reaches both. **The locations' coordinates are private**: they're only in the live DIRECTORY's
  `home_demo` setting; never put them in code, tests, docs, commits or anything a page is sent (but its own admins' pages, and visitors' once those
  admins switch **Show coordinates** on: src/live/places.js).
  Its game textures come only through the allowlists in src/pages/mcassets.js (`TEXTURE_RE`, `FOOT_BLOCKS`, the home
  list); a new texture 404s until it's allowed there.
- three.js is loaded from jsDelivr at a pinned version (`three@0.170.0`). Keep versions pinned.
- Browsers cache JS/CSS hard. When checking a change in the preview, reload with
  `fetch(url, {cache: 'reload'})` for the changed files or a hard reload.

## Extensions

Optional per-server features (eggsmp, advancements, teams, luckperms, mmocore, wysterncombat, wysternfishing, wysternclasses, vaultmoney, boltpractice, essentialsvanish), called **extensions** everywhere: Admin →
Extensions (`#/admin/extensions`), the code, the stored settings (`EXTENSIONS`, `EXTENSION_OPTS`, `EXTENSIONS_AUTO`),
API fields and `/extensions/` paths. They used to be called add-ons; the old names still work (docs/HOW-IT-WORKS.md → Extensions
lists how: a Tenant migration, layout ids, a redirect from `/addons/`, API aliases, `window.MCS_ADDONS`). Don't add
new code that uses the old names, and don't drop those compatibility paths. To add one:

1. Make `public/extensions/<id>/` with `extension.js` (pushes `{ id, setup(api), …hooks }` onto `window.MCS_EXTENSIONS`;
   the hooks are documented in app.js under "extensions") and usually `extension.css`.
2. List it in `EXTENSIONS` in src/pages/extensions.js (`name`, `about`, `scripts`, `styles`, optional `options`,
   `server`, `layout`). `layout` gives its sections on the site's pages and any page of its own to src/pages/layout.js; its
   extension.js gives the same, with names, as a `layout` property, so Admin → Layout & UI can arrange them.
3. Worker-side routes go in `public/extensions/<id>/server.js`, imported in src/pages/extensions.js. It's bundled, never served
   (public/.assetsignore). Routes answer only where `hasExtension()` is true.

On a network each can be for some servers only (`EXTENSION_SERVERS`). Keep what each server sends apart (a `backend` column, `gear()`'s
third argument), read it with the `where` a route is given, never add two servers' numbers together, and add the route to `BK_PATHS` in
app.js so it follows the server picked in the top bar. `everywhere: true` in the registry is for one that's about the whole network.

`teams` and `luckperms` have no folder: the dashboard and src/stats/ have what they switch on.

The Worker injects only the extensions a server has switched on, so other servers never load them.

## The mod

- Java, Gradle, JDK 25. Fabric (`mod/versions/<mc>/`), a Paper plugin (`mod/paper/<mc>/`) and Forge (`mod/forge/<mc>/`,
  its own Gradle build, run by `./gradlew build`) for every Minecraft version from 1.20.1, from shared source with a
  preprocessor (`//#if PAPER`, `//#if FABRIC`, `//#if FORGE`, `//#if MC >= 1.20.5`). Version differences go in
  `dev.mcserverstats.compat` (`Compat`, and `ItemData` for item components vs. NBT) or `mod/versions/renames.txt`.
  A change to shared code means rebuilding every edition; mixin targets are strings, so check them with javap.
- The mod is a **shell** and a **core** (mod/README.md → Updating itself) so a newer version can start without a
  restart. The shell (`dev.mcserverstats.shell`, `src/fabric`, `src/paper`, `src/forge`, `src/mixin`) reaches the
  rest only through `Shell.core()` and must never name a core class: add a method to `Core` (and `CoreMain`) instead.
  Changing the shell package means bumping `Shell.API` if the core depends on it, then
  `node scripts/mod-info.mjs --accept-shell`; `npm test` fails until then.
- `npm run build:mod` builds every edition and Minecraft version (Forge through `forgeBuild` in mod/build.gradle) and
  copies the jars into `public/downloads/`, then regenerates src/mod/modinfo.gen.js. Build folders are gitignored; the jars
  in `public/downloads/` are kept in git, every version's, so admins can still pick an older one.
- It needs JDK 25. If `java` isn't found, Gradle's own toolchain cache may have one:
  `JAVA_HOME=$(ls -d ~/.gradle/jdks/*25*/jdk-*/Contents/Home | head -1) PATH=$JAVA_HOME/bin:$PATH npm run build:mod`.
- The mod is versioned with semver; the website isn't (see Versions and the changelog). A mod release bumps
  `version` in mod/gradle.properties, adds an entry to mod/CHANGELOG.md, and adds a summary to CHANGELOG.md. Then
  `node scripts/mod-info.mjs` regenerates src/mod/modinfo.gen.js. `npm test` fails if that file is stale
  (`mod-info.mjs --check`).
- The mod doesn't follow redirects, so `/api/ingest/*` and `/downloads/*` are never redirected.

## Testing

- `npm test`: the mod-info check, the i18n check, then vitest inside Miniflare against the real Worker and DOs. Each file gets
  fresh storage. Bindings for tests are in vitest.config.mjs (`SUPER_ADMIN_EMAIL` is `operator@example.org`).
- test/helpers.js: a made server counts as linked (`{ linked: false }` for one that isn't: it has no page). `accountCookie(email)`, `call(path, {method, body, cookie})` (origin `https://mcstats.test`,
  redirects not followed), `makeServer(slug)`, `newKey(server)`.
- Add a test for every new route or permission rule, including the refusals (stranger, non-member, viewer).
- A test file sits in the folder named like the `src/` folder it's about (test/accounts/, test/stats/, …), or
  test/extensions/ for an extension's. One file can be run alone: `npx vitest run test/core/addresses.test.js`.

## Local development and preview

- `.dev.vars` and the commands are in docs/HOW-IT-WORKS.md → Local development. `EMAIL_DEV_LOG=1` prints sign-in codes in the
  dev server's output. `DEV_NO_AUTH=1` (+ `DEV_EMAIL=`) lets localhost into every server.
- `.claude/launch.json` has `mcstats-dev` (port 8787, `--test-scheduled`, so `/__scheduled` runs the cron). Use
  the preview tools with that name rather than starting wrangler by hand.
- To sign in locally without email: insert an account and a session in the local DIRECTORY; the cookie
  `__Host-mcs` is a random 43-character base64url token whose sha256 hex is `sessions.token_hash` (see
  `accountCookie` in test/helpers.js).
- wrangler dev restarts the Worker on every file change, which drops WebSockets; the pages reconnect. It doesn't
  rebuild for an extension's `public/extensions/<id>/server.js` (it's under the assets folder): restart the dev server
  after changing one.
- Never load analytics on dev hosts: see Analytics below.

## Versions and the changelog

CHANGELOG.md (at the root) is one timeline of everything users would notice, website and mod, newest first, by
commit. mod/CHANGELOG.md is the mod's own, versioned and more detailed.

**The website has no version number.** Only one version of it is ever live, so a number would tell no one
anything. Its changes are listed by commit, with their dates. Don't add a version to package.json.

**The mod uses semantic versioning** (`version` in mod/gradle.properties), because servers run old jars and the
dashboard tells them to update whenever the number is newer than theirs:

- **Patch** (2.5.1): only fixes things.
- **Minor** (2.6.0): adds something. An older mod keeps working with the website, without the new feature, and the
  new mod works with a website that doesn't know about it yet.
- **Major** (3.0.0): server owners have to do something or it stops working: a config or key change, a protocol
  change (`/api/ingest/*`, mod/PROTOCOL.md) an older mod or website can't handle, a dependency they must install,
  or a feature they relied on removed. Ask the user before making a major release.
- Every change to mod source that ships in a jar gets a new number, however small. Never rebuild jars under a
  number that has already shipped (this happened to 1.8.0, 2.0.0, 2.3.0 and 2.4.0, and to the Paper plugin's first
  jars, numbered 2.4.0). Fabric, Paper and Forge share the number.

Operators read `/internals/changelog`, which lists every commit on GitHub (public/js/site/internal.js reads them), each headed
by its commit message (commits in a row by one person on one day share a panel), with the lines it added to CHANGELOG.md under **Changelog notes**. So the commit message is
what they see first, and a change's bullets belong in its own commit. A commit's tags are the parts of
the site its first line mentions: start it with the page's name ("Chat log: …") and name the others it's about ("Combat: on a network, …"). They can be
changed on the page. When it fixes something, say so there ("fixed", "no longer"), for the **Bug fixes** tag. A new part of the site gets a line in `TAGS` there and its id in `TAG_IDS` in src/site/changelogtags.js.

How to keep CHANGELOG.md:

- **Each commit has a `###` heading**: its first line, word for word. If you amend or reword the commit, change its heading too.
  Never add to an earlier commit's bullets: a new commit gets a new heading, even for the same feature.
- **Commits in a row by one person on one day share a `##` section**, with how many there are when it's more than one:
  `## 2026-12-26 · ShyGuyGameDev · 5x commits` (their local date). When the top section is yours and today's, put your commit first in
  it and raise the count; otherwise make a new section above it. `npm test` checks the count, so check it after a rebase too.
- **The section names the person who made the commits.** The name is their GitHub username
  (`gh api user --jq .login`), not their git name: `ShyGuyGameDev` (commits as ShyGuy), `HFang1012` (Fang Hai Sen) or
  `automagicle`. It's always the person, never the agent: don't put Claude, Cursor or any other tool there. If you
  can't tell who it is, ask the user. Someone new gets a color in `COLORS` in public/js/site/internal.js.
- Each user-visible change is a bullet under its commit's heading, written in that commit, under `#### Website`, `#### Mod X.Y.Z` or
  `#### Discord bot`. Write for the people who use the site, in the commit-message voice. A commit with only internal changes
  (tests, refactors, jars, docs for developers like this file) isn't listed.
- The entries under `# By day`, at the end, are from before this and stay as they are.
- A website feature that needs a newer mod says "(needs mod X.Y.Z)".
- Something that stops working the old way, so server owners or members must act (a removed feature, addresses
  that change with no redirect, a step they must take), gets a `**Breaking:** what and what to do` line straight
  under the commit's heading. Website breaks are rare; ask the user first, as for a major mod release.
- A mod release: the source commit's message starts with "Mod X.Y.Z:", so its heading does too, and its `#### Mod X.Y.Z`
  part has a line or two of summary and a link to its entry in mod/CHANGELOG.md
  (`[Details](mod/CHANGELOG.md#250-2026-11-29)`). The full entry goes in mod/CHANGELOG.md, written for server
  admins: src/mod/changelog.js parses it and the dashboard and the mod show it to them, so keep its format (`- `
  bullets under `###` headings, `**Urgent:**` for urgent releases). The entry's heading is `## X.Y.Z (YYYY-MM-DD)`, with no name:
  scripts/github-release.mjs finds the notes by it. Above it goes `# YYYY-MM-DD · Name`, or, when the top one is already yours and
  today's, raise its count (`# 2026-12-22 · HFang1012 · 7x releases`) and put the entry first under it. The whole release, in order, is under Shipping → Releasing the mod.

## Shipping

- Work on `main`. A collaborator pushes too: `git fetch` and rebase before pushing.
- Only commit your own changes. If the tree has someone else's uncommitted work, stage your hunks only
  (`git add -p` or `git apply --cached`); don't stash, autostash, commit or discard theirs.
- Order: commit (with its CHANGELOG.md bullet) → `git fetch` and rebase → `npm test` → push (which deploys, below)
  → check the live site. A mod release adds steps; see "Releasing the mod".
- CHANGELOG.md often conflicts on rebase, since both of you add at the top: keep both sections, each with its own commits and count. If
  a collaborator released the mod meanwhile, take the next version after theirs.
- Commit messages are a short summary of what changed for the user ("Site analytics: pick the time zone days are
  counted in, by place"), not of the code.

### Deploying

**Pushing to `main` deploys.** The repository is connected to Cloudflare Workers Builds: every push to `main` is built
and put live on mcstats.live by itself, usually within two minutes. So don't push what isn't ready to be live, run
`npm test` first, and never push a mod version bump without its jars in `public/downloads/` (the download links would
404; `npm test` fails too).

- **What a push changes on the site**: anything in `src/` (the Worker, the Durable Objects, the Discord bot, including
  `src/mod/modinfo.gen.js`), `public/` (pages, scripts, CSS, i18n, extensions and their server.js, the jars in
  `public/downloads/`), `src/core/schema.js` (servers migrate as they start) and `wrangler.jsonc` (bindings, vars,
  routes, Durable Object migrations). A push of only docs, `test/`, `scripts/`, `brand/` or unreleased mod source is
  built too, and changes nothing anyone sees.
- **A new file in `directory-migrations/` is applied before the push**: `npm run dir:migrate:remote`. Don't count on
  the build to do it: code that reaches the site before its migration meets the old database and 500s. Applying a
  migration that's already applied does nothing, so when unsure, run it.
- **See that it landed.** The commit gets a check on GitHub, "Workers Builds: mcstats":
  `gh api repos/EmptyConsole/mcstats.live/commits/<sha>/check-runs --jq '.check_runs[]|"\(.status) \(.conclusion)"'`
  (or `npx wrangler deployments list`, newest last). A failed build leaves the old version live: read its log from the
  check's link, fix it and push again.
- **Then check the live site**: open or `curl -sI` https://mcstats.live/ and a page or endpoint your change touched
  (for a mod release, `curl -sI https://mcstats.live/downloads/<a new jar>` answers 200). Right after a deploy a
  request can briefly 500 while the new version rolls out; check `npx wrangler tail` before assuming a bug.
- **By hand**, when the build is broken or something must go out without a commit: `npm run deploy` applies the
  DIRECTORY migrations remotely, then runs `wrangler deploy`. Never run `wrangler deploy` on its own after adding a
  file in directory-migrations/. The next push deploys over it, so commit and push what you deployed.
- wrangler.jsonc has no `account_id`, and the wrangler login can reach more than one Cloudflare account. If a wrangler
  command says the D1 database "could not be found [code: 7404]", name the account:
  `CLOUDFLARE_ACCOUNT_ID=468e40df654459d3e5223bfca9e48673 npm run dir:migrate:remote` (or `npm run deploy`).
- If wrangler says it isn't signed in, ask the user to run `npx wrangler login` (it needs a browser); don't try to
  get around it.

### Releasing the mod

A new mod version is seven steps, all of them every time. Fabric, Paper and Forge share the number and ship together.

1. **Source commit.** The change, `version` bumped in mod/gradle.properties (patch, minor or major as above; ask before
   a major), a `## X.Y.Z (YYYY-MM-DD)` entry at the top of mod/CHANGELOG.md, and the summary in CHANGELOG.md, in
   under the commit's own heading. Commit: "Mod X.Y.Z: what it does for server owners".
2. **Jars commit.** `npm run build:mod` (every edition, every Minecraft version; check its output for versions that
   didn't build), then `npm test`. It also signs the jars (scripts/sign-release.mjs), which needs the release
   key, `~/.config/mcstats/release-key.pem`: mod/README.md → Signed releases. If this computer doesn't have it, stop and tell the user:
   mods from 2.35.0 refuse an unsigned update. Never make a new key to get around it, print it, or commit it. Commit
   `public/downloads/`, `mod/signatures/` and src/mod/modinfo.gen.js as "Mod X.Y.Z jars".
3. **Push** (fetch and rebase first), then **tag the jars commit** and push the tag:
   `git tag vX.Y.Z && git push origin vX.Y.Z`.
4. **GitHub release.** `node scripts/github-release.mjs` publishes the version in mod/gradle.properties on
   https://github.com/EmptyConsole/mcstats.live/releases: the mod/CHANGELOG.md entry as its notes, every jar of that
   version attached, marked Latest. It needs `gh` signed in with write access (`gh auth status`); `--dry-run` shows
   what it would publish. It's safe to run again: it only adds what's missing. Check the release has all its jars
   (`gh release view vX.Y.Z --json assets --jq '.assets|length'`, one per edition per Minecraft version, plus
   the signed list of their SHA-256s and its `.sig`).
5. **Modrinth**, by itself: pushing the tag starts the GitHub Action "Modrinth" (.github/workflows/modrinth.yml),
   which runs `node scripts/modrinth-release.mjs --new` and uploads the jars of the newest version, only that one,
   to https://modrinth.com/mod/mcstats.live (never an older one, which Modrinth would list as newer), each as a Modrinth version of its own (`X.Y.Z+fabric-1.21.10`: Modrinth wants one Minecraft range
   and loader per version), with the mod/CHANGELOG.md entry as its changelog. Watch it finish:
   `gh run list --workflow modrinth.yml --limit 1` (`gh run watch` to follow it). If it failed, read the log
   (`gh run view --log-failed`), fix it and run it again from the Actions tab or with `gh workflow run modrinth.yml`.
   It also runs every 6 hours and catches up, including what Modrinth's daily limit (about 250 new versions)
   left for later. By hand it needs `MODRINTH_TOKEN` (a Modrinth token with "Read projects",
   "Read versions", "Create versions" and, for updating changelogs, "Write versions"; the Action has it as a repository secret); `--dry-run` shows what it would upload.
6. **Deployed by the push** in step 3: wait for its build ("Deploying"), since until it's live no server is told
   about the new version and servers that update themselves can't download it.
7. **Check** that a new jar downloads from https://mcstats.live/downloads/, that the release is on GitHub, that the
   Modrinth run succeeded, and that both show the version's mod/CHANGELOG.md entry as it is now.

#### Signing

Servers from 2.35.0 install only jars signed with the release key, so that breaking into the website or GitHub isn't enough to put code
on them. That only holds while the key stays private and every release is signed:

- `npm run build:mod` signs the jars. Its output must say `Signed N jar(s) of X.Y.Z`, with N the number of jars it copied. If it says
  `Not signed`, stop there: don't commit the jars, tag or publish.
- Jars built again have to be signed again (`node scripts/sign-release.mjs`, then `node scripts/mod-info.mjs`). Commit them with their
  `mod/signatures/X.Y.Z.json`, never one without the other.
- After publishing, check the signature people get, not only the local one: download `mcstats-X.Y.Z-SHA256SUMS` and its `.sig` from the
  GitHub release and verify them as in mod/README.md → Signed releases.
- **The private key** is `~/.config/mcstats/release-key.pem`. Only the scripts read it: never open, print, copy, move or upload it, or put
  it in the repository, a GitHub or Cloudflare secret, a log or a chat. If it's missing or isn't the key the mod trusts, tell the user and stop.
- Never get around a signing failure: don't make a new key (`--new-key`), change `ReleaseKeys.java` or `mod/release-key.pub.pem`, lower
  `SIGNED_FROM`, or weaken or skip the checks in `sign-release.mjs`, `mod-info.mjs`, `github-release.mjs`, `modrinth-release.mjs` or `AutoUpdater`. Changing the key
  is the user's decision.
- If the key may have leaked (it's in a commit, a message or a log), tell the user at once: it has to be replaced.

If a release was missed, publish it afterwards with `node scripts/github-release.mjs X.Y.Z` (its tag must be on
GitHub). `--all` fills every missing one. Modrinth catches up by itself on the next run (every 6 hours); never
upload an older version there by hand once a newer one is on it.

## Writing style in the code

- Comments are full plain-English sentences explaining what something is for and why, in the voice already in
  the files (see the headers of src/index.js, src/core/tenant.js, src/pages/extensions.js). Put a header comment at the top of
  a new file saying what it is and how it connects.
- User-facing text is plain and specific: say what happened and what to do, not error codes.
- In UI descriptions, favor being more concise and direct, with similar wording for similar labels.
- The service is called "mcstats.live" where the name stands alone, "mcstats" for short where it describes something
  ("your mcstats account"); the wordmark stays "mcstats". DESIGN.md → The name.
- When a feature changes how the site works, update docs/HOW-IT-WORKS.md (and DESIGN.md for anything visual). When it's
  something users would notice, update README.md's feature list too.
- README.md is the repository's front page on GitHub, read by server owners and players deciding whether to use
  mcstats: plain words about what it does, no code paths, settings or internals (those go in docs/HOW-IT-WORKS.md).
  Don't link AGENTS.md from it; this file is for agents and stays out of the README.

## Analytics

- **Don't activate Google Analytics or the site analytics on dev servers.** A dev server (`npm run dev`,
  `wrangler dev`, anything on localhost, a `.localhost`/`.test`/`.local` name or a private LAN address) must not load
  the Google tag, send GA4 events, or count visits and downloads.
- How that's kept: each page's `<head>` sets `window.mcsDev` from the hostname and only then loads the Google tag
  (the same snippet is in every `public/*.html` and in `src/pages/gtag.js`; change them together). `public/js/analytics/track.js` and
  `public/js/analytics/visit.js` send nothing while `mcsDev` is true, and the Worker ignores `/api/site/visit` and doesn't count
  `/downloads/*.jar` when the request is for localhost (`src/site/siteanalytics.js`).
- **The internal pages (`/internals/*`) never load the Google tag or `track.js`**, nor does their "Not authorized" page: public/internals.html
  only sets `mcsDev`, for visit.js. Don't add them back.
- A new page gets the same `<head>` snippet. Don't add another analytics or tracking script without the same check.
