# mcstats (server mod)

The part of mcstats that runs on your Minecraft server. It sends what happens there (chat, joins, deaths, gear and more) to your
server's page on [mcstats.live](https://mcstats.live), shows messages from the website in game, and lets your admins watch the
world in 3D. Players don't install anything.

It comes as a Fabric mod, a [Paper](#paper) plugin and a [Forge](#forge) mod, each a single jar.

| | |
| --- | --- |
| **Minecraft** | 1.20.1 to 26.4.1, with a jar for each group of versions |
| **Java** | 17 or newer up to 1.20.4, 21 up to 1.21.11, 25 for 26.x |
| **Fabric** | Fabric Loader 0.15 or newer. Fabric API isn't needed: the parts the mod uses are in its jar |
| **Paper** | Paper, and usually its forks such as Purpur. Not Spigot, Bukkit or Folia |
| **Forge** | Any Forge for that Minecraft version. Not NeoForge |

The Fabric jars are for 1.20.1, 1.20.2, 1.20.3–1.20.4, 1.20.5–1.20.6, 1.21–1.21.1, 1.21.2–1.21.3, 1.21.4, 1.21.5, 1.21.6–1.21.8,
1.21.9–1.21.10, 1.21.11, 26.1–26.1.2, 26.2, 26.3, 26.4 and 26.4.1. [Paper](#paper) and [Forge](#forge) list theirs.

Everything below is true of every edition unless it says otherwise. On Paper, read `plugins/mcstats/` wherever it says `config/`,
and `plugins/` wherever it says `mods/`. A number like (2.17.0) is the version that added something;
[CHANGELOG.md](CHANGELOG.md) has them all.

**Setting up:** [Setup](#setup-once) · [Settings](#settings) · [Limiting what the website can do](#limiting-what-the-website-can-do) · [Troubleshooting](#troubleshooting)

**What it does:** [What it records](#what-it-records) · [How each part works](#how-each-part-works) · [Extensions](#extensions) · [In-game menus](#in-game-menus-mcstats) · [Liveview](#liveview) · [Moderation](#moderation-2260)

**Underneath:** [How it gets to the dashboard](#how-it-gets-to-the-dashboard) · [Updating itself](#updating-itself-2140-without-a-restart-from-2150) · [Paper](#paper) · [Forge](#forge) · [Building](#building)

## Setup (once)

The dashboard walks you through this: open it, choose **Link a server**, and follow the steps. In short:

1. **Install the mod** on the server: download the jar for its software and Minecraft version from the setup page or
   <https://mcstats.live/mod>, and put it in the server's `mods/` folder (`plugins/` on Paper). It's called
   `mcstats-<fabric, paper or forge>-<version>+mc<minecraft>.jar` (`mcstats-chat-…` up to 2.17.0). A Fabric server needs
   Fabric Loader but not Fabric API: the pieces the mod uses are built into its jar. Restart the server once; that
   creates `config/mcstats-chat.properties`.
2. **Link it** (2.39.0). Run the command from your setup page in the server console, or in game as an operator:

   ```
   /mcstats setup ABCD-1234
   ```

   The mod trades the code for your server's key and writes it in the config file by itself. No restart needed. The code stays the
   same and can be used again until your server is linked, so nothing is lost if something goes wrong.

   Can't run commands? Put the code in the file instead, as `token=ABCD-1234`, and the mod swaps it for the key within a few
   seconds.
3. **Check it.** The answer to the command says which page the server is linked to, and the setup page moves on by itself when
   the first upload arrives, a second or two later.

Until a server is linked, the console says what to do at each start and operators are told as they join. They're also told if
mcstats.live stops accepting the key, for example because the page was deleted. Once a server is linked, `/mcstats setup` with a
code only works from the console, so an operator in game can't move the server to another page.

Every server uploads to `https://mcstats.live/api/ingest/chat`, and the key says which server it is. (Files made before 2.6.1
have a `url=` line with that address; it can stay or go. Files made before 2.6.2 also have `access_client_id` /
`access_client_secret`, which the mod ignores.) Before 2.39.0 the key was copied into the `token=` line by hand.

A dashboard set up before servers had their own keys still takes its old shared `CHAT_INGEST_TOKEN` in `token=`, for
its first server only.

### Networks (2.18.0)

Several servers behind a proxy (Velocity or BungeeCord) can share one mcstats page. Put the mod on every one of them
(the lobby too, but not the proxy itself), and run the setup command on each with a different name at the end:

```
/mcstats setup ABCD-1234 survival
```

That fills in the file's `backend=survival` line. Changing the line by hand works too.

The name is lowercase letters, digits, `_` and `-` (at most 24); a bad one is logged and left out. The mod sends it as
the `X-MCS-Backend` header on every upload and on its web chat and Liveview connections, so each server has its own
of each. Leave it blank on a single server. A server can also have a key of its own, made on the dashboard under
Admin → Network: that key says which server it is, so the `backend=` line doesn't matter with it.

A message from the website goes to every server of the network; all but one are told `log: false`, so it's shown on
each but logged once.

## Settings

In `config/mcstats-chat.properties` (`plugins/mcstats/mcstats-chat.properties` on Paper), which says what each one does too.

| Key | |
| --- | --- |
| `token` | Your server's key (`mcs_…`). `/mcstats setup` fills it in; a setup code here is swapped for a key (2.39.0) |
| `backend` | On a network, this server's name on it ([Networks](#networks-2180)); blank on a single server (2.18.0) |
| `record_chat` | `false` to keep players' chat, `/say` and `/me` out of the chat log and Liveview; web chat is then off too (2.16.0; default `true`) |
| `afk_detection` | `false` to stop reporting who's AFK; the dashboard then shows no AFK time (2.17.0; default `true`; from 2.21.0 a file without it gets `afk_detection=true` added) |
| `afk_after_minutes` | Minutes without input before a player is AFK, 1 to 60 (2.17.0; default `5`) |
| `system_messages` | `false` to send only chat, without joins, leaves, deaths and advancements (default `true`) |
| `web_chat` | `false` to stop showing chat sent from the dashboard (default `true`) |
| `notice_every_15_minutes` | `false` to stop telling everyone on, every 15 minutes, that the server's stats are on mcstats.live; each player is still told once, 5 seconds after joining (2.20.0; default `true`) |
| `notice_first_join_only` | `true` to send the message after joining only on a player's first join (2.24.0; default `false`; not in the file until you add it) |
| `liveview` | `false` to turn Liveview off (default `true`; who may watch is set on the website, Admin → Roles) |
| `liveview_control` | `true` to let people with Liveview controls move items from the dashboard, and run commands if `liveview_commands` is on too (`false` in a new file from 2.36.0; a file from before keeps what it had, and one without the line gets `true` added) |
| `liveview_commands` | `true` to let people with Liveview controls run console commands from the dashboard; needs `liveview_control=true` too (2.35.0; `false` in a new file; an older file gets the line added with what it had, `true` unless `liveview_control=false`) |
| `liveview_camera_chunks` | Chunks of terrain sent around a viewer's camera, 2 to 12 (default `8`) |
| `liveview_entity_blocks` | How far from a viewer's camera mobs are sent, in blocks, 0 to 128 (default `64`) |
| `liveview_client_jar` | A Minecraft client jar to read textures and mobs' shapes from; blank downloads the official one |
| `resource_pack` | Where custom items' looks come from (2.5.0): pack addresses (`https://…`) or paths on the server (a .zip or a folder), separated by commas, the first winning; blank uses server.properties' `resource-pack` plus Nexo's, Oraxen's or ItemsAdder's pack |
| `auto_update` | Whether the mod may download newer versions of itself ([Updating itself](#updating-itself-2140-without-a-restart-from-2150); 2.14.0). `true` allows it, once Updates is also switched on at Admin → Mod and commands (`false` in a new file from 2.37.0; a file from before keeps what it had, and one without the line gets `true` added) |
| `update_without_restart` | `false` to keep a downloaded update for the next restart (2.15.0; default `true`) |
| `auto_restart` | `when_empty` to restart the server for an update that needs it, once nobody has been on for 5 minutes; only if something starts it again (default `off`) |
| `url` | Not in the file, and not needed: uploads go to `https://mcstats.live/api/ingest/chat`. Only add `url=` to send them to another copy of the site (a test one on your own computer, say), ending in `/api/ingest/chat` |

A properties file made by an older version doesn't have every key; add the ones you want to change. From 2.35.0 the mod adds
`liveview_commands` and `auto_update` to a file without them, with the value they already had.
The on/off switches are picked up within a few seconds, like the rest; the two sizes and the client jar
are read when the server starts. `liveview_player_chunks`, in files made before 2.25.0, does nothing any more: terrain is
only sent around cameras.

From 2.35.1 an on/off setting can be written `true`, `on`, `yes` or `1`, and `false`, `off`, `no` or `0`; before, use only `true` and
`false`. Put nothing after it on the line, comments included. Anything else is said in the log, and turns `record_chat`, `web_chat`,
`liveview`, `liveview_control`, `liveview_commands` and `auto_update` off until it's fixed. Windows paths can be written as they are (`C:\packs\pack.zip`).

## Limiting what the website can do

Three things on the website can act on your Minecraft server: mcstats can update itself, if `auto_update=true` is in your
config file and Updates is switched on under Admin → Mod and commands; people with **Liveview controls** (owners and admins to start with) can move items, if
`liveview_control=true` is in your config file; and they can run console commands, if `liveview_commands=true` is there too. All three are
`false` on a new server. One set up before keeps what it had: the file allowed updates before 2.37.0 (the website's switch was off), item moves were on
before 2.36.0, and commands before 2.35.0. So someone who got into an admin's account, or into mcstats.live itself, could use what's on too.

If you'd rather the website couldn't do any of it, set these to `false` in `config/mcstats-chat.properties`
(`plugins/mcstats/mcstats-chat.properties` on Paper):

```properties
auto_update=false
liveview_control=false
liveview_commands=false
```

They're picked up within a few seconds, with no restart, and nothing on the website can switch them back on. On a network,
set them on every server. The mod adds any of these lines your file is missing, with what the server had without it
(`liveview_control` from 2.36.0, the others from 2.35.0).

- `auto_update=false`: the mod never downloads or installs a newer version of itself. You're still told when one is out,
  and put its jar in yourself.
- `liveview_control=false`: nobody can run commands or move items from the website, whatever their role. Watching
  through Liveview still works.
- `liveview_commands=false`: nobody can run commands from the website; those with Liveview controls can still move items.

Stats, the chat log and web chat work as before. From 2.35.0 the mod only updates itself to jars
[signed](#signed-releases-2350) with a key the website doesn't have, so someone who broke into the website couldn't install
their own code that way.

## Troubleshooting

Search the server console (latest.log) for `mcstats-chat`:

| Console says | Meaning |
| --- | --- |
| nothing at all | The mod didn't load. Fabric: check that the jar is in `mods/`, that the server runs Fabric, and look for a Fabric error naming `mcstats_chat` near the top of the log. Forge: the same, with the Forge jar (`mcstats-forge-…`); a Forge error naming `mcstats_chat` says which Minecraft or Forge version it wants. Paper: check that the Paper jar (`mcstats-paper-…`) is in `plugins/`, and look for `mcstats` near the top of the log. |
| `This mcstats jar is for Paper …, but this server runs …` | Paper: the jar is for another Minecraft version. Download the one for the server's version; if there isn't one, update Paper to a version there is. |
| `Unsupported API version …` (naming `mcstats-paper-…`) | Paper: the jar is for a newer Minecraft than the server runs. Download the one for the server's version. |
| `Created …/mcstats-chat.properties` on every start | The filled-in file isn't where the mod looks, or has a different name. It must be exactly `config/mcstats-chat.properties`. |
| `This server isn't linked to mcstats.live yet` | Run the command from your setup page (2.39.0). Before 2.39.0: no `Sending chat to …` line, because `token=` is empty. |
| `mcstats.live doesn't accept this server's key any more` | The page was deleted, or its key was replaced. Link it again with the command from its setup page (2.39.0). |
| `The setup code in the config file didn't work: …` | The rest of the line says why (2.39.0). |
| `Sending chat to …` then `Chat log connected` | Working. |
| `Web chat connected` | Messages typed on the dashboard will show in game. |
| `The dashboard lost the web chat connection; reconnecting` | 1.7.1 or newer: the dashboard said for 40 seconds that it no longer has the connection (usually just after a deploy); it reconnects by itself. |
| `Web chat isn't connected: …` | Same reasons as below; the dashboard shows the message box as offline meanwhile. |
| `Connected to the dashboard for Liveview (web chat is off, …)` | 2.8.0 or newer with `web_chat=false`: the connection is open for Liveview only. |
| no `Web chat connected` at all | `web_chat=false` (and, from 2.8.0, `liveview=false`) in the config. From 2.7.0 the dashboard says web chat was turned off on the server, instead of that it isn't connected. |
| `Liveview is on. Who may watch …` | Liveview is ready (2.22.0). Before that, `Liveview is ready but has no viewer key yet` meant it was waiting for `/liveview key viewer` in game. |
| `Liveview connected to the dashboard`, `… is watching` | An admin opened the Liveview tab. |
| `Liveview terrain is disabled: …` | The game's textures couldn't be fetched or packed; the rest of the line says why. Players, mobs and the feed still show. |
| `Liveview's old keys file couldn't be read: …` | The keys file is damaged. From 2.22.0 Liveview works without it. |
| `Couldn't send chat: …` | The rest of the line says which part is wrong. |

To test a config file from your own computer, put a copy named `mcstats-chat.properties` in the repo root
(it's gitignored) and run `node scripts/dev/test-chat-ingest.mjs`. It sends one test message the same way the
mod does and says what's wrong, without printing the secrets. Add `--check` to test without storing anything,
or pass another file's path.

## What it records

- **Chat**: public chat, `/say` and `/me`.
- **Joins and leaves**, and the server starting and stopping.
- **Deaths**: who died, how, who or what did it, and the weapon with its tooltip.
- **Advancements**: the whole tree, and each online player's progress in it.
- **Who's online**, with who's AFK (2.17.0) and who's vanished (2.33.0, Paper).
- **Game stats** (2.19.0): blocks mined and placed, and mobs killed.
- **Server performance** (2.19.0): TPS, MSPT, memory, entities and chunks.
- **Join addresses** (2.19.0): the address each player typed to connect. Not their IP address.
- **Gear**: armor, both hands, and the weapons and tools in a player's inventory, with how custom items look (2.5.0).
- **Other plugins' stats**, when you have those plugins: see [Extensions](#extensions).
- **Rewinds** (2.26.0): a short 3D recording when a player is flagged for cheating. See [Moderation](#moderation-2260).

Let your players know chat is logged.

### Not recorded

- **Private messages** (`/msg`, `/tell`, `/w`) between players in game, unless your server's admins switch on
  **Admins can see all whispers** (2.29.0; off to start with). See [Whispers](#whispers).
- **`/teammsg` and every other command.**
- **The rest of a player's inventory.** Admins can look at it live in [Liveview](#liveview), and only a rewind keeps it.

### Turning parts off

Each of these is a line in `config/mcstats-chat.properties`. [Settings](#settings) has them all.

| Line | What stops |
| --- | --- |
| `record_chat=false` | What players say (chat, `/say`, `/me`) stays on the server: not in the chat log or Liveview. Web chat is off with it, since messages from the website and Discord are logged as chat (2.16.0) |
| `system_messages=false` | Joins, leaves, deaths and advancements aren't logged. The "tracked by mcstats.live" notice still is |
| `afk_detection=false` | Working out who's AFK |
| `web_chat=false` | Messages from the website in game |
| `liveview=false` | Liveview, and rewinds with it |

## How each part works

Everything here uses the same `token`, with nothing extra to set up. The addresses, like `/api/ingest/gear`, are next to the chat one.

### Chat and server messages

Names are sent as chat shows them, with the team's prefix and colors, so the dashboard can match. Deaths and advancements are sent
styled as a whole, so a killer's name, a named weapon or an advancement's title keeps its color (1.1.0).

**Messages sent to everyone one by one** (1.8.0). Some mods announce things by sending each player the message themselves (where a
combat logger logged out, say) instead of broadcasting it. A system message that reaches every player on in the same tick is logged as a server
message too.

- With one player on, it's logged unless it answers something they did (a command, or anything else of theirs but a player leaving).
- Action-bar messages and the mod's own whisper lines are never logged.
- It uses a mixin on the player's system-message method, which only watches.

### Deaths

Each death also says how it happened, for the Combat page (1.4.0):

- the game's own name for the cause (`death.attack.player.item`, `death.fell.accident.generic`, …);
- who the game credits with it: a player's name and UUID, or a creature's type like `zombie`;
- the named item it was done with, and the tooltip the game shows for it (1.5.0);
- for a player's kill, the id of what the killer held, `air` for a bare hand (2.19.0).

It's all read as the death message is broadcast. Deaths from older versions still count: the dashboard works
out the killer from the message.

### Advancements

Sent to `/api/ingest/advancements` (1.6.0). The dashboard draws them as the tree at the bottom of each player's page.

- **The tree**, as the game lays it out: every advancement's title, description, icon, frame, parent and position, data packs'
  included. Sent when the server starts and after a data pack reload.
- **Each online player's progress**: which they have and when they got each, and how far they are in the ones they're partway
  through. Checked every 15 seconds, a few players at a time, and sent only when it changed, at most twice a minute per player.

### Who's online

Everyone in the server's tab list (UUID and name), sent to `/api/ingest/online` whenever it changes and every 20 seconds
regardless, with an empty list when the server shuts down (1.7.0). The dashboard adds them to the players the server-list ping names,
which can leave some out: it lists a sample at most, and players who turned off "Allow Server Listings" appear as "Anonymous Player".

### Who's AFK

A player is AFK after `afk_after_minutes` (5 by default) with no input of their own (2.17.0). Nobody is kicked or told anything in game.

- **Counts as being there**: turning the camera, pressing or letting go of a movement key, jump, sneak or sprint, switching hotbar slot, moving items
  in an inventory, chatting or running a command.
- **Doesn't count**: being moved (water, pistons, minecarts), a held-down key, and clicking in place.
- **On Minecraft 1.21.1 and older** the server isn't told which keys are down, so it goes by the camera, hotbar, inventory,
  sneaking, chat and commands.

### Game stats, performance and join addresses

These go with the online list (2.19.0):

| Field | What it is |
| --- | --- |
| `stats` | Each player's totals from the game's own statistics: `mined` (every block's "Mined"), `placed` (every block item's "Used") and `mob_kills`. Sent every 5 minutes for players whose numbers changed, and once more when a player leaves |
| `perf` | How the server is running, every 15 seconds: `tps` (counted by the mod), `mspt` (the game's average tick time), `ram` and `ram_max` in MB, `entities`, `chunks` |
| `host` | The address each player typed to connect. Paper keeps it; on Fabric and Forge a mixin reads it from the handshake |

### Gear

Each online player's armor (with trims and dye), both hands, and the weapons and tools in their inventory,
sent to `/api/ingest/gear` (1.2.0). It's checked every 10 seconds, a few players at a time, and sent only when it
changed, at most once a minute per player.

From 2.5.0:

- bows, crossbows, hoes, fishing rods, sticks, blaze and breeze rods and MMOItems weapons count as weapons;
- each item says its MMOItems type, id and tier, and a player head its skin;
- worn armor, and anything named, with lore or from MMOItems, comes with its tooltip.

From 2.40.0 it also has `max_health`, the most health a player can have in half hearts, when that isn't the normal 20 (a lifesteal
server's players). What a Health Boost effect adds isn't counted.

#### Eaglercraft skins (2.41.0, Paper)

The report also has the player's skin, from their game profile (2.13.0). Eaglercraft (Minecraft in a browser) doesn't put its skins
there, so the Paper plugin asks Eaglercraft's own server plugin, EaglercraftXServer, for them:

| Where Eaglercraft is | What it takes |
| --- | --- |
| On the proxy | `enable_backend_rpc_api` and `use_modernized_channel_names` set to `true` in its settings (both are off to start with), and a proxy restart. Tested on Velocity; not on BungeeCord |
| On the proxy, with EaglerXBackendRPC on this server | The same, and EaglerXBackendRPC on the modernized channel names too. The skins are read from it |
| On this Minecraft server | Nothing. Not tried on a real server yet |

Nothing is sent to a proxy that hasn't said an Eaglercraft player is ready. A skin the player uploaded goes to `/api/ingest/pack` once, by
its SHA-1, when the dashboard asks for it. One of Eaglercraft's built-in skins is only a number, and the dashboard shows Steve or Alex.

### Custom item looks

An item or armor piece the server's resource pack draws differently is sent with how the pack draws it (2.5.0): its pictures and how
it's held, or its 3D model, and armor's equipment pictures.

- **What counts**: its own `item_model`, `custom_model_data` picking a pack model, its own equipment asset, or the pack replacing the
  game's picture.
- **Which pack**: the `resource_pack` setting's, or else server.properties' `resource-pack` plus Nexo's, Oraxen's or ItemsAdder's
  generated pack (`plugins/Nexo/pack/pack.zip`, `plugins/Oraxen/pack/pack.zip`, `plugins/ItemsAdder/output/generated.zip`).
- **How it's read**: downloaded (at most 512 MB) into `config/mcstats-pack-cache` and checked again every 6 hours, on a background
  thread. Until that's done, items are sent without their look.
- **What's uploaded**: only the pictures and models the dashboard says it lacks, by their SHA-1, to `/api/ingest/pack`.

### Web chat

People signed in to the dashboard who may chat there (Admin → Roles) can type in the Chat log, as the player their account is linked
to (1.3.0). It's on from the start; `web_chat=false` turns it off within a few seconds, and the dashboard says so.

- The mod keeps one WebSocket open to `/api/ingest/link` and shows each message to everyone as `[Web] <name> message`, the name in its
  team's colors. Accounts set to chat as Admin show as `[Web] [Admin] message`.
- It's logged like other chat, with a "web" tag on the dashboard.
- If the server isn't connected, the dashboard says so and nothing is queued.
- A message the server was too busy to show within 4 seconds is dropped, rather than shown after the sender was told it failed (1.6.1).
  If no answer comes in time, the dashboard keeps the message as "sending…" and watches the log for it before saying it failed.

### Whispers

**From the website** (1.8.0): `/w Name text` (or `/msg`, `/tell`) typed on the dashboard is shown only to Name, as
`[Web] Sender whispers to you: text`.

**To someone on the website** (1.8.0): a whisper typed in game to someone who isn't on the server but has the dashboard open goes to their
page, and the sender sees `[Web] You whisper to Name: text`. Tab after `/w`, `/msg` or `/tell` suggests those players too, marked
`<web>`. This uses a mixin on the game's command handler, which only steps in for those whispers; if it can't apply, only that stops
working.

**Between players in game**: left alone and not recorded, unless your server's admins switch on **Admins can see all whispers** (2.29.0; Admin →
Chat and deaths → Web chat).

- Those whispers then go to the Chat log for the server's admins only, with plugins' names for them (`/pm`, `/r` and so on).
- They're read from the command as it's typed, so one a plugin then stops (a muted player's) is there too.
- The dashboard tells the mod whether it's on (`{"type":"whispers","log":…}`), and it's never on with `record_chat=false`.

### Telling players

Once the server is connected, players hear "[mcstats.live] This server's stats are tracked by mcstats.live. See them at <its page>",
with a second line inviting them to link a server of their own (2.5.0).

- **5 seconds after joining**, to that player. It can't be turned off, and isn't logged. On a network it's sent when a player joins the network,
  not when they go from one of its servers to another (2.38.0 on the server they go to, each with its own `backend=` name). If the dashboard
  doesn't say in time where they came from, it's sent.
- **Every 15 minutes**, to everyone on. It goes in the chat log as a server message, even with `system_messages=false`. It goes by the clock, so
  a network's servers all send it at once, and the chat log has it once, tagged All (2.38.0).
  `notice_every_15_minutes=false` stops it (2.20.0).

The link comes from the dashboard, in the web chat connection's greeting and with every upload (the `X-MCS-Page` response header), so it shows with
`web_chat=false` too.

## Extensions

What the mod reads from other plugins, mods and datapacks. Each part is sent only when that plugin is on your server, and most show on
the dashboard through an extension you can switch on or off at Admin → Extensions.

| Works with | What you get | Editions |
| --- | --- | --- |
| [LuckPerms](#luckperms) | Players' groups | All |
| [Nueva Eggs](#nueva-eggs-egg-smp) | Each player's egg | All |
| [EssentialsX and other vanish plugins](#vanish-essentialsx-and-others) | Vanished players stay hidden | Paper |
| [MMOCore](#mmocore-and-other-rpg-stats) | Level, class, professions, skills and more | Paper |
| [Vault and Sky Banker](#money-vault-and-sky-banker) | Players' money | Paper |
| [Wystern Collections](#wystern-collections) | Collections | Paper |
| [WysternKills](#wysternkills) | Bounties and PvP stats | Paper |
| [WysternFishing](#wysternfishing) | Catches and top fishers | Paper |
| [WysternClasses](#wysternclasses) | Each player's class | Paper |
| [Bolt](#bolt) | Practice stats: Elo, wins, win streaks | Paper |

Everything from MMOCore down is read through [PlaceholderAPI](https://modrinth.com/plugin/placeholderapi), so it needs that too. Its settings are
in one file: [RPG settings](#rpg-settings).

**Whatever you set there is shown to everyone who can see the dashboard.** Never add `%player_ip%` or anything else private.

### LuckPerms

Each player in the online report has `group`, their primary group's name in lower case (2.9.0). The report also has `groups: [{ id, name?, weight?, color?,
prefix? }]`: each group's display name, weight, the first color in its prefix as `#rrggbb`, and the prefix without colors, read at most
once a minute. It's read through LuckPerms' API by reflection, so the mod needs nothing to build or run without it.

### Nueva Eggs (Egg SMP)

Each player's egg type, level and energy go with their gear (1.4.0), read from the egg mod's scoreboard scores (`egg.type`, `egg.tier`,
`egg.energy`), and so do the eggs in their inventory. Nothing is sent if those scores don't exist.

### Vanish (EssentialsX and others)

Players hidden by EssentialsX's `/vanish`, or by another plugin that sets the usual "vanished" mark, are marked in the online list
(2.33.0; Paper and its forks). The dashboard shows them only to the server's admins and counts none of that time.

### MMOCore and other RPG stats

With MMOCore and PlaceholderAPI's MMOCore placeholders, each player's gear report has an `rpg` part for their page (2.5.0). It's read on the
server thread with the rest of the report: one PlaceholderAPI call per player, or two when skills or stats need a second look.

| Shown | Placeholders |
| --- | --- |
| Level, experience, experience for the next level, % of the way | `%mmocore_level%`, `%mmocore_experience%`, `%mmocore_next_level%`, `%mmocore_level_percent%` |
| Class (name, colour, icon and max level from `classes/<id>.yml`) | `%mmocore_class_id%`, `%mmocore_class%` |
| Mana's name | `%mmocore_mana_name%` |
| Most health, mana, stamina, stellium (never the current amounts) | `%mmocore_stat_max_health%` and so on |
| Points to spend | `%mmocore_skill_points%`, `%mmocore_class_points%`, `%mmocore_attribute_points%`, `%mmocore_attribute_reallocation_points%`, `%mmocore_skill_tree_points_global%` |
| Each attribute in `attributes.yml` | `%mmocore_attribute_<id>%`, `%mmocore_attribute_points_spent_<id>%` |
| Each profession in `professions/` | `%mmocore_profession_<id>%`, `%mmocore_profession_percent_<id>%`, `%mmocore_profession_experience_<id>%`, `%mmocore_profession_next_level_<id>%` |
| Stats (the `stats` setting) | `%mmocore_stat_<id>%`, else `%mythiclib_stat_<id>%` |
| Bound skills | `%mmocore_bound_<n>%`, `%mmocore_id_bound_<n>%`, `%mmocore_skill_level_<id>%` |
| Guild, party, quest | `%mmocore_guild_name%`, `%mmocore_guild_tag%`, `%mmocore_party_member_<n>%`, `%mmocore_quest%`, `%mmocore_quest_progress%`, `%mmocore_quest_objective%` |

Which attributes, professions and classes there are is read from MMOCore's files every 5 minutes. Without MMOCore, only your own
placeholders are sent.

### Money (Vault and Sky Banker)

Goes with the RPG stats as `money: [{ id, name, v, t, total?, bank? }]` (2.9.0):

| Currency | Placeholders |
| --- | --- |
| Balance (`balance`), with Vault | `%vault_eco_balance%` (PlaceholderAPI's Vault expansion), else Sky Banker's `%skybanker_purse%` |
| Bank (`bank`), with Sky Banker (`Sky_Banker`) | `%skybanker_balance%`, and for its account `%skybanker_account%`, `_level%`, `_limit%`, `_space_left%`, `_progress%`, `_interest_timer%`, `_next_upgrade_cost%` |
| Your own (`c1` … `c6`) | `money_1` … `money_6` |

- Numbers are read as the plugins write them: "1,234,567" (Sky Banker), "1234.5" (Vault), "1.2k", "$1,234" and "1.000.000" all work.
- Sky Banker answers only for players who are online, which is when the mod reads anyway.
- The dashboard works out a player's total. PlaceholderAPI Math can't add Sky Banker's numbers (they have thousands separators), so a
  Math currency of your own should use `{vault_eco_balance}` and the like, marked `nototal`.

### Wystern Collections

List the ids from its `collections.yml` under their categories in the `collections_<category>` lines (2.9.0). They're read once a minute per player,
since there can be a hundred of them.

- **Sent as** `collections: { cats: [{ id, items: [{ id, name, l, a, n, p, m }] }], tiers, started, maxed, total, rank }`.
- **Read from** `%<prefix>_<id>_level%`, `_amount%`, `_next%`, `_levelpercent%`, `_maxlevel%`, `_name%`, and `%<prefix>_tiers%`,
  `_started%`, `_maxed%`, `_total%`, `_global_rank%`.

### WysternKills

Shown by the WysternCraft Combat extension (2.10.0). Asked for only while PlaceholderAPI has the `wysternkills` expansion.

- **Sent as** `pvp: { bounty, bounty_text, bounty_short, rank, streak, kills, deaths, kdr }`.
- **Read from** `%wysternkills_bounty%`, `_bounty_formatted%`, `_bounty_short%`, `_rank%` (left out when it's `-`, no bounty),
  `_streak%`, `_kills%`, `_deaths%` and `_kdr%`.

### WysternFishing

Shown by the WysternCraft Fishing extension (2.11.0). Asked for only while PlaceholderAPI has the `wysternfishing` expansion.

- **Sent as** `fishing: { catches, unique, creatures, rank: { catches?, unique?, creatures? }, top? }`.
- **Read from** `%wysternfishing_catches%`, `_unique%`, `_creatures%` and `_rank_<kind>%` (left out when it's `-`, unranked).
- **`top`** is the plugin's top ten of each kind, `{ kind: [[name, value]] }` from `%wysternfishing_top_<kind>_<n>_name%` and
  `_value%`, read at most once a minute. It's the same for everyone, so it goes only with the report of the online player whose UUID sorts first.

### WysternClasses

Shown by the WysternCraft Classes extension (2.12.0). Asked for only while PlaceholderAPI has the `wysternclasses` expansion.

- **Sent as** `wysternclass`: the player's class without its colors, or `""` when they have none, so the dashboard can tell a player
  without a class from a server without the plugin.
- **Read from** `%wysternclasses_class%`.

### Bolt

Shown by the Bolt Practice Stats extension (2.40.0). For Refine Development's Bolt; asked for only while PlaceholderAPI has its `bolt` expansion.

- **Sent as** `bolt: { kills, wins, ranked_wins, winstreak, kdr, tournament_wins, event_wins, elo }`.
- **Read from** `%bolt_stats_kills%`, `_wins%`, `_ranked-wins%`, `_winstreak%`, `_kdr%`, `_tournament-wins%`, `_event-wins%` and
  `_globalelo%`. One that doesn't give a number is left out.
- **To check it**, run `/papi parse me %bolt_stats_globalelo%` in game: it should answer with your Elo.

### RPG settings

In `plugins/mcstats/mcstats-rpg.properties`, made the first time PlaceholderAPI is found. Saved changes are picked up within a few seconds.

| Key | |
| --- | --- |
| `enabled` | `false` to send no RPG stats (default `true`) |
| `mmocore_folder` | Where MMOCore's files are; blank is `plugins/MMOCore` |
| `stats` | The stat ids to show, separated by commas; blank is the usual ones (health, mana, stamina and stellium with their regeneration, damage of each kind, attack speed, armor, defense, crits, dodge, parry, block, cooldown reduction, speed, luck) |
| `skill_slots` | How many bound skill slots to show, 0 to 12 (default `8`) |
| `extra_1` … `extra_16` | Your own placeholders, from any plugin, as `Label\|%placeholder%` (e.g. `Coins\|%vault_eco_balance_formatted%`) |
| `money` | `auto` (the default, and what a file from before 2.9.0 gets): the balance and Sky Banker's bank; `off`: no money |
| `money_1` … `money_6` | Currencies of your own (2.9.0), as `Label\|%placeholder%`, the placeholder giving a number; add `\|nototal` to leave one out of the total |
| `collections_prefix` | The collections plugin's placeholder prefix (2.9.0; default `wysterncollections`) |
| `collections_<category>` | Its collections in that category, by id, separated by commas (2.9.0), e.g. `collections_mining=cobblestone,coal,diamond` |
| `wysternkills` | `auto` (the default, and what a file from before 2.10.0 gets): WysternKills' bounties and PvP stats whenever its placeholders are there; `off`: never |
| `wysternfishing` | `auto` (the default, and what a file from before 2.11.0 gets): WysternFishing's catches whenever its placeholders are there; `off`: never |
| `wysternclasses` | `auto` (the default, and what a file from before 2.12.0 gets): WysternClasses' class whenever its placeholders are there; `off`: never |
| `bolt` | `auto` (the default, and what a file from before 2.40.0 gets): Bolt's practice stats whenever its placeholders are there; `off`: never |

## In-game menus (/mcstats)

Every player can open chest-style menus with `/mcstats view` (or just `/mcstats`). Nothing in them can be taken
out; clicking an item opens its page, and each page has a Go Back arrow.

- **Your Profile**: choose how your 3D model looks on your dashboard page. *Displayed Main Hand* and
  *Displayed Off Hand*: click it, then click any item in your own inventory below. The item stays shown after
  you put it away; right-click (or *Automatic*) goes back to your best weapon. *Particle Effect*: one of 17
  particles that float around the model (you see a puff of it in game when you pick it). *Reset Display*
  undoes all three. Changes reach the dashboard within a few seconds, with the next gear report.
- **Server Stats**: the head of everyone who has played on the server, online players first. Hovering shows
  their name, playtime, whether they're online (or when they were last seen) and their role (operators show
  as Admin, in red). Clicking opens their stats: playtime, kills, deaths, K/D, damage, distance, jumps,
  trades, fish, and what they show on the website. The hopper changes the order.
- **Leaderboards**: the top 10 for playtime, player kills, mob kills, deaths and distance, with your own place.
- **Website**: a link to your page on the dashboard (needs dashboard 2.2.0, which tells the mod its address).

The numbers are the game's own statistics (`world/stats/<uuid>.json`), so they go back to the world's start.
Choices are kept in `config/mcstats-profiles.json`.

| Command | What it does |
|---|---|
| `/mcstats view` | The main menu |
| `/mcstats profile` | Your Profile |
| `/mcstats stats [player]` | Every player's heads, or one player's stats |
| `/mcstats top` | Leaderboards |
| `/mcstats page [player]` | A link to your (or their) dashboard page (`/mcstats link` before 2.32.0) |
| `/mcstats link` | Asks whether you meant `/mcstats connect` or `/mcstats page` |
| `/mcstats connect [email]` | Connect your mcstats account: an anvil to type the email in (or give it here). Once someone signed in with that email clicks Connect above the dashboard's chat box, they chat from the website as you |
| `/mcstats disconnect` | Stop that account chatting as you |
| `/mcstats particle <name\|none>` | Set your particle effect without the menu |
| `/mcstats reset` | Back to the automatic look |
| `/mcstats flag <player> [why]` | Report a player you think is cheating: the last seconds and the next are recorded for the mods (2.26.0; once an hour, mods and admins without a wait) |
| `/mcstats record <player> <minutes\|stop>` | Mods and admins of partner servers: record a player for up to 15 minutes (2.26.0) |
| `/mcstats setup [code] [name]` | Operators and the console: link this server to its page ([Setup](#setup-once)); without a code, how it stands (2.39.0) |
| `/mcstats help` | Lists these in game |

The dashboard's admins can switch any of these off but `/mcstats setup` and `/mcstats help` (2.4.0 or newer; Admin → Mod and
commands). A command that's off doesn't run, and leaves tab completion, `/mcstats help` and the menus. What's
off is kept in `config/mcstats-commands-off.txt`, so it holds from the start of the server.

`/liveview help` lists Liveview's commands, as does the dashboard's Liveview page.

## Liveview

Dashboard admins can watch the world from the dashboard's Liveview tab: the terrain around their camera, every
online player, nearby mobs, inventories and chests, and a feed of what happens. Watching never changes the world.
If you switch it on, those allowed controls can also move items in containers (`liveview_control`) and run commands as the server console (`liveview_commands`). The dashboard's
[README](../README.md#liveview-for-admins) describes the page; this is the server's side of it. What travels between the
mod and the page, message by message, is in [PROTOCOL.md](PROTOCOL.md).

**The website decides who gets in (2.22.0).** Everyone with the **Liveview** tick on the server's Admin → Roles page may
watch, and everyone with **Liveview controls** may use the controls. Owners and admins have both from the start.
There's no key to enter. Taking a tick away ends an open view within
seconds. On the server you can still turn it off for everyone: `liveview=false` turns off all of Liveview and
`liveview_control=false` only the controls (saved changes are picked up within a few seconds). On a new server the controls are off
until you set `liveview_control=true` (2.36.0), and console commands until you set `liveview_commands=true` as well (2.35.0). A server from
before keeps what it had.

`/liveview who` (operators) lists the dashboard accounts watching right now, and which have controls on.

Visitors can look around too (2.23.0), once you switch that on under Admin, then Liveview, on your dashboard: only near the locations you made public there, and
without commands or item moves, which the mod never takes from them. There's nothing to set on the server; `liveview=false` turns it off with the rest.
See [PROTOCOL.md](PROTOCOL.md#the-home-pages-demo-2230).

Leave Liveview controls ticked only for people you'd make an operator: with `liveview_commands=true` it runs anything the console can. Watching
alone can never change the world.

**Before 2.22.0** the server also kept its own list of accounts it let in, and an account needed both the tick and a
place on it: by entering a key made with `/liveview key viewer` or `/liveview key control`, or by an operator's
`/liveview access viewer|control|remove <email>`. Those commands still work and keep the list (with the keys' hashes, in
`config/mcstats-liveview.json`; don't publish that file), but a mod from 2.22.0 doesn't check it.

Every command and item move from the dashboard is logged with the account that made it:

```
Liveview command from someone@example.org: /gamemode creative Steve
```

**How it connects.** Nothing listens on the server. When an admin opens the tab, the dashboard asks for the view
over the web chat connection, and the mod opens a second WebSocket to `/api/ingest/liveview` next to the chat url
(same token, no extra setup). It closes again a minute after the last viewer leaves. From 2.8.0 that web chat
connection is open whenever Liveview is on, even with `web_chat=false`: the mod then says so when it connects and
refuses chat over it, so Liveview works without web chat. Older versions need `web_chat=true` for Liveview.

**Textures.** The server jar has no textures, so the first time someone watches, the mod downloads the official
Minecraft client jar for the server's version from Mojang (checked against Mojang's published hash) into
`config/mcstats-liveview-cache`, and packs the textures from it and from the installed mods. The server needs to
reach `piston-meta.mojang.com` and `piston-data.mojang.com` for that; if it can't, players, mobs and the feed still
show, without terrain, and the console says why. Set `liveview_client_jar` to a client jar's path to skip the
download.

**Mobs' shapes** come out of that jar too: the models are code in it, which the mod runs, apart from the server's own, to read
them. Before 26.1 Mojang shipped the client with its names scrambled, so on 1.21.11 and older the mod also downloads Mojang's
published list of them (8 to 12 MB, checked and kept the same way; 2.26.2). With your own `liveview_client_jar`, put
that list beside it, named the same but ending in `.txt`, to skip this download as well: it's `client_mappings` in the version's JSON
from Mojang. Without it mobs are drawn as boxes, and the console says why. Nothing of Mojang's is in the mod itself. Reading
the models takes about a fifth of a second and 4 to 7 MB of memory, once, and not on the server's own thread.

Armor and animals' looks (a tabby cat, a snowy wolf, a dark brown horse) show on every version too (2.26.3; before that, no
armor before 1.21.9, and one look for each animal before 1.21.5). What older versions still don't show is armor from other mods
that keep its textures anywhere but Minecraft's own place for them (`textures/models/armor/<material>_layer_1.png` before 1.21.2).

**An empty server.** Minecraft pauses a server 60 seconds after the last player leaves
(`pause-when-empty-seconds` in `server.properties`), and a paused server stops updating the view. Set it to `0`
to keep the view live with nobody on. A host that puts the whole server to sleep when it's empty can't be
watched until it wakes.

**What it costs the server.** Nothing until someone watches. While they do, only what's near a viewer's camera is read
and sent (2.25.0): the terrain, once, and then the parts of it that change; the mobs and particles around it; players
there as they move, and everyone else about once a second, for the player list and the map. Blocks broken and placed,
fights and items used are told only near a camera, or when it's the player a viewer has picked. On a page showing the
player list, the log or the console, no terrain or mobs are read at all.

The chunks around a camera are loaded from disk if they're saved, a few at a time, and let go two seconds after the camera
moves on. New land is never generated for a camera (2.25.0), so flying past the edge of the explored world shows
nothing there. The chunks nearest the camera tick, as they would near a player, and mobs near one don't despawn for lack
of a nearby player. `liveview_camera_chunks` sets how far a viewer sees. When the server's ticks take over 42 ms on
average, Liveview reads less and less often until they don't.

Liveview uses two more mixins (`mcstats_liveview.mixins.json`): one watches the particles and effects the game
sends to players, so the page can show them; the other keeps mobs near a viewer's camera from despawning. Like
the others, if one can't apply, only that part stops working.

## Moderation (2.26.0)

When a player is flagged for cheating, the mod saves what happened around them as a **rewind**: a 3D recording your mods and admins
watch on the dashboard, under Admin → Moderation. There's nothing to set up in the mod. Everything about it is chosen on that
page (how much is saved, whose flags count, who may use `/mcstats flag`) and kept in `config/mcstats-moderation.json`, so it holds from
the start of the server. Rewinds use Liveview's recorder, so they need `liveview=true` (the default) in the config.

**What's in one**: the world around the player, every player and mob with what they wear and hold, dropped items, arrows,
particles, blocks breaking, chat, each player's inventory and ender chest nearby, and what's in every chest,
barrel and shulker box within 24 blocks.

**LuckPerms** (2.28.0): with it installed, a rewind also has the groups the player was in, and the dashboard's mods can see what those groups
may do. Group permissions are only read, and only people with Moderation see them.

**Anticheats it hears by itself.** On Paper: Grim, Vulcan, Matrix, Spartan, Vacan, Themis, Intave, Polar, Karhu, Kauri, Verus, NoCheatPlus,
LightAntiCheat, TotemGuard, AntiCheatAddition, Negativity (1), Sparky, GodsEye, AntiCheatReloaded, AntiHaxerman, AstroAC, FlappyAnticheat, Gladiator,
Reflex and Soaroma. On Fabric: Grim and Praxic. Everywhere: Minecraft's own checks ("moved too quickly", "moved wrongly", and being
kicked for flying). The ones found on your server are named on the Moderation page and in the server's log at the start.
What counts is what an anticheat alerts staff to, not every small slip it notes for itself; that's set in its own config (Grim's
`punishments.yml`, for one). The hook for Grim has been run against the real plugin (2.3.75 on Paper 1.21.11). The others are
written from their published APIs, so if yours is named but its alerts make no rewinds, use the command below.

**Any other anticheat**, either of these:

- Have its config run a console command when it punishes or alerts: `mcstats flag <player> <check>`.
- Paste the line it prints in the console on the Moderation page, with `{player}`, `{check}` and `{vl}` where those go, such as
  `{player} failed {check} (VL {vl})`. It has to be the whole start of the line (a tag like `[Matrix]` before it can be left out), so nobody
  can set it off by typing it in chat.

**What it costs.** Measured with 2.26.7 on Fabric 26.2 and a fast computer (an Apple M5), with made-up players; a slower server takes longer.

- **All the time**, to keep the last seconds in memory for everyone: about 0.02 ms of each 50 ms tick with 5 players, 0.08 ms with 40 spread
  out, and 0.1 to 0.15 ms with 100 in one crowd among 1,300 mobs. For that crowd it's 2 MB of memory for the 5 seconds
  before a flag, and 16 MB for a partner server's whole minute.
- **While someone is recorded**: about 0.8 ms a tick with 40 players on, and 1.5 ms for two at once in that crowd. More than half of the second is
  Liveview's own work, the same as an admin watching. It reads chunks that are loaded already and never loads or makes any.
- **The tick of a flag**: 1 to 2 ms more, and 7 to 15 ms for the first after a start. Writing, zipping and sending are on other threads.
- **When the server struggles** (ticks over 42 ms on average), the seconds before a flag leave out mobs, inventories and chests are read
  more slowly, and an anticheat's flags make one rewind at a time. `/mcstats flag` from a player or a mod still makes one.

A 10-second rewind is one to three megabytes.

## How it gets to the dashboard

```
Minecraft server ── mod queues each message ──► every few seconds, one HTTPS POST
                                                 to /api/ingest/chat on the Worker
                                                 (/mcstats setup got its key from /api/ingest/setup)
                    Worker ─────────────────────► the key (token=) says which server it's from; that
                                                  server's own Durable Object checks it and stores the rows
Dashboard ◄────────── /<server>/api/chat ◄─────── read by that server's Chat log page

Dashboard ── POST /<server>/api/chat/send ────► Worker checks the signed-in account may chat here
                                     ──► that server's link object ──► the mod's WebSocket (/api/ingest/link)
                                     ──► mod shows "[Web] <name> …" in game, answers ok, logs it as chat
```

The upload runs on a background thread, so the game never waits on it. If the dashboard can't be
reached, messages wait and are retried with backoff. Anything still unsent at shutdown is saved to
`config/mcstats-chat-pending.json` and sent after the next start. Each message has a unique id, so a
retried batch is never stored twice.

## Updating itself (2.14.0, without a restart from 2.15.0)

When a newer mcstats is out, the server's config file allows it (`auto_update=true`; off in a new file from 2.37.0) and its owners have
switched it on in the dashboard (Admin → Mod and commands → Updates; it's off unless they do), the mod downloads it, puts it in place of its own jar and, from 2.15.0, starts it
at once while the server runs. Players stay on; the website's connection and any Liveview viewers reconnect. An update that
can't start that way waits for the next restart, which the mod can do itself once nobody's on.

**Downloading** (2.14.0):

1. Each time the web chat connection opens, a dashboard with a newer release sends `{"type":"update", …}` (2.1.0, the
   in-game notice). From the 2.14.0 dashboard it also has `auto: { version, jar, sha256, size, sig }` (`sig` from 2.35.0): the jar for exactly
   this edition (Fabric, Paper or Forge) and this Minecraft version, by the User-Agent. There's no `auto` when the
   server hasn't switched updating itself on (it's opt-in), or when no jar of the newest version is built for that
   Minecraft version; the notice then asks for the update by hand as before. Switching it on or off on the dashboard
   sends the message again, with or without `auto`, to a mod that's connected.
2. From 2.35.0 the mod checks `sig`, the release's signature ([Signed releases](#signed-releases-2350)), and downloads nothing
   without a good one. Then it (`AutoUpdater`) downloads `/downloads/<jar>` from the host it uploads to, without following redirects, into
   `.mcstats-update-<version>.part` beside its jar, and checks the size and SHA-256.
3. It renames its own jar to `<name>.jar.old`, then moves the download in as `<name of the new jar>.jar`. The old one
   goes aside first: if the server died between the two steps it would start without mcstats, rather than with two
   copies, which stops Fabric and Forge from starting at all. Loaders only load `.jar` files, so the `.old` and the
   `.part` are never loaded. On Linux and macOS the running server keeps reading the renamed jar it has open.
4. The next start removes the `.jar.old`, and warns in the log if another mcstats jar is in the same folder.

### Signed releases (2.35.0)

Every jar from 2.35.0 is signed with mcstats's release key (Ed25519). The private key is held only by the people
who release mcstats, as a file on three computers. It isn't on the website, on GitHub or with any hosting company, so breaking into
those doesn't give someone the key; the public one is built into the mod (`ReleaseKeys`) and in
[release-key.pub.pem](release-key.pub.pem). What's signed is the jar's name, size and SHA-256, so an older jar, or one for
other software, can't be passed off as the new version. The mod won't update itself to a jar that isn't signed: it says so in
the log and on the dashboard, and goes on running as it is. From 2.35.1 operators in game are warned about it too, without a download link.

To check a jar you downloaded yourself, get `mcstats-<version>-SHA256SUMS` and its `.sig` from the
[release on GitHub](https://github.com/EmptyConsole/mcstats.live/releases), and `release-key.pub.pem`, into the same folder
(needs OpenSSL 3 or newer):

```bash
openssl pkeyutl -verify -pubin -inkey release-key.pub.pem -rawin -in mcstats-2.35.0-SHA256SUMS -sigfile mcstats-2.35.0-SHA256SUMS.sig
shasum -a 256 --ignore-missing -c mcstats-2.35.0-SHA256SUMS
```

The first should say `Signature Verified Successfully`, the second `OK` beside your jar.

### Checking a jar against the source

The signature says a jar came from us. To check that it was built from the code in this repository, build the same version and
compare. The [Terms](https://mcstats.live/terms) allow building and decompiling the mod for this. You need Git and JDK 25
(Eclipse Temurin is what releases are built with). For the Paper jar of 2.41.0 for Minecraft 1.21.4:

```bash
git clone --branch v2.41.0 --depth 1 https://github.com/EmptyConsole/mcstats.live.git
cd mcstats.live/mod
./gradlew :paper-1.21.4:build      # Fabric: ./gradlew :1.21.4:build   Forge: ./gradlew -p forge :1.21.4:build
shasum -a 256 paper/1.21.4/build/libs/mcstats-paper-2.41.0+mc1.21.4.jar
```

The Fabric jar is in `versions/<mc>/build/libs/` and the Forge one in `forge/<mc>/build/libs/`. The SHA-256 should be the one for
that jar in `mcstats-2.41.0-SHA256SUMS` on the [release](https://github.com/EmptyConsole/mcstats.live/releases), and the same as
`shasum -a 256` gives for the jar on your server. If it isn't, first check the tag and the JDK, since another JDK can compile the same
code to different bytes. If it still differs, tell us at consoleempty@gmail.com.

**For whoever releases the mod:** `npm run build:mod` signs the jars (`scripts/sign-release.mjs`) with
`~/.config/mcstats/release-key.pem`, or the file `MCSTATS_RELEASE_KEY` names, and writes `mod/signatures/<version>.json`, which is
committed with them. Without the key a version can't be released: `npm test` fails. Keep a backup of the key. If it's lost,
servers from 2.35.0 can't update themselves until their owners put in a jar with a new key by hand. To change the
key on purpose, add the new one to `ReleaseKeys` in a release signed with the old one.

### Starting it without a restart (2.15.0)

The mod is two parts:

- **The shell** stays as the server started it: `dev.mcserverstats.shell` (`Shell`, the `Core` interface,
  `CoreLoader`, `WhisperSuggestions`), the entry points and event code (`src/fabric`, `src/paper`, `src/forge`) and
  the mixins (`src/mixin`, `forge.mixin`). It hands every event to `Shell.core()` when it comes and never names one of
  the core's classes (`node scripts/mod-info.mjs --check`, run by `npm test`, fails if it does).
- **The core** is everything else (the chat log, Liveview, the uploads, the updater), started through `CoreMain`.

Once the new jar is in place, `Shell.live` loads that jar's core in a class loader of its own (`CoreLoader`: the core's
classes from the new jar, everything else, the game's and the shell's included, from the loader the server gave the
mod). If its `CoreMain.SHELL_API` equals the running `Shell.API`, then on the server thread the running core detaches
(threads and connections stop, what's waiting to be sent is saved for the next one, mcstats menus close, its
`/mcstats` and `/liveview` come out of the command tree), the new one attaches (as at a start, but without logging the
server as started, and with players' sessions going on) and adds its commands, and players are sent the new command
tree. Operators online are told "Now running X". If the new core fails to start, a fresh copy of the running one takes
over again, and the new version waits for the restart.

A release that changes the shell package bumps `Shell.API` (`mod-info --check` fails until it's bumped or the change is
recorded with `node scripts/mod-info.mjs --accept-shell`, in `mod/shell-api.txt`); its jar then waits for a restart.
Changes to the mixins or the loader code don't need a new API, but they only take effect at the restart.

**Restarting for it**: with `auto_restart=when_empty`, an update waiting for a restart restarts the server once nobody
has been on for 5 minutes (Fabric and Forge stop the server, as `/stop` does; Paper uses its own restart, which runs
`restart-script` from spigot.yml when there is one). Only for servers that something starts again after they stop.
The check runs every 20 seconds from a clock of its own rather than from server ticks, because an empty server stops
ticking once `pause-when-empty-seconds` (1.21.2+) has passed.

The mod tells the dashboard how it went (`{"type":"update_state","state","version","error"?,"note"?,"restart"?}`,
states `off`, `downloading`, `staged`, `live`, `failed`, `manual`), shown under Admin → Mod and commands and in the
update notice; operators in game are told "Update ready" when it waits for a restart.

A failed download (no connection, a wrong hash) is tried again at the next reconnect after an hour. **Windows** won't
rename a jar that's in use, so there the download is left beside the old jar as `<new jar>.pending` and the owner is
told to swap them with the server stopped. Updating needs the web chat connection, which is open while web chat or
Liveview is on. The config file's `auto_update=false` turns it all off, `update_without_restart=false` keeps updates
for the next restart, and `auto_restart=when_empty` lets the mod do that restart; a file without those lines has
`true`, `true` and `off`. A new file has had
`auto_update=false` since 2.37.0. Mods before 2.14.0 can't update themselves, and 2.14.0 can't start an update without a
restart: going to 2.15.0 takes one more restart.

## Paper

The same mod as a Paper plugin, `mcstats-paper-<version>+mc<minecraft>.jar`, built from the same source (from 2.4.0).
It goes in the server's `plugins/` folder and keeps its files in `plugins/mcstats/` (the same files the Fabric mod keeps
in `config/`: `mcstats-chat.properties`, the pending messages, profiles, the commands switched off, Liveview's keys and
texture cache). It needs nothing else installed. Paper runs on Mojang's own names, so the plugin calls the game directly,
as the Fabric mod does; that ties each jar to the Minecraft versions in its `mcstats.json` (from 2.6.0 a range, like
the Fabric jars'). On any other it logs which jar to download and stays off; on an older Paper than it's built for, Paper
itself refuses it with "Unsupported API version". Before 1.20.5 Paper ran on Spigot's names, so the 1.20.1, 1.20.2 and
1.20.4 jars are remapped to those as they're built (paperweight's reobf), and each runs on that one version. It runs on
Paper, and usually on forks of Paper such as Purpur (untested); not on Spigot, Bukkit or Folia.

Built for every Paper release from 1.20.1 (Paper skipped 1.20.3, 1.21.2 and 26.1): jars for 1.20.1, 1.20.2, 1.20.4,
1.20.5–1.20.6, 1.21–1.21.1, 1.21.3, 1.21.4, 1.21.5, 1.21.6–1.21.8, 1.21.9–1.21.10, 1.21.11, 26.1.1–26.1.2, 26.2, 26.3,
26.4 and 26.4.1.
Before 1.20.6, where Paper has no command event, /mcstats and /liveview go straight into the game's own command
dispatcher, which Paper turns into Bukkit commands (again after each reload).

The Fabric mod's mixins are replaced like this (the address a player typed to join needs none: Paper keeps it):

| Fabric | Paper |
| --- | --- |
| Whispers to a player who's only on the website (`CommandsMixin`) | Bukkit's command event, before other plugins see it |
| /msg suggesting website players (`CommandsMixin`) | the same change to the game's /msg, made once the server is up and after each /minecraft:reload |
| Messages sent to everyone one by one (`ServerPlayerMixin`) | the plugin watches the system messages the server sends each player. A message every player on got is logged, as on Fabric, but only with **two or more** players on: with one, there's no telling a message to everyone from an answer to them |
| Liveview's particles and effects (`ServerLevelMixin`) | explosions, block breaks, death poofs, snowballs and eggs breaking and splash potions come from Bukkit's events and show anywhere; other particles (hearts, crits, smoke…) are read from what's sent to players, so they show **only near a player** |
| Mobs near a Liveview camera don't despawn (`MobMixin`) | **left out**: Paper has no way to do it without changing the world. Mobs near a camera far from every player can despawn as usual |

Chat, /say and /me are read from Bukkit's events; joins, leaves, deaths and advancements from Paper's, as Paper finally
words them, so one a plugin rewords is still logged as a join (or leave, death, advancement) of that player. Commands run
from Liveview's controls go through the game's own command system, so other plugins' commands work too, and their
answers come back to the dashboard.

The plugin's User-Agent ends in `Paper` (`mcstats-chat/2.5.0 (Minecraft 26.2) Paper`), so the dashboard offers Paper
jars in its update notices and on Admin → Mod and commands.

## Forge

The same mod for Forge, `mcstats-forge-<version>+mc<minecraft>.jar` (from 2.6.0), built from the same source. It goes in
the server's `mods/` folder and keeps its files in `config/`, exactly as the Fabric mod does, and needs nothing but Forge
(not NeoForge). It only runs on a dedicated server: in single player it logs that it stays off. Players without it can
join (`displayTest="IGNORE_ALL_VERSION"`).

Built for every Forge release from 1.20.1 (Forge skipped 1.20.5 and 1.21.2): jars for 1.20.1, 1.20.2, 1.20.3–1.20.4,
1.20.6, 1.21–1.21.1, 1.21.3, 1.21.4, 1.21.5, 1.21.6–1.21.8, 1.21.9–1.21.10, 1.21.11, 26.1–26.1.2, 26.2, 26.3, 26.4
and 26.4.1, each saying which Minecraft and Forge versions it takes in its `META-INF/mods.toml`.

It uses the Fabric mod's five mixins as they are (`src/mixin`). What Fabric API gives the Fabric mod comes from Forge's
events (server start and stop, commands, ticks, players joining and leaving, deaths, block breaks, attacks, using items
and blocks, data pack reloads), except the chat, /say, /me and server messages, which Forge has no event for once
they've been sent: one more mixin, `PlayerListMixin` (`src/forge`), reads them where Fabric API does. Forge runs on SRG
names up to 1.20.4, so the build writes the mixins' targets in those names into the classes (no refmap); from 1.20.5
Forge runs on Mojang's names.

2.6.0 was booted on every Minecraft release from 1.20.1 to 26.3 on each loader it exists for (23 on Fabric, 20 on Paper,
21 on Forge), each against a stand-in dashboard: the server start, `/say`, `/mcstats` and `/liveview`, the advancement
tree and who's online all reached it. Up to 1.21.11 (26.1 on Fabric and Paper) a test player also joined, was given dyed
and trimmed armor, a renamed enchanted sword and an Egg SMP egg, opened `/mcstats view`, chatted, died and left, and the
gear report carried all of it.

2.34.0 was booted on 26.4 and 26.4.1 on each loader: tab completion for `/mcstats`, `/liveview` and `/msg`, the command list
players are sent, and a core taking over without a restart, at start and after `/reload`. No player joined.

From 26.4 the game keeps two trees of its commands, made from a full one it then drops (`CommandTree` in `shell/`), and on
Fabric and Forge a command can't be hidden from only some players: `/mcstats flag` and `/mcstats record` show for everyone
there, and refuse whoever may not use them.

The mod's User-Agent ends in `Forge` (`mcstats-chat/2.6.0 (Minecraft 1.20.1) Forge`), so the dashboard offers Forge jars
in its update notices and on Admin → Mod and commands.

## Building

Needs JDK 25. The Paper jars are built on Java 21 (up to 1.21.x) and 25 (26.x), which Gradle downloads if they aren't
installed (`-Porg.gradle.java.installations.paths=<jdk>` points it at one you have); Paper's own tools for some
versions can't run on a newer JDK. Jars for 1.20.1 to 1.20.4 are compiled for Java 17.

```bash
cd mod
./gradlew build                  # → versions/<mc>/build/libs/mcstats-fabric-<version>+mc<mc>.jar (Fabric)
                                 #   paper/<mc>/build/libs/mcstats-paper-<version>+mc<mc>.jar (Paper)
                                 #   forge/<mc>/build/libs/mcstats-forge-<version>+mc<mc>.jar (Forge)
./gradlew :26.2:build            # one Fabric version
./gradlew :paper-26.2:build      # one Paper version
./gradlew -p forge :26.2:build   # one Forge version
```

The Forge jars are a Gradle build of their own (`forge/`, with Architectury Loom, Fabric Loom's fork that also builds
for Forge), because its plugin can't be loaded next to Fabric's Loom in one build; `./gradlew build` runs it too. The
first build of each Forge version sets Forge up, which takes several minutes.

The source is in five parts: `src/main` is shared by all three; `src/mixin` has the five mixins the Fabric and Forge mods
share; `src/fabric` is the Fabric entry point (`FabricEntry`) and `fabric.mod.json`; `src/forge` is the Forge entry point
(`ForgeEntry`), its `PlayerListMixin` and `mods.toml`; and `src/paper` is the plugin (`PaperPlugin`, Bukkit's events in
`PaperEvents`, the network watcher in `NetworkTap`) and its `plugin.yml`. All of it goes through the preprocessor
(`preprocess.gradle`), which also takes `//#if PAPER`, `//#if FABRIC` and `//#if FORGE` for the odd line in shared code
that differs. A version group is a folder in `versions/` (Fabric), `paper/` or `forge/` with its versions in
`gradle.properties`.

Most differences between Minecraft versions are in `dev.mcserverstats.compat`: `Compat` for the game's methods, and
`ItemData` for what an item carries (data components from 1.20.5, NBT tags before). Names Mojang only renamed are in
`versions/renames.txt`. Liveview reads the game's own classes far more than the rest of the mod does (chunks, block
models, entity models), so expect it to need changes for a new Minecraft version; everything that touches Minecraft is
in `dev.mcserverstats.liveview.mc`.

When you release a version, bump `version` in `gradle.properties` and add it to [CHANGELOG.md](CHANGELOG.md) (and a
summary to the repository's root [CHANGELOG.md](../CHANGELOG.md)).
