# Changelog: the mcstats server mod

Every release of the mod in `mod/`, newest first. The version is `version` in
[gradle.properties](gradle.properties); the jar is `mcstats-fabric-<version>+mc<minecraft>.jar`
(Fabric; `mcstats-chat-…` up to 2.17.0), `mcstats-paper-…` (Paper) or `mcstats-forge-…` (Forge).

The numbers follow [semantic versioning](https://semver.org): a patch release fixes something, a minor
release adds something that older dashboards simply ignore, and a major release changes what the mod is
or what it needs, so server owners have to do something. Each entry says which dashboard features need
that version; an older mod keeps working with a newer dashboard, without those features.

When you release a new version: bump `version`, add an entry at the top of this file, add a short summary
with a link back here in the commit's section of the repository's root [CHANGELOG.md](../CHANGELOG.md) (the whole
site's timeline; its header and AGENTS.md have the rules), tag the commit `v<version>` and push the tag, update the jar
name in [README.md](README.md), and run `node scripts/github-release.mjs` to publish the release on GitHub with
this entry as its notes and the jars attached. The pushed tag also puts the jars on Modrinth by itself, with this
entry as their changelog (the GitHub Action "Modrinth", scripts/modrinth-release.mjs). Every change that ships in a jar
gets a new version, however small.

This file is also what admins are shown when their server runs an older mod: the dashboard's Admin page
lists every entry newer than the server's version, and the mod (2.1.0 or newer) tells operators in game.
Releases one person made in a row on the same day are under one `# <date> · <GitHub username> · <how many>x releases` heading
(no count for a single one); the scripts that read this file go by each version's own `## <version> (<date>)`.
So write entries for a server admin, with each change as a `- ` bullet under a `###` heading (a bold
lead-in like `**Whispers.**` becomes its title). If servers should update soon (a security fix, data being
lost), put this line straight under the version's heading, and the notice says so louder:

    **Urgent:** why, in one sentence.

# 2027-01-02 · automagicle

## 2.41.0 (2027-01-02)

Players who join with Eaglercraft (Minecraft in a browser) show in their own skin on the dashboard. Without Eaglercraft, nothing changes for you.

### Eaglercraft skins (Paper)

- **The skin a player uploaded in Eaglercraft** is on their 3D model, and its head is beside their name. Each player's shows once they next join. There's no extra plugin to install.
- **Built-in Eaglercraft skins show as Steve or Alex**, since their pictures aren't ours to put on the website.
- **Eaglercraft on your proxy** (EaglercraftXServer, on Velocity or BungeeCord): set `enable_backend_rpc_api` and `use_modernized_channel_names` to `true` in its settings and restart the proxy. Both are off to start with. If your servers also have EaglerXBackendRPC, check that it's set to the modernized channel names too. Tested on Velocity, not yet on BungeeCord.
- **Eaglercraft on the Minecraft server itself** needs no settings. This way hasn't been tried on a real server yet, so tell us if skins don't show.
- **On a network**, update the mod on each server Eaglercraft players join.

# 2027-01-02 · ShyGuyGameDev

## 2.40.0 (2027-01-02)

Players' hearts show on their pages, and practice servers running Bolt get its Elo, wins and win streaks on the dashboard.

### Hearts

- **How many hearts a player has** shows on their page when it isn't the normal ten, for lifesteal servers and any plugin, mod or datapack that changes players' max health. Nothing to set up. A Health Boost effect doesn't count.

### Practice servers (Paper)

- **Bolt's stats.** Each player's Elo, wins, ranked wins, win streak, kills and K/D, and the tournaments and events they've won, go to the dashboard's Combat page and players' pages. They're Bolt's own numbers, so they count everything from before you updated too.
- **It needs PlaceholderAPI.** With that and Bolt on the server, it starts by itself: the dashboard's Bolt Practice Stats extension switches on with the first numbers. A player's numbers are read while they're online.
- **To turn it off**, put `bolt=off` in `plugins/mcstats/mcstats-rpg.properties`.
- **On a network**, only the servers running Bolt need this version for it.

# 2027-01-01 · automagicle

## 2.39.0 (2027-01-01)

Link a server to its page with one command, `/mcstats setup ABCD-1234`. There's no key to copy and no file to edit.

### Linking a server

- **`/mcstats setup <code>`.** Run the command from your setup page on mcstats.live in the server console, or in game as an operator. The mod gets its key and saves it by itself, and stats start a second later with no restart.
- **The code can be used again until the server is linked.** If something goes wrong, run the same command again.
- **Networks:** run it on each server with its name at the end, like `/mcstats setup ABCD-1234 survival`. Each server gets a key of its own.
- **Can't run commands?** Put the code in the config file, as `token=ABCD-1234`, and the mod swaps it for the key.
- **Already linked servers keep working.** Linking one again, or to another page, is only possible from the console.

### Telling you when it isn't linked

- **The console says what to do at each start** until the server is linked, and operators are told as they join, with a link to click.
- **The same if mcstats.live stops accepting the server's key**, for example because its page was deleted. Before, only a line in the log said so.

# 2026-12-31 · ShyGuyGameDev

## 2.38.0 (2026-12-31)

On a network, players get the "tracked by mcstats.live" message when they join the network, not each time they change servers, and the one every 15 minutes goes out on all its servers at once.

### Networks

- **No repeat when changing servers.** The message 5 seconds after joining is skipped for a player who was on another of the network's servers in the last minute. Update the mod on every server of the network, since each one sends its own message, and give each its own `backend=` name.
- **It works with `notice_first_join_only=true` too.** A new player who goes on to another server right away no longer gets it there as well.
- **If the website doesn't answer within those 5 seconds, the message is sent** as before.
- **The message every 15 minutes comes at the same moment on every server.** It goes by the clock instead of by when each server started, so every server's clock should be right.
- **It's in the chat log once, tagged All**, instead of once for each server. Servers on an older version still add their own lines until they're updated. It no longer matters when a single server was started either.

# 2026-12-29 · ShyGuyGameDev

## 2.37.0 (2026-12-29)

New servers don't let the mod update itself until you allow it in the config file, so the website alone can't switch updates on.

### Config file

- **`auto_update` is `false` in a new config file.** For the mod to update itself on a new server, set it to `true` and switch on Updates at Admin → Mod and commands. Until now the file allowed it from the start, and only the website's switch, off by default, decided.
- **Nothing changes on a server you already have.** Your file keeps its `auto_update` line, and if it has none, `auto_update=true` is added. Set it to `false` if you'd rather the website couldn't switch updates on.
- **An `auto_update=` line with nothing after it now means off.** Before, it meant on.

### Checking a jar

- **How to check that a jar was built from the public code** is in the mod's README, and the terms now allow building and decompiling the mod for that.
- **The Paper jars for Minecraft 1.20.1 to 1.20.4 can be checked too.** Before, each build of them had its own time in it, so no two were the same.

# 2026-12-29 · automagicle

## 2.36.0 (2026-12-29)

New servers have Liveview controls off until you turn them on, so nobody can move items from the website unless you allow it.

### Config file

- **`liveview_control` is `false` in a new config file.** On a new server nobody can move items in chests or inventories from Liveview until you set it to `true`. Watching works as before.
- **Console commands need both lines.** On a new server, set `liveview_control=true` and `liveview_commands=true` to allow them.
- **Nothing changes on a server you already have.** Your file keeps its `liveview_control` line. If it has none, `liveview_control=true` is added, which is what you had without it. Set it to `false` to turn off item moves and commands.
- **A `liveview_control=` line with nothing after it now means off.** Before, it meant on.

# 2026-12-28 · ShyGuyGameDev

## 2.35.1 (2026-12-28)

Writing `off`, `no` or `0` in the config file now turns a setting off, an update that isn't signed is never offered to operators, and Windows paths work.

### Config file

- **Fixed: `off`, `no` and `0` didn't turn most settings off.** Only `false` did, so `liveview_control=off` or `auto_update=no` left them on. All of them work now, and so do `on`, `yes` and `1` for on. If you wrote one of these, that setting changes to what you wrote when you update.
- **A value mcstats can't read is said in the log**, such as `flase`, or `false` with a comment after it. Until it's fixed, chat recording, web chat, Liveview, its controls and commands, and `auto_update` are off; the other settings stay as they are without the line.
- **Fixed: Windows paths in `resource_pack` and `liveview_client_jar`.** `C:\packs\pack.zip` lost its backslashes, and one like `C:\users\me\pack.zip` stopped the whole file from being read. Write paths as Windows shows them; ones with doubled backslashes still work.
- **A config file that can't be read is logged once**, not every second.

### Updates

- **Operators aren't sent to download an update the mod refused.** When a jar isn't signed by mcstats, they're warned not to install it by hand, with no link.
- **Fixed: operators were told to swap the jar while the mod was already updating itself.** Doing both could leave two mcstats jars, which stops Fabric and Forge from starting. They get the download link only if updating itself doesn't work.

# 2026-12-29 · automagicle

## 2.35.0 (2026-12-29)

New servers have console commands from the website off until you turn them on, and the mod only updates itself to signed releases.

### Config file

- **`liveview_commands`: console commands from the website are your choice.** On a new server nobody can run commands from Liveview until you set `liveview_commands=true`. Moving items in chests still goes by `liveview_control`.
- **Nothing changes on a server you already have.** The line is added to your config file with what you had: `liveview_commands=true`, unless you had `liveview_control=false`. Set it to `false` to turn commands off.
- **`auto_update` is added too**, if your file is from before it existed, as `auto_update=true`, which is what you had without the line. The mod still only updates itself if you switched that on at Admin → Mod and commands; `auto_update=false` stops it whatever the website says.

### Signed releases

- **The mod only updates itself to jars signed by mcstats**, with a key that isn't on the website. If the website were ever broken into, it still couldn't put other code on your server.
- **You can check a jar you download yourself**: each release on GitHub has a signed list of its jars' SHA-256s. [How to check](README.md#signed-releases-2350).

# 2026-12-28 · automagicle

## 2.34.0 (2026-12-28)

Liveview shows the Nether, the End and every other world on Paper, and you can switch to any of them.

### Liveview

- **Fixed: no blocks in the Nether, the End or a plugin's worlds** on Paper and its forks up to Minecraft 1.21.11, unless a player was there. The mod looked for their saved chunks in the main
  world's folder, and Paper keeps each world in its own.
- **Every world is in the dimension buttons**, those made by plugins such as Multiverse and by datapacks too. A server with many gets a menu of them.
- **Picking a dimension takes you somewhere with something to see**: the matching place between the Overworld and the Nether, the platform in the End, or that world's spawn. If nobody has been
  there, it's the nearest land that exists. Before, the camera kept its coordinates, which were often empty. Nothing is ever generated for it.

### Minecraft versions

- **Minecraft 26.4 and 26.4.1**, on Fabric, Paper and Forge. Paper's own builds for them are still alpha (26.4) and beta (26.4.1).
- **On Fabric and Forge 26.4**, `/mcstats flag` and `/mcstats record` show up for every player. They
  still only work for whoever may use them, and say so to anyone else.

# 2026-12-27 · ShyGuyGameDev

## 2.33.0 (2026-12-27)

Players who are vanished aren't shown to other players or counted (Paper and its forks, such as Purpur).

### Vanish

- **`/vanish` hides you on the website too.** Vanished players aren't in Online now, the online count, the Discord bot or whisper suggestions. It works with EssentialsX, and with
  other vanish plugins that set the usual "vanished" mark on a player, such as SuperVanish and PremiumVanish.
- **Admins still see them** under Online now, marked **Vanished**. That's the server's owners and admins on the website, not mods or members.
- **Time vanished isn't counted**: no playtime, sessions, AFK time, or blocks and mobs in the daily counts. Coming back starts a new session. Playtime from before this version stays.
- **In game too.** The `/mcstats` menu shows a vanished player as offline, and its commands don't suggest them to players.
- **Chat, deaths and advancements** are still logged when the game shows them to everyone. So are join and leave messages, unless your plugin silences those: in EssentialsX that's
  `allow-silent-join-quit`, with the permissions `essentials.silentjoin.vanish` and `essentials.silentquit`.

# 2026-12-26 · automagicle

## 2.32.0 (2026-12-26)

`/mcstats link` is now `/mcstats page`, and connecting an account says what to do next more clearly.

### Commands

- **`/mcstats page [player]`** gives a link to your page, or another player's. It was `/mcstats link`, which people also typed to link their account.
- **`/mcstats link` asks which you meant**: `/mcstats connect`, to link your mcstats.live account by email, or `/mcstats page`, to see your profile. If you switched `/mcstats link` off on the website, `/mcstats page` is off too.
- **`/mcstats connect` sends you back to the page** to click Connect, with a link if it isn't open. It used to sound as if you had to open the email.

# 2026-12-25 · ShyGuyGameDev · 2x releases

## 2.31.0 (2026-12-25)

No Chat log page for players when chat isn't recorded, and heads in Liveview show their own skin.

### Chat log

- **Hidden when chat isn't recorded.** With `record_chat=false`, members and guests no longer get the Chat log page, which had next to nothing on it. Admins still
  do, with a note that only they see it. On a network, every server has to have it off, and each needs this version.

### Liveview

- **Heads show their own skin** in inventories, ender chests and containers. Villager heads and other custom heads were all drawn as Steve.

## 2.30.0 (2026-12-25)

Fly through nether portals and end portals in Liveview.

### Liveview

- **Portals work.** Fly into a nether portal or an end portal and you come out where a player would. From the End you come out at the world spawn.
- **Only when the other side is there already.** Liveview never makes a portal, a platform or new land: a nether portal has to have one it links to, and
  somebody has to have been to the End. Otherwise you fly past, and it says the portal has no other side yet.
- It's for those with the Liveview permission. Visitors stay in the locations you made public.

# 2026-12-24 · automagicle · 3x releases

## 2.29.0 (2026-12-24)

Paintings, floating text and displays show in Liveview, and admins can choose to see every whisper.

### Liveview

- **Paintings** hang where they do in game, whichever they are. One added by a mod or data pack shows its back.
- **Floating text** (text displays) shows with its colors, background and line breaks, turning to face you if it does in game.
- **Item and block displays** show, with their size, turn and movement. An item with its own look from a resource pack shows as the plain item.
  Text and items that a plugin only sends to players' games, as some hologram plugins do, aren't in the world, so they can't show.

### Chat

- **See every whisper**, if you switch it on: **Admin → Chat and deaths → Web chat** on your page. It's off to start with. Then `/msg`, `/tell` and `/w` between players in game,
  and `/r` and the other names plugins like Essentials give them, show in the Chat log of everyone with the Admin page permission, from that moment on.
  Until you switch it on, nothing about them leaves your server, and never with `record_chat=false`. Let your players know.

## 2.28.1 (2026-12-24)

Fixes holes in the world and boxes in place of item frames in Liveview.

### Liveview

- **No more holes in rooms.** What visitors see of your world is kept by mcstats.live, and dark corners of rooms and tunnels were left out of it, so you could look
  straight through a wall or a ceiling. A room with any light in it is now there whole, and so is everything underground within 64 blocks of a location
  (it was 32). What's kept already is put right where someone looks; **Copy again** on Admin → Liveview does all of it.
- **Item frames** show what's in them, turned the way it is in game. They were green and pink boxes. Falling blocks look like the block they are.
- **Visitors stay live for longer.** Watching costs your server next to nothing once the ground comes from mcstats.live, so visitors are now sent
  to the cached view only when ticks average over 55 ms for 30 seconds, when the game itself is slowing down. It was 45 ms, which is still the limit for a visitor whose
  ground your server has to send.

## 2.28.0 (2026-12-24)

Rewinds show what a flagged player's LuckPerms groups may do.

### Moderation

- **LuckPerms permissions.** With LuckPerms installed, a rewind on the dashboard lists the permissions of the player's groups and of the groups
  those inherit from, so your mods can see that someone was allowed to fly. Only people with Moderation see them. They're sent when they change, and
  nothing in LuckPerms is changed.
- **Every group a player is in.** A rewind has all the groups the player was put in, as they were at that moment. Older mods only send the primary one.

# 2026-12-23 · automagicle

## 2.27.0 (2026-12-23)

Smoother Liveview, less terrain to send, and Liveview for your visitors if you switch it on.

### Liveview

- **Players move smoothly.** Where players near the camera are is now sent every tick, with the exact time, and ahead of any terrain. On the dashboard they
  run and fly evenly and about a seventh of a second behind, instead of in jerks while the world loads.
- **The world loads from what you've seen before.** The dashboard keeps the terrain you've looked at in your browser and tells the mod what it has. The mod
  only sends what has changed since, so coming back to a place shows it at once.
- **Visitors, if you let them in.** Admin → Liveview on your dashboard can give everyone who opens your page a Liveview tab, with only the locations you made public. They
  can look and nothing else: the mod refuses commands and item moves from them, and holds them to the distance you set (1,000 blocks at most).
- **Less work for visitors.** The dashboard keeps a copy of the ground around those locations. The mod sends each part of it once,
  however many visitors look, and after that only what changes there. Older mods from 2.25.0 can do this too, with a little more work for the server.

# 2026-12-22 · automagicle

## 2.26.7 (2026-12-22)

Rewinds are easier on the server. The times here are from a test server (Fabric 26.2 on a fast computer, with made-up players), before
and after; a slower server takes longer for both.

### Changed

- **No freeze when someone is flagged.** The seconds before a flag were written down in a single tick. With 100 players in one place and six
  flagged at once on a partner server, that stopped the game for 250 to 580 ms. It's done on another thread now, and the same tick takes 7 to 15 ms.
- **Crowds cost less.** Players who stand together share one look at the mobs around them: 0.1 to 0.15 ms a tick for 100 in one place, where it was
  0.4 ms. With players spread out it's about 0.08 ms, a little less than before.
- **It holds back when the server is slow.** All recordings together share one small part of a tick for looking into inventories and chests, and only
  the slots that changed are read again. While ticks take more than 42 ms on average, an anticheat's flags make one rewind at a time, so someone
  flagged while another player is being recorded may not get one. `/mcstats flag` from a player or a mod still makes one.
- **Less memory.** The last seconds take about half of what they did: 16 MB instead of 32 MB for a partner server's whole minute with 100 players.
  Rewinds with a longer time before the flag show mobs for the last 30 seconds of it, and players for all of it.

### Fixed

- **Updating doesn't wait for a rewind.** When mcstats updated itself while someone was being recorded, the game could stand still for up to 6
  seconds until the rewind was sent. Now that goes on in the background. The version being replaced does the waiting, so this counts for updates after this one.
- **Armor and held items on a slow server.** Under heavy lag, half of the players could have old armor or items in the seconds before a flag.
- **Players who left** are no longer kept in memory after their last seconds are over.

# 2026-12-22 · HFang1012 · 7x releases

## 2.26.6 (2026-12-22)

### Fixed

- **Pufferfish puff up, and salmon come in their sizes.** In Liveview and rewinds every pufferfish was fully puffed up; now they're small until
  something scares them. Salmon are small, medium or large, as they are in the game from Minecraft 1.21.2.

## 2.26.5 (2026-12-22)

### Fixed

- **Tropical fish have their colors.** In Liveview and rewinds they were all plain white and one shape. Now each has its own shape, pattern and two
  colors, on every version from 1.20.1.

## 2.26.4 (2026-12-22)

### Fixed

- **No more boxes on 26.x.** Polar bears, skeleton and zombie horses, magma cubes, mooshrooms, armor stands, tropical fish, boats, rafts and
  minecarts were still drawn as boxes in Liveview and rewinds on 26.1 and newer. So were chest boats on 1.21.1 and older.
- **Sulfur cubes can be seen.** On 26.2 and newer only their shadow was. Slimes have their faces back too.
- **Chests, eggs and arms only when they're there.** Donkeys, mules and llamas always carried chests, turtles always carried eggs, armor
  stands always had arms, and evokers, vindicators and illusioners had two pairs.
- **Babies as they are.** On 26.1 and newer, baby rabbits, horses, foxes, axolotls, llamas and mooshrooms wore the adult's
  texture, lambs had no wool, small drowned no clothes, and armor on baby mobs was an adult's size.
- **Dark brown horses and trader llamas** have the right colors on 26.1 and newer.

## 2.26.3 (2026-12-22)

### Fixed

- **Armor shows on every version.** In Liveview and rewinds, players and mobs looked unarmored on Minecraft 1.21.8 and older, on Fabric,
  Paper and Forge alike. From 1.20.1 on they now wear what they have on, with dyed leather in its color and the
  enchantment glint. Baby mobs' armor fits them, on 1.21.9 to 1.21.11 too, where it was an adult's size.
- **Animals have their own looks.** Before 1.21.5 every cat was black, every horse brown and every parrot blue. Cats, wolves, horses, llamas,
  rabbits, parrots, foxes, frogs, axolotls and mooshrooms now look as they do in the game. On 1.21.5 to 1.21.11 this also
  fixes dark brown horses, trader llamas, and the cats, rabbits and llamas that were drawn in the wrong color.

### Good to know

- **Nothing to set up.** It all comes from the client jar the mod already keeps, and nothing changes on 26.1 and newer. Armor from other
  mods shows if its textures are where Minecraft keeps its own.

## 2.26.2 (2026-12-22)

### Fixed

- **Mobs have their real shapes on every version.** In Liveview and rewinds, mobs were boxes on Minecraft 1.21.11 and older, on Fabric,
  Paper and Forge alike. From 1.20.1 on they're now drawn with the game's own models, at their own sizes, babies and
  arrows included. Nothing changes on 26.1 and newer.

### Good to know

- **One more download, once.** To read those models on 1.21.11 and older, the mod fetches Mojang's list of the client's names (8 to
  12 MB) next to the client jar it already keeps, and checks it the same way. Reading them takes about a fifth of a
  second, away from the server's own thread. If the list can't be fetched, mobs stay boxes and the console says why.
- **Still plain on older versions.** Before 1.21.5, animals that come in several looks (cats, horses, parrots) are all shown in one, and
  before 1.21.9 armor isn't drawn.

## 2.26.1 (2026-12-22)

### Fixed

- **Rewinds with Grim.** 2.26.0 heard none of Grim's flags unless ViaVersion was on the server too, and there it could take any small
  slip for an alert. Now a rewind is made when Grim alerts your staff, and each violation counts once. Other anticheats that
  can work with a plugin you don't have could be missed the same way, and aren't any more.

## 2.26.0 (2026-12-22)

### Added

- **Rewinds.** When a player is flagged for cheating, the mod saves the moment as a 3D recording: the seconds before and after,
  with the world, players, mobs, inventories and chests around them. Your mods and admins watch it on your mcstats page, under
  Admin → Moderation, which is also where you choose what's recorded. Coordinates are hidden there unless you show them.
- **Works with your anticheat.** On Paper it hears Grim, Vulcan, Matrix, Spartan, Themis, Intave, Polar, Karhu, Kauri, Verus, NoCheatPlus and
  more by itself, and on Fabric Grim and Praxic. For any other, have it run `mcstats flag <player> <check>` from the console,
  or paste the line it prints on the Moderation page. Minecraft's own checks count too, so it works without an anticheat.
- **`/mcstats flag <player> [why]`** lets players report someone they think is cheating, once an hour each. You can keep it for mods and
  admins, or switch it off, on the Moderation page.
- **`/mcstats record <player> <minutes>`** lets the mods and admins of partner servers record a player for up to 15 minutes. Mods and
  admins are set by Minecraft name on Admin → Roles, and hear in chat when someone is flagged.

### Good to know

- **It's light.** Keeping the last seconds takes about 0.02 ms of a 50 ms tick on a small server and about 0.1 ms with 100 players.
  Recording adds about 0.1 ms while it lasts. It never loads chunks, and with `liveview=false` in the config it's all off.

# 2026-12-22 · automagicle · 2x releases

## 2.25.1 (2026-12-22)

### Changed

- **The message after joining comes sooner.** Each player is told about the server's mcstats page 5 seconds after they join,
  instead of a minute.

## 2.25.0 (2026-12-22)

### Fixed

- **Lag spikes every few seconds.** The mod read every player's gear in one tick, every 10 seconds, and did the same with
  advancements every 15 seconds and block totals every 5 minutes. With many players on, or a plugin that takes
  a while to answer for each of them (a PlaceholderAPI placeholder, for example), that one tick could take long enough to pull the TPS
  down, over and over. Now it reads a few players each tick, and stops for that tick once it has used its small share of it.
- **Liveview doing far more than anyone could see.** While someone watched, the mod read and sent the terrain and mobs around
  every player on the server, everyone's movements 10 times a second or more, and every block broken, block placed, hit and item used by anyone. It now
  reads and sends only what's near a watcher's camera, so what it costs depends on how many are watching, not on how
  many are playing.

### Changed

- **Terrain is sent once.** Liveview sends a piece of the world again only when something in it changes. Before, it copied and drew
  everything again and again to find out.
- **Players far from the camera** are updated about once a second, for the player list and the map. The one you've picked in the list is
  always followed closely.
- **Block and fight messages in Liveview's log** come only from near the camera, or from the player you've picked. Chat,
  joins, deaths and commands still come from everywhere.
- **Nothing is read for a page that isn't showing the world**: the player list, the log, the console, or a page in the background.
- **Liveview never makes new land.** Moving the camera past the edge of the explored world used to make the game generate it. Now
  there's nothing to see there until a player has been.
- **Liveview gives way when the server is busy.** When ticks take over 42 ms on average, it reads less until they don't.
- **`liveview_player_chunks` does nothing any more**, since terrain isn't kept around players. You can leave it in your config file or
  take it out.

### Added

- **The home page's live view takes its terrain from the website's own copy.** This only matters for the server shown on
  mcstats.live's home page: its world is sent once, then only what changes, however many people are looking.

# 2026-12-21 · ShyGuyGameDev · 3x releases

## 2.24.0 (2026-12-21)

### Changed

- **Small internal changes.** Your server works as it did on 2.23.0.

## 2.23.0 (2026-12-21)

### Fixed

- **Looking doesn't open loot chests.** The game picks what's in a loot chest when a player first opens it. Looking into one from
  Liveview used to make it pick there and then. Now the chest is left alone, and Liveview says "Not opened yet".

### Added

- **A public demo mode.** Adds a public demo mode, used only for Plex SMP on the mcstats.live home page. It does nothing on any other
  server, and there's nothing to set.

## 2.22.0 (2026-12-21)

### Changed

- **Liveview without keys.** Who may use Liveview is now set on your server's mcstats page, under Admin → Roles, and
  nowhere else. Everyone with the Liveview tick can watch, and everyone with the Liveview controls tick can switch on
  controls, which run commands as the server console. No viewer or control key is asked for.
- **Check your ticks.** Owners and admins on your page have both ticks unless someone took them away, so they can use
  Liveview and its controls as soon as this version runs, even if you never gave them a key; so can mcstats.live's own
  operators. Untick Liveview controls for anyone you wouldn't make an operator.
- **Turning it off.** `liveview_control=false` in `mcstats-chat.properties` turns the controls off for everyone, and
  `liveview=false` all of Liveview, as before.
- **The old commands.** `/liveview key` and `/liveview access` still work but no longer decide who gets in, and say so.
  To stop someone, untick them on Admin → Roles: an open view closes within about 15 seconds.

# 2026-12-21 · automagicle

## 2.21.0 (2026-12-21)

### Changed

- **AFK detection is written into your config file.** AFK detection has been on by default since 2.17.0, but config
  files made before then never got its lines, so there was nothing to see or change. Now, when
  `mcstats-chat.properties` has no `afk_detection` line, the mod adds the AFK section at the end of the file once:
  `afk_detection=true` and `afk_after_minutes=5` (or keeps your own `afk_after_minutes`). It's on either way; set it
  to `false` to turn it off. A file that already says `afk_detection=false` is left as it is, and AFK time turned off on the website (Admin →
  Server → AFK time) stays off: the new line doesn't override it.
- **License.** The mod is now all rights reserved, no longer MIT (see the Terms of Service on mcstats.live). Copies of
  2.20.0 and older keep the license they came with.

# 2026-12-20 · ShyGuyGameDev

## 2.20.0 (2026-12-20)

### Added

- **Turn off the message every 15 minutes.** A new line in `mcstats-chat.properties`, `notice_every_15_minutes=false`,
  stops the "This server's stats are tracked by mcstats.live" message everyone on hears every 15 minutes. Your config
  file isn't changed by the update: add the line yourself. A file without it keeps the message on.

### Changed

- **The message after joining comes a minute later.** Each player is told about the server's mcstats page one minute
  after they join, instead of two seconds, so it isn't lost among the join messages. It's sent whatever
  `notice_every_15_minutes` says.

# 2026-12-19 · ShyGuyGameDev

## 2.19.0 (2026-12-19)

### Added

- **Blocks mined and placed, and mobs killed.** Every few minutes the mod sends each player's totals from the game's
  own statistics, so each player's page shows blocks mined and blocks placed, today and in all, and the Combat page
  charts mob kills day by day. The first numbers only set where each player starts from: mcstats counts what's done
  from now on, day by day, and shows the game's all-time totals beside them.
- **Server performance.** Every 15 seconds the mod measures how the server itself is running: ticks per second, how
  long each tick takes, memory in use, and the entities and chunks loaded. A server's admins see it under
  Admin → Performance, with every lag spike and what was going on at the time (players on, entities, chunks).
- **Join addresses.** The mod notes which address each player typed to connect (`play.example.net`,
  `mc.example.net`), so admins can see which address brings players in: handy if you advertise with an address of
  its own. On Fabric and Forge this needs a restart to start (a server that updates itself picks the new version up
  while running, but this part waits for the restart); on Paper it works straight away.
- **What a kill was made with.** A player's kill now says which item they held (a mace, a bow, bare hands), not only
  a weapon's custom name, so the Combat page can list the top PvP weapons.

# 2026-12-17 · ShyGuyGameDev

## 2.18.0 (2026-12-17)

### Added

- **Networks.** Running several servers behind a proxy (Velocity or BungeeCord)? They can now share one mcstats page.
  Use the same token on each and give each one a name with the new `backend=` line in `mcstats-chat.properties`, like
  `backend=lobby` or `backend=survival` (lowercase letters, digits, `_` and `-`). Every upload says which server it
  came from, so the page counts playtime, chat, deaths and who's online across all of them and shows where each thing
  happened. Each server keeps its own web chat link and its own Liveview. Leave `backend=` blank on a single server:
  nothing changes there.
- A server can also have a key of its own, made on the page under Admin → Network. That key says which server it is,
  so the `backend=` line can't be wrong, and it can be replaced without touching the others.
- Messages sent from the website or Discord go to every server of the network, and are logged once.

# 2026-12-14 · automagicle · 2x releases

## 2.17.1 (2026-12-14)

### Changed

- **The Fabric mod's jar is now called `mcstats-fabric-…`**, like `mcstats-paper-…` and `mcstats-forge-…`, so the
  name says which server software it's for. It was `mcstats-chat-…`. Nothing else changes: the config file is still
  `config/mcstats-chat.properties`, and the mod works as before.
- If you update by hand, delete the old `mcstats-chat-…` jar from `mods/` when you put the new one in: with both
  there, Fabric won't start. A server that updates itself does this on its own.

## 2.17.0 (2026-12-14)

### Added

- **AFK detection.** The mod now tells mcstats.live which players are away from their keyboard, so the website can
  show who's AFK right now and tell AFK time apart from time played: on the leaderboard, the charts and each player's
  page. A player is AFK after 5 minutes with no input of their own: turning the camera, pressing or letting go of a
  movement key, jump, sneak or sprint, switching hotbar slot, moving items in an inventory, chatting or running a
  command. Joining counts too. Being moved doesn't: water streams, pistons, minecarts and being pushed around leave a
  player AFK, and so does a held-down key, a weighted mouse button or an auto-clicker, since none of them is someone
  at the keyboard. The time counts as AFK from the moment they stopped, not from five minutes later. Servers on
  Minecraft 1.21.1 or older don't report key presses, so there it goes by the camera, hotbar, inventory, sneaking,
  chat and commands.
- **`afk_detection` and `afk_after_minutes`.** Two new lines for `config/mcstats-chat.properties`:
  `afk_detection=false` turns it off (nothing about AFK is sent, and the website shows none of it), and
  `afk_after_minutes=5` sets how long without input makes a player AFK, from 1 to 60. Existing config files don't
  get the new lines; add them yourself. A file without them has AFK detection on, at 5 minutes. It can also be
  turned off from the website: Admin → Server → AFK time.

# 2026-12-13 · ShyGuyGameDev

## 2.16.0 (2026-12-13)

### Added

- **Turn off chat recording.** Set `record_chat=false` in `config/mcstats-chat.properties` and players' chat, `/say`
  and `/me` are no longer sent to mcstats.live: not to the chat log, and not to Liveview. Web chat turns off with it,
  since messages from the website and Discord are logged as chat. Joins, leaves, deaths and advancements are still
  logged unless `system_messages=false`, and private messages and commands are never sent either way. Existing config
  files don't get the new line; add it yourself. A file without it keeps recording chat.

# 2026-12-09 · ShyGuyGameDev · 3x releases

## 2.15.1 (2026-12-09)

### Fixed

- **`auto_restart=when_empty` on Fabric and Forge.** Since Minecraft 1.21.2 an empty server pauses after a minute
  (`pause-when-empty-seconds` in server.properties), and while paused the mod stopped counting how long it had been
  empty, so it never restarted. It now keeps counting while the server is paused. Paper doesn't pause by default and
  wasn't affected.

## 2.15.0 (2026-12-09)

### Added

- **Updates start without a restart.** Once the mod has downloaded a newer version, it starts it straight away while
  the server runs: players stay on, and the website's connection and any Liveview viewers reconnect within a few
  seconds. Operators online see "Now running …". The few updates that change how mcstats hooks into the game itself
  still need a restart, and the dashboard says so. Set `update_without_restart=false` in `mcstats-chat.properties` to
  keep every update for the next restart instead.
- **`auto_restart=when_empty`.** For an update that needs a restart, the mod can restart the server itself once nobody
  has been on for 5 minutes. Only turn this on if something starts your server again after it stops (your host's
  automatic restart, a restart loop in your start script, Docker's restart policy, or Paper's `restart-script`);
  otherwise the server stays off. It's off unless you add the line.

### Changed

- Going from 2.14.0 to 2.15.0 still takes one restart, as 2.14.0 can't start a new version while it runs. After that,
  updates start by themselves.

## 2.14.0 (2026-12-09)

### Added

- **The mod updates itself.** When a newer mcstats is out, the server downloads it, checks it's the released jar, and
  puts it in place of the old one in `mods/` (`plugins/` on Paper). The new version starts the next time you restart
  the server; nothing restarts by itself. The old jar is kept beside it as a `.jar.old` file until then. Operators in
  game and the dashboard's Admin page say when an update is ready. It only ever takes the jar made for your server's
  Minecraft version and software; when there isn't one, you're asked to update by hand as before.
- **`auto_update` in the config file.** Set `auto_update=false` in `mcstats-chat.properties` to update by hand
  instead, for instance if your host or a script manages the mods folder. Existing config files don't have the line,
  and the mod updates itself unless you add it.

### Changed

- On Windows, which won't let a running jar be replaced, the new version is downloaded next to the old one as a
  `.pending` file, and the dashboard tells you how to swap them while the server is stopped.

# 2026-12-06 · ShyGuyGameDev · 2x releases

## 2.13.0 (2026-12-06)

### Added

- **Players' own skins on the dashboard.** Each player's report now includes the skin your server gives them, so
  their 3D model on the dashboard shows that skin instead of looking their name up at Mojang. On an offline-mode
  server, or one with a skin plugin, players no longer show up as Steve.
- **Player heads that only name a player.** A worn head that names its player but has no skin in it is now drawn
  in that player's skin on the dashboard, as the game draws it.

## 2.12.1 (2026-12-06)

### Changed

- **Clearer notes in a new config file.** The comments above `web_chat`, `liveview` and `liveview_control` in
  `mcstats-chat.properties` now say in plain words what each one does, who can use it and that `true` is on and
  `false` is off. The `web_chat` note no longer says senders need a roster email: who may send is set on the
  dashboard's Admin → Roles. Only a file the mod makes from now on has the new notes; an existing file is left as it
  is, and nothing in it needs changing.

# 2026-12-05 · ShyGuyGameDev

## 2.12.0 (2026-12-05)

### Added

- **WysternClasses classes (Paper).** With PlaceholderAPI and WysternClasses installed, each player's class
  (`%wysternclasses_class%`) goes with their stats to the dashboard, and the dashboard's WysternCraft Classes extension
  switches itself on and shows it under their name on their page, in place of MMOCore's class. A player with no class
  shows none. Nothing to set up: it's on while WysternClasses' placeholders are there, unless you put
  `wysternclasses=off` in `plugins/mcstats/mcstats-rpg.properties`.

# 2026-12-03 · automagicle · 3x releases

## 2.11.0 (2026-12-03)

### Added

- **WysternFishing catches (Paper).** With PlaceholderAPI and WysternFishing installed, each player's catches, unique
  catches and sea creatures go with their stats to the dashboard, with where they rank on the server
  (`%wysternfishing_catches%`, `_unique%`, `_creatures%` and `_rank_catches%`, `_rank_unique%`, `_rank_creatures%`),
  and so does the plugin's own top ten of each (`%wysternfishing_top_<kind>_<n>_name%` and `_value%`), read once a
  minute and sent once rather than with every player. The dashboard's WysternCraft Fishing extension switches itself
  on and shows a Fishing card on each player's page. Nothing to set up: it's on while WysternFishing's placeholders are
  there, unless you put `wysternfishing=off` in `plugins/mcstats/mcstats-rpg.properties`.

## 2.10.0 (2026-12-03)

### Added

- **WysternKills bounties and PvP stats (Paper).** With PlaceholderAPI and WysternKills installed, each player's
  bounty (as a number, and as the plugin writes it: `$5,000`, `5K`), their place on the bounty board, their kill streak
  and their PvP kills, deaths and K/D go with their stats to the dashboard, read from `%wysternkills_bounty%`,
  `_bounty_formatted%`, `_bounty_short%`, `_rank%`, `_streak%`, `_kills%`, `_deaths%` and `_kdr%`. The dashboard's
  WysternCraft Combat extension switches itself on and shows a bounty board, kill streaks, bounties raised and claimed
  and the best bounty hunters on the Combat page, the plugin's numbers in its leaderboard, and a Bounty card on each
  player's page. Nothing to set up: it's on while WysternKills' placeholders are there, unless you put
  `wysternkills=off` in `plugins/mcstats/mcstats-rpg.properties`.

## 2.9.4 (2026-12-03)

### Fixed

- **The dashboard knows which edition the server runs from its uploads too.** Uploads now say the Minecraft version
  and whether it's the Fabric mod, the Paper plugin or the Forge mod, as the web chat connection already did. A server
  with web chat and Liveview both off never connects, so until now its update notices could only guess, and could
  offer the wrong jar (which doesn't load on that server).

# 2026-12-02 · automagicle

## 2.9.3 (2026-12-02)

### Changed

- **The tracked-by message's second line is short:** "Link your own server at mcstats.live", the name clickable (it
  opens https://mcstats.live/), in place of the longer invitation.

# 2026-12-02 · ShyGuyGameDev · 2x releases

## 2.9.2 (2026-12-02)

### Changed

- **The "tracked by mcstats.live" message starts with `[mcstats.live]`**, instead of `[mcstats]`, to match the name
  it gives.
- **The 15-minute message is always in the chat log**, even with `system_messages=false`, since everyone on saw it.

## 2.9.1 (2026-12-02)

### Changed

- **The 15-minute "tracked by mcstats" message shows in the chat log.** Everyone on sees it, so it now goes in the
  dashboard's chat log as a server message, like other messages the whole server gets. The one a player sees after
  joining still doesn't, since only they see it. With `system_messages=false` neither is logged.
- **The message names mcstats.live** ("tracked by mcstats.live") and has a second line inviting players to link a
  server of their own at https://mcstats.live/, clickable like the link to your server's page.

# 2026-12-02 · automagicle · 2x releases

## 2.9.0 (2026-12-02)

### Added

- **Money on the dashboard (Paper).** With PlaceholderAPI installed, each player's money now goes with their RPG
  stats: their balance (Vault's, through PlaceholderAPI's Vault expansion: `/papi ecloud download Vault`) and, with
  Sky Banker installed, their bank, with its account, level, limit, the room left, when interest is next paid and
  what the next tier costs. Their page shows it with where they rank and how it's changed over time, and the
  MMOCore extension's tab gets money leaderboards. Nothing to set up: it's on unless you put `money=off` in
  `plugins/mcstats/mcstats-rpg.properties`.
- **Currencies of your own.** Up to six more, as `money_1=Gems|%playerpoints_points%` (any placeholder that gives a
  number; "1,234", "1.2k" and "$1,234" are all read). Add `|nototal` to leave one out of a player's total, for one
  that's already a sum (a PlaceholderAPI Math expression, say).
- **LuckPerms groups (Fabric, Paper and Forge).** With LuckPerms installed, the mod sends each online player's primary
  group, and the server's groups (display name, weight, and the colour of the prefix), with the list of who's online.
  The dashboard shows players' groups, and can use them as the server's teams: names coloured by group, the by-team
  charts and leaderboards by group. Nothing to set up; it's read through LuckPerms' own API.
- **Collections (Paper).** A collections plugin's per-item collections (Wystern Collections'
  `%wysterncollections_<id>_level%` and the like) on each player's page, by category, and a collections
  leaderboard. List them in `mcstats-rpg.properties` as `collections_<category>=id,id,id` (and
  `collections_prefix=` for another plugin with the same placeholder names). They're read once a minute.

## 2.8.0 (2026-12-02)

### Added

- **Liveview works with web chat turned off.** Liveview used to need `web_chat=true`, because the dashboard asks
  for the view over the web chat connection. Now the mod opens that connection whenever web chat or Liveview is on.
  With `web_chat=false` it tells the dashboard so, and messages and whispers from the dashboard still don't reach
  the game. To turn Liveview off, set `liveview=false` as before. Nothing to change in your config.

# 2026-12-02 · ShyGuyGameDev · 2x releases

## 2.7.2 (2026-12-02)

### Changed

- **Add-ons are called extensions.** The website renamed them, so the `/mcstats` menu's Off Hand item now says
  "Nothing (or your server's extension)". Only the wording changed: older versions that still say "add-on" work
  just the same, and there's nothing to change in your config.

## 2.7.1 (2026-12-02)

### Fixed

- **The "stats are tracked by mcstats" message now shows with web chat off.** Players are told, when they join and
  every 15 minutes, that the server's stats are on mcstats, with a link to its page. The mod only learned that link
  over the web chat connection, so with `web_chat=false` the message was never sent. The dashboard now gives the
  link with every upload too. The `/mcstats` menus' links work with web chat off for the same reason. Nothing to
  change in your config.

# 2026-12-01 · ShyGuyGameDev

## 2.7.0 (2026-12-01)

### Added

- **The dashboard knows when web chat is off.** With `web_chat=false` in `config/mcstats-chat.properties`
  (`plugins/mcstats/` on Paper), the dashboard used to say your server wasn't connected, though its chat and stats
  kept arriving. The mod now tells it with each upload, so the Chat log's message box, the Admin page, Liveview and
  the Discord bot say web chat was turned off on the server instead. Nothing to change in your config.

# 2026-12-01 · automagicle

## 2.6.2 (2026-12-01)

### Changed

- **Only the key in the config file.** `config/mcstats-chat.properties` (`plugins/mcstats/` on Paper) no longer
  has `access_client_id` / `access_client_secret`. They were for when the dashboard sat behind Cloudflare Access,
  which mcstats doesn't use any more, and the mod now ignores them. A file that still has them keeps working;
  you can delete those two lines (and their comment) or leave them.
- **Clearer upload errors.** When an upload is refused, the console no longer blames Cloudflare Access; it says
  the key is wrong, or the url is.

# 2026-12-01 · ShyGuyGameDev

## 2.6.1 (2026-12-01)

### Changed

- **No url to fill in.** `config/mcstats-chat.properties` (`plugins/mcstats/` on Paper) no longer has a `url=` line:
  every server uploads to the same address, `https://mcstats.live/api/ingest/chat`, and its key says which server it
  is, so the only line to fill in is `token=`. A file that already has a `url=` line keeps using it, so nothing
  changes for a server that's set up.

# 2026-11-30 · ShyGuyGameDev

## 2.6.0 (2026-11-30)

### Added

- **Forge.** mcstats now comes as a Forge mod too, `mcstats-forge-<version>+mc<minecraft>.jar`, doing everything
  the Fabric mod does. It goes in `mods/` like the Fabric one (the two jars are different: take the one for your
  loader), keeps its files in `config/`, and needs nothing but Forge. It only runs on a server; in single player it
  stays off. Built for every Minecraft version Forge exists for from 1.20.1: 1.20.1, 1.20.2, 1.20.3 to 1.20.4, 1.20.6,
  1.21 to 1.21.1, 1.21.3, 1.21.4, 1.21.5, 1.21.6 to 1.21.8, 1.21.9 to 1.21.10, 1.21.11, 26.1 to 26.1.2, 26.2 and 26.3.
- **Every Minecraft version from 1.20.1.** The Fabric mod now also runs on 1.20.1, 1.20.2, 1.20.3 to 1.20.4,
  1.20.5 to 1.20.6, 1.21 to 1.21.1, 1.21.2 to 1.21.3 and 1.21.4, and the Paper plugin on 1.20.1, 1.20.2, 1.20.4,
  1.20.5 to 1.20.6, 1.21 to 1.21.1, 1.21.3, 1.21.4, 1.21.6, 1.21.7, 1.21.9 and 26.1.1, so there's a jar for every
  release since 1.20.1 on each. Up to 1.20.4 they need Java 17 or newer. On versions before 1.21.5 mobs keep their
  default look in Liveview (the game had no variants to read), and custom armor from a resource pack shows as the
  plain armor before 1.21.2.

### Changed

- **One Paper jar can cover several versions**, like the Fabric ones: `mcstats-paper-2.6.0+mc1.21.8.jar` runs on
  1.21.6 to 1.21.8. On a version its jar isn't for, the plugin still says which to download and stays off.

# 2026-11-29 · automagicle

## 2.5.0 (2026-11-29)

### Added

- **RPG stats (Paper).** With PlaceholderAPI installed, each player's gear report also carries their RPG
  stats for their dashboard page: MMOCore's level and experience, class, the most health, mana, stamina and
  stellium they can have, points to spend, attributes, professions, stats (damage, defense, crits…), bound
  skills, guild, party and quest. Which attributes, professions and classes exist is read from MMOCore's own
  files. Add up to 16 placeholders of your own (coins, rank…) in `plugins/mcstats/mcstats-rpg.properties`,
  made the first time PlaceholderAPI is found; whatever you put there is shown to everyone who can see the
  dashboard. Only maximums are sent, never what a player has right now, so reports don't change every second.
- **Custom items as players see them.** Items and armor from the server's resource pack (server.properties'
  `resource-pack`, or Nexo's, Oraxen's or ItemsAdder's generated pack on Paper) now show on the dashboard's 3D
  model with the pack's pictures and models instead of the plain item underneath. The pack is downloaded into
  `mcstats-pack-cache` next to the settings and checked again every 6 hours; the pictures the dashboard needs
  go up to it once. A new `resource_pack=` setting names other packs (blank: automatic).
- **MMOItems and player heads.** Items carry their MMOItems type, id and tier, and player heads their skin.
  Bows, crossbows, hoes, fishing rods, sticks, blaze and breeze rods, and MMOItems weapons now count as
  weapons carried. Worn armor, and anything named, with lore or from MMOItems, is sent with its tooltip.

# 2026-11-26 · automagicle

## 2.4.0 (2026-11-26)

### Added

- **Switch commands off from the dashboard.** Admin → Mod and commands lists every `/mcstats` command with a
  switch. A command that's switched off is gone in game for everyone within a moment: it doesn't run, it
  leaves tab completion and `/mcstats help`, and the menus lose its button. `/mcstats help` always stays.
  The choice is kept in `config/mcstats-commands-off.txt`, so it holds after a restart even before the
  dashboard is reached. Needs this version: an older mod keeps every command whatever the dashboard says.
- **Chat from Discord.** A message sent with the Discord bot's `/say` (see DISCORD.md in the repository)
  shows in game with a blue `[Discord]` tag instead of `[Web]`, and is logged as sent from Discord, so the
  dashboard's chat log tags it and the bot doesn't post it back. Someone on Discord who hasn't linked a player
  shows in grey italics with a `*` after their name, and isn't logged as any player. Older versions show these
  messages with the `[Web]` tag, and the bot won't send guests' messages to them.

# 2026-11-26 · HFang1012

## 2.3.0 (2026-11-26)

### Added

- **Connect your mcstats account.** `/mcstats connect`, or **Connect Account** in the `/mcstats` menu, opens
  an anvil: type the email of your mcstats account and click the result. The dashboard emails that address,
  and once someone signed in with it clicks **Connect** above the Chat log's message box, they chat from the
  website as you, with your name in game. Admins see the connected email on the player's page under
  Admin → Players and can disconnect it; `/mcstats disconnect` does it in game. Needs this version.

### Fixed

- **Liveview inventory screens.** The mod now sends the page's textures and font several files at a time
  instead of one per frame, and keeps up to 512 waiting requests instead of dropping those past 64. A page
  opening while the world was loading could miss the inventory texture and the game's font, and show a plain
  grey box with no slot grid.

### Removed

- **`/liveview optout` and `/liveview optin`.** Every player online now shows in Liveview. Earlier opt-outs
  in `config/mcstats-liveview.json` are no longer read.

# 2026-11-25 · HFang1012 · 2x releases

## 2.2.0 (2026-11-25)

### Added

- **In-game menus.** `/mcstats view` opens a chest menu every player can click through, with a Go Back
  arrow on each page. **Your Profile** picks what your 3D model on the dashboard holds in each hand (click
  any item in your inventory) and a particle effect around it. **Server Stats** shows every player's head:
  hover for their playtime, whether they're online and whether they're an operator, click for all their
  stats. **Leaderboards** shows the top 10 for playtime, kills, deaths and distance.
- **More /mcstats commands.** `/mcstats profile`, `stats [player]`, `top`, `link [player]` (a link to
  a dashboard page), `particle <name>`, `reset` and `help`.
- **/liveview help.** Lists the Liveview commands you may use (operators see theirs too). The dashboard's
  Liveview page lists them as well.

## 2.1.0 (2026-11-25)

### Added

- **Update notices.** When the dashboard has a newer version of the mod than the server runs, operators
  (permission level 3) are told in game each time they join: the versions, whether the update is urgent and
  why, the headline of each change since, and a link that downloads the new jar. The server log says it
  once too. The dashboard sends this when the mod connects, so it needs nothing in the config file.
- **Edit inventories from Liveview.** With controls on, an admin can move items in a player's whole
  inventory (armor and off hand included) and their ender chest, as well as in chests, barrels, shulker
  boxes, hoppers and dispensers. The clicks work as in the game: pick up, right-click for half or one,
  drag to spread, double-click to gather, shift-click, the number keys and F. Every slot keeps its game
  rules (armor slots take one piece of the right kind, shulker boxes refuse shulker boxes), and each move
  checks the slots as they are at that moment, so nothing can be copied or lost. Needs this version.
- **Liveview chat as the game shows it.** Chat lines now carry their colors, team names and formatting,
  /say and /me read as they do in game, action bar text no longer shows up as chat, and joins, leaves and
  deaths appear once instead of twice. Needs this version; older mods still show plain chat.

# 2026-11-22 · automagicle

## 2.0.0 (2026-11-22)

Liveview becomes part of the mod. Until now it was a separate mod with its own web page, port and
passwords; from this version it lives here and shows in the dashboard's **Liveview** tab.

### Added

- **Liveview.** Dashboard admins can watch the world live from the dashboard: fly a camera through the
  terrain (drawn with the game's own textures), see every online player and the mobs around them, open a
  player's inventory and ender chest, look inside chests, and follow a feed of what happens (blocks broken
  and placed, attacks, chat, deaths, joins and leaves). Watching never changes the world.
- **Two keys, made in game.** `/liveview key viewer` makes the key that lets a dashboard account watch;
  `/liveview key control` makes the one that lets it also run commands as the server console and move
  items in containers. An operator runs the command, the key is shown once (click to copy), and an admin
  enters it on the dashboard once per account. Only the keys' hashes are kept, in
  `config/mcstats-liveview.json`. A new viewer key empties the access list and disconnects everyone watching;
  a new control key puts everyone back to watching only.
- **The server decides who gets in.** The mod keeps its own list of the dashboard accounts it lets watch or
  control, checks it whenever a page connects or asks for controls, and only tells the dashboard what's on it.
  Entering a key puts an account on the list; `/liveview access viewer <email>` and
  `/liveview access control <email>` do it by name, `/liveview access remove <email>` takes an account off (and
  disconnects it), and `/liveview access` lists them.
- `/liveview who` (operators): which dashboard accounts are watching right now, and which have controls on.
- `/liveview optout` and `/liveview optin` (any player): hide yourself from Liveview, or come back.
- Every command and item move made from the dashboard is written to the server log with the account
  that made it.
- New settings in `config/mcstats-chat.properties`: `liveview`, `liveview_control`,
  `liveview_camera_chunks`, `liveview_player_chunks`, `liveview_entity_blocks`, `liveview_client_jar`.
  A file from an older version has none of them and gets the defaults (Liveview on, with no keys yet).

### Changed

- The mod's name is now **mcstats** (its id stays `mcstats_chat`, and the jar and config file keep their
  names, so updating is a matter of swapping the jar).
- The view reaches the dashboard through a connection the mod opens itself, to `/api/ingest/liveview`
  next to the chat url, with the same token. It is only open while someone is watching. The standalone
  Liveview mod's built-in web server, its port and its `config/liveview.json` are gone: nothing on the
  server listens for the view any more.
- The game's textures are downloaded from Mojang and packed the first time someone watches (into
  `config/mcstats-liveview-cache`), not at every start.
