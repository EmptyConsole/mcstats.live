# mcstats.live

**A free stats page for your Minecraft server.** It shows who played and for how long, with a chat log, a combat page
for every kill and death, advancements, and every player's gear in 3D. A Discord bot brings the stats to your Discord server. And with
Liveview, admins can hop into spectator mode from their browser.

**[Try it at mcstats.live](https://mcstats.live/?utm_source=github-readme)**: the home page shows a real server's stats, live.

Your server gets its own page at `mcstats.live/<your-server>`. Players open it in a browser and don't install
anything. You add one mod or plugin to the server, and it works on **Fabric, Paper and Forge, for every Minecraft
version from 1.20.1 to 26.4.1**.

## Getting started

1. Go to [mcstats.live](https://mcstats.live/?utm_source=github-readme) and choose **Link a server**.
2. Make your mcstats account, name your server and pick its address. Choose whether its stats are **public**
   (anyone with the link can look) or **private** (players need a password or a join link).
3. Download the mod for your server's software from [mcstats.live/mod](https://mcstats.live/mod) or from
   [Releases](https://github.com/EmptyConsole/mcstats.live/releases). Put it in `mods/` (Fabric, Forge) or `plugins/`
   (Paper) and restart the server.
4. Run the command the site gives you, like `/mcstats setup ABCD-1234`, in the server console. Your page fills in
   right away.

Running a network behind Velocity or BungeeCord? Put the mod on every server, but not on the proxy, and run the command
on each with its own name at the end.

It's free, with nothing to host yourself.

## What you get

### Activity

- **Who's online right now**, updated within a second or two of someone joining or leaving.
- **Vanished staff stay hidden**: someone in `/vanish` isn't shown to players or counted (Paper servers). Admins still see
  them, and can switch this off.
- **Cracked or premium**: a tag at the top of the page says whether players need a paid Minecraft account to join,
  told from the accounts they joined with.
- **Players online over time**, a daily activity heatmap and a calendar of the server's busiest hours.
- **A leaderboard** of playtime for today, this week, this season or any range you pick.
- **Active or AFK**: the mod notices when a player has stepped away from their keyboard, so you can see who's AFK
  right now and count only the time people were really playing. AFK farms don't top the leaderboard unless you want
  them to.
- **Keep passers-by off the lists**: admins can hide players who have played less than a few minutes from the
  leaderboard, so someone who joined once for a minute doesn't crowd it. They're only hidden, never deleted.
- **Charts you can explore**: step back day by day, pick dates, pinch or scroll to zoom, and hover for who was on.
- **How the server is growing**: this week against last week, new and returning players each day, how many
  newcomers come back, how long each month's newcomers keep playing, a calendar of the past year, and the regulars
  who stopped coming. The growth figures are for admins only until you choose to show them to everyone.
- **Join addresses** (for admins): which address players typed to connect, so you can tell which ad or server list
  brings people in.
- **Analytics** (for admins): how your playerbase is doing over a week, a month, three months or a year: active
  players each day, week and month, the most on at once, how many new players come back, how long sessions last, a
  retention table by the week players joined, and the busiest hours. It says what stands out in plain words, shows how
  far new players get as a funnel with stages you can set, and what was different for the ones who came back, and names the regulars
  you'd expect to have seen by now, the new players becoming regulars and the best times for an event. Beside it, how
  many people visit your stats pages and which ones (counted, never named).
- **Server performance** (for admins): ticks per second, tick time, memory, entities and chunks, and every lag spike
  with what was going on at the time.

### Player pages

Every player gets a page of their own:

- Playtime, sessions, when they usually play, how many messages they've sent, and blocks mined and placed.
- **Their character in 3D**, in their own skin, wearing the armor they last wore (trims, dyes and enchantment shimmer
  included) and holding their best weapon. Hover over an item to see its in-game tooltip. Skins uploaded in Eaglercraft
  show too, on Paper servers.
- **Custom items from your resource pack** look as they do in game.
- **Their advancements**, laid out like the game's own advancements screen, with what they've earned and how far along
  they are.
- **Their fights**: kills, deaths, K/D, who they kill most and who kills them most.

### Chat log

- The server's whole chat, with deaths and advancements in the game's own colors, and search by message or player.
- **Chat from the website**: members can talk into the game from their browser, and whisper to players in game or on
  the site.
- A graph beside the log of who was online at that moment, with a click jumping the log to any point in time.
- Rather not record chat? One line in the mod's config keeps what players say on your server, and the Chat log page goes away.
- Don't want the page at all? Switch it off for everyone in Admin. Combat and Liveview can be switched off the same way.

### Combat

Every death on the server, with who or what caused it: kills and deaths over time, a sortable kill leaderboard, team
scores, and a live death log. If a plugin words kills its own way, add that wording in Admin and they count like the game's own.
Only messages from the server are read, so nobody can fake a kill in chat.

### Liveview (for admins)

A live 3D view of your world in the browser, just like spectator mode. Fly through the terrain and through portals, switch
between all of the server's worlds, and click a player to look in their inventory. Look into any chest, and watch what
happens as it happens. Save the places you go back to, and jump to them with one click. Admins can also run commands and
move items. You choose who may watch and who may do that on your server's Roles page.

It works on a phone too: a stick that flies you where you look, and fullscreen.

You can let your visitors in too, if you like. They get a Liveview tab with only the locations you made public, and you choose
how far they can go, what they can see and whether they can fly through blocks. mcstats keeps a copy of the world there, so it
loads quickly and your server hardly has to send it.

### Moderation

- **Rewinds**: when your anticheat flags a player, mcstats saves the moment as a 3D recording. Watch it from their eyes or from
  anywhere around, slow it down, step through it tick by tick, and look in their inventory and the chests nearby.
- **Works with the anticheat you have**: Grim, Vulcan, Matrix, Spartan, Themis, NoCheatPlus and many more, on their own or
  with one line of setup, and Minecraft's own movement checks if you have none.
- **What to look for, under the picture**: how fast they turned and clicked, how far they hit from, their speed and time in the air.
- **`/mcstats flag`** lets players report someone themselves, once an hour each.
- **Mods and admins** by Minecraft name or by account. A mod sees Moderation and nothing else of your admin pages.
- **LuckPerms groups** beside every flagged player's name, with what their group is allowed to do, so you can tell a cheater from someone with permission to fly.
- **Coordinates are hidden** unless you show them, so a recording can't give a base away.
- Rewinds are 10 seconds long. Partner servers can save up to 2 minutes and record a player for up to 15.

### Discord bot

Add it to your Discord server in two clicks from your admin page. It answers `/online`, `/player`, `/top`, `/seen`,
`/deaths` and `/server`. It can keep a live status message up to date, post joins, deaths, advancements and a daily
summary, and share chat both ways, with players talking into the game through `/say`. You pick which channels it posts in, and
what it does in each.

### Seasons, groups and teams

- **Networks**: running a lobby, survival and more behind Velocity or BungeeCord? Put them all on one page. Playtime,
  chat, deaths and who's online count across every server, each thing says which server it happened on, the
  activity charts can be split by server, and anyone can look at one server on its own from the menu by your network's name.
  The chat log has a tab for each server, and what you type goes to the one you're reading.
- **Seasons**: start a new season whenever you like. Earlier seasons stay viewable on their own pages, and nothing is
  deleted.
- **Groups**: ranks, staff or classes, from LuckPerms or MMOCore or set by you, or a mix: pick a group for someone and it stays. Names
  take their group's color, and the activity charts can be split by group.
- **Teams**, if your server has sides that fight each other: an extension that adds a combat scoreboard, team kills and each player's teams over
  time. Set them yourself, or take them from LuckPerms groups or MMOCore guilds or classes.

### Make it yours

- **Who can see and do what**: public or private, join links, and owner, admin, mod and member roles with their own
  permissions.
- **Layout and look**: choose which sections each page shows, in what order and how wide, plus your accent color, icon
  and description. Light and dark themes, and a wide mode that fills a big screen.
- **17 languages**: each visitor can pick theirs from the menu at the bottom of the page (or at the top of
  mcstats.live), or you pick one for everyone. Times show in your server's time zone or each viewer's.
- **Extensions** for servers that need more, such as teams, all-advancements runs, who has the most money (Vault), practice Elo and wins (Bolt), and bounties, fishing and
  classes for servers with those plugins.
- **Bring your history with you**: used Plan (Player Analytics) before? Import its database and your charts,
  leaderboards and player pages reach back to before mcstats came. It's read in your browser, and wherever mcstats
  was already keeping track, mcstats's own numbers are kept.
- **Take your data anywhere**: download everything mcstats holds for your server, imported history included, as CSV,
  Excel or JSON.
- **Updates**: the dashboard tells you when a new mod version is out. If you let it, the mod updates itself, and only to releases signed by us.

### Check any server

- **Server status for anyone**: type a Java or Bedrock server's address on the front page to see whether it's up,
  its message of the day, who's on, its version, and its mods and plugins. If it has a public page on mcstats, you'll
  see what that page has recorded too: players seen, hours played and last week's most played.

## Privacy

Your server's data is kept apart from every other server's. A private server's pages open only with its password or
join link. Chatting from the site and the admin pages need an mcstats account that's a member of your server. Only people
you've ticked for Liveview on your Roles page can fly around your whole world (owners and admins to start with); visitors see only the
locations you make public, if any. The mod's config file can turn Liveview off altogether.

Moving items and running commands on your server from the website, and letting the mod update itself, are all off until you turn them on. You can also
block them for good in the mod's config file: [how to do it](mod/README.md#limiting-what-the-website-can-do).

[Security](https://mcstats.live/security) says how it all works, in plain words. See also the [Privacy Policy](https://mcstats.live/privacy) and [Terms of Service](https://mcstats.live/terms).

## Is there a limit?

There's a generous weekly limit on a few things, like chat log lines and Liveview hours, so that one server can't slow
things down for the rest. Most servers never get close. Your admins see what you've used on the Usage page, and we email you
before you get there. Playtime, joins, deaths and advancements are always recorded. Partner servers have much
higher limits.

## Will it slow my server down?

You shouldn't notice it. We ran a Paper server with and without mcstats, with up to 100 players on:

| Players on | Time per tick (a tick is 50 ms) | Upload |
|---:|---:|---:|
| 5 | 0.05 ms | 0.3 KB/s |
| 20 | 0.04 ms | 1.0 KB/s |
| 50 | 0.08 ms | 2.4 KB/s |
| 100 | 0.10 ms | 4.6 KB/s |

It uses around 25 MB of memory. While an admin watches Liveview, it takes about 0.5 ms a tick and uploads 70 to 100 KB/s. That was mod 2.29.0 on an Apple M3
laptop with computer-controlled players, so expect somewhat more on a slower server. [All the results and how we measured](docs/BENCHMARKS.md)

## Become a partner

We'd love to partner with your server. Partners get higher limits, longer rewinds, and features and extensions made for
their server. Message @emptyconsolegamedev on Discord, or email [consoleempty@gmail.com](mailto:consoleempty@gmail.com).

## Links

- [What's new](CHANGELOG.md): changes to the site and the mod, by date.
- [Mod releases](https://github.com/EmptyConsole/mcstats.live/releases): every version's notes and jars.
- [The mod's setup and options](mod/README.md).
- Questions? Discord @emptyconsolegamedev, or email [consoleempty@gmail.com](mailto:consoleempty@gmail.com).

For developers: how it's built and deployed is in [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md), the Discord bot in
[DISCORD.md](DISCORD.md), the design system in [DESIGN.md](DESIGN.md), and the mod's wire format in
[mod/PROTOCOL.md](mod/PROTOCOL.md).
