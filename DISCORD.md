# Discord bot

A Discord app for mcstats.live. Once it's added to a Discord server it can:

- **answer questions**: `/online`, `/player Steve`, `/top kills week`, `/seen Alex`, `/server`;
- **post what happens in game**: chat, joins, deaths, advancements, the server going up or down, a live status
  message, and a daily summary;
- **let Discord talk into the game** with `/say`.

It's one app for the whole site, added to many Discord servers. This doc calls a Discord server a **guild** and
a Minecraft server on mcstats a **server**. Each guild is linked to one server and can only ever see that one,
the same way everything else on the site is kept apart.

The code is in `src/discord/`, the tests in `test/discord/`. What isn't built is under [Not built](#not-built).

Contents: [What it needs from the mod](#what-it-needs-from-the-mod) ·
[Adding it to Discord](#adding-it-to-a-discord-server) · [How it fits](#how-it-fits) ·
[Data](#data) · [Interactions](#interactions) · [Commands](#commands) · [Feeds](#feeds-game--discord) ·
[/say](#say-discord--game) · [Linking players](#linking-players) · [Admin → Discord](#admin--discord) ·
[Privacy and security](#privacy-and-security) · [Limits and failures](#limits-and-failures) · [Cost](#cost) ·
[Operator setup](#operator-setup-once-for-the-site) · [Testing](#testing) · [Not built](#not-built)

## What it needs from the mod

mcstats checks a server every minute, which is enough to know who's on and for how long. The server mod (`mod/`: a
Fabric mod, a Paper plugin or a Forge mod) adds chat, deaths, advancements and a live link into the game.

| Works without the mod | Needs the mod |
| --- | --- |
| `/online`, `/server`, `/seen`, and the playtime parts of `/player` and `/top` | deaths, kills, advancements, chat |
| up/down, the status message, the daily summary (playtime only) | joins and leaves, and the chat, death and advancement posts |
| | `/say`; connecting a player to an mcstats account, which linking on Discord uses |

`/say` from someone who hasn't linked a player needs mod 2.4.0 or newer, which is also the first that shows a line from
Discord in game with a `[Discord]` tag. Older mods show it as `[Web]`.

## Adding it to a Discord server

There are two ways in, and both end at the same place: the guild is linked to the server, and at least one channel
has a setting.

### Way 1: from the dashboard (recommended)

For an owner or admin of the server who also has Manage Server in the guild.

1. Open the server's dashboard → **Admin → Discord** → **Add to Discord**.
2. Discord's own "Add app" screen opens. Pick the guild and click **Authorize**. Discord only lists guilds where
   you have **Manage Server**, so that check is Discord's.
3. You land back on **Admin → Discord**, linked. Under **Channels**:
   - pick a channel, or **Make a new channel** (needs Manage Channels, which **Let the bot make channels** asks Discord
     for): it goes in a `Minecraft` category;
   - pick what the bot does there: one of the four settings below.
4. **Connect channel**. The bot posts a welcome message there, saying which server it's connected to, what the channel
   gets and a few commands to try, and the status message if the setting has one. More channels can be added the same
   way, each with a setting of its own.

The button goes to `/api/discord/install?server=<slug>` (`&channels=1` to ask for Manage Channels too), which sends
the browser on to a normal Discord OAuth2 install link with a signed `state`:

```
https://discord.com/oauth2/authorize
  ?client_id=<DISCORD_APP_ID>
  &scope=bot+applications.commands
  &permissions=536955904                       (see "Permissions" below)
  &integration_type=0                          (guild install)
  &response_type=code
  &redirect_uri=https://mcstats.live/api/discord/oauth
  &state=<signed: the server's id, the account's email, 15 minutes>
```

Discord sends the browser back to `/api/discord/oauth` (`src/discord/install.js`). The Worker:

1. reads the server from the state, then checks the state's signature and expiry;
2. checks that the mcstats account signed in now is the one in the state, and that it's still an owner or admin of
   that server;
3. exchanges `code` with Discord (using `DISCORD_CLIENT_SECRET`). The answer includes the guild the app was added
   to. That proves the install really happened, so it isn't taken from the query string alone;
4. links the guild, or refuses if it's already linked to another server. It never names the other server. If this
   server was linked to another guild before, the bot stops posting in that one;
5. sends the browser to `/<slug>?discord=<result>#/admin/discord`, where the page says how it went: `linked`,
   `cancelled`, `expired`, `not_owner`, `failed`, `taken` or `not_set_up`.

### Way 2: from Discord (for a Discord admin who doesn't run the server)

1. A guild admin adds the app from its Discord profile or App Directory ("Add App"). Until it's linked, commands answer
   with how to finish.
2. An owner or admin of the server opens **Admin → Discord** and makes a code there. It's 8 characters, like
   `K7QM-2XPA`, lasts 15 minutes, works once, and is stored hashed in the server's Tenant. The page shows the exact
   command to send.
3. The guild admin runs `/mcstats setup server:eggsmp code:K7QM-2XPA`. The `server` option is the dashboard
   address and autocompletes nothing, so no server names leak.
4. The bot answers with the **setup wizard**, which only they see: a channel menu (Discord's own, starting on the
   channel the command was run in) and a menu of the four settings, each with what it does. **Save** saves that channel
   the same as the dashboard does, and another can be picked straight after. **Remove this channel** stops the bot posting there.

Codes are rate limited (`src/core/limiter.js`): 5 tries in 15 minutes per guild, and 10 per server. A wrong code and an
unknown server give the same answer.

### Channels and their settings

Each channel the bot is set up in has one of four settings (`PRESETS` in `src/discord/store.js`), up to 10 channels. What's
offered is limited by what the owner allows to be shared (see [Privacy](#privacy-and-security)): a setting that would share
more is greyed out, with a note saying why.

| Setting | Status message | Daily summary | Events (joins, deaths, advancements, up/down, season) | The game's chat | Name of a channel the bot makes for it |
| --- | --- | --- | --- | --- | --- |
| **Just commands** | | | | | `#minecraft` |
| **Status board** | ✓ | ✓ | | | `#server-status` |
| **Community** | ✓ | ✓ | ✓ | | `#mc-events` |
| **Full bridge** | ✓ | ✓ | ✓ | ✓ | `#mc-chat` |

Commands work in every channel, whatever its setting, and a setting doesn't change `/say`: it's on for Discord users who've
linked their player (`linked`) until the owner sets it otherwise, on its own. Which events a channel gets and the hour of
its daily summary can be changed for each channel.

Before 2026-12-25 each feed had one channel for the whole server. Those servers keep what they had: a channel whose feeds
aren't any setting's (only chat, say) shows as **Custom** until a setting is picked for it.

### Permissions

The install link asks for only what's needed (`INSTALL_PERMISSIONS` in `src/discord/api.js`). **Admin → Discord** and
`/mcstats status` name the ones missing in a channel instead of failing silently.

| Permission | Bit | Why |
| --- | --- | --- |
| View Channel | `1 << 10` | See the channels it posts in |
| Send Messages | `1 << 11` | The welcome message, and posts when there's no webhook |
| Embed Links | `1 << 14` | Embeds: the status message, the daily summary, answers |
| Read Message History | `1 << 16` | Edit its own status message |
| Manage Webhooks | `1 << 29` | Chat shown as each player (name and face). Without it chat posts as the bot, with the name in the text |

Total: `536955904`. **Let the bot make channels** asks once more with Manage Channels (`1 << 4`) added. Nothing
asks for Administrator, Manage Roles, Manage Messages, or any privileged gateway intent.

Slash commands need no permissions, since interactions are answered over HTTP. `/mcstats setup`, `status` and `unlink`
need Manage Server, which the bot checks itself.

### Removing it

- **Admin → Discord → Unlink**, or `/mcstats unlink` (Manage Server). Either one deletes the link, the webhooks
  the bot made, and the status message. The app stays in the guild until someone kicks it, and commands then say
  it isn't linked. What the server shares and its linked players are kept, so linking again carries on.
- Kicking the bot from the guild: the next post fails, what was queued is dropped, and **Admin → Discord** says why.
  The link stays: **Add again (fix permissions)** there puts the bot back.

## How it fits

```
                       ┌──────────────────────── Worker (src/index.js) ────────────────────────┐
Discord ─interaction──▶│ /api/discord/interactions     verify Ed25519 → guild_id → server       │
 (HTTP, signed)        │ /api/discord/install, /oauth  adding it, and Discord's answer           │
                       │ /api/discord/head/<uuid>.png, /sprite/<name>.png, /chart.png  (public)  │
                       └───────────────┬──────────────────────────────────┬────────────────────┘
                                       │ reads, as a viewer                │ link, settings, codes
                                       ▼                                   ▼
                              Tenant /api/status, /api/leaderboard,   Tenant (server's own SQLite)
                              /api/combat, /api/advancements …        discord_* tables
                                                                           │
mod ──/api/ingest/chat, /advancements──▶ Tenant ────────tellRelay()──▶ DiscordRelay (one per server)
                                                                           │ queue · batch · rate limits
                                                                           ▼
                                                                    Discord webhooks / REST

/say ──▶ ServerLink (one per server) ──socket──▶ mod ──▶ "[Discord] Steve: hi" in game

DiscordGateway (one for the app) ── Gateway WebSocket ── online, with a status
```

### Pieces

All in `src/discord/` unless it says otherwise.

| Piece | File | What it does |
| --- | --- | --- |
| Routing | `index.js` | Everything under `/api/discord/`. It's site level, like `/api/site/*`, so it isn't under a server's address. |
| Interactions | `interactions.js`, `verify.js` | Checks the signature, answers PING, finds the server from `guild_id`, sends commands, autocomplete, buttons and menus to their handlers. |
| Commands | `commands.js`, `definitions.js` | One handler per command, and the definitions registered with Discord. |
| Reading stats | `data.js`, `server.js` | A server's stats, read as a viewer (see [The bot is a viewer](#the-bot-is-a-viewer)); finding the server for a guild. |
| Messages | `render.js`, `text.js`, `emoji.js` | Embeds, buttons and plain text: markdown escaped, kept to Discord's size limits. The app's own emojis when they're uploaded, Unicode ones otherwise. |
| Pictures | `chart.js`, `icons.js`, `head.js`, with `png.js` and `font.js` | Charts, icons and player faces, drawn in the Worker as PNGs. |
| Settings | `store.js`, `setup.js` | The server's Discord tables; channels' settings, webhooks, channel permissions, unlinking. |
| Install | `install.js` | Adding the bot, Discord's answer, and the page that links a player. |
| Discord API | `api.js` | A small REST client: requests with the bot's token or a webhook's, permissions, errors in plain words. |
| `DiscordRelay` | `relay.js` | A Durable Object per server. It holds the queue of posts, the status message, the daily summary, and which message each event went out in, for deletes. |
| `DiscordGateway` | `gateway.js` | One Durable Object for the app, holding the Gateway WebSocket. It shows the bot as online with its status ("Checking out mcstats.live"), asks for no intents, heartbeats on its alarm and resumes after a deploy. The hourly cron starts it, and it opens at most 200 new sessions a day. It's offline from 08:00 to 14:00 UTC (`REST`). |
| Admin → Discord | `admin.js`, and `renderDiscordAdmin` in `public/js/dashboard/app.js` | The admin page's API and the page. |
| Scripts | `scripts/discord/` | Registering commands, setting the app up, drawing its emojis. |

## Data

### DIRECTORY (`directory-migrations/0005_discord.sql`)

Only the guild → server lookup goes in DIRECTORY, because every interaction needs it before it knows which server
it's for: `discord_guilds (guild_id, server_id, linked_at, linked_by)`. `linked_by` is the mcstats account that linked it.
A row that the server's own record of its guild disagrees with doesn't count.

### The server's Tenant (`src/core/schema.js`)

| Table | Holds |
| --- | --- |
| `discord_link` | The one guild this server is linked to: its id, name and icon, when and by whom it was linked, and why posting stopped (`broken`), if it did |
| `discord_codes` | Way 2's codes: hashed, who made each, and when it runs out |
| `discord_feeds` | Where each feed goes, a row per feed and channel: `status`, `events`, `chat`, `digest`, or `commands` (nothing is posted there); its webhook, its options (which events, the digest's hour), and its last success and last error |
| `discord_players` | Discord users linked to players here: the player's uuid and name, how they were linked, and when |
| `discord_config` | The three settings below, as JSON |

Webhook tokens are secrets. They're in `discord_feeds` and never reach a page or a log.

### The relay's own SQLite

Working state, not the server's data: `outbox` (posts waiting, with their tries and when each is due), `posts` (which
message in which channel each event went out in, and its line) and `state` (the status message, the last digest day and
so on).

### Settings

Three for each server, kept in `discord_config` rather than with its other settings, because only the bot reads them:

| Setting | Value | Set by |
| --- | --- | --- |
| `share` | what may go to Discord at all: `{ online, stats, deaths, advancements, chat, joinlink }` (`online` is always on) | owners and admins |
| `commands` | `{ on, ephemeral }`: commands on or off, and whether answers are seen only by whoever asked | anyone with the admin permission |
| `bridge` | `{ say: 'off' \| 'linked' \| 'anyone' }`: who may `/say` | owners and admins |

`share` is the most a guild can ever get. A channel's setting (on the dashboard or in Discord) can only
choose within it. Everything defaults to on, chat included, public server or private, except `joinlink` (a private
server's join link lets anyone in the Discord in without the password). `bridge.say` defaults to `linked`.

## Interactions

`POST /api/discord/interactions` is set as the Interactions Endpoint URL in the Discord developer portal. Each request
(64 KiB at most) must carry a good Ed25519 signature and a timestamp within 5 minutes, or it gets a 401 before anything
in it is parsed. Discord sends bad ones on purpose to check.

1. **Which server.** It's taken only from the interaction's `guild_id`, looked up in `discord_guilds` and then the
   server's Tenant. Nothing in a command option ever picks a server. The one exception is `/mcstats setup server:`, which
   is checked against a code made on that server. A guild with no link gets the "isn't linked" answer with how to link.
2. **Who.** `member.user.id` is the Discord user. Manage Server is checked again here for admin commands.
3. **Deadline.** Discord needs an answer within 3 seconds. What's ready within 2.2 seconds is sent straight away.
   Anything slower is answered as deferred ("thinking…") and finished by editing that message. At 12 seconds the bot
   gives up and says "mcstats.live is slow right now. Try again in a minute."
4. **Answers.** Only the person who asked sees anything personal, any error, and everything when `commands.ephemeral`
   is on. No answer can ping anyone (`allowed_mentions` is empty).

### The bot is a viewer

Commands don't get their own queries. The Worker asks the server's Tenant the same API the dashboard uses, as a
viewer with no account (`src/discord/server.js`):

| Command | API it reads |
| --- | --- |
| `/online`, `/server` | the live list of who's on, `/api/status`, `/api/hourly`, `/api/leaderboard` |
| `/player`, `/me`, `/seen` | `/api/leaderboard`, `/api/combat`, `/api/advancements`, `/api/status`, `/api/roster` |
| `/top` | `/api/leaderboard` (playtime), `/api/combat` (kills, deaths, KDR), `/api/advancements` |
| `/deaths` | `/api/combat/log` |

So hidden players, aliases, seasons, chat resets, "don't count in combat" and the rest all apply to Discord
exactly as on the page, and the numbers always match. On top of that, `share` is checked before each read. With `deaths` off,
`/deaths` says the server doesn't share deaths on Discord and `/player` leaves them out.

### Stateless buttons

Buttons and menus carry what they need in their `custom_id`, so nothing is stored per message:

```
top:v1:kills:week:2          page 2 of /top kills week
player:v1:combat:<name>      the Combat tab on a /player answer
setup:v1:put:s:<channel>     the setup wizard's Save: Status board in that channel
status:v1:test               /mcstats status → Send a test
unlink:v1:yes                /mcstats unlink, confirmed
```

Each handler checks that the guild is still linked, and the admin ones check Manage Server again. One from an older version
is answered with "This message is out of date. Run the command again."

## Commands

The definitions are in `src/discord/definitions.js`, and `scripts/discord/commands.mjs` registers them. Player options
autocomplete from the server's known players, without hidden ones. Answers are embeds in the server's accent color, with
the player's face, the app's icons and, where they help, a chart.

### For everyone

| Command | Answers with |
| --- | --- |
| `/online` | How many are on and who: up to 24 names with how long they've been on and their team, and cards with faces for up to 8. Peak today, the season, and a line chart of the last 24 hours. |
| `/server` | Whether it's up, its address, today's peak, this week's players and hours, and the chart. **Open dashboard**, and **Join link** when a private server shares it. |
| `/player name:` | One player's card, with a tab each for **Playtime** (hours and rank this season, all time), **Combat** (kills, deaths, KDR, causes of death) and **Advancements** (how many, and the newest). The tabs are buttons that edit the same message. **View on mcstats.live** opens their page, which still needs the server's password or join link when it's private. |
| `/me` | The same for the player linked to your Discord account. Only you see it. |
| `/seen name:` | When they were last on, or how long they've been on now. |
| `/top by: period:` | A ranking, 10 a page and 50 at most, with ◀ ▶ to page. |
| `/deaths name:` | The last 10 deaths, of everyone or of (or by) one player, worded as on the Combat page, with a chart of the causes. |
| `/dashboard` | The server's address, and a **Join** button if the join link is shared. Only you see it, so the link isn't left sitting in a channel. |
| `/say text:` | Sends a line into the game: [/say](#say-discord--game). |
| `/mcstats connect`, `/mcstats disconnect` | Links or unlinks your Discord account and your player: [Linking players](#linking-players). |
| `/mcstats help` | What the bot can do here, which depends on what this server shares. |

What `/top` ranks by:

| `by` | Ranked by | Needs |
| --- | --- | --- |
| `playtime` (default) | time online | |
| `kills` · `deaths` · `kd` | Combat's counts (KDR needs 3 kills and deaths together to rank) | the mod, `deaths` shared |
| `advancements` | advancements made, always this season's | the mod, `advancements` shared |

`period` is `today`, `week`, `season` (the default) or `all`, in the server's time zone.

### For guild admins (Manage Server)

| Command | Does |
| --- | --- |
| `/mcstats setup server: code:` | Links this guild (Way 2), then opens the wizard. When it's already linked, plain `/mcstats setup` opens the wizard. |
| `/mcstats status` | The link, each channel and whether the bot can post there (missing permissions named), what's queued, the last error, and whether the mod is connected and its version. **Send a test** posts a test to each channel. When a newer mod is out it has the dashboard's update notice too, with a **Download** button when there's something to do. |
| `/mcstats help` | For everyone; people with Manage Server also get a line about a mod update while there's something for them to do. |
| `/mcstats unlink` | Asks first, then unlinks. |

### When something's off

Only the person who asked sees these, and each says what to do:

| Situation | Answer |
| --- | --- |
| guild not linked | "This Discord server isn't linked to mcstats.live yet", and how a server owner can link it |
| not shared | "Egg SMP doesn't share deaths on Discord." |
| needs the mod | "Egg SMP's Minecraft server doesn't run the mcstats mod, so there are no deaths to show." |
| unknown player | "Nobody called Stve has played on Egg SMP. Did you mean Steve?" |

## Feeds (game → Discord)

### What each feed posts

**Status message** (`status`). One message, edited in place, so the channel always shows whether the server is up and who's
on. It's redrawn when that changes, at most every 30 seconds, and at least every 10 minutes. If it's deleted, the next
update posts a new one.

**Events** (`events`). Posted as a list, so several at once are one message. Each kind can be switched off for each channel:

| Kind | Looks like |
| --- | --- |
| `joins` | "▶ Steve joined", "◀ Alex left" |
| `deaths` | the death message, with an icon for its cause |
| `advancements` | who made which. Only ones the dashboard shows: never recipes |
| `server` | the server going offline and coming back |
| `season` | "Season 3 has started" |

On a network, each line ends with the server it happened on.

**Chat** (`chat`). Each line is posted through the channel's webhook as the player, with their name and face. When more than
5 lines are waiting they go out together, as "Minecraft chat". Names are marked `[Web]` for the dashboard's composer,
`[Admin]` for an admin's message, and with the server's name on a network. Without a webhook the bot posts the line itself,
with the name in bold.

**Daily summary** (`digest`). Yesterday, posted at a chosen hour (9:00 unless it's changed) in the server's time zone: how
many played and for how long, the peak, the three with the most time, deaths and who killed most, advancements, new
players, and charts of the day and of playtime. Days nobody played are skipped.

### Filters every feed follows

- `share` first: something not shared is never queued.
- Hidden players never appear, and other accounts are shown as the player they belong to.
- Lines hidden by the chat log's rules aren't posted.
- Lines from Discord are never posted back to Discord, so there's no echo.
- Text is cleaned (`src/discord/text.js`): color codes stripped, markdown escaped, `@` made harmless, and links shown
  without a preview.

### Deletes follow the dashboard

When an admin deletes a chat line, or marks a death "Don't count in combat", on the dashboard, the relay looks it up in
`posts` and deletes the Discord message, or takes the line out if the message held others. One still waiting to go out is
dropped. **Restore** on the dashboard doesn't repost it.

### DiscordRelay, the outbox

Everything outbound goes through one `DiscordRelay` per server, so one server's traffic never waits behind
another's, and a Discord outage never touches what the mod sends in.

- `tellRelay()` puts rows in the outbox and sets the alarm. Errors are logged, never thrown.
- The alarm takes what's due, up to 60 rows at a time, and joins lines into messages of at most 1,900 characters.
- A 429 makes that webhook or channel wait as long as Discord says. Discord being down or a network error is tried again
  after 2 s, 4 s, … up to a minute apart, 6 times at most.
- A 401, 403, 404 or a refused message drops what that feed had waiting for that channel and notes the error, which
  **Admin → Discord** shows with **Try again**. If the bot itself is gone or its token is refused, the whole link is marked.
- Chat older than 10 minutes and events older than an hour are dropped, so stale history isn't dumped later.
- The outbox holds 2,000 rows at most. Past that the oldest chat goes first.
- The status message and the daily summary run on the same alarm. With nothing due, the object sleeps.

### Pictures

Discord fetches webhook avatars and embed images itself, so they need public addresses. All three say nothing about which
server they're for:

- **Faces**, `/api/discord/head/<uuid>.png`: the player's face with its hat layer, cut from their Mojang skin
  (`src/discord/head.js`) and cached for a day. When Mojang's own server is busy it asks mirrors by the same uuid
  (crafatar.com, mc-heads.net, minotar.net), never by a name, so it can't show someone else's face. Offline-mode uuids mean
  nothing to Mojang, so the address also carries `&n=<name>`, used only for those. `?v=4` makes Discord forget faces it kept
  from before a fix: raise it if that's needed again.
- **Icons**, `/api/discord/sprite/<name>.png` (`src/discord/icons.js`).
- **Charts**, `/api/discord/chart.png`: the numbers are in the address (`src/discord/chart.js`).

## /say (Discord → game)

```
Discord:                 /say text: anyone at spawn?
In game:                 [Discord] Steve: anyone at spawn?
Chat log (dashboard):    Steve, with a Discord tag: anyone at spawn?
```

1. The bot checks `bridge.say`. The sender is their linked player, or, when **Anyone** is allowed, their Discord name
   with a `*` after it, so it can't pass for a player's.
2. The text is cleaned and limited as web chat is (`src/live/link.js`), counted for each Discord user. Whispers
   (`/w`, `/msg`, …) are refused.
3. It goes to the server through its `ServerLink`. If the mod isn't connected the answer says so, and nothing is queued.
4. The answer, which only the sender sees, is "Sent to Egg SMP as Steve", or that the server didn't confirm it yet.
5. The line comes back with the mod's chat, marked as Discord's. The dashboard shows it with a Discord tag, and the relay
   doesn't post it back.

## Linking players

A Discord user linked to a player gets `/me` and can `/say` as themselves. It goes through their mcstats account:

1. In Discord: `/mcstats connect`. The answer, which only they see, is a **Link with mcstats.live** button that opens
   `/api/discord/connect` with a signed token for this server and this Discord user.
2. On the site, signed in, they confirm it. It uses the player their account is connected to on that server
   (`src/accounts/connect.js`). An account with no player yet is told to connect one first, with `/mcstats connect` in game.

`/mcstats disconnect` in Discord undoes it, and so does an admin under **Linked players** on Admin → Discord. One Discord
user has one player per server, and one player can have more than one Discord user.

## Admin → Discord

`#/admin/discord`. Unlike the rest of Admin, each change saves at once, because linking happens partly on Discord's side
and every change shows in Discord straight away. Before linking it has **Add to Discord** (Way 1) and a card for making a
code (Way 2). After:

| Card | Has |
| --- | --- |
| The link | The guild, whether the bot can post, whether the mod is connected. **Add again (fix permissions)**, **Send a test**, **Unlink** |
| Shared with Discord | What `share` allows |
| Channels | Each channel's setting, its events and summary hour, its last post or error, **Try again** and **Remove**. Adding a channel, or making a new one |
| Commands | On or off, whether only the person who asked sees answers, and who may `/say`: nobody, Discord members linked to a player, or anyone |
| Linked players | Who's linked to whom, with a way to unlink them |

Only channels of the linked guild are taken (`setChannel` in `src/discord/setup.js` asks Discord), since the bot could post
in every guild it's in. Connecting a channel makes its webhook, which all its feeds share.

Owners and admins can do everything here. Someone with only the admin permission can change channels and
commands, but not what's shared, `/say`, the code or the link.

## Privacy and security

- **The owners and admins set the ceiling.** `share` is the most a guild can get, and Discord-side admins only choose
  within it. Turn something off and commands refuse it and it's no longer posted.
- **A guild is a viewer, never a member.** It can read what the password lets you read, minus what isn't shared.
  It never reaches admin actions, Liveview, whispers, emails or real names. Gear isn't shared either.
- **Which server is never up to the request.** It comes from `guild_id` → DIRECTORY, the same rule as for page
  addresses and mod keys.
- **Linking needs both sides.** An owner or admin of the server (the signed state or the code) and a Discord user with
  Manage Server. Neither one can link alone.
- **Signatures** are checked on every interaction before anything is parsed.
- **Secrets.** `DISCORD_BOT_TOKEN` and `DISCORD_CLIENT_SECRET` are Worker secrets. Webhook tokens stay in the
  server's Tenant. Codes are stored hashed, like the mod keys.
- **No pings, no injection.** `allowed_mentions` is always empty and markdown is escaped.
- **Rate limits** on everything a person can trigger: link codes, `/say`, and commands (20 a minute per Discord
  user per guild), so a guild can't be used to hammer a Tenant.

## Limits and failures

| Limit (Discord's) | Value | How the bot stays inside it |
| --- | --- | --- |
| Answer an interaction | 3 s | defers after 2.2 s |
| Message content | 2,000 characters | posts are cut at 1,900 |
| Embed | 6,000 characters, 25 fields | lists are paged or cut |
| Autocomplete | 25 choices | the 25 best matches |
| Per webhook or channel | from its headers | the relay waits for each on its own, and batches |
| Invalid requests | 10,000 in 10 minutes gets the address banned | a 401, 403 or 404 is never retried |

| Failure | What people see |
| --- | --- |
| Discord down | Commands fail on Discord's side. Feeds queue for up to 10 minutes (chat) or an hour (events), then drop. |
| Channel or webhook deleted, permission taken away | That channel's posts stop, and Admin → Discord says why. **Try again**, or saving the channel again, makes a new webhook. |
| mcstats slow | "mcstats.live is slow right now. Try again in a minute." |
| Mod not connected | `/say` refuses at once, and there are no joins, deaths or chat to post. The status message and up/down carry on from the minute check. |

## Cost

- **Commands**: one Worker request each, plus a Tenant read that's usually cached.
- **Feeds**: a `DiscordRelay` wakes only when there's something to post. The status message's 10-minute redraw is 144
  edits a day.
- **Status**: `DiscordGateway` can't sleep while it's connected, since outbound WebSockets don't hibernate. That's one object
  for the whole site, however many servers use the bot: about 460 GB-s an hour of the 400,000 a month the plan includes. All
  day it took 343,000, so it's offline from 08:00 to 14:00 UTC, the site's quietest hours, and takes about 257,000.

## Operator setup (once, for the site)

The quick way: do steps 1, 3 (the token) and 4 on the Developer Portal, then run
`DISCORD_BOT_TOKEN=… npm run discord:setup` (`scripts/discord/setup.mjs`). It fills in step 2, sets step 5, runs
step 6, and checks the redirect from step 4. After the secrets and a deploy (step 8),
`DISCORD_BOT_TOKEN=… npm run discord:setup -- --endpoint` sets the Interactions Endpoint URL. The steps by hand:

1. Make an application at <https://discord.com/developers/applications>, with the mcstats icon.
2. **General**: copy the Application ID and Public Key into `wrangler.jsonc` `vars` (`DISCORD_APP_ID`,
   `DISCORD_PUBLIC_KEY`). Set the Interactions Endpoint URL to
   `https://mcstats.live/api/discord/interactions` after the first deploy (Discord PINGs it when it's saved).
   Set **Terms of Service URL** to `https://mcstats.live/terms` and **Privacy Policy URL** to
   `https://mcstats.live/privacy` (`public/terms.html`, `public/privacy.html`); App Verification needs both.
3. **Bot**: reset and copy the token, then run `npx wrangler secret put DISCORD_BOT_TOKEN`. Leave **Public Bot** on
   and every privileged intent off.
4. **OAuth2**: copy the Client Secret, then run `npx wrangler secret put DISCORD_CLIENT_SECRET`. Add the redirect
   `https://mcstats.live/api/discord/oauth`.
5. **Installation**: Guild Install only. Install link "Discord Provided Link" with scopes `bot` and
   `applications.commands` and permissions `536955904` (this is Way 2's "Add App").
6. `npm run discord:commands` (`scripts/discord/commands.mjs`) registers the commands. Run it again whenever
   `src/discord/definitions.js` changes. `-- --guild <id>` registers them in one Discord server only, where they show up at
   once. Global commands show up within a minute or so.
7. `npm run discord:emojis` writes the bot's own emojis to `brand/discord/emojis/`. Upload them on the portal's **Emoji**
   page, keeping their names. Until they're there the bot uses ordinary emojis.
8. Deploy: apply the directory migrations (`npm run dir:migrate:remote`), then push to `main`, which deploys (or
   `npm run deploy` by hand, which does both).

For local development: `wrangler dev` with a tunnel (`cloudflared tunnel --url http://localhost:8787`), and a
second Discord app pointed at the tunnel, so the real bot is never pointed at a laptop.
`DEV_NO_AUTH` doesn't skip the signature check.

## Testing

`test/discord/`, Vitest in the Workers runtime like the rest. Discord's API is faked, and a test Ed25519 key pair stands
in for Discord's. `discord.test.js` covers signatures, linking, sharing, commands and the relay; `data.test.js`,
`text.test.js`, `deathicon.test.js` and `gateway.test.js` cover what they're named for. That one guild can never reach
another's server is tested in `discord.test.js` too.

A new command or button needs a test for its refusals too: a guild that isn't linked, something that isn't shared, and,
for admin ones, someone without Manage Server.

## Not built

- **A bridged channel**, where every ordinary message goes into the game without `/say`. Reading messages needs the
  Gateway's **Message Content** intent, which Discord only gives a bot in many guilds after a review. `DiscordGateway`
  already holds the connection it would use, except in the six hours a day it's offline.
- **Linking a player from in game**, with a code to type in Discord. For now it goes through the mcstats account.
- **Add to Discord while making a server** on `/new`. For now it's on Admin → Discord once the server is made.
- **Joins and leaves without the mod**, from the minute check.
- **Several servers in one guild**, a survival and a creative one, say. Every command would need to know which it means.
- **Discord roles for players**, such as one for each team. It needs Manage Roles, which the bot doesn't ask for.