- The jar bundles four more Fabric API modules (commands, entity events, interaction events, networking).
  It still needs nothing else installed.

### Coming from the standalone Liveview mod

Remove `liveview-1.0.0.jar` (and Fabric API, if nothing else needs it). Its viewer and admin passwords
are not carried over: make the two keys with the commands above. Players who had opted out need to run
`/liveview optout` again. `config/liveview.json`, `config/liveview-secrets.json` and
`config/liveview-cache` can be deleted, and the extra port it used can be closed.

Needs a dashboard deployed from this version or newer (the `LiveRelay` Durable Object, and the Liveview
permissions on its Roles page).

# 2026-11-20 · automagicle

## 1.9.0 (2026-11-20)

### Added

- The gear report includes the tooltip the game shows for each weapon and tool (name, enchantments,
  attributes, lore), so a player's page shows their real enchantments instead of working them out from
  death messages.

# 2026-11-18 · automagicle · 2x releases

## 1.8.0 (2026-11-18)

### Added

- **Whispers.** `/w`, `/msg` or `/tell` typed on the dashboard is shown to that player in game as
  `[Web] Sender whispers to you: text`. A whisper typed in game to someone who is only on the dashboard
  goes up to their page instead of failing with "No player was found". Whispers between two players in
  game are untouched and never recorded. This is the mod's first mixin, on the game's command handler.
- In game, Tab after `/w`, `/msg` or `/tell` also suggests the players who have the dashboard open,
  marked `<web>`.
- **Messages sent to everyone one by one.** A system message that reaches every player in the same tick
  is logged as a server message, so other mods' announcements sent player by player (a combat logger's
  location, say) reach the chat log. A second mixin, on the player's system-message method, that only
  watches.

### Fixed

- A name sent from the dashboard gets its team's colors whatever capitals it is written in.

## 1.7.1 (2026-11-18)

### Fixed

- After a dashboard deploy the web chat connection could look open to the mod while the dashboard no
  longer had it, so chat from the website said the server wasn't connected until the server restarted.
  The mod now reconnects after the dashboard has said for 40 seconds that it doesn't hold the
  connection, and gives up on a connection attempt that hasn't finished within a minute.

# 2026-11-16 · automagicle · 2x releases

## 1.7.0 (2026-11-16)

### Added

- **Who's online.** Everyone in the tab list (UUID and name) is sent to `/api/ingest/online` whenever it
  changes and every 20 seconds, plus an empty list when the server shuts down. The dashboard adds these
  players to the ones the server-list ping names, which can leave some out.

## 1.6.1 (2026-11-16)

### Fixed

- The mod's answer to a message from the dashboard could get stuck behind a ping.
- A message the server was too busy to show within 4 seconds is dropped, instead of turning up in game
  after the sender had been told it failed.

# 2026-11-14 · automagicle · 3x releases

## 1.6.0 (2026-11-14)

### Added

- **Advancements.** The advancement tree as the game lays it out (titles, descriptions, icons, frames,
  positions, data packs' included), sent at start and after a data pack reload, and each online player's
  progress in it, checked every 15 seconds and sent when it changes. Both go to
  `/api/ingest/advancements`.

## 1.5.0 (2026-11-14)

### Added

- The item named in a death message (the weapon) is sent with the tooltip the game shows for it, so the
  dashboard can show it on hover.

## 1.4.0 (2026-11-14)

### Added

- **Deaths, for the Combat page.** Each death message also says how it happened: the game's own name for
  the cause, who the game credits with it (a player, or a creature's type) and the named item it was
  done with. All of it is read off the message the game already broadcasts.
- **Egg.** The gear report includes each player's Egg SMP egg type, level and energy, read from the egg
  mod's scoreboard scores. Nothing is sent where those don't exist.

# 2026-11-13 · automagicle · 2x releases

## 1.3.0 (2026-11-13)

### Added

- **Web chat.** Players signed in to the dashboard with a roster email can type in the Chat log. The mod
  keeps one WebSocket open to `/api/ingest/link` and shows each message in game as
  `[Web] <name> message`, the name in its team's colors; admins show as `[Web] [Admin] message`.
  `web_chat=false` turns it off.

## 1.2.0 (2026-11-13)

### Added

- **Gear.** Each online player's armor (with trims and dye), both hands, and the weapons, tools and Egg
  SMP eggs in their inventory, checked every 10 seconds and sent to `/api/ingest/gear` when it changes,
  at most once a minute per player. The dashboard draws the 3D player model from it.

# 2026-10-30 · automagicle · 3x releases

## 1.1.0 (2026-10-30)

### Added

- Deaths and advancements are sent styled as a whole, so a killer's name, a named weapon or an
  advancement's title keeps its color on the dashboard.

## 1.0.2 (2026-10-30)

### Fixed

- The console now tells Cloudflare Access refusing the service token apart from the dashboard refusing
  the mod's own token, so a wrong setting can be found from the message.

## 1.0.1 (2026-10-30)

### Fixed

- A config file saved with a byte-order mark (some web panels and Windows editors add one) is read
  correctly.
- The console says when the config's `url` or `token` is blank, and when the chat log has connected.

# 2026-10-29 · automagicle

## 1.0.0 (2026-10-29)

The first release: a server-side Fabric mod for Minecraft 26.2, as one jar with the Fabric API modules it
uses bundled inside.

### Added

- Public chat, `/say`, `/me`, joins, leaves, deaths, advancements and server start and stop are sent to
  the dashboard's `/api/ingest/chat` in batches, in the background.
- Names are sent as chat shows them, with team prefixes and colors.
- If the dashboard can't be reached, messages wait and are retried with backoff; anything unsent at
  shutdown is kept in `config/mcstats-chat-pending.json` and sent after the next start.
- `config/mcstats-chat.properties`, created on first start and read again within seconds of a change.
