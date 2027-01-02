# Changelog

Everything that changed in mcstats, newest first: the website (the Worker, the dashboard and the site's pages, the
Discord bot) and the server mod (Fabric, Paper and Forge) in `mod/`, as one timeline.

## How it's kept

- **The website has no version number.** There is only ever one version of it live and everyone is on it, so
  entries are headed by their date. To name a particular build (a bug report, say), use the date
  or the commit.
- **The mod uses [semantic versioning](https://semver.org)**, because servers do run old versions and the
  dashboard tells them when to update. Its number is `version` in [mod/gradle.properties](mod/gradle.properties).
  A patch release fixes something, a minor release adds something (an older mod keeps working without it), and a
  major release means server owners have to do something. The mod's full notes, written for server admins and
  shown to them in the dashboard and in game, are in [mod/CHANGELOG.md](mod/CHANGELOG.md). An entry here whose
  heading names a mod version has a short summary of that release, with a link.
- **Each section is one person's commits in a row on one day**, headed by the date, their GitHub username and how many there are
  when it's more than one ("5x commits"). Each commit is under its own message, newest first. Commits that
  change nothing anyone would notice (tests, jars, notes for developers) have none. Everything up to 2026-11-29, and part of
  2026-11-30, was written all at once, so it's by day and person, at the end.
- **"(needs mod X.Y.Z)"** marks a website feature that only works with that mod version or newer.
- **Breaking:** under a heading means something stopped working the old way and server owners or members have to act.

Everything before 2026-11-30 was written afterwards from the commit history. A few mod releases there changed after
their number was set, or shipped without an entry in mod/CHANGELOG.md; those entries say so.

## 2027-01-02 · ShyGuyGameDev · 3x commits

### Landing page: search engines list it as a free Minecraft server status tracker

#### Website

- In search results, link previews and the browser tab, mcstats.live is now titled “Free Minecraft Server Status Tracker & Stats”, and its description starts with checking whether any server is up. The page itself looks the same.

### Admin → Extensions: search the extensions, now listed alphabetically

#### Website

- **Admin → Extensions** has a search bar above the list, which looks in each extension’s name and description.
- Extensions, and the cards with their settings, are in alphabetical order.

### Admin → Extensions: pick the servers an extension shows for by clicking each on or off

#### Website

- On a network, each extension’s **Show for** has a button for each server, and a click puts that server on or takes it off. The All servers button is gone; they’re all on to start with.

## 2027-01-02 · automagicle · 5x commits

### Groups and teams: ranks are groups now, and teams are an extension for servers that have sides

**Breaking:** Teams is an extension now. It's already on for servers that had teams of their own; others find it in Admin → Extensions. Teams that came from LuckPerms groups or MMOCore classes have become groups.

#### Website

- **Groups**: LuckPerms groups, staff ranks and classes are no longer treated as teams. They color names and can split the Activity page, and Combat has no scoreboard or team kills for them.
- **Admin → Groups**: make groups, pick their colors and order, and put players in them, one at a time or everyone listed at once. Someone you put in a group by hand stays there; the rest follow LuckPerms or MMOCore.
- **Teams**: an extension for servers with sides that play against each other. Switched off, teams don't show anywhere and are kept for later.
- **Players online**: admins choose its tabs in Admin → Layout & UI, such as By group and Group share (both off to begin with) or By server.
- **Busiest times**: with more than three groups they're in one menu between All and Mix, unless an admin picks otherwise in Layout & UI.
- **Admin → Players**: each player has a group, and a real name can be set without adding them to a roster first.
- **Admin**: on a phone, the Teams page no longer scrolls sideways past its tables.

### Mod 2.41.0: Eaglercraft players show in their own skin on the dashboard

#### Website

- **Player pages**: players who join with Eaglercraft (Minecraft in a browser) have the skin they uploaded there on their 3D model, and its head beside their name on the server's pages (needs mod 2.41.0, the Paper plugin). Those using one of Eaglercraft's built-in skins show as Steve or Alex.

#### Mod 2.41.0

- On Paper servers, sends the skins Eaglercraft players wear. If Eaglercraft is on your proxy, two of its settings have to be on. [Details](mod/CHANGELOG.md#2410-2027-01-02)

### Internal pages: Google Analytics is gone from all of them

#### Website

- The internal pages no longer load Google Analytics, so nothing about them goes to Google Analytics. The site’s own visit count still includes them.

### Server pages: fixed “no data” when a device’s clock is wrong, and time zone menus have a search box

#### Website

- A phone or computer set to the wrong time no longer shows “No data since 1h ago” while players are online: the pages go by the server’s clock.
- The time zone menus in the footer and on **Admin → Server** have a search box. On Admin → Server it’s one list of every place, instead of a region and then a place.

### Liveview: fixed rain showing as solid blue lines on old worlds

#### Website

- Rain in Liveview no longer turns into solid blue lines from sky to ground on a server whose world has been running for a long time.

## 2027-01-02 · ShyGuyGameDev · 4x commits

### Mod 2.40.0: players' hearts, and Bolt's practice stats, on the dashboard

#### Mod 2.40.0

- Sends how many hearts a player has, when it isn't the normal ten, and Bolt's practice stats (Elo, wins, win streak and more) on Paper servers with PlaceholderAPI. [Details](mod/CHANGELOG.md#2400-2027-01-02)

### Player pages: a Practice card with Bolt's Elo, wins and streaks

#### Website

- With Bolt Practice Stats on, player pages have a **Practice** card: Elo and wins with where they rank, ranked wins, win streak, kills, K/D, and tournaments and events won (needs mod 2.40.0).

### Combat: Elo, wins and win streaks from Bolt, a new extension for practice servers

#### Website

- A new extension, **Bolt Practice Stats**, for practice servers with Refine Development's Bolt: the Combat leaderboard can show its Elo, wins, ranked wins, win streaks, kills and K/D (needs mod 2.40.0, the Paper plugin and PlaceholderAPI).
- It switches itself on for the server that sends them, and the leaderboard opens on it when that server is picked.

### Player pages: hearts, when someone doesn't have the normal ten

#### Website

- Player pages show how many hearts someone has, under their 3D model, when it isn't the normal ten: for lifesteal servers (needs mod 2.40.0). On a network it's for the server the model shows.

## 2027-01-01 · ShyGuyGameDev · 7x commits

### Extensions: Vault Money, a most money board for each server

#### Website

- A new extension, **Vault Money**, for servers with a Vault economy: a **Most money** board on Activity and a **Money** card on player pages, with your own currency symbol. On a network each server's money stays its own.
- It's off until you switch it on in Admin → Extensions. It needs the Paper plugin, PlaceholderAPI and its Vault expansion.

### Activity: a Most blocks mined leaderboard, for each server of a network

#### Website

- Activity has a **Most blocks mined** leaderboard, off until you show it in Admin → Layout & UI. On a network it has every server's, and each one's own (needs mod 2.19.0).

### Player pages: on a network, blocks mined and placed count every server

#### Website

- Fixed: on a network, Blocks mined and Blocks placed showed only the server a player was last on. They're now every server's added up, or the picked server's.

### Extensions: on a network, tabs, cards and leaderboards follow the server that's picked

#### Website

- On a network, an extension's tab, player cards, Combat sections and leaderboard show only when a server it's for is picked (or All servers).
- On a network, an extension's Combat leaderboard has a button for each server, so one server's kills never stand in for another's.
- With more than one extension that has its own Combat leaderboard, each gets a button.

### Extensions: on a network, pick which servers each one is for

#### Website

- On a network, Admin → Extensions has **Show for** under each extension that's on: all your servers, or only the ones it's about.
- An extension that switches itself on does so only for the servers that send what it's for, not the whole network.

### Extensions: on a network, they show only the server that's picked

#### Website

- **Extensions, on a network**: with a server picked in the top bar, the RPG, bounty and fishing pages and cards now show only that
  server's numbers. A hidden server's never show.

### Extensions: on a network, each server's own money, RPG, PvP and fishing numbers are kept

#### Website

- **Extensions, on a network**: a player's money, RPG profile, PvP stats and fishing are now kept for each server. Before, what one
  server sent replaced what another had, so a balance could jump between two servers' money. Their charts over time follow one server too.

## 2027-01-01 · automagicle · 4x commits

### Chat log: on a network, All servers is at the far right, apart from the servers

#### Website

- **Chat log**: on a network, **All servers** is now at the right end of the row of servers, so it stands apart from them.

### Player pages: on a network, the server on the 3D model is always a list to pick from

#### Website

- **Player pages**: the server in the corner of a player's 3D model is now always a list with every server of the network. Before,
  it was only a label until we had the player's gear from two of them. On a server that hasn't sent any of their gear yet, the
  model wears nothing, and the line under it says so.

### Internal pages, Partners: Edit, at the right of a partner, changes its banner's addresses and now its links too

#### Website

- Internal → Servers and limits → **Partners**: **⋯** is now **Edit**, after the arrows. Its box also has the links beside **View their stats** on the banner, like WysternCraft's "See it on Eaglercraft": add, change or remove them, up to 4 on any partner's banner.

### Player pages: on a network, pick which server's gear the 3D model wears, and cracked players' heads are their own skin; Activity: charts are in the picked server's color

#### Website

- On a network, a player's 3D model has a menu in its corner for which server's armor and items it wears. It starts on the server they've played on most, or on one you pick on Admin → Network → **Player pages**. Until now it showed wherever they were last, a lobby or a practice server included. A server is in the menu once the player has been on it since this change.
- Players Mojang doesn't know, like those on Eaglercraft and other cracked servers, now have the head of the skin their server gives them, the one their 3D model wears, instead of Steve's.
- With one server of a network picked in the top bar, the charts on the Activity page are in that server's color.
- Admin → Network: a server's color is picked from 16 that go together, with **Custom…** for any other.
- Admin → Network: picking a color for one server no longer changes the colors of the others.

## 2027-01-01 · ShyGuyGameDev · 4x commits

### Landing page: a link to Internals for accounts with access, and the internal pages are at /internals

#### Website

- The top bar of the landing page has **Internals**, beside **Link a new server**, for accounts that may see any of the internal pages.
- The internal pages are at mcstats.live/internals. Every old address under /internal goes on to the same page there, temporary links too.

### Internal pages, Partners: what an address on a banner is called can be anything you type

#### Website

- Internal → Servers and limits → **Partners** → **⋯**: the box before each address is for typing, instead of a list of four types. The banner shows those words as they are, or only the address when it's empty. Any address can start with wss://.

### Internal pages, Site analytics: baselines are gone

#### Website

- Internal → Analytics no longer has baselines. **Growth** shows the totals of accounts and servers, without the dashed line or **Above baseline**, and **Settings** has only the time zone.

### Dashboard: pointing at something with a tooltip no longer turns the cursor into a question mark

#### Website

- Items in chat, the AFK tag, advancements, a rewind's names, MMOCore's gear slots and lines that can't be switched on yet on Combat's chart keep the normal arrow when pointed at. Their tooltips are the same.

## 2027-01-01 · automagicle

### Combat: on a network, Kills and deaths over time is split by server, and server tabs are tinted in each server's color

#### Website

- Combat → **Kills and deaths over time**: on a network, kills are split by server instead of by team or group while it shows every server.
- Admin → Layout & UI → Layout → Combat: **Split, all servers** (by server, by team or group, or not split) and **Split, one server** (by team or group, or not split). A server that isn't a network has one choice, **Split**.
- The tabs for picking a server, on Combat and the Chat log, have a background in that server's color.

## 2027-01-01 · ShyGuyGameDev · 6x commits

### Internal pages, Partners: ⋯ beside a partner changes the addresses on its home page banner

#### Website

- Internal → Servers and limits → **Partners**: **⋯**, left of the arrows on the front page's list, opens a box with the addresses on that partner's banner. Each has a type (Java, Bedrock, Eaglercraft, or Java & Bedrock) and an address; add, change or remove them there. **Reset** puts back the ones it had.

### Home: the cracked or premium locks are off partners' banners

#### Website

- The home page's partner banners no longer have the lock that says whether a server is cracked or premium. It's still at the top of each server's own page.
- Internal → Servers and limits → **Partners**: **Show cracked/premium locks** is off until it's ticked.

### Home and Join: partners' banners are back to how they were, with their icon behind them and the cracked or premium lock

#### Website

- Our partners' banners, on the home page and the join page, have their blown-up icon behind them again, whatever header backdrop the server chose for its own page.
- The cracked or premium lock is back on the home page's banners. **Show cracked/premium locks** (Internal → Servers and limits → **Partners**) is on unless it's switched off.

### Home: partners' banners no longer show the cracked or premium lock

#### Website

- The lock that says whether a partner's server is cracked or premium is off on the home page's banners. It's still at the top of each server's own page.
- Internal → Servers and limits → **Partners**: **Show cracked/premium locks** is now off until it's ticked.

### Home and Join: a partner's banner has the same background as the top of its own page

#### Website

- Our partners' banners, on the home page and under the form on the join page, now have the header backdrop each server chose for its own page: icon art, accent, night or plain. They always had a blown-up icon before.

### Moderation: on a network, a rewind says which server it happened on

#### Website

- On a network, each rewind now has its server's name beside the player in the list, and in the line at the top of its page: "Minecraft flagged Steve for Flying on January 1 at 2:11 PM, in the Overworld, in Survival." You can search the list by it too.

## 2027-01-01 · automagicle · 2x commits

### Home page: every partner's banner has the cracked/premium lock, with a switch for it on the Partners page

#### Website

- Fixed: under **Our partners** on the home page, PC SMP's banner had no cracked/premium lock. Every partner's banner has it now, once players have joined the server.
- Internal → Servers and limits → **Partners**: **Show cracked/premium locks** shows or hides the locks on all of the home page's banners.

### View a linked server: three partners under the form, and a View more button for the rest

#### Website

- **View a linked server** shows three of our partners under the form, up from two. When there are more, a small **View more…** button opens the rest.
- Internal → Servers and limits → **Partners**: up to 12 servers can be picked for that page. The first three show at once.

## 2027-01-01 · ShyGuyGameDev

### Search engines: server pages say what they are without JavaScript, and each page has one address for good

#### Website

- The pages of public servers that are shown in search engines now give the server's name and description to search engines that don't run JavaScript. They only saw empty headings. Nothing looks different on the page.
- Addresses with a slash or `.html` on the end, like `/mod/`, now send search engines to the page's one address for good, not just for now.

## 2027-01-01 · automagicle · 4x commits

### Site analytics: the Servers chart is split into active, never linked and inactive

#### Website

- Internal → Site analytics: the **Servers** chart under Growth stacks **Active**, **Never linked** and **Inactive** servers, each in its own color. The arrows beside each name change the order.
- **Show as 100%** draws each as its share of all servers, and **Split by activity** can be switched off. Your choices are remembered in your browser.
- Fixed: hovering over the Accounts and Servers charts showed “nullnull” when no baseline was set.

### Servers and limits: Inactive is orange-red, so it stands apart from Never linked

#### Website

- On Internal → Servers and limits → Servers, the **Inactive** tag is orange-red. **Never linked** stays yellow.

### Servers and limits: a Servers tab with creation dates and deletion status; Changelog: find a tag by typing, each in its color

#### Website

- Internal → Servers and limits has a **Servers** tab, with a column each for visibility, when a server was created, linked and last heard from, its mod's version, whether it's active, its deletion status, when both emails go out and the day it's deleted. Filters and sorting are there too.
- Deletion status moved there from **Limits**, and so did making a server **Exempt**, which is now a box to tick on its row.
- Internal → Changelog: the **Tag** filter has a search box, and each tag in it is a box in its own color.

### Terms of Service: a server that pretends to be another one may be removed

#### Website

- Section 9 of the [Terms of Service](https://mcstats.live/terms) lists pretending to be another server, such as by using its name or address, among the reasons we may suspend, close or delete one.

## 2027-01-01 · ShyGuyGameDev

### Internal pages: three new tags on the Changelog, and every commit so far has the right ones

#### Website

- Internal → Changelog has three more tags: **SEO**, **Merge** and **Bug fixes**. Every commit so far was gone through again, and none are left in **Everything else**.
- New commits about **Servers and limits** are tagged **Internal pages**, and ones about wide mode **Look and feel**, by themselves.

## 2027-01-01 · automagicle · 8x commits

### Pages nobody uses: the deletion emails say you can just reply

#### Website

- The emails about a page being deleted end with "Questions? Just reply to this email", in place of an address to write to.

### Pages nobody uses: replies to the deletion emails reach us

#### Website

- Replying to an email about a page being deleted goes to consoleempty@gmail.com, instead of an address nobody reads.

### Servers and limits: make a server exempt from deletion

#### Website

- Internal → Servers and limits: **Edit** has **Exempt from deletion**. An exempt server isn't emailed about or deleted, however long it's unused, and you can filter by it. If you take it off, its owners get both emails before anything is deleted.

### Linking a server: its own address shows its owner how to link it, and setup has the site's top bar again

#### Website

- Opening an unlinked server's address no longer sends its owner to setup. The download and command are right there, under the server's own top bar with the **Link mcstats.live mod** tab. Setup itself looks as it did before.

### Linking a server: its admins see its own top bar, with Link mcstats.live mod as the tab

#### Website

- Until a server is linked, its admins see its name, that it's **Not linked**, and a **Link mcstats.live mod** tab at the top of the page. Admins who didn't make the page can now get the setup command there too.

### Servers and limits: see which servers are queued for deletion, and why

#### Website

- Internal → Servers and limits says under each server's name if it's queued for deletion, when, whether that's because it was **never linked** or is **inactive**, and when its owners were emailed. You can filter by each, and sort by the ones deleted soonest.
- Pages made before the reminders started are emailed now too. Never linked ones are deleted 5 days after the email, or 7 days after they were made if that's later.

### Servers and limits: email a server's owners, without seeing their addresses

#### Website

- Internal → Servers and limits has a third part, **Messages**: pick a server and write to its owners from mcstats.live. Their addresses are never shown, only how many it went to. You can send yourself a test first.

### Mod 2.39.0: link a server with one command, /mcstats setup; pages nobody uses are deleted, after two emails

**Breaking:** pages nobody uses are now deleted, and a page with no Minecraft server linked to it can't be opened. Link yours, or keep its mod running, and nothing changes.

#### Website

- **Linking a server is one page with one command**, like `/mcstats setup ABCD-1234` (needs mod 2.39.0). There's no key to copy or file to edit. The download and the command stay there, the same each time, until the server is linked; then the page moves on by itself.
- Until a Minecraft server is linked, a server's address sends its owner to setup, and tells anyone else that it isn't linked yet. It isn't in search engines either.
- **Pages nobody uses are deleted**, to save space: 7 days after they're made if no Minecraft server is linked, or 30 days after the mod was last heard from. The owners get two emails first, the last a day before, and the date is on setup, **Your servers** and the server's own pages (for its admins). Once the mod connects, the page stays.
- Linked servers can get a new command in Setup, for another server of a network or a new host, and can unlink every server if someone else may have the key.
- The [Terms of Service](https://mcstats.live/terms) and [Privacy Policy](https://mcstats.live/privacy) change on January 3 to say all this. The terms also say that we may close or delete any server, in an emergency without notice.
- Internal → Site analytics: **Where setup stops** follows the new steps: didn't get the mod, got it, ran the command, linked.

#### Mod 2.39.0

- `/mcstats setup <code>` links the server and saves its key by itself, and the console and operators are told how while it isn't linked. Linked servers keep working. [Details](mod/CHANGELOG.md#2390-2027-01-01)

## 2027-01-01 · ShyGuyGameDev

### Site analytics: the Growth boxes say which dates they compare

#### Website

- All six boxes give the dates of both weeks under the percentage, and their titles no longer end in "vs the 7 days before".

## 2027-01-01 · automagicle

### Site analytics: see which step of setup servers stop at

#### Website

- Internal → Site analytics has **Where setup stops**: how many servers stopped at installing the mod, at connecting it (with or without a key made) or skipped connecting, and how many connected, for servers made in the last 7 or 30 days or all.

## 2027-01-01 · ShyGuyGameDev · 3x commits

### Chat log: old messages are never deleted to make room

#### Website

- The **Stored chat messages** limit from earlier today is gone, and so is its switch on Admin → Usage. Nothing had been deleted. The chat log keeps everything again, and only the weekly limit on
  chat log lines applies.

### Chat log: the oldest messages are deleted only once it's full, not from 95%

#### Website

- The log fills all of its **Stored chat messages** limit before the oldest messages start making room for new ones. The owner is still emailed at 90%, and again when it's full.

### Chat log: when it's nearly full, the oldest messages make room for new ones

#### Website

- There's a new limit, **Stored chat messages**: 500,000 on a Basic server, 5,000,000 on a partner's. From 95% of it, the oldest messages players sent are deleted as new ones come in.
  Joins, deaths, advancements and server messages are never deleted.
- Nothing is deleted in the first week, and the owner is emailed at 90%. Deleted messages can't be brought back; Admin → Export data saves a copy.
- Admins can switch it off on Admin → Usage. Then new messages aren't kept once the log is full.
- The weekly limit on chat log lines is as it was.

## 2027-01-01 · automagicle · 3x commits

### Activity and Chat log: on a phone, who's online shows as heads; All servers is the last tab

#### Website

- On a phone, Online now on Activity and Online then on the Chat log start as heads instead of names. If you've picked one yourself, it stays.
- Chat log, on a network: the **All servers** tab is at the end, after each server's.

### Combat: two more of Pixel Craft Network's death messages count

#### Website

- Lifesteal's `was doomed to fall` and `was skewered by a falling stalactite` are read as deaths.

### Combat: Pixel Craft Network's other kill and death messages count too

#### Website

- Lifesteal's own messages like `☠ … was slain by …`, `was blown up by`, `was shot by`, `fell from a high place` and `tried to swim in lava` are now read as kills and
  deaths, ones already in the log too. They're listed in Admin → Chat and deaths.
- Kill formats: a killer mcstats hasn't seen yet, with a name like `CommonPear`, is no longer taken for a mob.

## 2026-12-31 · automagicle · 7x commits

### Combat: a plugin kill's weapon gets its tooltip once its killer is next seen with it

#### Website

- On a network, a killer may have gone to another server, with other items, before their kill is read. The weapon's tooltip is now added when they next carry it.

### Combat: kill and death messages that plugins word their own way can count too

#### Website

- Admin → Chat and deaths → **Kill and death messages** takes a plugin's own wording, like `☠ {subject} was slain by {killer} using {weapon}`. Messages that fit show
  as kills and deaths in the Chat log and count on the Combat page, ones already in the log too.
- The weapon's name shows its tooltip, found among the killer's own weapons.
- Only messages from the server itself are read, never what players type, so nobody can fake a kill.

### Wide mode: a server's pages can fill the whole screen

#### Website

- On a wide screen, a button at the end of the top bar takes away the margins on both sides of the page. It stays on as you move between pages, until you close the tab.
- Going fullscreen turns it on by itself, and leaving fullscreen puts it back.
- **Use wide mode by default** in your account settings has it on whenever you open a server's page.

### Chat log: filter by server messages

#### Website

- **Server messages** is one of the types in the Chat log's filters: everything the server itself said, like announcements and plugins' messages.

### Chat log: on a network, admins are asked before a message goes to every server

#### Website

- Sending from All servers shows the message and asks first. **Do not warn me again** stops it asking, for your account only.
- Admin → Chat and deaths → Web chat → Broadcasts switches it back on, or sets it for every admin.

### Chat log: on a network, a tab for each server, with its own chat, players and graph

#### Website

- On a network, the Chat log has a tab for each server between Players online and the chat, with how many are on it. It opens on the
  server with the most players.
- Picking one there picks it in the top bar too, with its color, and the other way around.
- Players online shows the picked server's players, in its color. On **All servers** the graph is split by server, with a switch to go back to one line.
- What you type goes to the server you're looking at. On **All servers**, only admins can write, and it goes to every server.
- Server tags next to names and online players only show on All servers.
- The top bar's server menu says when a server is offline.

### Chat log: unread messages are counted for each server on its own

#### Website

- The unread count and the **New** line are right again for anyone who opens more than one server's pages in the same browser. They shared one
  place in the chat, so a server could show 99+ with nothing new, or nothing with plenty. What's already in each chat counts as read the
  first time you open that server again.

## 2026-12-31 · ShyGuyGameDev · 10x commits

### Light mode: names in a pale team or group color can be read

#### Website

- In light mode, a team or group color too pale to read on the page, like the game's white, gray, yellow and aqua, is shown darker, in names and in charts.
  Dark mode is as it was.
- Liveview: the **In-game commands** box lines up with the cards around it.
- Admin → Analytics: "gained 1 players" reads properly.

### Players' heads load only as they come into view, and the RPG page no longer loads everyone on the server at once

#### Website

- Players' heads, everywhere on a server's pages, are fetched as you scroll to them. They were all fetched at once, which on a big server was thousands of
  pictures.
- RPG page: **Top levels** and **Richest** draw the first hundred players and add more as you scroll, so the page opens much faster on a server with thousands, and
  the pictures beside the classes show. Finding a player still looks through everyone.

### Combat: the leaderboard scrolls in place, instead of making the page as long as everyone on the server

#### Website

- The leaderboard shows about a screen of players and scrolls in place, with more added as you go, like the one on Activity. On a server with thousands of
  players it drew all of them at once: the page was slow to open and its end was thousands of rows down.

### Phones: the front page's top bar keeps to one row, and Combat's headings don't overlap in other languages

#### Website

- On a phone, the front page's top bar is one row again. It broke into two cramped ones on most phones; where there isn't room it now leaves out **Link a new
  server**, which is the big button just below.
- Combat's leaderboard: in languages with longer words, such as Russian and French, the **Kills** and **Deaths** headings no longer run into each other on a phone.

### www.mcstats.live: it goes to mcstats.live, instead of nowhere

#### Website

- Links to `www.mcstats.live` didn't open at all. Now they go to the same page on mcstats.live.



### Search engines: they can read the mod page, and know a server's page is about a Minecraft server

#### Website

- Search engines were kept from loading what the mod page is made of, so they could only see "Loading…" on it. Now they see the page.
- The pages of public servers that are shown in search engines say, for search engines only, that they're about a Minecraft server,
  with its name, description and icon. Nothing looks different on the page.

### Chat log: admins can press and hold a message on a phone to delete it, hide ones like it, or fix a death

#### Website

- For admins, pressing and holding a message in the Chat log, or a death on Combat, opens the menu a right-click does: delete it, hide ones like it,
  attribute a death or leave it out of Combat. On an iPhone or iPad there was no way to open it.

### Admin: on a phone, the row of sections shows the one you're on, and nothing runs off the side

#### Website

- On a phone, the row of Admin sections scrolls to the one you're on. It always started at Players, so on most pages you couldn't see where you were.
- On small phones, **Chat and deaths**, **Analytics** and Liveview's list of players no longer run past the edge of the screen.
- **Server**: the time zone menus' arrows are beside the region and place instead of on top of them. **Teams**: no stray circles on the ways to make teams that
  aren't available.

### Activity: a server with many teams or groups no longer stretches the page on a phone

#### Website

- **Busiest times**' switch between teams goes onto more lines when a server has more teams or groups than fit. On a phone it ran off
  the side, and the whole page could be dragged sideways into empty space.

### Mod 2.38.0: a network’s players get the mcstats.live message when they join it, not on every server, and the 15-minute one goes out everywhere at once

#### Mod 2.38.0

- The "This server's stats are tracked by mcstats.live" message after joining is sent when a player joins the network, not each time
  they go from one of its servers to another. Every server of the network needs this version.
- The same message to everyone every 15 minutes goes out on all of a network's servers at once, and the Chat log has it once, tagged
  **All**, instead of once for each server. [Details](mod/CHANGELOG.md#2380-2026-12-31)

## 2026-12-31 · automagicle · 11x commits

### Internal pages: a change on the Changelog can have several tags, each in its own color, and you can edit them

#### Website

- On **Changelog**, sections are now called tags, and a change can have several, like Combat and Networks. Every change so far was gone through and tagged.
- Tags are bigger, and each has a color that goes with what it's about.
- **Edit tags** under a change picks its tags by hand, for everyone who sees the page. Whoever only has a temporary link can't.
- New tags: **Look and feel**, **Import and export**, and **Docs and code**. **The mod itself** is now **Mod**, and every mod release has it.

### Chat log: new messages come straight to open pages, and the site makes far fewer requests behind the scenes

#### Website

- New chat shows on open pages without each page asking for it. On a busy server, lines logged within 3 seconds of each other arrive together.
- Who's online still changes the moment someone joins, leaves or goes AFK. If a server's web chat connection drops, it can take up to a minute longer to notice.

### Click pixels: beside a box, they're that box's colors

#### Website

- Clicking or dragging in the empty space beside a box gives off that box's colors, not green, on servers' pages, the front page and the
  internal pages.

### Internal pages: clicks and drags give off pixels, in the colors of what's there

#### Website

- The internal pages give off pixels too: green, or green and blue on charts with both. On GitHub stats they're in each person's color, as
  much of each as the chart has; on the changelog, in the color of whoever's box is at that height; on Performance, yellow or red at the height
  of an allowance whose bar is, and in **Right now** and **This month’s bill** when they are.

### Front page: clicks and drags give off pixels too, in colors that match each section

#### Website

- The front page gives off pixels where its empty background is clicked, and along a drag, in colors that go with each part: blue in the sky,
  the colors of who's online over the example server's numbers, WysternCraft's peach and orange and PLEX SMP's paper beside their
  banners, the overworld and the Nether along the bottom.
- On a server's page that isn't a network's, **Online now** gives them off in the colors of the names there. On any server's page, a chart
  with a key gives off its key's colors, a player's page the color of their name, and the Combat page reds.

### Dragging the mouse on a server's page leaves a trail of pixels

#### Website

- Dragging the mouse leaves a trail of small pixels in the same colors as clicking the background, over text and everything else too. The 3D views
  have none, and neither does anyone whose device asks for less motion.

### Players online: a Server share view on networks, and shorter names in its key and tooltip

#### Website

- On a network, **Players online** has **Server share**: each server's share of who's on, out of 100%. The teams' or groups' own is now
  called **Team share** or **Group share** there.
- Split by server, team or group, its key and tooltip give just the names. That they're 1-hour averages is said once, beside the range.

### Clicks on the empty background: quick clicks each give off pixels, and they spread a little further

#### Website

- Clicking an empty part of a server's page twice quickly gives off pixels both times, and no longer selects the text nearby. They
  also spread a little further.

### Networks: the top bar keeps its brightness in a server's color, and clicks on the empty background give off pixels

#### Website

- On a network with one server picked, the top bar is about as dark (or as light) as it normally is, just in that server's hue, and
  no longer has a colored line under it.
- Clicking an empty part of a server's page gives off a few small pixels in the page's accent color. With one server of a network
  picked they're in that server's color, and on **Online now** with all servers shown they're in every server's. There are none on text, on
  anything the click does something to, or for people whose device asks for less motion.

### Networks: with one server picked, the Activity page's totals and weeks are that server's own

#### Website

- On a network with one server picked in the top bar, **Total played**, **Players seen** and **This week vs last week** count only that
  server. They used to count the whole network.
- So do **New and returning players**, **Calendar**, **Retention** and **Regulars who stopped**. A player is new to a server the first
  time they're on it, even if they've played on the network before.

### Networks: the server menu is beside the name, heads are in a row for each server, and Daily activity splits by one thing at a time

#### Website

- On a network, the menu of servers in the top bar is now beside the network's name, in place of "36 online", and says how many
  players are on. Its list says how many are on each server.
- With one server picked, the menu is in that server's color and the top bar has a tint of it, so it's plain that the page shows
  only that server. Admins can switch the tint off on **Admin → Network → Top bar**.
- When the tabs in the top bar don't all fit, **Find a player** shrinks to its icon (and then **Save** and the light/dark switch get
  smaller too), so **Liveview** and **Admin** stay in sight more often. This is on every server, not only networks.
- **Online now** as heads, on a network, has a row for each server instead of a server's name beside every head.
- A server's name on a network is in its color everywhere it's a tag: on players, in the counts under **Online now**, in chat and in
  the death log. In light and dark mode it's adjusted just enough to be easy to read.
- **Daily activity** splits its bars by one thing at a time, **By server**, **By team** (or group) or **Active vs AFK**, and the key
  beside it says what each color is. It starts on By server on a network, else By team where there are teams, else Active vs
  AFK. AFK time is a paler shade only on Active vs AFK; the other two still say it when you point at a bar.
- **Daily activity** with one server of a network picked now shows that server's AFK time.

## 2026-12-31 · ShyGuyGameDev · 16x commits

### Site analytics: a chart of different Minecraft players without imported history

#### Website

- On the operators' analytics page, under **Different Minecraft players, est.**, a second chart counts **only mcstats.live**: players
  who are only in imported history (like Plan's) are left out, and the rest count from the day mcstats itself first saw them.

### Site analytics: Growth has a chart of different Minecraft players over time

#### Website

- On the operators' analytics page, under the **Accounts** and **Servers** charts, **Different Minecraft players, est.** shows about how
  many different players servers had seen by each day, someone on several servers counted once. It has its whole history from the
  start, by the day a server first saw each player.
- The privacy policy says the summaries this estimate is made from also cover each day.

### Site analytics: Growth compares the last 7 days with the 7 before, in six boxes

#### Website

- On the operators' analytics page, the boxes at the top of **Growth** compare the last 7 days with the 7 days before those, a full
  week each, instead of this week so far with last week. The note above them says so. Page views, accounts and people are kept by the
  day, so theirs are the last 7 finished days.
- The **Devices, vs last week** box is gone, so there are six. Devices for the period you pick are still in the row below.

### Combat: Top PvP weapons is above the leaderboard on servers that only arranged other pages too

#### Website

- Servers that changed their layout in Admin → Layout & UI but never the Combat page also get **Top PvP weapons** above the
  **Leaderboard**. A Combat page its admins arranged stays as they have it.

### Combat: Over time shows mob kills on the first day they're counted

#### Website

- On the Combat page's **Over time** chart, a line with only one day (or hour) to show is a dot. Mob kills counted for the first time
  today had a total but nothing on the chart.

### Combat: Top PvP weapons is above the leaderboard

#### Website

- On the Combat page, **Top PvP weapons** comes before the **Leaderboard** unless the server's admins have arranged the page
  themselves in Admin → Layout & UI.

### Combat: on a network, Top PvP weapons can show one server

#### Website

- On a network, **Top PvP weapons** has buttons for **Total** and each server that has had player kills this season, beneath its title.
  They show while the page is on All servers.

### Landing page: WysternCraft's and PLEX SMP's banners show their own descriptions

#### Website

- Under **Our partners**, WysternCraft's and PLEX SMP's descriptions follow the ones their admins set in Admin → Server, within about a
  minute, as other partners' already did. Their addresses stay as they are.

### Charts by server: a server keeps its button when it has nothing in the time picked

#### Website

- On a network, the Combat page's cards and Players online offer every server with something to show this season, not only in the
  time picked, so buttons don't come and go as you change it.

### Charts by server: only the servers with something to show are offered

#### Website

- On a network, each card on the Combat page has buttons only for the servers with something to show on it in the time picked: no kills or
  deaths there, no button. If the server you picked has nothing in another range, the card shows Total until it does.
- Players online's **By server** view leaves out servers nobody was on in that time.

### Combat: on a network, Over time can show one server, and mob kills are counted right

#### Website

- On a network, the Combat page's **Over time** has buttons for **Total** and each server, beneath Deaths. They show while the page is
  on All servers. Mob kills on each server are counted from today on.
- On a network, a player moving between servers no longer adds mob kills and blocks they never did. Each Minecraft server
  keeps its own totals, and the difference between two servers' was counted as play. What was counted before today stays as it is.

### Combat: on a network, the leaderboard can show one server

#### Website

- On a network, the Combat page's **Leaderboard** has buttons for **Total** and each server, beneath its title. Pick a server to rank
  players by their kills, deaths and K/D there. They show while the page is on All servers.

### Combat: on a network, Kills and deaths over time can show one server

#### Website

- On a network, **Kills and deaths over time** has buttons for **Total** and each server, beneath Per day and Running total. Pick a
  server to see only the kills and deaths that happened there. They show while the page is on All servers.

### Combat: the teams card goes straight to its bar, without the row of big numbers

#### Website

- With one team or group shown, or three or more, the **Teams** (or Groups) card no longer lists each one's kills and deaths in
  big numbers above the bar. The colors are named under the bar, and hovering a part of it gives its count.

### Combat: on a network, the teams card can show one server's kills and deaths

#### Website

- On a network, the **Teams** (or Groups) card has buttons for **Total** and each server. Pick a server to see only the kills and
  deaths that happened there. They show while the page is on All servers.

### Activity: networks can split Players online and Daily activity by server

#### Website

- On a network, **Players online** has a **By server** view: how many players were on each server, stacked in the servers' colors. It
  works with Hide AFK too.
- **Daily activity** on a network has a switch under the time period: **By group** (or By team) or **By server**. Without teams or
  groups it's All or By server.
- Both show while the page is on All servers, and your picks are kept for next time.

## 2026-12-30 · ShyGuyGameDev · 5x commits

### Discord bot: the top of its messages just says mcstats.live

#### Discord bot

- The line at the top of the bot's messages no longer shows an emoji's code (`<:mcstats:…>`) before mcstats.live.

### Site analytics: about how many different Minecraft players there are across servers

#### Website

- Site analytics: **Different players, est.** counts someone who plays on several servers once, for this week against last and
  for all time. The players added up across servers are still there beside it.
- Privacy Policy: it now says how that estimate is made. Each server gives a statistical summary with no names or UUIDs
  in it, and there’s no list of which servers anyone plays on.

### Activity: Retention shows a new month’s players as soon as some have been around a week

#### Website

- Retention: a month’s line starts once 10 of its players joined a week or more ago, instead of waiting until everyone who
  joined that month had. Each week counts only the players who joined at least that long ago, so a recent month’s line can
  still move.
- Point at the chart to see how many players each share is based on.

### Activity: the text under Regulars who stopped no longer fades out

#### Website

- Regulars who stopped: the last lines are readable now. They only fade when there’s more to scroll to.

### Chat log, Combat and Liveview pages: switch them off for everyone, admins included

#### Website

- Admin → Chat and deaths: new switches turn off the Chat log page and the Combat page. Admin → Liveview has one for the Liveview page. A page that’s off is gone for everyone, admins included.
- With the Chat log off, chat is still recorded, but the website shows nothing players said, and whispers are off. Switch it back on and it’s all there again.
- With `record_chat=false` in the mod’s config file, admins no longer get the Chat log page either.
- With `liveview=false` in the mod’s config file, nobody gets the Liveview tab. On a network, a page goes once every server has it off.

## 2026-12-29 · ShyGuyGameDev

### Discord bot: its status says "Checking out mcstats.live"

#### Discord bot

- The status under the bot's name is now “Checking out mcstats.live”.

## 2026-12-30 · automagicle · 2x commits

### Who's online: a page that has stopped responding is let go of after 100 seconds

#### Website

- A page left open on a sleeping computer or phone no longer counts as someone on the website, such as in the names suggested after `/w`. It connects again by itself when they come back.

### Discord bot: its status is offline from 08:00 to 14:00 UTC, to save on running costs

#### Discord bot

- The bot shows as offline for six hours a day, the quietest ones. Commands, posts and the status message work as usual then.

## 2026-12-29 · ShyGuyGameDev · 5x commits

### Privacy policy: blocks mined and placed, mob kills and permission groups are listed

#### Website

- Privacy policy: it now also lists the counts of blocks mined, blocks placed and mobs killed, and players’ LuckPerms groups, which the mod already reported. What’s collected hasn’t changed.

### Privacy policy: AFK time, join addresses and server performance are listed

#### Website

- Privacy policy: it now lists three things the mod already reported: when players are AFK, the server address they joined through (not their IP address), and how the server is running. What’s collected hasn’t changed.

### Security page: who has the key that signs mod updates, and where it’s kept

#### Website

- Security page: the key that signs mod updates is held only by the people who release mcstats, on three computers, and never on the website or GitHub.

### Security page and terms: how to check a jar against the code, and that you may

#### Website

- Security page: updating the mod now has to be allowed in your server’s config file first, and the page says what older servers have.
- Security page: a link to how to build a release yourself and compare it with the file we published.
- Terms: you may decompile the mod, or build it from its public code, to check what it does or that a file matches the code.

### Mod 2.37.0: updates from the website are off in the config file on new servers

#### Website

- Mod and commands: Updates says that the server’s config file has to allow them too.

#### Mod 2.37.0

- On a new server the mod can’t update itself until you set `auto_update=true` in its config file, as well as switching on Updates on the website. Servers you already have keep what they had. [Details](mod/CHANGELOG.md#2370-2026-12-29)

## 2026-12-28 · ShyGuyGameDev

### New server setup: the install step links to the security page

#### Website

- New server setup: the install step ends with a link to the security page, for anyone with questions about it.

## 2026-12-29 · automagicle · 2x commits

### Security page: everything the website can do to your server is off by default, and a link to the code

#### Website

- Security page: a header row says the switches show each setting’s default, and all three are now off.
- Security page: a link to the code on GitHub, under the title.

### Mod 2.36.0: moving items from Liveview is opt-in on new servers

#### Website

- Liveview: when controls or console commands are off on a server, the message says which config lines turn them on.
- New server setup: the optional settings say moving items is off until you turn it on.

#### Mod 2.36.0

- Moving items from the website is off on new servers until the owner sets `liveview_control=true` in the config file. Console commands need that line too. Servers already set up keep what they have. [Details](mod/CHANGELOG.md#2360-2026-12-29)

## 2026-12-28 · ShyGuyGameDev · 2x commits

### Mod 2.35.1: off, no and 0 turn settings off, refused updates aren’t offered, and Windows paths work

#### Mod 2.35.1

- `off`, `no` and `0` turn a setting off in the mod’s config file, as `false` does. Before, they left most of them on.
- Operators are warned about an update that isn’t signed, not sent to download it, and Windows paths work in the config file. [Details](mod/CHANGELOG.md#2351-2026-12-28)

### Internal pages: a temporary link can last just 5 minutes

#### Website

- Internal pages: **Get a temporary link** on Roles has a 5 minute option.

## 2026-12-29 · automagicle · 4x commits

### Security page: what the website can do to your server, signed updates, permissions and accounts

#### Website

- New page, [mcstats.live/security](https://mcstats.live/security), linked beside Terms and Privacy. It says what the website can do to your Minecraft server and which config line allows or blocks each, how mod updates are signed, what each role can do, and how accounts and data are protected.
- The mod’s page (/mod) has the front page’s top bar and the world along the bottom.

### Mod setup guide: what the mod records as a list, and a section for each plugin it works with

#### Website

- The mod’s guide on GitHub starts with setting up and settings. What’s recorded, and what isn’t, are short lists.
- **Extensions** has a heading for each plugin: LuckPerms, Nueva Eggs, EssentialsX, MMOCore, Vault and Sky Banker, and the Wystern plugins.

### Mod 2.35.0: console commands from Liveview are opt-in on new servers, and releases are signed

#### Website

- Liveview: on a server that doesn’t take console commands, the console and the player buttons say so and how to turn them on. Moving items still works. (needs mod 2.35.0)
- New server setup: the optional settings list the new line for console commands.

#### Mod 2.35.0

- Console commands from the website are off on new servers until the owner sets `liveview_commands=true` in the config file. Servers already set up keep what they have.
- Config files missing the `liveview_commands` or `auto_update` line get it added, with the value they already had.
- The mod only updates itself to jars signed with the mcstats release key, which isn’t on the website. [Details](mod/CHANGELOG.md#2350-2026-12-29)

### Performance: an allowance’s history also shows how much of it was used so far, as a line

#### Website

- Internal → Performance: under an allowance’s chart, a line shows how much of it was used so far, in percent, starting again at 0 each month. For data kept, it’s the share kept at the time.
- Both charts have the same timeframe: drag an edge on either and it moves on both.
- Open charts now get narrower with the window.

## 2026-12-28 · ShyGuyGameDev

### Internal pages: temporary links are listed on Roles, with a Revoke button

#### Website

- Roles → **Get a temporary link** lists the **Active links**: when each was made, by whom, and how long it has left. **Revoke** ends one early, and any page open from it switches to **Not authorized** within seconds.
- Links copied before this no longer work, since they can't be listed or revoked. Copy a new one.

## 2026-12-29 · automagicle

### Performance: open an allowance to see its history, and pick the timeframe its rate goes by

#### Website

- Internal → Performance: each monthly allowance opens into a chart of what was used over the last 31 days.
- Drag the chart’s edges to pick the timeframe the rate is worked out from, such as only the days since a fix. Where the allowance is heading, when it runs out and the month’s bill follow. It’s saved for everyone who sees the page, and **Reset** goes back to the last 7 days.
- For data kept, the timeframe you pick sets how fast it’s expected to grow.

## 2026-12-28 · ShyGuyGameDev · 3x commits

### Internal pages: super admins can copy a temporary link to every page but Roles

#### Website

- Roles has **Get a temporary link**: pick 15 min, 1, 3, 6, 12, 24 or 48 hr, and **Copy link** copies a link that works for that long. Whoever opens it sees every internal page but Roles, with no account needed, and can't change servers, limits or partners.
- When a link runs out, opening it shows **Not authorized**, and so does any page still open from it.

### Activity and Analytics: working out the playerbase figures reads about a third as much

#### Website

- The Activity page's playerbase sections and Admin → Analytics → Server read about a third as much from the database to show the same figures, and need about 40% less memory on a server with a long history.

### GitHub stats: “Commits over time” stops at 30+ a day

#### Website

- GitHub stats: by day, **Commits over time** now goes up to 30+ instead of 50+, so ordinary days are easier to read. Hover over a day for its real number.

## 2026-12-29 · automagicle

### Liveview: a shulker box's preview stays open, so you can hover the items in it

#### Website

- Liveview: in a chest or inventory, a shulker box's or bundle's preview opens beside the screen and stays there while you move the mouse to it, so you can hover the items inside for their own tooltips.
- Liveview: click a shulker box to keep its preview open until you click elsewhere or press Esc. With controls on, a click still picks the box up; click the preview itself to keep it open.

## 2026-12-28 · ShyGuyGameDev · 2x commits

### Site analytics: the note on how weeks are compared is above the boxes it’s about

#### Website

- Site analytics: under **Growth**, the note on how this week is compared with last week is above the six “vs last week” boxes instead of squeezed in under them.

### Performance: Durable Objects' memory names the server with the highest reading

#### Website

- Performance: under **24h allowances**, the Durable Objects' **Memory** names the server with the highest reading, and says that several servers can share this memory.

## 2026-12-29 · automagicle

### Logo: square again, on the site, in the browser tab and in link previews

#### Website

- The grass block logo has square corners again, like the rest of the site: on the pages, in the browser tab and in the picture shown when a link to mcstats is shared.

## 2026-12-28 · ShyGuyGameDev · 2x commits

### Site analytics: “vs last week” is red at 0%

#### Website

- Site analytics: a “vs last week” box at 0% is now red, like one that went down.

### GitHub stats: “Commits over time” stops at 50+ a day

#### Website

- GitHub stats: by day, **Commits over time** goes up to 50+, and a busier day's bar stops there, so one very busy day no longer flattens the others. Hover over the day for its real number.

## 2026-12-29 · automagicle · 2x commits

### Performance: an allowance that ran out has a full red bar

#### Website

- Performance: under **24h allowances**, one that ran out has a full red bar. For the Worker's memory, how many requests failed is written under it.

### Performance: the limits that make requests fail are near the top, as 24h allowances

#### Website

- Performance: **Fixed limits** moved from the bottom of the page to above the monthly allowances, and is now called **24h allowances**. It always covers the last 24 hours, whichever range
  the charts show, so it shows at a glance whether requests failed lately, such as when the Worker ran out of memory.

## 2026-12-28 · ShyGuyGameDev · 51x commits

### Site analytics: “vs last week” compares this week so far with the same days last week

#### Website

- Site analytics: the “vs last week” boxes no longer estimate how the week will end. They compare what's been counted since Monday with last
  week up to the same day and time: this Monday with last Monday, or Monday to Thursday with Monday to Thursday.

### Site analytics: “vs last week” counts players seen, active servers and accounts used

#### Website

- Site analytics: three of the “vs last week” boxes now count the week instead of all time: Minecraft players seen, active servers (a player
  was on) and accounts used. Page views, people and devices already did.

### Site analytics: “vs last week” estimates how this week will end

#### Website

- Site analytics: the “vs last week” boxes now all use weeks from Monday to Sunday, and compare an estimate of how this week will end with
  how last week did. The estimate follows last week's daily pattern at this week's pace; a note under the boxes says so.

### Site analytics: every “vs last week” box gives both its dates

#### Website

- Site analytics: Minecraft players, Servers and Accounts say the date of both totals (“12 on Dec 21, 16 on Dec 28”) instead of “now”, like
  the other “vs last week” boxes. Pointing at them says which moments are compared.

### Site analytics: week-against-week growth is green or red

#### Website

- Site analytics: the six “vs last week” percentages are green above 5%, red below 0, and stay as they were from 0 to 5%. Pointing at
  these boxes, or the four under them, no longer shows a question mark cursor.

### Link a server: what to do if you run a network

#### Website

- Link a server: “Install the mod” has a third step for networks (several servers behind Velocity or BungeeCord): put the mod on every server, but
  not on the proxy. “Connect the mod” then shows how to give each server its own name. Both say to skip them if you have just one server.

### Everywhere: the mouse cursor matches what can be clicked

#### Website

- The mouse cursor says what a thing does: greyed-out buttons and tick boxes no longer show the hand, “Show password” does, and a chart's
  labels no longer show the text cursor.

### Landing page: the made-up world loads without stalling the page

#### Website

- The made-up world on the landing page no longer stops the page for a moment while it loads. Its places are worked out in the background.

### Liveview: pick another of a network's servers when one is off

#### Website

- Liveview: on a network, the menu of its servers stays when the one picked is off, so you can watch another. It was hidden, and the page could
  only wait for that server to come back.

### Seasons: no more “null” in the form that starts one

#### Website

- Admin → Teams: “Start Season” no longer has the word “null” in the middle of it on a server that isn't a network.

### Bounties: no more “null” under a player's Bounty card

#### Website

- WysternCombat: a player's Bounty card no longer has the word “null” under it when nothing has happened with their bounty yet.

### Header: a server’s many pages no longer cover its name and status

#### Website

- The bar at the top of a server with many pages: the pages scroll sideways when there's no room for all of them. They used to cover the
  server's name and whether it's online.

### RPG: the average profession table fits on a phone

#### Website

- RPG: on a phone, the “Average profession level” table fits its card. A player's lowest profession goes under their name instead of
  running off the side of the screen.

### Liveview: enchanted items in hands shimmer as they do in the game

#### Website

- Liveview: enchanted items that are held, dropped or in a frame have the moving shimmer they have in the game. They had only a flat tint.

### Landing page: a player you watched in first person is drawn again when you stop

#### Website

- The made-up world on the landing page: after watching a player in first person, they're drawn again when you stop or follow someone else.
  Only their name tag was left.

### Extensions: the online pill loads on their own pages too

#### Website

- Extensions with a page of their own (Advancements, RPG): the pill at the top says whether the server is online and how many are on when
  the page is opened directly. It stayed on “Loading…”.

### Liveview: half-typed coordinates no longer lose the camera

#### Website

- Liveview: half-typed coordinates like `~-` in the chat’s /tp or the coordinates box are refused. The view went blank until the page
  was loaded again.

### Mod 2.34.0: runs on Minecraft 26.4 and 26.4.1

#### Mod 2.34.0

- The mod and plugin have jars for Minecraft 26.4 and 26.4.1, on Fabric, Paper and Forge. Servers already on 2.34.0 don’t have to do anything.
  [Details](mod/CHANGELOG.md#2340-2026-12-28)

### Link previews: the logo has rounded corners

#### Website

- The logo shown when a link to mcstats is shared has rounded corners, like the one on the site.

### Logo: rounded corners, on the site and in the browser tab

#### Website

- The grass block logo and the browser tab's icon have rounded corners, with whatever is behind them showing through.

### Site analytics: Growth shows how people and devices changed since last week

#### Website

- Site analytics: Growth also shows how much estimated people and devices changed since last week, in percent: the last 7 full
  days against the 7 before.

### Your account: delete it yourself, under Sign out

#### Website

- Your account: **Delete account**, under Sign out, deletes your mcstats account after you confirm. You leave every server you’re
  on. A server you’re the last person on disconnects and is deleted after 7 days, and you’re told which ones first. If you’re
  the only owner of a server other people are on, make someone else an owner first. What servers recorded about your player stays.

### Liveview: says an owner or admin of the server can let an account in

#### Website

- Liveview: when an account isn’t allowed to watch or use controls, the message says who can change that: an owner or admin of the
  server, under Admin → Roles. It named the site’s super admins, who can’t.

### Liveview: clicks on the lists of players count while they move

#### Website

- Liveview: buttons in the Players menu and rows on the Players page always take a click while players are moving. The list was
  made again under the mouse, which lost clicks and reset “Click again to kill”.

### Site analytics: Growth shows how page views and accounts changed since last week

#### Website

- Site analytics: Growth also shows how much page views and accounts changed since last week, in percent. Page views are the
  last 7 full days against the 7 before, across the whole site, as Cloudflare counts them.

### Admin: an address with a broken player name opens the list of players

#### Website

- Admin → Players: an address with a broken name in it opens the list of players. It showed an error.

### Your servers: the menu says when the list couldn't be loaded

#### Website

- The Your servers menu says so when the list couldn’t be loaded. It said you had no servers.

### Discord: players with creeper in their name no longer get the creeper icon

#### Discord bot

- Deaths have the creeper’s icon only when a creeper did it. Players with “creeper” in their name got it for every death.

### Combat: K/D is written the way the page's language writes numbers

#### Website

- Combat and player pages: K/D is written the way the page’s language writes numbers (1,50 in German), as the other numbers are.

### Your servers: the note about removing one mentions mods

#### Website

- Your servers: the note about removing a server mentions mods too.

### Site analytics: Devices and Active today name the time zone they're counted in

#### Website

- Site analytics: the Devices card and the Active today tile name the time zone their days are counted in. They always said UTC.

### Admin: the leaderboard's note about where the data starts changes as soon as it's saved

#### Website

- Admin → Server: switching **Before the data** on or off shows on the leaderboard and the Players seen tile straight away, without loading the page again.

### Export data: chosen dates are days in the server's time zone

#### Website

- Admin → Export data: **Dates** go by the server’s time zone, as the times in the file do. They went by your browser’s, so an export from somewhere else could miss hours at one end and have extra ones at the other.

### Extensions: merged accounts show as their player in Top fishers

#### Website

- WysternCraft Fishing: a player’s other account in **Top fishers** shows as the player, once, and not at all when the player is hidden.

### Extensions: bounties claimed on a merged account count for the player

#### Website

- WysternCraft Combat: bounties claimed on a player’s other account count for the player, in **Bounty hunters** and **Bounty activity**. They were listed under the other account’s name, even when the player is hidden.

### Discord: days start at midnight when the clocks change

#### Discord bot

- On days the clocks change, “today” and the daily summary start at midnight. They started an hour early or late.

### Discord: Peak today counts from midnight

#### Discord bot

- **Peak today** counts from midnight in the server’s time zone. It was the most in the last 24 hours, so last evening’s players showed as today’s.

### New server: the address box keeps what you type

#### Website

- The address box no longer changes what you’re typing: pausing after a dash took the dash away, and a slow check could put back an older address.

### Your servers: mods see that they're a mod

#### Website

- Mods of a private server see their role on Your servers. It said “No access” there, though the server opened.

### Discord: the daily summary's chart covers the whole day

#### Discord bot

- The daily summary's chart runs from midnight to midnight. It left out the first hour of the day and always ended on an empty one.

### Discord: linking a server to another Discord server stops the posts in the old one

#### Discord bot

- Linking a server to a different Discord server stops the bot's posts in the one it was linked to before. It kept posting there, chat included. If you've moved a server between Discords, remove the old channels under Admin → Discord.

### Languages: the last few English words on the Activity, Chat log and Combat pages are translated

#### Website

- Every language now also covers the player count on the Chat log's graph, “sending…” under a message on its way, “+3 more” under a long list of players, and the date on the Combat page's running total.

### Import data: deaths by falling blocks and cramming come in as Crushed

#### Website

- Deaths from a falling block, or from being crammed in with too many mobs, are imported from Plan as Crushed. They came in as falls and suffocation. To fix deaths already imported, import the Plan file again.

### Discord: posts from a network say which of its servers they came from

#### Discord bot

- **Fixed: on a network, Discord posts say which server they came from** (chat, joins, deaths and advancements). The name was left out.

### Teams: ones made from the game's groups and guilds can always be saved and shown

#### Website

- **Fixed: teams made from LuckPerms groups, guilds or classes** no longer stop Admin from saving when there are more than 12, or when a name is long or starts with a digit. Those teams also show their colors on every page now.

### Admin: Bedrock players, whose names start with a dot, can be hidden, merged and put on teams

#### Website

- **Fixed: Bedrock players can be managed in Admin.** Their names start with a dot, so hiding or merging one, putting one on a team or crediting one with a kill was refused.

### Dates: a day whose midnight the clocks skip starts at the right moment

#### Website

- **Fixed: the day the clocks skip midnight** (as in Egypt and Chile) starts when they go forward, not an hour before.

### Analytics: views of the RPG tab are counted

#### Website

- **Fixed: Admin → Analytics counts views of the RPG tab.** They were left out.

### Player pages: today starts at midnight on days the clocks change and in half-hour time zones

#### Website

- **Fixed: a player's figures for today** (time played, messages, blocks) started an hour early or late on the day the clocks change, and up to 45 minutes off in time zones like India's.

### Activity: a new season's first weeks no longer count the last season's days

#### Website

- **Fixed: in a new season's first two weeks**, This week vs last week and New-player retention also counted days from the season before.

### Activity: a name two accounts have had links to the newest one

#### Website

- **Fixed: Regulars who stopped, and Admin → Analytics' lists of players**, could link to an old account when two accounts have had the same name. They link to the newest one.

## 2026-12-27 · ShyGuyGameDev · 3x commits

### Networks: one server's charts for a finished season stop where the season did

#### Website

- **Fixed: on a network, one server's charts in a finished season** could show up to an hour of the season after it.

### Closing a server: it's no longer listed for search engines

#### Website

- **Fixed: a server that's been closed is out of the sitemap straight away**, rather than being listed for search engines for another week.

### Online now: servers with more than 100 players on keep their groups, teams and time online

#### Website

- **Fixed: with more than 100 players online, LuckPerms groups and the teams made from them stopped updating**, and the mod was told its upload had failed.
- **Fixed: how long each player has been on** could start from zero when more than 100 appeared at once, such as after a restart of the site.

## 2026-12-28 · automagicle · 4x commits

### Chat log: checking for new chat no longer reads the whole log, and game textures stop failing to load

#### Website

- **Fixed: block, item and armor pictures sometimes didn't load** when a page asked for many at once, such as the home page or Liveview.
- **An open page does far less work.** Checking for new chat reads only the new lines, however long the chat log is, and a server with years of imported history no longer has all of it read again every few minutes.

### Internal pages: a new Performance page shows how the site is doing on Cloudflare, and what the month will cost

#### Website

- **Performance** is a new page at `/internal/performance`, with Cloudflare's own numbers for the site in one place: how fast it answers right now and what fails, against
  what's usual.
- **Every monthly allowance of Workers Paid** has a bar: what's used, where it's heading by the end of the billing month, and whether that's on track, close, or running out, and when.
  The month's bill is estimated from it.
- **Slow spells** over the last 24 hours, 7 days or 30 days are listed with what stood out at the time: running out of memory, a new version going live, more traffic, or a slower part of the site.
- **What uses it** shows an allowance day by day, and which part of the site and which servers use the most.
- Super admins see it, and can give it to others under **Roles**.

### Mod 2.34.0: Liveview shows the Nether, the End and every other world on Paper, and you can switch to any of them

#### Website

- **Liveview's dimension buttons have every world on the server**, not just Overworld, Nether and End (needs mod 2.34.0). With more than three others, they're in an **Other worlds** menu. They're
  in the Players panel's **Go to** too.
- **Each dimension keeps your place.** Go to the Nether and back, and you're where you were. The first time, you arrive somewhere with something to see (needs mod 2.34.0).

#### Mod 2.34.0

- Fixed: Liveview had no blocks in the Nether, the End or a plugin's worlds on Paper up to 1.21.11, unless a player was there. [Details](mod/CHANGELOG.md#2340-2026-12-28)

### Find a player: opening the search no longer freezes and crashes the page

#### Website

- **Fixed: opening the player search (or pressing /) froze the page until the browser gave up on it.** It happened on every server, big or small, since December 27.

## 2026-12-27 · ShyGuyGameDev · 11x commits

### Internal pages: the Changelog lists a section's new mod versions on the left, under the name

#### Website

- **Internal pages: the Changelog shows which mod versions a section made**, on the left under the person's name. Each opens its release on GitHub.

### Usage limits: hours played has no limit any more

#### Website

- **Hours played has no limit**, shown as ∞ on Admin → Usage. Nothing ever stopped at the old one, so it's only counted now, with no more emails or notes about it.

### Internal pages: Servers and limits keeps when each mod was last heard from when a new week starts

#### Website

- **When a server's mod was last heard from** no longer goes hours out of date on Servers and limits for the first minutes of a new week.

### Internal pages: Servers and limits says when each server's mod was last heard from, or that it was never linked

#### Website

- **Servers and limits says whether a server is really linked** (for those who run the site): "never linked", or when its mod last sent anything, instead of when its numbers were last updated.

### Extensions: EssentialsX Vanish, to choose whether vanished players are hidden

#### Website

- **EssentialsX Vanish is an extension**, on Admin → Extensions (needs mod 2.33.0). It switches itself on the first time someone vanishes. Switch it off and vanished players show in Online now and count like anyone else.

### Mod 2.33.0: vanished players aren’t shown to players or counted

#### Website

- **Vanished players are hidden** (needs mod 2.33.0, on Paper or a fork of it). Someone in `/vanish` isn't in Online now, the online count, the Discord bot or whisper suggestions, and the time isn't counted as played. The server's admins still see them under Online now, marked **Vanished**.

#### Mod 2.33.0

- Tells the website who's vanished, with EssentialsX and other plugins that mark players the same way, and keeps them out of the `/mcstats` menu's online list. [Details](mod/CHANGELOG.md#2330-2026-12-27)

### Site analytics: how much Minecraft players and servers grew since last week, in percent

#### Website

- **Site analytics: growth since last week**, for the site's operators. At the top of Growth, two tiles say how many percent more Minecraft players and servers there are than a week ago, with both numbers.

### Liveview for visitors: admins can stop them flying through blocks

#### Website

- **Liveview for visitors: you can stop them flying through blocks.** Untick **Fly through blocks** on Admin → Liveview and walls, floors, leaves and glass stop their camera, while water and plants don’t. It’s on unless you switch it off. It doesn’t hide what’s behind a wall, so keep the distance small around anything secret.

### Internal pages: on the Changelog, and in both changelog files, one person's commits in a row on the same day are in one section, with how many there are

#### Website

- **Internal pages: the Changelog is shorter to scroll.** Commits one person made in a row on the same day are in one section, with how many there are in its top right corner, like "5x commits". This file and the mod's changelog are grouped the same way.

### The changelog has a section for each commit, instead of one per person per day

#### Website

- **This changelog lists each commit**, under the commit's message. The oldest entries, up to 2026-11-30, are still by day.

### Internal pages: the Changelog has a section for each commit on GitHub, with its changelog notes under it, instead of one per person per day

#### Website

- **Internal pages: a Changelog page**, for the site's operators. Every commit on GitHub has a section of its own, with what it added to this changelog under **Changelog notes**. It filters by time, section and who made the change, and shows whose each commit is in their color from GitHub stats. Super admins choose who sees it, on Roles.

## 2026-12-27 · automagicle · 2x commits

### Internal pages: Servers and limits has a Partners part, to order the partners on the home page and pick the two on View a linked server

#### Website

- **Internal pages: Servers and limits has a Partners part**, for the site's operators: put the partners on the home page in order, and pick which two servers are on View a linked server.

### View a linked server: two of our partners under the form, each a link to its page, and a shorter description

#### Website

- **View a linked server: two of our partners are under the form.** Click one to open its page. The text at the top is shorter too.

## 2026-12-27 · ShyGuyGameDev · 3x commits

### GitHub stats: by agent, Claude is white, Cursor grey and Human black

#### Website

- **GitHub stats: Who committed has People and Agents buttons.** Agents shows which agent commits were made with, like Claude or Cursor, and Human for those made without one. Claude is white, Cursor grey and Human black.

### Extensions: Egg SMP eggs is now Nueva Eggs, and any server's owners and admins can switch it; the changelog goes by GitHub usernames

#### Website

- **The changelog says who made each change**: every heading ends with the person's GitHub username. The older ones were filled in from the commit history.
- **Extensions: Nueva Eggs** is the new name of Egg SMP eggs, and any server's owners and admins can switch it on or off on Admin → Extensions. Only the site's operators could.

### Super admins have only the role a server gives them, and only they see Roles; the Changelog page is just the full changelog, colored by who made each change

#### Website

- **The site's operators are no longer admins of every server.** They have only the role a server gives them, like anyone else, and show in Admin → Roles like anyone else. An owner can't be changed or removed by anyone now.

## 2026-12-27 · automagicle · 2x commits

### A private server you joined stays open to you for 90 days instead of 30, and every visit starts the 90 days again

#### Website

- **You stay signed in for longer**: 90 days instead of 30, and every visit starts the 90 days again. The same goes for a private server you joined with its password or a join link.

### Chat log: search and filter in the log itself, AFK players last; Analytics: First two weeks, which new players come back and who the playtime comes from; Moderation: filter rewinds by type of violation

#### Website

- **Chat log: searching and filtering happen in the log itself**, not in a small box over it. It shows only the messages that match, loads older ones as you scroll up and adds new ones as they're said. **Show in chat** on a message goes to where it was said, and closing the search brings all the messages back.
- **Chat log: AFK players are at the end of who's online**, along the bottom, with the word AFK after their name, as on Activity. The same setting on Admin → Server switches the order off.
- **Chat log: names over the heads in Online then are in the player's team or group color.**
- **Admin → Analytics: How far new players get opens on the longest timeframe your server has enough data for**, and **First two weeks** is a new one between First week and First month.
- **Admin → Analytics: "What goes with coming back" is now Which new players come back.** It says how many new players it's about, when they joined and how many came back, then compares them by their first day, with whether each thing makes a big difference.
- **Admin → Analytics: Who the playtime comes from** shows how much of the daily, weekly or monthly playtime your top players make up, like "44% of the playtime is from the top 50 players".
- **Admin → Moderation: filter rewinds by type of violation**, with how many there are of each. The list now scrolls in its own box.

## 2026-12-26 · automagicle · 7x commits

### Online now: AFK players go at the end (Admin → Server can switch it off) and the word AFK stands out less; Hide AFK changes the chart in one smooth motion

#### Website

- **Activity: Hide AFK shows the scale changing.** The Players online chart drops to the active players as it zooms in on them, in one smooth motion.
- **Online now: AFK players are at the end**, after everyone who's playing, and the word AFK stands out less. Admins can switch the order off on Admin → Server, under AFK time.

### Admin → Analytics: a returning player's days away no longer depend on the time of day; npm test skips other checkouts in .claude

#### Website

- Fixed: Admin → Analytics could say a returning player had been away a day longer than they were, depending on the time of day.

### Setting up a server is five steps, ending in a "your page is ready" window; the setup, sign-in and account pages get some sky and the overworld and Nether along the bottom

#### Website

- **Setting up a server is shorter**: five steps instead of seven. Importing old stats and setting up a network are on the Admin page, under Import data and Network. When you finish, a small window offers Import data and the admin settings.
- **The setup, sign-in and account pages have some scenery**: a touch of sky at the top, and the overworld and the Nether along the bottom.

### Mod 2.32.0: /mcstats link is now /mcstats page, and connecting an account sends you back to the page; the Chat log can filter by whispers

#### Website

- **Chat log: filter by whispers.** Type → Whispers finds the ones you sent or got, or everyone's for admins who can see all whispers.
- **In-game commands match your server's mod**: the list leaves out commands its version doesn't have, and shows `/mcstats page` (needs mod 2.32.0) or `/mcstats link`, whichever it is there.
- Fixed: the Filters button on the Chat log did nothing until you clicked into the search box.
- Fixed: closing the steps for linking your account to chat and opening them again showed nothing.

#### Mod 2.32.0

`/mcstats link` is now `/mcstats page`, since people typed it to link their account; it asks which you meant. After `/mcstats connect`, the message sends you back to
the page to click Connect, not to your email. [Details](mod/CHANGELOG.md#2320-2026-12-26)

### The email about connecting your Minecraft player names the server it was asked on

#### Website

- **The email about connecting your Minecraft player names the server** it was asked on. It said "the Minecraft server".

### Liveview on phones: one stick on the left that flies where you look, a fullscreen icon on the right, and smaller chat

#### Website

- **Liveview works on phones.** A round stick in the bottom left corner flies you where you're looking, up and down too, faster the further you push. Drag to look around, tap a player or chest to open it, and hold a finger on a furnace or anything else that holds items.
- **Liveview: fullscreen works on iPhones**, for rewinds too, and phones get a fullscreen button by your right thumb.
- **Liveview: the chat is smaller on phones**, so it covers less of the view.

### Liveview: smoother flying and looking around, the right screen for furnaces and other blocks, and ender chests ask whose to show

#### Website

- **Liveview runs more smoothly.** Flying, turning around quickly and standing among lots of mobs no longer make it stutter, ground you've already seen fills in without holding up your flying, and it uses less memory. When a graphics card can't keep up, the world is drawn slightly less sharp instead of stuttering.
- **Liveview: furnaces, blast furnaces, smokers, brewing stands and crafters open their own screens**, not a chest's.
- **Liveview: containers open on their own**, without a player's inventory under them. **Show inventory** above adds one, to move items between the two.
- **Liveview: the keys beside an open inventory are hidden** until you press **Keys**, and the bar above is as wide as the inventory.
- **Liveview: a clean fixed-width font** stands in while the game's own font isn't loaded.
- **Liveview: click an ender chest to pick a player** and see what's in theirs.
- **Liveview: opening a double chest opens only that one.** Half of another double chest next to it used to open too.
- **Liveview: clicking into the view always starts flying**, even with a chest under the cursor. Chests open with a click while you're flying, or a right-click any time. Leaving Liveview closes whatever you had open.

## 2026-12-25 · ShyGuyGameDev

### Mod 2.31.0: no Chat log page for players when chat isn't recorded, with a note for admins, and heads show their own skin in Liveview

#### Website

- **No Chat log page when chat isn't recorded** (needs mod 2.31.0). With `record_chat=false`, only the server's admins see it, with a note saying so. On a network, that's
  when every server has it off.
- **Liveview: heads show their own skin** in inventories, ender chests and containers (needs mod 2.31.0). Custom heads were all drawn as Steve.

#### Mod 2.31.0

Tells the website when chat isn't recorded, so players don't get an empty Chat log page, and sends custom heads' own skins to Liveview.
[Details](mod/CHANGELOG.md#2310-2026-12-25)

## 2026-12-25 · automagicle · 3x commits

### Liveview locations are each account's own, mob and player kills get their own scales, and a clearer analytics funnel

#### Website

- **Liveview: saved locations are your own.** Other admins no longer see the ones you save, or you theirs. Public ones are still for everyone. Locations saved before this are kept by the server's owners.
- **Combat → Over time: mob kills and player kills each have their own scale**, so mob kills no longer flatten the rest. **Mob kills by default** on Admin → Layout & UI sets whether they show at first.
- **Admin → Analytics: a clearer funnel.** The big numbers of How far new players get are in their own box under the chart, and the page's descriptions are shorter.

### Liveview: click a chest to look inside, switch between inventory and ender chest, and heads and shulker boxes sit in their slots

#### Website

- **Liveview: click a chest to look inside**, as you click a player. Right-click still opens barrels, shulker boxes and other containers too. None of it needs controls.
- **Liveview: switch between a player's inventory and ender chest** with a button above the screen.
- Fixed in Liveview: clicking a player did nothing while flying, or if the mouse slipped a little or just missed them.
- Fixed in Liveview: heads and shulker boxes were drawn out of place in inventories on Minecraft versions before 26.1.

### Phones: a short server header with its own short description, no mod update or chat log banners, and layout fixes

#### Website

- **More room on phones**: the server's header is a short strip, with its name and description beside the icon instead of
  under it. The notice that a mod update is out (unless it's urgent) and the chat log's "Need something custom?" bar
  don't show on phones any more; the update is still on Admin → Mod and commands.
- **Short description**: Admin → Server has a new field, up to 100 characters, for what phones show in that header. Left empty, it's
  the first sentence of the description.
- Fixed on phones: the chat log had no room for messages with the phone on its side, a network's name was cut to a letter or two
  in the top bar, the tab you're on could be cut off at the edge, a few pages scrolled sideways on the
  smallest screens, and tapping a text box zoomed the page in on iPhones.

## 2026-12-25 · ShyGuyGameDev

### Mod 2.30.0: fly through nether and end portals in Liveview, and right-click chests and players while flying

#### Website

- **Liveview: right-click a chest or a player while flying** to look inside, with the crosshair, as in the game. Close it and you're flying again.
- **Liveview: fly through nether portals and end portals** (needs mod 2.30.0), when their other side is there already.

#### Mod 2.30.0

Flying into a nether portal or an end portal in Liveview takes you to the other side, as it would a player. It never makes a portal or new land, so one that
nobody has been through does nothing. [Details](mod/CHANGELOG.md#2300-2026-12-25)

## 2026-12-25 · automagicle · 7x commits

### Admin → Analytics: how far new players get is one funnel with stages you can set, and shows who missed a stage but came back

#### Website

- **How far new players get** is a funnel you can shape: pick First week, First month or Three months, or set your own stages (stretches of days that
  never overlap, minutes played or a chat message on the first day, playing on several days). Someone who misses a stage and comes back later is
  striped, not counted as gone. The big figures are beside it, and picking a stage shows who stopped there and who missed it. It takes the place of
  Coming back, which was a card of its own.
- **What goes with coming back** compares their first day: whether anyone was on, whether they said something in chat, whether they died and how
  long they played. **Who new players meet** shows who was on with them.
- Fixed: Analytics went back to "Loading…" and the top of the page every minute.

### Usage limit notice: buttons to reach us on Discord or by email

#### Website

- Fixed: the notice that a week's usage limit is used up never showed. Admins now see it once a week, with buttons
  to reach us on Discord or by email.

### Pin admin pages to the top bar; hidden alerts come back next visit; new Discord channels start on Just commands

#### Website

- **Pin admin pages to the top bar**: Admin → Layout & UI → Tabs. Only admins see them.
- Hiding an alert, like an available mod update, now hides it for that visit only. It's back the next time you open the site.

#### Discord bot

- A channel you add starts on **Just commands**, so nothing is posted until you pick more.

### Admin → Analytics: what stands out, how far new players get, who to look out for, and players gained and lost

#### Website

- Admin → Analytics is much more about your players now. **What stands out** says the important things in words at the top, and each one
  takes you to the figures behind it. Under it, the page is in five parts: growth, new players, who's still here, regulars, and when and from where.
- **Usually on by now** lists regulars who've been away for longer than is usual for them, while there's still time to say hello. Beside it are
  new players **becoming regulars** and players **back after a break**.
- **Players gained and lost** each week, **How often people play**, the **best times for an event** and the quietest hour for a restart.
- The **Retention** chart from the Activity page is on Analytics too, the retention table has a row for everyone together, and Join addresses says
  how many of each address's new players came back.

### Discord: pick a channel, then what the bot does there, with each setting explained

#### Discord bot

- **Pick a channel, then what the bot does there.** Admin → Discord has a **Channels** list: add any channel of your Discord server and give it one of four
  settings (Just commands, Status board, Community, Full bridge), each with a line on what it does. Different channels can have different settings, so
  one can get everything while another only shows who's online.
- The bot can make a new channel for you, and which events a channel gets and when its daily summary comes are set for each channel.
- `/mcstats setup` works the same way in Discord, starting on the channel you run it in, and can remove a channel too.
- What you'd already set up carries on as it was. A channel that only got part of a setting shows as **Custom** until you pick one for it.
- Fixed: **Send a test** could give an error instead of posting. It now posts once in each channel. Unlinking also deletes the status message, as it said it would.

### Admin → Liveview: locations in lined-up columns, with caching and unloading under Edit

#### Website

- Admin → Liveview: locations are a table now, with coordinates, caching, blocks and size each in a column of their own. **Cache now**, **Cache again**
  and **Unload** moved into **Edit**, which opens under the location.

### Admin → Liveview: unload what's cached around a location, and pick how far to cache each one

#### Website

- Admin → Liveview: **Unload** a location to free some of your World caching, either all of it or only what's farther out than a distance you pick.
  Each location now shows how many MB it takes, including ones you've since hidden from visitors.
- **Cache now** and **Cache again** ask how far to cache, in blocks, for that one time.
- A location can have a caching distance of its own, under **Edit**. The distance under World caching is now the default for the rest, and lists the
  locations that have their own.
- **Cache again** now starts caching right away on servers that only cache when told to. Before, it only cleared what was there.
- Liveview's settings say "cached" where they said "copied".

## 2026-12-24 · automagicle · 2x commits

### Usage limits with an Admin → Usage page and email alerts; internal pages at /internal, with every server's limits

#### Website

- **Usage limits**, so that one server can't use up everything for the rest: world caching, Liveview hours, page visits, chat log lines, hours played and rewinds, each week from Monday. Most
  servers won't come near them, and partners have much higher ones. Playtime, joins, deaths and advancements are always recorded, whatever you've used.
- **Admin → Usage** shows how much you've used and what happens at each limit. The owner gets an email at 90% and at the limit; pick who gets them, or switch them off, on the same page. Admins also
  see a note on your pages.
- **Admin → Liveview**: "Copy of the world" is now called **World caching**.
- **Admin → Connection and data**: the list of what happened to the mod's connection can show the time as well as how long ago. Click the heading over it.

### Admins can see every whisper, if switched on; paintings and displays in Liveview; shorter Roles page

#### Website

- **Admins can see every whisper** in the Chat log, if you switch it on: **Admin → Chat and deaths → Web chat**, off to start with. It covers whispers from that moment on, to and from
  the website and between two players in game (those need mod 2.29.0). Only people with the Admin page permission see them, and whoever whispers from the website is told so.
- **Paintings, floating text and displays** show in Liveview (needs mod 2.29.0).
- **Admin → Roles** says what each role gets in a line each, in place of a wall of text. mcstats.live's own operators no longer show in the list.

#### Mod 2.29.0

- Shows paintings, floating text, and item and block displays in Liveview, and can send whispers between players to your admins if you switch that on.
  [Details](mod/CHANGELOG.md#2290-2026-12-24)

## 2026-12-23 · ShyGuyGameDev

### Security fixes: Liveview files are never served as web pages, Discord feeds stay in the linked server, and /mcstats connect emails are limited

#### Website

- **Security fixes**, from going through the whole site. Nothing for you to do:
  - Liveview's textures and models are always sent as pictures and data. A server running a changed mod could have had one opened as a web page on mcstats.live.
  - A server's Discord feeds can only go to channels of the Discord server it's linked to.
  - One email address gets at most 5 emails a day about `/mcstats connect`, and one server sends at most 200. Past that the request still works: it's waiting on the Chat log.

## 2026-12-24 · automagicle · 10x commits

### Mod 2.28.1: no more holes in rooms or missing underground in visitors' Liveview, item frames instead of colored boxes; a screenshot no longer leaves you sinking

#### Website

- **Liveview for visitors is live nearly all the time.** It says **Cached** instead of "A copy" when it isn't, and pointing at that says why. It goes to Cached when you leave the
  page or scroll well past it, when nobody has touched the page for 3 minutes, and when the Minecraft server is struggling, and back to live by itself (staying live on a server
  that's only a little busy needs mod 2.28.1).
- **Liveview**: item frames are drawn as item frames, where they were green and pink boxes; what's in them needs mod 2.28.1. Lit TNT looks like TNT.
- **Liveview**: taking a screenshot with Cmd+Shift+4 no longer leaves you sinking as if Shift were still held.

#### Mod 2.28.1

- Fixes holes in rooms and missing underground in visitors' Liveview, shows what's in item frames, and keeps visitors live while the server is only a little busy.
  [Details](mod/CHANGELOG.md#2281-2026-12-24)

### Home page: the chat box says how to start talking and takes you there; names in the chat log have the server's group colors

#### Website

- **The home page's chat box** says what to do next and takes you there: sign in, then link your player, and signing in brings you straight to that server's chat log. Player names under
  the log have the server's own colors.

### Admin: choose whether whispers can be sent or received on the website, or switch them off; Chat and deaths is at #/admin/chatlog

#### Website

- **Whisper settings** on **Admin → Chat and deaths → Web chat**: choose whether people can send whispers from the website and whether they can receive them there, or switch
  whispers off altogether, so none are passed on or kept. That page's address is now `#/admin/chatlog`; the old one still works.

### Web chat: players can link their own Minecraft account, when a server's admins let them

#### Website

- **Players can link their own Minecraft account to chat from the website**, if you let them: **Admin → Chat and deaths → Web chat**, off until you switch it on (it starts on
  for servers where someone has linked already). The Chat log then has a button that shows them how, and **Your account** lists the servers you can link on. You choose who it's
  for: players who have been on your server, only some LuckPerms groups, or anyone who linked on another server that uses mcstats.

### Home page: the Activity example has players' group colors and Heads; Check any server finds a picture for every server

#### Website

- **Home page**: the Activity example looks as the page does now: players' names in the color of their team or LuckPerms group (in the chart's hover box and the
  chat log's row of players too), and **Heads** to show just their faces.
- **Check any server** shows a picture for every server: the server's own; its Java side's for a Bedrock server; the last one it had if it's offline; the one on its mcstats page;
  or the game's own picture for a server without one, in place of the "?". Big servers like Hypixel are no longer called offline by mistake: a second service is asked before
  saying so. A server that's on mcstats has **View their page** beside its record.

### Calendar: days with nothing recorded say so; player pages put imported playtime on its own line

#### Website

- **Calendar**: a day with nothing recorded says so, hatched as on the Daily activity chart, instead of "Nobody played". The other per-day charts say it too.
- **Player pages**: where their playtime was imported from, and their nicknames, are on a line of their own. A stray "null" beside some players' group is gone.
- **Home page**: the red recording light beside "Live data" blinks a little faster.

### Leaderboard: All time no longer freezes on big servers, and a slow range shows a loading bar

#### Website

- **The leaderboard no longer freezes on big servers.** Switching to **All** with thousands of players used to lock the page up for several seconds. Now it draws the top of
  the list straight away and the rest as you scroll. If a range takes a moment to load, a bar shows how much of it has really loaded, and picking another range meanwhile
  always ends on the one you picked last. **Hide AFK** and the IGN / Name switch now change the list at once.

### Partner servers on the home page get longer rewinds; admin pages always show who's online

#### Website

- **Partner servers' rewinds**: the servers under **Our partners** on the home page now get them by themselves: up to 2 minutes long, kept for 30 days and 500 at a time, and
  players recorded for up to 15 minutes.
- **Admin pages**: the count of who's online beside the server's name no longer stays at Loading… when you open an admin page directly.

### Mod 2.28.0: rewinds show a player's LuckPerms groups and what those groups can do

#### Website

- **LuckPerms groups on Moderation.** Every rewind in the list has the player's group beside their name, in the group's color, and you can search by group. In a rewind it's
  beside their name, over everyone's head and in the list of players. Works with the mod you have; rewinds from before today show the group the player is in now.
- **What their group can do**: a rewind lists the permissions of the player's groups, with a search, and says which are denied or only count in one place (needs mod 2.28.0).

#### Mod 2.28.0

- Sends what each LuckPerms group may do, and every group a flagged player is in, for rewinds. [Details](mod/CHANGELOG.md#2280-2026-12-24)

### Liveview and rewinds: players with an elytra have wings

#### Website

- **Elytra wings** are drawn on players in Liveview and rewinds: folded on their back, spread when they glide and tucked in when they dive, in their
  cape's colors if they have one. No mod update needed. On Minecraft 1.21.1 and older they only show while the player is flying.

## 2026-12-23 · automagicle · 6x commits

### Chat log: closing "Need something custom?" is remembered by your mcstats account, on all your devices

#### Website

- **Liveview for your visitors.** Tick **Liveview for visitors** on **Admin → Liveview**, make a location public, and everyone who can open your server's page gets a Liveview tab.
  They see only the public locations, as far around them as you allow, and you choose whether they can follow players, open inventories and chests or see coordinates. Eight can
  watch the real server at once; the rest see a copy of the world in line. It's off until you switch it on (needs mod 2.23.0).
- **Visitors' Liveview loads much faster, with less work for your server.** What one visitor looks at is kept by mcstats.live, so the next one gets it from there and your
  server only sends what changed since. **Copy now** on Admin → Liveview copies the area around your locations ahead of time, or have it happen by itself
  while the server isn't busy (needs mod 2.25.0).
- **Liveview remembers the world you've seen**, in your browser, so coming back to a place shows it at once. With mod 2.27.0 your server only sends what changed; with an older one it's sent again over it.
- **Players and mobs move smoothly** in Liveview, instead of speeding up and slowing down, and flying around no longer stutters while the world loads in. Best with mod 2.27.0.
- **Following a player from behind** is no longer dizzying: the camera turns after them gently, and barely tilts when they look up or down.
- **Players flying with an elytra** (and swimming) face the right way in Liveview and rewinds, instead of lying on their back.
- **Rewinds** play smoothly, including the ones you already have.
- **Chat log**: closing **Need something custom?** is now remembered by your mcstats account instead of the browser, so it's closed on all
  your devices and stays there for the server's other admins. Its close button is smaller.

### Mod 2.27.0: smooth Liveview, terrain sent once, and Liveview for visitors on any server

#### Mod 2.27.0

Liveview is smoother: player movement is sent every tick and ahead of the terrain, and terrain the dashboard already has isn't sent again.
[Details](mod/CHANGELOG.md#2270-2026-12-23)

### Chat log: "Need something custom?" fits, is only for admins and can be closed; who's online starts as its count on phones

#### Website

- **Chat log**: **Need something custom?** under the log is no longer cut off, and only the server's owner and admins see it there. It has a close
  button: it comes back the next day, and a week later each time you close it after that.
- **Chat log on phones**: who's online starts as just its count, which you tap to see everyone. The page remembers if you leave it open.

### Admin → Liveview: drag locations into order, shorter rows, and permissions that change the moment you click

#### Website

- **Admin → Liveview**: drag the locations into order (or use the arrow keys on the handle), with **Default** on the one the home page's visitors start
  at. Each takes one line, and is removed with its ×, which asks first.
- **Admin → Liveview's permissions** change the moment you click. Clicking a second one while the first was being saved used to do nothing.
- **Admin**: Performance is above Import data and Export data, which are now last.

### Liveview on the home page is solid again; locations in Liveview, and an Admin page for them and for what visitors can do

#### Website

- **The home page's Liveview has solid blocks again.** Most faces were see-through or had the wrong texture, because its copy
  of the world was made with an older set of textures. Each location is now copied again by itself, while the server isn't busy; until that's done it can only be seen live,
  and if the server gets busy meanwhile you keep the ground you were looking at.
- **Liveview has a Locations button** (or L), to jump to places you've saved. **Save this spot** adds where you are.
- **Admin → Liveview** is a new page for those locations. For the server on mcstats.live's home page it also sets what visitors
  can do: which locations they get, how far they can go, and whether they can watch live, follow players, open inventories and chests or see
  coordinates. It warns before anything that could help a raider.
- **The home page's Liveview** says what it is in fewer words, so more of the world fits on the screen.

### Liveview: change the keys, type coordinates, render distance and scroll settings, colored commands; Performance shows what's happening now

#### Website

- **Performance** on the admin page shows what the server is doing right now, updated every 15 seconds, with the average for the period
  under each number, and says at the top right whether it's live. Chunks loaded has a number of its own, and big numbers beside the charts are no longer cut off.
- **Liveview: change the keys.** Click a key in the Keys menu and press the one you want. They're saved to your mcstats account
  (or in your browser if you aren't signed in to one), and Reset puts them all back.
- **Liveview settings** has render distance, up to what your server sends, and how much scrolling changes the fly speed. Scrolling changes it less than before.
- **Liveview: go to coordinates** by clicking the ones in the corner and typing.
- **Commands in Liveview** are typed in a fixed-width font, with numbers, players and coordinates in color as in the game.
- **Liveview's buttons** close what they opened when clicked again, and opening one closes the others. The hint about flying no longer shows through the chat box.
- **Rewinds** open on networks again; there they stopped with an error.

## 2026-12-22 · ShyGuyGameDev

### Fix the dashboard failing to load (playedMode), and give Total played the same periods as Players seen

#### Website

- **Players seen** and **Total played** on a server's main page each have a menu for their period: the whole season
  (as before), or the last 30 days, 7 days or 24 hours. Each visitor's picks are remembered in their browser.

## 2026-12-22 · automagicle · 2x commits

### Mod 2.26.7: rewinds are easier on the server, with no freeze when someone is flagged or when mcstats updates itself

#### Mod 2.26.7

- Rewinds are easier on the server: no freeze when someone is flagged, less work in crowds, half the memory, and it holds back while the server
  is slow. Updating the mod no longer waits for a rewind to be sent. [Details](mod/CHANGELOG.md#2267-2026-12-22)

### Site analytics: a GitHub side with who committed and when, and the list of jars folds away

#### Website

- **Site analytics** (for the site's operators) has a **GitHub** side, switched to above the time range: who committed, and
  commits over time by person. Agents like Claude aren't counted. The list of downloads by jar is folded away
  until it's opened, and scrolls.

## 2026-12-22 · HFang1012 · 7x commits

### Mod 2.26.6: pufferfish puff up only when they're scared, and salmon have their three sizes, in Liveview and rewinds

#### Mod 2.26.6

- Pufferfish puff up only when they're scared, and salmon have their three sizes, in Liveview and rewinds.
  [Details](mod/CHANGELOG.md#2266-2026-12-22)

### Mod 2.26.5: tropical fish have their own shapes, patterns and colors in Liveview and rewinds

#### Mod 2.26.5

- Tropical fish have their own shapes, patterns and colors in Liveview and rewinds, instead of being plain white.
  [Details](mod/CHANGELOG.md#2265-2026-12-22)

### Discord bot: its status says "checking out stats"

#### Discord bot

- The bot shows as **online**, with a status under its name: “checking out stats”.

### Mod 2.26.4: polar bears, boats, minecarts and other mobs that were still boxes in Liveview on 26.x have their real shapes, sizes and babies' colors

#### Website

- **Liveview and rewinds** draw slimes, magma cubes, phantoms and withers at their real size, minecarts with what's in them
  (Minecraft 1.21.4 and newer), boats on the ground or the water instead of above it, and end crystals turning.

#### Mod 2.26.4

- The last mobs, boats and minecarts that were boxes in Liveview and rewinds have their real shapes, on 26.x too, and babies have their own
  colors there. Donkeys carry chests only when they have them. [Details](mod/CHANGELOG.md#2264-2026-12-22)

### Mod 2.26.3: armor and each animal's own look show in Liveview and rewinds on Minecraft 1.20.1 to 1.21.11

#### Mod 2.26.3

- Armor on players and mobs, and each animal's own look, now show in Liveview and rewinds on Minecraft 1.20.1 to 1.21.11, as they
  already did on 26.1 and newer. [Details](mod/CHANGELOG.md#2263-2026-12-22)

### Mod 2.26.2: mobs have their real shapes in Liveview and rewinds on Minecraft 1.20.1 to 1.21.11, where they were boxes

#### Mod 2.26.2

- Mobs have their real shapes in Liveview and rewinds on Minecraft 1.20.1 to 1.21.11, where they were boxes.
  [Details](mod/CHANGELOG.md#2262-2026-12-22)

### Every page and Admin section ends with how to reach us for something custom, worded for that page

#### Website

- **Every page and Admin section** ends with how to reach us if you'd like something made for your server there, from a page for your own
  plugin to your own anticheat connected to Moderation.

## 2026-12-21 · HFang1012 · 2x commits

### Mod 2.26.1: Grim's alerts make rewinds, which 2.26.0 missed on servers without ViaVersion

#### Mod 2.26.1

- Rewinds are made from Grim's alerts, which 2.26.0 missed on most servers. [Details](mod/CHANGELOG.md#2261-2026-12-22)

### Moderation: players flagged for cheating are saved as 3D rewinds to review, with mods and admins set by Minecraft name

#### Website

- **Moderation** on the admin page: when a player is flagged for cheating, the moment is saved as a **rewind**, a 3D recording with the
  world, players, mobs, inventories and chests around them. Watch it from their eyes or from anywhere, at any speed or tick by
  tick, with their turning, clicks, reach, speed and time in the air drawn underneath. Search and sort them, say whether
  it was cheating, and leave notes for the other mods. Rewinds are 10 seconds long and kept for 7 days; partner servers can
  save up to 2 minutes for 30 days, and record a player for up to 15 minutes. Coordinates are hidden unless an admin shows them (needs mod 2.26.0).
- **Roles** has a **Mod** role, which gets Moderation and nothing else of the admin page, and **staff by Minecraft name**:
  mods and admins who can flag and record players in game, and review rewinds once their account is connected.

#### Mod 2.26.0

- Records rewinds when a player is flagged: by one of over 20 anticheats, by Minecraft's own checks, or by a player with
  `/mcstats flag`. [Details](mod/CHANGELOG.md#2260-2026-12-22)

## 2026-12-22 · automagicle · 2x commits

### Mod 2.25.1: players hear about the server's mcstats page 5 seconds after joining, not a minute

#### Mod 2.25.1

- Players are told about the server's mcstats page 5 seconds after they join, instead of a minute.
  [Details](mod/CHANGELOG.md#2251-2026-12-22)

### Mod 2.25.0: no more lag spikes on busy servers, and Liveview sends only what's being watched

#### Website

- **The home page's Liveview** loads its world from Cloudflare instead of from the Minecraft server. The server sends what
  has changed since, and then each change once, however many people are watching. Players, animals and everything they do still come straight
  from the server (needs mod 2.25.0).
- **Liveview** stops asking the server for the world while you're on the player list, the log or the console, or in another
  tab (needs mod 2.25.0).

#### Mod 2.25.0

- Fixes lag spikes that came back every few seconds on servers with many players, and Liveview now reads and sends only what's near a
  watcher's camera instead of everything around every player. [Details](mod/CHANGELOG.md#2250-2026-12-22)

## 2026-12-21 · ShyGuyGameDev · 2x commits

### Home page: the top bar always shows the whole mcstats name, leaving out View a linked server where there isn't room

#### Website

- **The home page**'s top bar always shows the whole "mcstats" name. It was cut to "mcsta…" on some window widths, and
  on every computer screen in some languages. Where there isn't room for everything, the bar leaves out "View a linked server", which is
  also just below it.

### Mod 2.24.0: small internal changes

#### Mod 2.24.0

Small internal changes. [Details](mod/CHANGELOG.md#2240-2026-12-21)

## 2026-12-21 · automagicle · 2x commits

### Home page: PLEX SMP's stats load every time, and sooner

#### Website

- **The home page** shows PLEX SMP's stats every time. Some visits got "The example server's stats can't be reached right
  now" instead, and a refresh didn't always help, because the site sometimes failed while it was reading that server's
  stats. It no longer does, and the page loads its stats faster too.

### Home page: "Live data from PLEX SMP" beside a red recording light, once over the small panels; partner names link to their pages, with their own descriptions and softer edges; a taller premium padlock

#### Website

- **The home page** says "Live data from PLEX SMP" beside a blinking red recording light wherever it shows that server's
  own stats, once over the three small panels instead of in each. The partner banners' names link to the servers' pages,
  each banner's words are the server's own description, and their white edges are a little softer.
- **The premium padlock** (beside a server's status, and on the partner banners) has a shorter shackle and a taller body.

## 2026-12-21 · ShyGuyGameDev · 5x commits

### Home page: every part that shows PLEX SMP's own stats says "Real data from PLEX SMP!"

#### Website

- Each part of the home page that shows PLEX SMP's own stats says so: "Real data from PLEX SMP!"

### Home page: the first example loses its Activity, Combat and Chat log buttons, since it only shows Activity

#### Website

- The home page's first example no longer has Activity, Combat and Chat log buttons at its top: it only shows Activity.

### Combat's charts go all the way back when All is picked, by the week past 400 days, with dates and numbers that fit

#### Website

- **Combat**'s two charts go all the way back when **All** is picked: they stopped at the last 400 days. Past 400 days each bar
  or point is a week instead of a day. The dates under them no longer run into each other, here or on the Activity page's daily chart, and
  big numbers beside them aren't cut off.
- A finished season longer than 400 days shows its real **Season length**.

### Combat counts every death on servers with more than 50,000; the home page in Arabic fits a phone's screen

#### Website

- **Combat** counts every death on servers with more than 50,000 of them. It used to stop at the oldest 50,000, so newer
  kills and deaths were missing from the Combat page, players' combat cards and the Discord bot's figures.
- **The home page in Arabic** is no longer wider than a phone's screen.

### Mod 2.23.0 and the home page: PLEX SMP's own stats, chat and live world instead of a made-up server; looking into a loot chest no longer picks its loot

#### Website

- **The home page shows a real server**, PLEX SMP, instead of a made-up one: who's online, the players chart, a player's
  page, the chat log, busiest times, the week's top fights and the death log. Anyone can read the chat; PLEX SMP's own players can
  talk in it once they're signed in with their Minecraft account linked.
- **The home page's Liveview is PLEX SMP's own world** (needs mod 2.23.0, on that server): eight visitors at a time watch it
  live, and the rest see a copy and move up as places open. Pick from eight locations and look around up to 1,000 blocks from each.
  Visitors can only look: commands, controls, teleporting to players and coordinates are left out. Until the server
  runs that version, the made-up world stays there.
- **Liveview**: a loot chest nobody has opened says "Not opened yet", and looking no longer makes the game pick its loot (needs
  mod 2.23.0).

#### Mod 2.23.0

Looking into a loot chest from Liveview no longer makes the game pick what's in it, as if a player had opened it. Adds a public demo mode, used only for Plex SMP on the mcstats.live home page.
[Details](mod/CHANGELOG.md#2230-2026-12-21)

## 2026-12-20 · ShyGuyGameDev · 2x commits

### Mod 2.22.0: Liveview goes by the ticks on Admin → Roles, with no viewer or control key

#### Website

- **Liveview** no longer asks for a key (needs mod 2.22.0): everyone with the Liveview tick on **Admin → Roles** can watch,
  and everyone with Liveview controls can use the controls. Owners and admins have both unless they're unticked, so check
  who has Liveview controls: it runs commands as the server console. Taking a tick away ends an open view, or its
  controls, within about 15 seconds.

#### Mod 2.22.0

- Liveview goes by the ticks on Admin → Roles alone, with no viewer or control key. `liveview=false` and
  `liveview_control=false` still turn it off on the server. [Details](mod/CHANGELOG.md#2220-2026-12-21)

### Home page: PLEX SMP joins Our partners, under WysternCraft

#### Website

- The home page's Our partners section has a second banner, for PLEX SMP: a premium, cross-play (Java and Bedrock)
  survival server. Click an address to copy it, or open its stats page.

## 2026-12-21 · automagicle · 2x commits

### Mod 2.21.0: AFK detection written into config files that lack it; Performance zooms with 1h and 6h ranges, a config file builder, Combat starts on 7 days

#### Website

- **Admin → Performance** has 1h and 6h ranges besides 24h, 7d and 30d, and its charts zoom and scroll like the Activity
  page's: pinch (or Ctrl+scroll) to zoom, scroll sideways to move, without the browser going Back or Forward.
- **Admin → Server → Config file builder**: pick the mod's settings and get `mcstats-chat.properties` to copy or
  download. It only writes the file: nothing changes on the server or the site until you put the file in place.
- **Admin → Server → AFK time** says what it does in fewer words.
- **Combat** starts on the last 7 days instead of all time.

#### Mod 2.21.0

- A config file without the AFK lines gets them (`afk_detection=true`), so AFK detection, on by default, is there to
  see and change. It doesn't override AFK time turned off on the website (Admin → Server) or `afk_detection=false`
  already in the file. The mod is now all rights reserved. [Details](mod/CHANGELOG.md#2210-2026-12-21)

### Heads in team colour, Busiest times' team switch set in Layout & UI, groups called groups, and the chat log's online list when data is old

#### Website

- **Online now** in Heads: a player on a team or group has their head's shadow in its colour.
- **Busiest times** has a choice in **Admin → Layout & UI**: a button for each team (as before), only All and Mix, All
  and Mix with the teams in one menu, or no switch at all (everyone together).
- Teams are called **groups** when they come from LuckPerms groups: "By group", the Combat page's Groups scoreboard and
  so on. **Admin → Teams → Call them** picks teams or groups whatever they come from.
- The chat log's online list keeps showing who was on last when nothing new has come in for a while, saying "No live
  data since …" instead of a bare "No recent data", as the Activity page does. The Online now tile says the same.

## 2026-12-20 · ShyGuyGameDev · 3x commits

### Import data: big Plan files import, up to 10 million rows, instead of stopping with a 500

#### Website

- **Admin → Import data** handles big Plan files. A file with a million or more rows stopped with "The server answered
  500": working out the preview took longer than a request may run. It now takes seconds, and the import itself a few
  minutes at most, for files of up to 10 million rows. Rows upload faster too, and if something does go wrong the
  page says so in words and nothing is changed.

### Mod 2.20.0: turn off the message every 15 minutes; the one after joining comes a minute in

#### Mod 2.20.0

- `notice_every_15_minutes=false` in the mod's config file stops the "tracked by mcstats.live" message everyone on
  hears every 15 minutes. Each player is still told once, now a minute after joining instead of two seconds.
  [Details](mod/CHANGELOG.md#2200-2026-12-20)

### Liveview: someone the server let in by email can watch even if no viewer key was ever made

#### Website

- Liveview opens for someone the Minecraft server let in by email (`/liveview access viewer <email>`), even if no
  viewer key was ever made. Before, they were stopped at "No viewer key yet".

## 2026-12-20 · automagicle · 5x commits

### Admin → Analytics: a Server / Page switch, a new Server view of players over time, and no more Visitors list

#### Website

- **Admin → Analytics** has a **Server / Page** switch at its top right. **Server** is new: how the Minecraft server's
  players are doing over 7, 30 or 90 days or a year: players, new players, a typical day and time played (each with
  how it moved from the range before), players each day (new and returning), daily, weekly and monthly active players,
  the most on at once, how many new players come back (another day, a week on, a month on), session lengths, a
  retention table of each week's (or month's) new players, the busiest hours and join addresses. **Page** is the
  website visits it showed before, without the Visitors list: it named each visitor's account, and the page no longer
  sends who visited at all, only how many.

### Admin-only Activity sections, Combat's Over time as one two-scale chart, and install-the-mod messages

#### Website

- **Admin only** sections: on Admin → Layout & UI, New and returning players, Retention and Regulars who stopped each
  have an Admin only box, ticked to start with. While it's ticked, only the server's admins see the section (its title
  turns gold in the layout, and on the Activity page it says "Only admins see this"); everyone else doesn't get its
  figures at all. Untick it to show the section to everyone. Join addresses are always admin only, and now say so.
- Combat's **Over time** is one chart instead of three: player kills and mob kills on the left scale, deaths on the
  right. Click a key to switch its line off or on. Mob kills stays unticked, and says why when pointed at, until the
  server's mod counts them (mod 2.19.0).
- A server that has never had the mcstats.live mod sees one clear message on Combat, saying the mod records kills
  and deaths, with a link to get it, instead of empty charts. The Chat log's "No chat yet" says the same, in
  easier-to-read text.

### Site analytics: a visit to a server's dashboard is counted; docs say a push deploys

#### Website

- Site analytics: a visit to a server's dashboard is counted. The page was asking the server for it instead of the
  site, and was refused, so "opened a dashboard" ran low.

### This week vs last week: a Day / Week picker and edge-to-edge cells; say plainly when the mcstats.live mod isn't connected

#### Website

- This week vs last week: a Day / Week picker, to compare the last 24 hours with the 24 before. The numbers run to the
  card's edges, lined up with its title, and each one's change sits above what it was, always on two lines.
- The warning about uncounted players now says plainly that the mcstats.live mod isn't connected, and shows whenever
  the server is up without it, with a link to install it.

### Terms: the mod is all rights reserved, no longer MIT-licensed

#### Website

- The Terms of Service now say the mod is all rights reserved instead of MIT-licensed: you may download it from
  mcstats.live and run it on your own servers, but not copy, change or redistribute it. Copies of versions released
  before today keep the MIT License.

## 2026-12-19 · ShyGuyGameDev · 2x commits

### Linking a server: an optional Import step, to bring in Plan's history before Network

#### Website

- Linking a new server has an optional **Import** step before Network: if your server ran Plan, bring its history in
  right there, the same way as on Admin → Import data. One click skips it.

### Admin → Import data and Export data: bring in Plan's history, download everything

#### Website

- **Admin → Import data**: bring in the history Plan (Player Analytics) recorded before mcstats came, from a copy of
  its database. The file is read in your browser; you see what would be added before anything is, and wherever
  mcstats was already keeping track, its own records win, to the minute. Plan's players, playtime, PvP kills, deaths
  and who was online then show across the dashboard, marked "from Plan", with "Unknown" where Plan didn't record a
  detail. "Remove imported Plan data" takes it all out again.
- **Admin → Export data**: download everything mcstats holds for your server (players, playtime, sessions, deaths and
  kills, the chat log, advancements, gear, teams and who was online), imported history included, as CSV, Excel or
  JSON, for all time, a season or dates you pick. Keys, passwords and email addresses are never in it.
- Charts hatch the time when nothing was recorded (mcstats was cut off, or a gap in imported history) as "Nothing
  recorded" instead of drawing an empty server. Time after the mod said the server stopped is still drawn as
  offline.

## 2026-12-19 · HFang1012

### Admin → Server: hide players with little playtime from the leaderboard, player search and players seen

#### Website

- Admin → Server can hide players with little playtime: switched on, anyone who has played less than 5 minutes (or
  however many you pick) is left out of the leaderboard, the player search and the count of players seen. They're
  only hidden: their time still counts in the charts, they show while they're online, and switching it off brings
  them back.

## 2026-12-19 · ShyGuyGameDev

### Mod 2.19.0: blocks mined and placed, server performance, join addresses and kill weapons

#### Website

- The Activity page has six new sections: **This week vs last week** (players, newcomers, sessions, time played,
  kills, deaths and mob kills, each with how it moved), **New and returning players** each day with how many
  newcomers came back, a **Calendar** of the past year, **Retention** (how long each month's newcomers kept playing),
  **Regulars who stopped**, and, for admins, **Join addresses** (needs mod 2.19.0).
- Each player's page has two more tiles: **Blocks mined** and **Blocks placed**, today or in all (needs mod 2.19.0).
- The Combat page charts player kills, mob kills and deaths **over time**, each as its own line (mob kills need mod
  2.19.0), and lists the **top PvP weapons**, with the kills made with each (needs mod 2.19.0 for the item; older
  kills are listed by their weapon's name).
- **Admin → Performance**: ticks per second, milliseconds per tick, memory, entities and chunks over the last day,
  week or month, and a list of lag spikes with what was going on at the time (needs mod 2.19.0).
- A bar chart's last label ("Today") no longer runs off the right edge.

#### Mod 2.19.0

Sends players' blocks mined and placed and mobs killed, how the server is running (TPS, MSPT, memory, entities,
chunks), the address each player joined with, and the item each PvP kill was made with.
[Details](mod/CHANGELOG.md#2190-2026-12-19)

## 2026-12-18 · automagicle

### Chat log graph: pinch to zoom and scroll sideways; sideways chart scrolls no longer go Back in Chrome

#### Website

- The Chat log's graph zooms and scrolls like Players online: pinch (or Ctrl+scroll) to zoom in or out, from half an
  hour to seven days, and scroll sideways to move along. Zoomed in, it keeps that zoom as you read back through the chat.
- Scrolling a chart sideways on a Mac in Chrome no longer goes Back or Forward a page now and then; and a sideways
  scroll that wobbles no longer nudges the page up and down.

## 2026-12-18 · HFang1012 · 4x commits

### Chat log: InteractiveChat's @mentions show as typed too

#### Website

- On servers with InteractiveChat, a chat line where someone showed their item ([i], [inv]) or mentioned
  someone (@Name) no longer appears as <chat=…:[i]:> in the Chat log; it says what they typed. Lines already
  logged are fixed too.

### Cracked or premium tag: the padlock alone, its meaning still on hover

#### Website

- The cracked or premium tag beside a server's name is now just its padlock; pointing at it (or tapping it) still
  says what it means.

### Liveview demo: inside rock, see into the caves as a spectator does, not their outlines

#### Website

- The front page's Liveview demo flies through walls as a spectator does in the game: inside rock you now see
  into the caves around you, not the outlines of every cave seen from behind.

### Server lookup in mcstats' own look: the server's header, tiles, who's on with their faces, and what its mcstats page has recorded

#### Website

- **Check any server** from the front page: type a Java or Bedrock server's address to see whether it's up, in
  mcstats' own look: the server's header with its icon and colored message of the day, tiles for players, version and
  edition, who's on with their faces, the details, mods and plugins. If the server has a public page on mcstats, it
  links to it and shows what it has recorded: players seen, hours played, the most at once, cracked or premium, and
  last week's most played. A lookup's address (`mcstats.live/?server=play.example.net`) can be shared.

## 2026-12-18 · ShyGuyGameDev

### Search engines: keyword titles and descriptions for the front page, mod download and setup, and for servers listed in search

#### Website

- Search engines: clearer titles and descriptions for the front page, the mod download and setting up a server,
  so they show up for searches like "Minecraft server stats" and "Paper stats plugin". A public server that lets
  search engines in is titled "<name>: Minecraft Server Stats, Players & Playtime" on its Activity page.

## 2026-12-17 · ShyGuyGameDev · 4x commits

### Liveview shows players' own skins; the test network gets made-up worlds to watch

#### Website

- Liveview shows players in their own skins and capes. They weren't found before, so everyone wore the default skin.

### Joining: name and password on one page; no password opens the public server of that name, and public names are unique

#### Website

- **Joining a server is one form: its name and, if it's private, its password.** A name with no password opens the
  public server of that name (or a private one you're a member of); with a password, the private server it belongs
  to. Addresses still work, and the form never shows a server's address. No two public servers can have the same
  name any more; private ones can.

### Setting up a server: a Network step, explained simply, with one button to skip it

#### Website

- **Setting up a server has a Network step.** Right after connecting the mod, owners with more than one Minecraft
  server can put them all on the page: it explains how in three lines, then makes each server its own file to paste,
  with its name already in it. Anyone with one server skips it with one button.

### Mod 2.18.0 and the site: networks, several Minecraft servers on one page

#### Website

- **Networks: several Minecraft servers on one page** (needs mod 2.18.0). A network behind Velocity or BungeeCord can
  put its lobby, survival, creative and any other servers on one mcstats page: playtime, chat, deaths and who's
  online are counted across all of them, and moving between them doesn't end a session. Lobby time counts as playtime.
  - A menu at the top of the page shows all the servers or one of them: the charts, the leaderboard, the chat log and
    the deaths then show only that server.
  - The chat log, the death log and who's online say which server each thing happened on, and a player leaving one
    server and joining another is one "went from Lobby to Survival" line.
  - Each player's page shows their time on each server.
  - Messages sent from the website go to every server; `/to <server> <message>` sends to one.
  - Liveview shows one server's world at a time, with a menu to switch.
- **Admin → Network**: see every server of the network, whether it's up and how many are on, and give each a name and
  colour on the page, hide it or forget it. Owners can give a server a key of its own, which says which server it is,
  and turn the shared key off once every server has one. It warns when two servers are sending under the same name.
- Seasons can apply to every server (the usual) or to one only: Admin → Server → Seasons, "Applies to".
- On Discord, chat and events from a network say which server they came from.

#### Mod 2.18.0

- Networks: a `backend=` line in the config names which server of the network this is, and messages from the
  website are logged once across the network. [Details](mod/CHANGELOG.md#2180-2026-12-17)

## 2026-12-16 · automagicle · 3x commits

### Linking a server, last step: a searchable time zone, no repeated name or visibility, even buttons

#### Website

- Linking a server, the last step: the time zone is a dropdown you can search by city or region, instead of a box to
  type its name in. The name and who can see the stats, already chosen when naming the server, aren't asked again
  (both are still on the Admin page), and "Open my server" is the same size as the Copy button beside it.

### Linking a server: the first step's words name the mcstats.live account and the server page's owner

#### Website

- Linking a server: the first step says plainly that it's your mcstats.live account, and that you'll own the
  server's page.

### Linking a server is quicker: two install steps, the key made for you, and the last step's extras folded away

#### Website

- Linking a server is quicker. Installing the mod is two steps once you've picked the server's software (download
  it, put it in the folder and restart) instead of a checklist to tick, with what the mod doesn't need left out.
  Connecting it makes the key for you and leads with the whole file to paste; the key alone is folded under it. The
  last step ends at "Open my server", with inviting admins and the web chat and Liveview notes folded away.

## 2026-12-15 · HFang1012 · 3x commits

### Footer trees: the leaf shading fades smoothly and is lighter, a little darker under leaves above

#### Website

- The trees in the front page's footer are softly shaded inside: leaves deeper in a canopy, and under others, are darker than those on its
  edge, so oaks, birches and spruces read as round rather than flat.

### Cracked/premium tag: a narrower padlock that lights up on hover, with an ordinary pointer

#### Website

- The cracked/premium tag's padlock is narrower, lights up when you point at it, and no longer turns the pointer into
  a question mark.

### Server pages say whether the server is cracked or premium, and the WysternCraft banner wears its Cracked tag

#### Website

- A server's pages say whether it's **cracked** (anyone can join, paid Minecraft account or not) or **premium** (only
  paid Java accounts), as a tag with a padlock beside its status at the top. Hover, focus or tap it for what that
  means. It's told from the accounts players joined with, so it works with any mod version and behind a proxy.
- The WysternCraft banner on the front page wears its Cracked tag.

## 2026-12-14 · automagicle · 4x commits

### Mod 2.17.1: the Fabric jar is called mcstats-fabric, so every jar names its server software

#### Mod 2.17.1

- The Fabric mod's jar is renamed `mcstats-fabric-…` (it was `mcstats-chat-…`), so every edition's jar names its
  server software. Updating by hand, delete the old `mcstats-chat-…` jar. [Details](mod/CHANGELOG.md#2171-2026-12-14)

### Mod page: download first, four steps, a warning for older versions, and a fold-out for which server software

#### Website

- The mod page is shorter: the download comes first and each edition has four steps; picking a version that isn't
  the newest says so in red under the button; "Not sure what server software?" opens to tell the editions apart.

### Mod 2.17.0: AFK detection, so the site tells AFK time apart from time played and shows who's AFK now

#### Website

- AFK time (needs mod 2.17.0): the site now tells the time players were really playing from the time they were away
  from their keyboard, and shows who's AFK right now. Online now says "AFK" on an AFK player's chip in place of
  "since …", with the name (or, as heads, the head) greyed. The leaderboard, the
  find-a-player box, player cards and player pages say "AFK" in amber where they said "online".
- Leaderboard: a **Hide AFK** box, ticked at first, ranks everyone by the time they were actually playing (the column
  reads "Played (active)"). Unticked, each bar has a paler end for the AFK part of the time, and hovering either part
  says how long it was.
- Players online: a small **Hide AFK** box beside the chart's key counts only the players who weren't AFK ("Active
  players", "Average active", "Peak active"). Either way, hovering the chart lists the players who were AFK at that
  moment after the others, under their own "AFK" line and greyed.
- Daily activity, and the Activity chart on a player's page: each bar's paler top is the AFK part, and its hover says
  how much was active and how much AFK. A player's page also shows AFK stretches on the Online strip, their total as
  active and AFK time, and how much of each recent session was AFK.
- Combat: a death that happened while the player was AFK has an "AFK" tag in the death log.
- Admins: Admin → Server → **AFK time** turns all of it off for the server (nothing is recorded as AFK while it's off,
  and what was recorded comes back when it's turned on again), and Admin → Layout & UI has an **AFK time** box on Right
  now, Players online, Daily activity and Leaderboard to leave it out of one section. Right now also has **AFK count**,
  off at first: on, the Online now tile says how many of the players on are AFK.

#### Mod 2.17.0

- AFK detection: the mod reports who's away from their keyboard (no mouse, key, hotbar, inventory, chat or command
  input for 5 minutes; being carried by water or a minecart, a held key and an auto-clicker don't count as being
  there). `afk_detection=false` in the mod's config turns it off and `afk_after_minutes` changes the 5.
  [Details](mod/CHANGELOG.md#2170-2026-12-14)

### Linking a server takes five steps: the key page shows the first upload arriving, and the last step is sharing plus optional settings

#### Website

- Linking a server is five steps instead of seven. Connecting the mod now shows, on the same page as the key, when
  the server's first upload arrives (usually within a minute, with nobody needing to join or chat), and the last step
  says how players get in, with the optional settings below it.

## 2026-12-13 · ShyGuyGameDev

### Mod 2.16.0: server owners can turn off chat recording (record_chat=false)

#### Mod 2.16.0

- Server owners can turn off chat recording: `record_chat=false` in the mod's config keeps players' chat, `/say` and
  `/me` off mcstats.live (the chat log and Liveview), and turns web chat off with it.
  [Details](mod/CHANGELOG.md#2160-2026-12-13)

## 2026-12-11 · automagicle

### Footer: the language menu lines up with the time zone, and your own zone reads without "Mine:" once picked

#### Website

- The footer's language menu lines up with the time zone beside it, and the time zone menu shows just your zone's name ("Los Angeles (PST)") once you've picked yours; the list still says which one is "Mine".

## 2026-12-11 · ShyGuyGameDev · 3x commits

### The admin pages in every language: Server, Layout, Players, Teams, Roles, Discord and the rest

#### Website

- The admin pages are in every language too: Server, Layout & UI, Players, Teams, Roles, Discord, Mod and commands
  and the rest, for owners and admins who pick a language (or whose server is set to one). Searching the admin pages
  finds settings by their translated names. Liveview stays in English.

### Dropdown lists no longer close when you scroll to their end

#### Website

- Scrolling to the end of a dropdown's list (the language menu, the gear menu, player search, Your servers) no longer scrolls the page behind it and closes the list.

### Pick your own language: a menu at the bottom of every server's pages and at the top of mcstats.live, which is now in 17 languages too

#### Website

- Pick your own language: a language menu at the bottom of every server's pages, beside the time zone, and at the
  top right of mcstats.live. Your pick follows you to every server and wins over the server's own language; picking
  the server's default goes back to it. Admin → Server → Language is now what visitors see until they pick.
- mcstats.live itself is in all 16 other languages too, from the same menu, dates and numbers included. The Liveview
  example stays in English, as Liveview does on a server's pages.

## 2026-12-10 · automagicle · 2x commits

### Admin search box fits the menu; the mod update banner closes with an ×

#### Website

- The mod update banner closes with an × on its right, in place of “Not now”.

### Admin: search every setting by name, with ⌘F / Ctrl+F, and jump straight to it

#### Website

- Admin: a search box at the top of the menu finds any setting by name (⌘F / Ctrl+F), with where it is, like
  Layout & UI › Look, and takes you straight to it.

## 2026-12-10 · ShyGuyGameDev · 3x commits

### Mod updates itself only when the server opts in: Admin → Mod and commands → Updates

**Breaking:** the mod no longer updates itself unless the server opts in. To keep it updating itself, an owner or
admin switches on **Let the mod update itself** under Admin → Mod and commands → Updates. Until then the dashboard
and the mod in game say what to download, as before mod 2.14.0.

#### Website

- Updating the mod by itself is now opt-in, per server, under Admin → Mod and commands → Updates (owners and admins).
  Off, the mod is told a new version is out but isn't handed the jar, and the dashboard and `/mcstats status` show
  the download steps; switched on, a connected mod starts on the newest version straight away (needs mod 2.14.0).
  `auto_update=false` in the mod's config still refuses it on the server's side.

### A server's pages in 16 more languages, or each visitor's own: Admin → Server → Language

#### Website

- A server's pages can be shown in another language: Admin → Server → Language. Arabic, Chinese (Simplified),
  French, German, Hindi, Indonesian, Italian, Japanese, Korean, Polish, Portuguese (Brazil), Russian, Spanish,
  Turkish, Ukrainian or Vietnamese, or each visitor's own (their browser's, else English). The Activity, player,
  chat log and combat pages, the top bar, dates and numbers change; the admin pages stay in English.

### Discord bot: /mcstats status shows the mod update notice, and /mcstats help points Manage Server people to it

#### Discord bot

- `/mcstats status` says when the server's mod has an update, the way the dashboard does: whether the server is
  updating itself, has the new version waiting for a restart, or needs it done by hand, with the jar to download and
  what changed. `/mcstats help` mentions it to people with Manage Server while there's something for them to do.

## 2026-12-09 · automagicle

### Mod update notice: a server on mod 2.15.0 or newer gets 15 minutes to update itself before it's shown

#### Website

- No update notice for a server whose mod updates itself (mod 2.15.0 or newer): for the first 15 minutes after a
  release, while it downloads and starts the new version, the dashboard says nothing, and Admin → Mod and commands
  says there's nothing to do. If it hasn't updated by then, or says it can't or needs a restart, the notice shows as
  before. A server that's off when a release comes out updates as it next starts, so it isn't asked to either.

## 2026-12-09 · ShyGuyGameDev · 4x commits

### Mod downloads answer at the jar's own name, with no redirect, so a server can download its own update

#### Website

- Mod downloads answer straight away at the jar's own name (with its "+"), not with a redirect, which a server
  downloading its own update doesn't follow.

### Mod 2.15.1: auto_restart=when_empty restarts Fabric and Forge servers too, which pause when empty

#### Mod 2.15.1

- `auto_restart=when_empty` now restarts Fabric and Forge servers too, which pause once they're empty and stopped
  the mod counting. [Details](mod/CHANGELOG.md#2151-2026-12-09)

### Mod 2.15.0: a downloaded update starts without a restart, and the server can restart itself when empty to finish one

#### Mod 2.15.0

- Updates start without a restart: once the server has downloaded a newer mod, it starts it while everyone stays on.
  The rare update that changes how mcstats hooks into the game waits for a restart, which `auto_restart=when_empty`
  lets the mod do itself once nobody's on. [Details](mod/CHANGELOG.md#2150-2026-12-09)

### Mod 2.14.0: the mod updates itself, downloading the new jar for its Minecraft version and software to start at the next restart

#### Mod 2.14.0

- The mod updates itself: when a newer version is out, the server downloads the jar for its Minecraft version and
  software, checks it, and puts it in place of the old one, to start with the next restart. `auto_update=false` in
  the config file turns it off. This is the last update you'll install by hand.
  [Details](mod/CHANGELOG.md#2140-2026-12-09)

#### Website

- Admin → Mod and commands and the update notice say when the server has already downloaded an update ("starts the
  next time the server restarts"), or why it couldn't (needs mod 2.14.0), and when it's starting one without a
  restart or will restart for one once nobody's on (needs mod 2.15.0). Servers downloading an update aren't
  counted as mod downloads in site analytics.

## 2026-12-08 · automagicle · 7x commits

### Chat log graph: finer scales (0-5-10-15, 0-10-20-30 …) with room for a peak just past the top line, at most four labels

#### Website

- Chat log's players graph: the same finer scales with room for a peak just past the top line, never more than four labels (0-5-10-15, 0-10-20-30, 0-20-40 …), instead of jumping from 0-20 to 0-40.

### Players online chart: finer scales (0-15, 0-30, 0-60 …) and room for a peak just past the top line, with lines that stretch smoothly when paging

#### Website

- Players online chart: more scales to pick from (0-15, 0-30, 0-40, 0-60 …), and a peak just past the top line keeps the scale (21 stays on 0-20 instead of jumping to 0-40). Paging back and forth, the lines stretch to the new scale along with the gridlines.

### Players seen: "since <date>" for a server linked partway through, not "this season"

#### Website

- The Players seen tile says "since Nov 29" (when mcstats started recording) instead of "this season" on servers
  that were running before they were linked (Admin → Server → Before the data).

### Player card: always "Online since …" while they're on (Online in green), else "Last seen …"

#### Website

- A player's card (click a name) always says "Online since 3:59 PM", with Online in green, while they're on, and
  "Last seen 12m ago" when they aren't. Before, someone online could show as last seen just now.

### Online now: a smooth, shorter fade where the list scrolls, and the checkbox is called Heads; checkboxes a size smaller across the site

#### Website

- **Who's online can be just their heads.** An "Online now" heading over the list has a Heads checkbox for
  each visitor to pick (kept in their browser); pointing at a head shows the name and since when. Admins pick what
  visitors see at first under Admin → Layout & UI → Right now → Names. Past three and a half rows the list scrolls,
  fading out like the leaderboards.
- Checkboxes across the site are a size smaller, a little closer to their words.

### Top bar: a two-digit online count shows whole beside extra tabs

#### Website

- The top bar's "18 online" no longer gets cut short to "18 onli…" when the server has extra tabs.

### Who's online as just heads, with name and time on hover (Layout & UI → Right now → Names); online in green on the leaderboard

#### Website

- The Activity leaderboard's Last seen says "online" in green, as the player search does.

## 2026-12-06 · automagicle

### Joining a server asks for its name first and the password only if needed; the join page wears the home page's header, sky and footer; the home page's partner chips copy on a click

#### Website

- A plainer line under the home page's title: "Track your Minecraft server's players, chat and fights."
- Joining a server asks for its name first, and for the password only if it needs one: a public server, or one your
  account is a member of, opens straight away.
- The join page wears the home page's header, its day and night sky and its footer world, with a Back button beside
  the form.

## 2026-12-06 · ShyGuyGameDev

### The home page's Liveview example has an underground: rock layers, ores, caves, aquifers, dripstone and lush caves, geodes and a strip mine

#### Website

- **The home page's Liveview example has an underground.** Fly below the Overworld's surface and there are 48 layers
  of rock as the game makes them: granite, diorite, andesite, gravel and dirt patches; deepslate and tuff near the
  bedrock; ore veins at their own depths (diamonds deep, emeralds under the mountain); caves, tunnels and flooded
  aquifers, with lava at the bottom; dripstone caves, lush caves with glowing vines, amethyst geodes and someone's
  strip mine with rails and torches.

## 2026-12-06 · HFang1012

### Home page: an open spot under the partner banners, with our Discord name and email for servers that want to be listed

#### Website

- The home page's Our partners section ends with an open spot for the next server, with how to reach us about it:
  our Discord name and email. Click either one (or a partner's server address) to copy it; the email still opens
  your mail app where there is one.

## 2026-12-06 · ShyGuyGameDev · 3x commits

### Enchanted armor keeps its color: the shimmer on equipment slots and the 3D model at the game's own strength and speed

#### Website

- **Enchanted armor keeps its color.** The enchantment shimmer on equipment slots and the 3D model is drawn at the
  game's own default strength and speed (it was nearly twice as bright), so dark red leather no longer turns magenta
  or brown and trim patterns stay easy to see on the model. Armor's shimmer on the model has the game's broad bands.
  Liveview's inventories and the home page's Liveview example draw the same shimmer as the game too.

### Equipment slots show each armor trim's own pattern, in its material's colors (shapes from Visual: Armor Trims, CC BY-SA 4.0)

#### Website

- **Each armor trim shows its own pattern** in the Character card's equipment slots (Coast, Sentry, Wild, …), in its
  material's colors, instead of the one shape the game uses for every pattern. The shapes are from the Visual: Armor
  Trims resource pack by Thanos (CC BY-SA 4.0).

### Players look like themselves: real skins on offline-mode servers and the server's own skin (mod 2.13.0); trims, player heads and block hats drawn as in game

#### Website

- **Players look like themselves.** On an offline-mode server, player pages showed everyone as Steve; their skins are
  now looked up by name. With mod 2.13.0 the model wears the skin the server itself gives them, a skin plugin's
  included (needs mod 2.13.0).
- **Equipment shows as in the game.** The Character card's equipment slots draw armor trims in their material's
  colors on top of leather's dye, and player heads as the game's 3D head in their skin (a head that only names a
  player in that player's skin, needs mod 2.13.0). Old skins' solid hat layers no longer cover a head's face, and a
  block worn as a hat (a sea lantern) now shows on the 3D model.

#### Mod 2.13.0

Sends the skin the server gives each player and the name on a worn player head, so the dashboard draws them as the
game does. [Details](mod/CHANGELOG.md#2130-2026-12-06)

## 2026-12-06 · automagicle

### Home page: the main button on its own line with a pixel frame and shadow; a shorter server header strip; more room beside Admin checkboxes

#### Website

- **The home page's main button stands on its own:** Link a new server on top, a shade lighter with a pixel frame
  and a one-step shadow, and View a linked server and Download the mod in a line under it.
- The header at the top of Activity, when it has a backdrop, is a shorter strip (about 60% of the height), and the
  home page's partner banner is shorter too.
- Checkboxes in Admin have more room between the box and its words.

## 2026-12-06 · ShyGuyGameDev · 3x commits

### Everything starts on: new servers public and in search, times in each viewer's zone, team charts, and Discord sharing chat with /say for linked players

#### Website

- **Everything starts on.** New servers are public (pick private on the setup page; Admin → Server changes it
  later) and in search engines. Times show in each visitor's own time zone unless an admin switches that off. Teams
  made from LuckPerms groups or guilds show on the Combat scoreboard and charts at once. A linked Discord server gets
  everything shared, chat included (not a private server's join link), the Full bridge setup is the one offered first,
  and `/say` works for Discord users who've linked their player. Discord choices a server already saved stay as they
  were; viewers' own time zone comes on for every server (an admin who wants the server's zone switches it off again).

### Home page: the Liveview example looks like the game, ten times bigger, and you can fly through the nether portal

#### Website

- **The home page's Liveview example looks like the game.** Its world is ten times the size (a snowy mountain with
  spruce woods, a birch wood, a lake and a flower meadow round the village; a crimson forest, a soul sand valley and a
  fortress bridge over a lava sea in the Nether; the whole main island in the End), drawn with the game's smooth
  lighting, its sky and its torch, crop and lily pad shapes, with textured sheep and pigs. Fly into the nether portal
  and you go through it. Inventories are the game's own screens, with each player carrying what fits what they do,
  real stack sizes, worn tools and a 3D player, and following someone shows their hotbar, hearts and hunger.
- Glass and other see-through blocks show in Liveview inventories again (the game's 26.x models name their textures
  differently).

### Web chat and Liveview explained in plain words: in setup, on the Admin page and in the mod's config file (mod 2.12.1)

#### Website

- Web chat and Liveview are explained in plain words where you set them up: a new section in the new-server setup's
  Optional setup step says what each does, which line of the mod's config file turns it off and who can use it, and
  Admin → Server's Mod connection card and the Roles tab say the same without the shorthand.

#### Mod 2.12.1

The notes in a newly made config file explain web chat and Liveview more clearly. Nothing to change on a running
server. [Details](mod/CHANGELOG.md#2121-2026-12-06)

## 2026-12-06 · HFang1012

### Banner/button changes

#### Website

- The header at the top of Activity shows the server's icon twice as big, and Admin → Layout & UI has a Header backdrop
  to put behind it: the icon's own art blown up (like the partner banners), the accent color, or a night purple.
- The home page's buttons, at the top and the bottom, are now View a linked server, Link a new server (the main
  one, in the middle) and Download the mod. The join page is called View a linked server.

## 2026-12-05 · HFang1012

### Home page: an Our partners section with a WysternCraft banner that opens its stats page

#### Website

- The home page has an Our partners section near the bottom: a banner for WysternCraft that opens its stats page.

## 2026-12-05 · automagicle

### Times in each viewer's own time zone, and a footer menu to pick one; the footer names the place with its zone

#### Website

- **Times in each viewer's own time zone, and a Time zone menu in the footer.** Admin → Server can show every
  visitor times in the zone their browser is set to. A second setting, on unless switched off, puts a menu in the
  footer for visitors to pick a zone themselves: the server's, their own or any place. The footer names the place
  with its clock's name ("Vancouver (PDT)"), which reads clearer now that British Columbia keeps daylight time all year.

## 2026-12-05 · ShyGuyGameDev · 2x commits

### Character card: the WysternClasses class in cyan instead of MMOCore's while WysternCraft Classes is on

#### Website

- **The Character card shows the WysternClasses class instead of MMOCore's** on servers with the WysternCraft Classes
  extension on: the same cyan as the badge under the name, beside their level. A player with no WysternClasses class
  has no class there.
- A player's team line under their name no longer ends in a stray "·" when the roster has no other name for them.

### WysternCraft Classes extension: each player's WysternClasses class under their name in cyan, in place of MMOCore's (mod 2.12.0)

#### Website

- **WysternCraft Classes extension: each player's class from the WysternClasses plugin under their name on their
  page**, in cyan. It switches itself on the first time the mod reports classes; on a server with MMOCore too, it shows
  instead of MMOCore's class. (needs mod 2.12.0)

#### Mod 2.12.0

Paper: with PlaceholderAPI and WysternClasses installed, each player's class (`%wysternclasses_class%`) goes to the
dashboard. [Details](mod/CHANGELOG.md#2120-2026-12-05)

## 2026-12-04 · automagicle · 12x commits

### Liveview says when it's switched off in the mod's settings, with the steps to turn it on; Test connection checks the whole mod connection, web chat off included

#### Website

- Liveview no longer says a server's mod is too old when it's 2.8.0 or newer and web chat is off: it says Liveview is
  switched off in the mod's settings, with the steps to turn it on and let you in (set `liveview=true`, then
  `/liveview key viewer` or `/liveview access viewer` with your email). The other Liveview cards that wait on the
  server give numbered steps too.
- Admin → Connections: the card is now **Mod connection**, showing the mod's uploads as well as its live link, and
  **Test connection** checks the whole connection, so a server with web chat turned off can be tested too. When the
  server is up but the mod is silent, the test offers the jar for the server's software.

### Amounts in a column all have cents or none, and short or full amounts can be chosen place by place

#### Website

- **Money and bounties in a column all have cents, or none do.** In full, amounts listed together no longer mix
  1,234 with 1,234.5 and 1,234.56: they all get two decimals, or none when (nearly) all are whole. Hovering still shows
  each one exactly.
- **Short or full amounts, place by place**: under *Amounts* in Admin → Extensions (MMOCore RPG and WysternCraft
  Combat), *Choose for each place* lists every place money and bounties show, by page (RPG tab, Combat page, Player
  pages), each Default, Short or Full. A server with both extensions sees both lists together under each.

### RPG profile: an Average row above their professions; Layout & UI chooses whether the profession boards show the highest and lowest profession

#### Website

- **RPG profile: an Average row above their professions**, with the average level of them all and a bar for how far
  it is to the next.
- **Layout & UI: choose whether the Total and Average profession level boards show each player's highest and lowest
  profession.**

### RPG page: an Average profession level board, and each board's bar color can be picked in Layout & UI

#### Website

- **RPG page: a new Average profession level board**: the average level of each player's professions, with their
  best and lowest, beside Total profession level.
- **Layout & UI: pick the bar color of each RPG board** (Top levels, Classes, Richest, Best at, the profession and
  money boards, Collections), or leave it on Auto for its own colors. Each board's "Bars color" is one swatch in the
  color its bars are now (Auto in the board's own); click it for the others.

### RPG profile: stat groups headed in the pixel font in their colour, and the short profile's key stats listed by kind

#### Website

- **RPG profile: the stat groups (Offense, Defense, …) are headed in the site's pixel font, in their color**, a size
  bigger, instead of a small grey name after a colored square.
- **RPG profile, short: the key stats are listed by kind** (Offense, then Defense, Resources and Utility), each kind's
  in the order the admins picked.

### Admin: each tab's sections open under it in the rail, a table of contents to jump to them (each extension's settings on Extensions)

#### Website

- **Admin: each tab's sections open under it in the left rail**, as a table of contents: click one to jump to it,
  and the one you're reading is marked as you scroll. On Extensions, each extension's settings get their own entry,
  with its sections (like RPG tab, Chat log and Money) a step in under it.

### Layout & UI: the player page's extension sections are called what's in them (Character, RPG profile, Egg), with what they show

#### Website

- **Layout & UI names the player page's extension sections** by what's in them, like Character and RPG profile
  (MMOCore RPG) or Egg (Egg SMP), with what they show; "Extension card" or "Extension details" stays in grey under
  the name.

### Guild tags are badges in the guild's colour; chat log can show guild badges and guild-coloured names; the Guilds board fits a third wide

#### Website

- **Guild tags are badges in the guild's color** (like the Guilds board's), after names around the site and on a
  player's page, instead of grey text.
- **Chat log: guild badges and guild-colored names**, two new settings in Admin → Extensions → MMOCore RPG. The badge
  goes before the name, in place of the [TAG] the game puts there.
- **RPG page: the Guilds board a third wide** puts each guild's heads under its name and its column names on two
  lines (Avg / level), so it fits.

### RPG page: the Guilds board scrolls sideways at a narrow width, drops the Members column, and a guild's row takes you up to Top levels

#### Website

- **RPG page: the Guilds board fits at any width.** Set narrower than half in Layout & UI, its columns no longer
  spill out of the card: the table scrolls left and right instead. The Members column is gone (each guild's heads
  are still there), and clicking a guild now takes you up to Top levels, showing its members.

### Layout & UI: Hide, Show, widths and arrows work again (they did nothing, most noticeably on the RPG/Profiles page)

#### Website

- **Admin → Layout & UI: Hide, Show, the widths and the arrows work again.** Clicking them did nothing (most
  noticeably on an extension's page, like the RPG/Profiles page); they now change the layout straight away.

### Combat page: bounty board, kill streak and bounty hunter rows open the player's combat stats

#### Website

- **Combat page: click a row on the Bounty board, Kill streaks or Bounty hunters** (or the Most wanted box) to open
  that player's page at their Combat stats. Rows light up on hover, as on the Activity leaderboard; the name itself
  still opens their card.

### Item tooltips: custom enchantments show by name (Lifesteal V) instead of their key

#### Website

- **Custom enchantments show by name in item tooltips.** One the server has no name for (a datapack's or plugin's,
  like Lifesteal) showed as "enchantment.minecraft.lifesteal V"; it now shows as "Lifesteal V", and a level past X
  as its number.

## 2026-12-03 · automagicle · 6x commits

### Combat: bounty kills in gold and player kills in the accent in the chart, red kills in the death log; WysternCraft Combat's tiles show the most kills, kill streaks are one list, and empty activity and hunters cards are hidden

#### Website

- **Combat page:** in the kills and deaths chart, kills by players are their own part of each bar in the accent colour
  (where no teams are shown in it), and with the WysternCraft Combat extension, kills that claimed a bounty are a gold
  part. In the death log, a kill's sword and the line beside it are red, whatever team the killer is on.
- **WysternCraft Combat:** the tiles are what's on everyone's heads, the hottest streak, the most kills and PvP kills
  (the most wanted is already the board's headline); kill streaks are one list (who's on one now, then the best seen,
  each with their best); Bounty activity and Bounty hunters only show once they have something in them.

### WysternCraft Fishing extension: a Fishing card on player pages with catches, unique catches and sea creatures, ranks, catches over time and the server's top fishers (mod 2.11.0)

#### Mod 2.11.0

The Paper plugin sends WysternFishing's catches, unique catches and sea creatures with players' ranks and the server's
top fishers (with PlaceholderAPI), for the new WysternCraft Fishing extension. [Details](mod/CHANGELOG.md#2110-2026-12-03)

#### Website

- **WysternCraft Fishing extension** for servers with the WysternFishing plugin (needs mod 2.11.0): each player's page
  gets a Fishing card after Combat with their catches, unique catches and sea creatures, where they rank on the server
  and how far behind #1 they are, that count over time, and the server's top fishers with them highlighted (their own
  place pinned underneath when they're further down; the list scrolls past about eight rows). Click a count to switch what the chart and the list show. It
  switches itself on with the first catches the mod reports.

### WysternCraft Combat extension: bounty board, kill streaks and WysternKills' PvP stats on the Combat page and player pages (mod 2.10.0); add-ons are called extensions in the code too, with the old names still working

#### Mod 2.10.0

The Paper plugin sends WysternKills' bounties, kill streaks and PvP kills, deaths and K/D (with PlaceholderAPI), for
the new WysternCraft Combat extension. [Details](mod/CHANGELOG.md#2100-2026-12-03)

#### Website

- **WysternCraft Combat extension** for servers with the WysternKills plugin (needs mod 2.10.0): the Combat page gets a
  bounty board with the most wanted at the top, tiles for what's on everyone's heads and the hottest streak, kill
  streaks now and the best seen, a feed of bounties raised and claimed and streaks reached and ended, and the best
  bounty hunters (who claimed a bounty comes from the death log). The Combat leaderboard can count WysternKills'
  own kills, deaths, K/D, streaks and bounties (all time) instead of the death log's for the range picked; admins pick
  which it opens on, and visitors can switch. Each player's page gets a Bounty card: their bounty and place on the
  board, their bounty over time, their streak, K/D and the bounties they've claimed. It switches itself on with the
  first bounties the mod reports; Admin → Extensions has its currency symbol, short or full amounts, and a switch to
  leave out the feed and the hunters.

### The mod's uploads say which edition and Minecraft version it is, so update notices offer the right jar (mod 2.9.4)

#### Mod 2.9.4

The mod's uploads say which edition and Minecraft version it is, so update notices offer the right jar even on a
server with web chat and Liveview off. [Details](mod/CHANGELOG.md#294-2026-12-03)

### Mod updates offer the jar for the server's software (asking when unsure), and admins are told when the mod stops reporting while the server is up

#### Website

- **Mod updates offer the jar for the server's software.** Paper and Forge servers were sometimes offered the Fabric
  jar, which doesn't load on them, so the server stopped being tracked. The update notice now goes by what the mod says
  when it connects, or what the server itself reports (like "Paper 1.21.4"); when neither says, it asks which software
  the server runs. A "not Paper?" link offers the other two in case it's wrong.
- **Admins are told when the mod stops reporting** while the server is online, which is what happens when the jar is
  for the wrong software, with the download for each software.

### Server pages: the mcstats mark and "Track your own server at mcstats.live" in the footer

#### Website

- **Server pages' footer starts with the mcstats mark**, and a line under it, "Track your own server at mcstats.live",
  both linking to the front page. The mcstats logo in the top bar now goes to mcstats.live too.

## 2026-12-02 · automagicle · 3x commits

### Leaderboards: Activity's ends level with Busiest times, RPG boards show ten rows and scroll, and scrolling past a list's end carries on down the page

#### Website

- **The Activity leaderboard ends level with Busiest times.** Beside it, the leaderboard now scrolls in place where that
  card's hourly chart ends, so the two cards finish together, instead of always showing fifteen rows.
- **RPG: the long boards scroll in place.** Top levels, Richest and Guilds show about ten rows and scroll for the
  rest, like the Activity leaderboard, instead of 25 rows and a Show all button.
- **Scrolling past the end of a leaderboard carries on down the page**, instead of stopping at the bottom of the list.

### Admin: hide or unhide everyone listed at once, filter players by team, choose what teams are used for, and MMOCore classes as teams

#### Website

- **Admin → Players: act on many players at once.** Filter the list by team, then hide everyone listed, unhide them, or
  take them off the roster in one go (still saved with Save).
- **Admin → Teams → Use teams for:** switch apart colouring names by team, splitting the Activity charts by team, and
  teams in Combat. Colour names by LuckPerms group, say, without the charts being split by group.
- **MMOCore classes can be a server's teams** (Admin → Teams → Teams come from), named and coloured as MMOCore has them.
- A chart's By team toggle no longer shows when there's only one team to split by.

### The tracked-by message's second line just says "Link your own server at mcstats.live" (mod 2.9.3)

#### Mod 2.9.3

The tracked-by message's second line now just says "Link your own server at mcstats.live", the name clickable.
[Details](mod/CHANGELOG.md#293-2026-12-02)

## 2026-12-02 · ShyGuyGameDev · 2x commits

### The tracked-by message starts [mcstats.live], and the 15-minute one is always in the chat log (mod 2.9.2)

#### Mod 2.9.2

The "tracked by mcstats.live" message starts with `[mcstats.live]` instead of `[mcstats]`, and the 15-minute one is
always in the chat log, even with `system_messages=false`.
[Details](mod/CHANGELOG.md#292-2026-12-02)

### The 15-minute mcstats.live message shows in the chat log and invites players to link their own server (mod 2.9.1)

#### Mod 2.9.1

The "stats are tracked by mcstats" message sent to everyone every 15 minutes now shows in the chat log; the one a
player gets after joining still doesn't. The message now says mcstats.live and invites players to link a server of
their own. [Details](mod/CHANGELOG.md#291-2026-12-02)

## 2026-12-02 · automagicle · 6x commits

### Mod version from uploads too: a server with web chat and Liveview off no longer shows the version that connected last

#### Website

- The admin page's update notice and site analytics name the mod version a server is really running when its web chat
  and Liveview are both off: they went by the last version that connected for those, so a server updated since kept
  showing its old version. Uploads now say it too.

### Leaderboard search beside its heading, in the top bar's Find a player style

#### Website

- The leaderboard's search box sits beside its heading, like the top bar's Find a player, instead of taking a line of
  its own (and the same on the RPG tab's Top levels).

### Money, collections, LuckPerms groups and guilds as teams, Layout & UI; mod 2.9.0

#### Website

- **Money on RPG servers** (MMOCore extension; needs mod 2.9.0): a Money section on each player's page, beside the
  Character card: their balance and Sky Banker bank (and any currency of the server's own), their net worth, where
  they rank for each, their bank account's tier, limit, interest and next upgrade, and their money over time.
- **Money leaderboards on the extension's tab**: Richest, with a column per currency and the total (click one to
  sort by it), and a board for each currency, to put side by side.
- **Collections** (needs mod 2.9.0, with a collections plugin such as Wystern Collections): each player's collections
  by category on their page (level, how far to the next, what they've collected, the ones maxed), and a Collections
  board on the extension's tab: the top 10 for any collection, or the most tiers.
- **Total profession level**: each player's profession levels added up, on their RPG profile and as a board on the
  extension's tab, with each player's best profession.
- **Admin → Layout & UI** (was Layout): the accent color, tab style and the Activity page's header moved here from
  Server, and extensions' tabs can be renamed here (the MMOCore extension's tab: "Profiles", say).
- The MMOCore extension's tab is arranged on Layout & UI like the other pages: every board can be moved, sized,
  renamed or hidden, so two can sit side by side. Its number tiles too, with two new ones (money in total, the
  richest player). Each player's page gets Money and Collections sections there as well.
- The extension's money settings (Admin → Extensions): leave money out, rename the balance and the bank, a currency
  symbol, and amounts short (1.2M) or in full. And a setting to leave out collections.
- **LuckPerms groups** (needs mod 2.9.0, on a server with LuckPerms): a new extension, switched on by itself the first
  time players' groups come in (and never again once an admin switches it off). Each player's group shows on their page
  in its colour. On a server with no teams yet, the groups become its teams.
- **Teams can come from the game** (Admin → Teams → "Teams come from"): the roster as before, LuckPerms groups, or
  MMOCore guilds. Then a team is made for each group or guild (named after it, coloured by the group's prefix),
  everyone is on theirs, and the game keeps it that way: names in their team's colour everywhere, the by-team charts
  and leaderboards by group or guild, and what a player did before a change still counts for the team they were on.
  These teams start out of the Combat scoreboard and chart; show one there from the Teams card.
- **Guilds around the site** (MMOCore extension): a player's guild tag after their name in the leaderboards, the online
  list, player cards and the extension's boards (an extension setting turns the tags off); an "All guilds" filter on
  Top levels; and the Guilds board shows each guild's members, total level and money, and picks it for Top levels.
- **Reorder the top tabs** on Admin → Layout & UI (Tabs): Activity, Combat, Chat log, extensions' tabs and Liveview, in
  any order (Admin stays last), with extensions' tabs renamed in the same place.
- The IGN / Name switch only shows when someone has a real name to switch to.
- The leaderboard says **"Data starts …"** when its range reaches back before mcstats started recording a server
  that was already running, instead of naming the season. On by default; switch it off on Admin → Server → Seasons.
  **Linking a server** (/new) asks whether it's a new server: ticked, its leaderboard names the season as before.

#### Mod 2.9.0

Money (balance and Sky Banker's bank, plus currencies of your own) and collections, sent with players' RPG stats on
Paper; and players' LuckPerms groups, on every edition. [Details](mod/CHANGELOG.md#290-2026-12-02)

### A stopped server shows as Offline, not Paused

#### Website

- A server that has stopped shows as "Offline" at the top of its page and in the chat log, instead of "Paused".

### Liveview works with web chat turned off on the server (mod 2.8.0)

#### Website

- **Liveview works with web chat turned off on the server** (needs mod 2.8.0). The Chat log's message box,
  the Admin page's connection card ("Connected, web chat off") and the Discord bot still say web chat is off, and
  messages and whispers to players in game are refused. With an older mod and `web_chat=false`, Liveview says to
  update the mod.

#### Mod 2.8.0

- **Liveview no longer needs web chat.** With `web_chat=false` the mod still connects to the dashboard for
  Liveview, and refuses chat from it. [Details](mod/CHANGELOG.md#280-2026-12-02).

### Search boxes on the leaderboard and Profiles' Top levels; Find a player says Username unless the server has real names

#### Website

- The leaderboard and Profiles' Top levels have a search box: type part of a name (or real name) to see just
  those players, with their ranks.
- Find a player says "Username" when the server has no real names, and "Username or real name" when it does. It
  no longer explains how the list is ordered before you type.

## 2026-12-02 · ShyGuyGameDev

### Add-ons are now called extensions; mod 2.7.2 says so in the /mcstats menu (jars not built yet)

#### Website

- Profiles (RPG extension): a whole row in Top levels and Best at opens that player's page, with the same hover as
  the Activity leaderboard.
- Add-ons are now called **extensions** everywhere on the site: Admin → Extensions, and the Extension card and
  Extension details in Admin → Layout. Nothing changes about which ones a server has or how they're set up, links to
  the old Admin → Add-ons still open it, and every version of the server mod keeps working as before, whether it
  says add-ons (2.7.1 and older) or extensions (2.7.2).

#### Mod 2.7.2

- **The `/mcstats` menu says "extension" instead of "add-on"**, to match the website. Nothing else changed, and
  older versions keep working. [Details](mod/CHANGELOG.md#272-2026-12-02).

## 2026-12-02 · automagicle · 5x commits

### The site goes by mcstats.live: page titles, previews, emails, sign-in prompts, Terms and Privacy, and the Discord bot; the logo stays mcstats

#### Website

- **The site goes by mcstats.live**: page titles, link previews, Google's site name, the "Not authorized" and
  Discord linking pages, sign-in prompts, the share text on /new, error messages, and the Terms and Privacy Policy
  (dated December 2, 2026, with no other change). "mcstats" stays as the short form ("your mcstats account") and
  as the logo.
- Emails come from "mcstats.live", and their subjects say so ("12345678 is your mcstats.live code").

#### Discord bot

- Footers, the header label, the help text and the buttons ("View on mcstats.live", "Link with mcstats.live") say
  mcstats.live, and so do the `/mcstats` and `/mcstats unlink` descriptions.

### Leaderboard lists everyone, not just the top 25; Profiles rows open the player's page

#### Website

- The leaderboard lists everyone in the range, not just the top 25.

### Leaderboard scrolls past fifteen rows, Busiest times adds hour-of-day bars, chat log's Online then shows heads

#### Website

- The leaderboard shows about fifteen players and scrolls for the rest, with a thin scroll bar and the next row
  fading out at the bottom, instead of running far down the page.
- Busiest times has a bar chart of the average players online in each hour of the day, under the week grid.
- Chat log: "Online then" is a grid of heads, with each player's name the moment you point at one. "Names"
  switches to the list, and your choice is remembered. Servers that are rarely above five players start on the
  list.

### Site analytics: people and devices over the last 30 days by default, with a menu for today, 7 days, this week or month, last month

#### Website

- **Site analytics' People and Devices tiles show the last 30 days by default**, with a menu beside Growth for
  today, the last 7 days, this week, this month or last month. The last 7 and 30 days count each device once,
  however often it came back; until they've been counted this way for a whole window, the days before are filled
  in from the daily, weekly and monthly counts and marked as an estimate.

### Site analytics: devices on light vs dark, by the site's theme and the device's own setting

#### Website

- **Site analytics counts devices on light vs dark**: the theme they see mcstats in (dark unless they pick light)
  and what their own device is set to, by day, week and month, on a new "Light and dark" card.

## 2026-12-02 · ShyGuyGameDev

### Mod 2.7.1: players are told the server's stats are on mcstats even with web chat off

#### Mod 2.7.1

- **Players are told the server's stats are on mcstats even with web chat off.** The "tracked by mcstats" message
  needed the web chat connection for its link, so servers with `web_chat=false` never showed it.
  [Details](mod/CHANGELOG.md#271-2026-12-02).

## 2026-12-01 · ShyGuyGameDev · 2x commits

### Mod 2.7.0: the dashboard says web chat was turned off on the server, instead of "not connected"

#### Website

- **"Web chat is turned off" instead of "not connected"** when the server's admin switched web chat off in the mod's
  config (`web_chat=false`): in the Chat log's message box and when a message is refused, on Admin's web chat
  connection card and Roles, in Liveview (which needs web chat) and in the Discord bot's status (needs mod 2.7.0).

#### Mod 2.7.0

- **The dashboard can tell web chat turned off from a server that's down.** The mod says with each upload whether
  `web_chat` is on. [Details](mod/CHANGELOG.md#270-2026-12-01).

### Your servers: Remove leaves the server; the last one out is warned it disconnects the server, which is deleted a week later. The list shows the server opened last first

#### Website

- **Removing a server from Your servers now leaves it**, and the page says so. If you're the server's only owner,
  make someone else an owner first. **The last person to remove a server is warned that this disconnects it:** its
  page, join link, mod key and Discord bot stop working at once, and it's deleted 7 days later, freeing its address.
  Until then it's under "Closing" on Your servers, with **Keep it** to undo. (**Saved** on a server's page still
  only takes it off your list.)
- **Your servers lists the server you opened last at the top**, and says when you last opened each one. Servers
  can no longer be dragged into an order.

## 2026-12-01 · HFang1012

### Item tooltips in Minecraft's own font and box; RPG equipment slots show the enchantment glint and leather dye

#### Website

- **Item tooltips look exactly like the game's**: drawn in Minecraft's own font, with its shadows and italics, in
  its dark purple box. This covers the held weapon on player pages, items in the chat log and the RPG equipment slots.
- **The RPG equipment slots show enchanted gear with the game's moving glint, and leather armor in its dye**, as
  an inventory does in game.

## 2026-12-01 · automagicle · 2x commits

### Mod 2.6.2: no Cloudflare Access settings in the config file

#### Mod 2.6.2

- **No Cloudflare Access settings.** The config file no longer has `access_client_id` / `access_client_secret`, left
  over from before mcstats had its own sign-in; older files that still have them keep working, and the lines can be
  deleted. [Details](mod/CHANGELOG.md#262-2026-12-01).

### Web chat: send without trusting a minute-old "not connected"

#### Website

- **Web chat's "not connected" is no longer out of date.** The message box used to refuse a message from what it
  saw up to a minute earlier, so right after the server's mod reconnected (after every update to the site) it could
  still say the server wasn't connected. It now just sends, and only says so if the server really isn't connected.

## 2026-12-01 · HFang1012

### Find a player: a search box at the top of the dashboard opens any player's page

#### Website

- **Find a player from any page.** The search box at the top of the dashboard (or press `/`) finds a player by
  in-game or real name and opens their page. With nothing typed, it lists who's online, then who's played most.

## 2026-12-01 · ShyGuyGameDev

### easier to unerstand

#### Mod 2.6.1

- **Only the key to fill in.** The mod's config file has no `url=` line any more; it uploads to mcstats.live by
  itself. [Details](mod/CHANGELOG.md#261-2026-12-01).

#### Website

- **The setup page's config file is just the key**, with no address to copy (needs mod 2.6.1; a file with a `url=`
  line still works on any version). If nothing arrives, its tips say a `url=` line isn't needed.

## 2026-12-01 · automagicle

### Changelog: "Link a server" and the footer copyright under 2026-12-01

#### Website

- **"Link a server"** instead of "Create a server" on every button that leads to /new (the landing page, /account
  and Your servers), since you link a Minecraft server you already run rather than make one. The /new page's
  first step and its title say so too; its address stays /new.
- The landing page's footer says "© 2026 Empty Console. All Rights Reserved."

## 2026-12-01 · ShyGuyGameDev

### Mod 2.6.0: a Forge edition, and a jar for every Minecraft version from 1.20.1 on Fabric, Paper and Forge

#### Mod 2.6.0 (Fabric, Paper and now Forge)

- **A Forge edition**, and a jar of each edition for every Minecraft release from 1.20.1 to 26.3 that its loader
  exists for. [Details](mod/CHANGELOG.md#260-2026-11-30).

#### Website

- **Forge on /mod, /new and Admin → Mod and commands**: a third card to pick, with Forge's install steps and its jars.
  The dashboard tells a Forge server from its User-Agent (`… Forge`, needs mod 2.6.0), so its update notices offer
  Forge jars.

# By day

These were written afterwards, all at once, so they are by day and person instead of by commit.

## 2026-11-30 · automagicle

### Website

- **Continue with Google.** On /account and /new, alongside email and password. A Google account is linked by its
  verified email; /account can link or remove Google, and set a password for an account that only had Google.
- **Account pictures.** Your Minecraft head (automatic, and first), your Google picture, one you upload, or your
  letter. Shown in the top bar and on /account.
- The Chat log tells a member who has no player connected how to connect one (`/mcstats connect <email>`).
- Landing page: a world under the footer, a nudge to try Liveview with the WASD keys, softer flying, and a larger,
  more prominent title and line at the last call to action.
- Dev servers (localhost and the like) no longer load Google Analytics or count site analytics.

## 2026-11-29 · mod 2.5.0 · automagicle

### Mod 2.5.0 (Fabric and Paper)

- RPG stats from MMOCore and PlaceholderAPI (Paper), custom items and armor from the server's resource pack drawn
  as players see them, MMOItems and player heads. [Details](mod/CHANGELOG.md#250-2026-11-29).
- Players are told that the server's stats are tracked by mcstats, with a link to its page: everyone every 15
  minutes, and each player shortly after joining. This came in between 2.4.0 and 2.5.0 and isn't in
  mod/CHANGELOG.md.

### Website

- **MMOCore add-on.** Player pages show each player's RPG stats (needs mod 2.5.0, on Paper).
- Owners and admins switch add-ons on and off themselves, on **Admin → Add-ons**, its own section with each
  add-on's settings (MMOCore's included).
- Custom items show in the 3D player model with the resource pack's pictures and models (needs mod 2.5.0).
- Search engines: titles and descriptions, canonical and social tags, robots.txt and a sitemap, and a
  **Search engines** option for public servers.
- The favicon as ICO and PNG too (48, 192, and an Apple touch icon), for Google and apps that don't use SVG.

## 2026-11-28 · Paper plugin · ShyGuyGameDev

### Mod: the Paper plugin

- **mcstats for Paper.** The mod is also a Paper plugin, built from the same source, for the same Minecraft
  versions. Its first jars were numbered 2.4.0 (`mcstats-paper-2.4.0+mc….jar`) although they came two days after
  2.4.0, and mod/CHANGELOG.md has no entry for them.

### Website

- Fabric or Paper on /mod, /new and Admin → Mod and commands.
- Terms of Service and Privacy Policy at /terms and /privacy.

## 2026-11-28 · HFang1012

### Website

- The landing page's Liveview demo: a small world to fly through, with the game's lighting.

### Discord bot

- Charts, emoji and icons in the bot's replies, and death charts.

## 2026-11-28 · automagicle

### Website

- Google Analytics on every page, with events for sign-ins, sign-ups, joins, new servers and mod downloads, and
  which button led there. The README says what that means for privacy.
- /new: **Start over**, while the server being set up has never sent anything.
- Site analytics: pick the time zone its days are counted in, by place.

### Discord bot

- Faces are looked up by UUID only, so a busy Mojang can't give someone else's face; an old skin's solid hat layer
  is skipped as the game does; players on offline-mode servers get their face by name.

## 2026-11-27 · automagicle

### Website

- **Site analytics** at /site-analytics: the site's own numbers, for its operators only. Active accounts from past
  sign-ins, tiles that say their period, and "Not authorized" for anyone else.
- **Advancements add-on.** A tab with the whole server's advancements in the game's tree, made for
  all-advancements runs, with an option for shared advancements.
- Time zone: a new server takes its maker's, and Admin → Server changes it by place.
- Activity: with only one team, no By team / Share toggles or team-split charts.
- The chat box says why an account can't send: signed out, not a member, or chat turned off for it.
- Landing page: a Liveview demo, a new top bar, scroll effects, chart zoom and paging, players further along; more
  room between sections, and a refresh opens at the top.

## 2026-11-27 · ShyGuyGameDev

### Discord bot

- Owners and admins can both do everything on Admin → Discord: add the bot, change what's shared, `/say`, feeds,
  channels and commands, and unlink. Before, only owners could change what's shared, `/say` and unlink.
- `npm run discord:setup` does the bot-token parts of the operator's setup.

## 2026-11-26 · mod 2.4.0 · automagicle

### Mod 2.4.0

- Switch `/mcstats` commands off from the dashboard, and chat from Discord shows with a `[Discord]` tag.
  [Details](mod/CHANGELOG.md#240-2026-11-26).

### Website

- **Admin → Mod and commands**: every `/mcstats` command with a switch (needs mod 2.4.0). The mod update notice
  opens with **Read more**.
- **Join links.** `/<server>/join/<token>` lets a browser in like the join password. Made, copied, replaced and
  turned off on Admin → Server and in the last step of setup.
- Server pages move from `/s/<server>/` to `/<server>`. Old addresses redirect for good and keep you joined.
- The **owner** role, and a permission to chat as Admin.
- More names are reserved for the site's own pages. The old workers.dev address redirects to mcstats.live, except
  the mod's uploads and jar downloads.

## 2026-11-26 · mod 2.3.0 · HFang1012

### Mod 2.3.0

- Connect your mcstats account in game (`/mcstats connect`), Liveview inventory screens fixed, and
  `/liveview optout` removed. [Details](mod/CHANGELOG.md#230-2026-11-26).
- Jars for several Minecraft versions (1.21.5 to 26.3), one per version. This isn't in mod/CHANGELOG.md.
- The 2.3.0 jars changed over several commits on 2026-11-25 and 26 without a new number.

### Website

- **Your servers.** /servers lists the servers you're in, with their icons, to switch between them.
- **Connect a player.** Once connected, **Connect** above the Chat log's message box lets you chat as your player;
  admins see the connected email under Admin → Players and can disconnect it (needs mod 2.3.0).
- A smaller top bar, server icons, and the mod's downloads for each Minecraft version.
- Fixed: who was counted as online.

## 2026-11-26 · ShyGuyGameDev

### Discord bot

- **The Discord bot.** Slash commands, a two-click install from Admin → Discord, feeds of what happens on the
  server, and `/say` into the game (DISCORD.md).

## 2026-11-25 · mod 2.1.0, 2.2.0 · HFang1012

### Mod 2.2.0

- In-game menus (`/mcstats view`), more `/mcstats` commands, and `/liveview help`.
  [Details](mod/CHANGELOG.md#220-2026-11-25).

### Mod 2.1.0

- Update notices for operators in game, editing inventories from Liveview, and Liveview chat as the game shows
  it. [Details](mod/CHANGELOG.md#210-2026-11-25). 2.1.0 and 2.2.0 were first committed together.

### Website

- Admin says when the server's mod is out of date, with what changed since and whether it's urgent.
- Liveview: move items in a player's inventory, ender chest and containers, with controls on (needs mod 2.1.0);
  chat in the game's colors; the page lists the Liveview commands.
- Link previews (title, description and picture) when a page is shared.

## 2026-11-25 · automagicle

### Website

- **mcstats accounts.** Sign in with an email and password, once for the whole site. Passwords are typed twice
  when chosen or changed.
- **Seasons from Admin.** Start a new one, move starts, remove the newest; a season menu in the footer.
- A page for the mod (/mod), linked from the home page and from each server's Admin and footer.
- The mod's config file from the dashboard uploads to mcstats.live, and the jar downloads from it.
- Front page: the game's cloud layer, a bigger title and a shorter player example. The Played tile shows all time
  or the last 7 days. The sign-in code email has a sign-in link. The top bar stays put.

## 2026-11-24 · HFang1012

### Website

- **Making a server.** A front page built from the real dashboard, and a join password for each server.

## 2026-11-24 · automagicle

### Website

- **Admin → Server**, with a choice of accent color and tab style.
- Egg SMP's eggs become an add-on.

## 2026-11-22 · mod 2.0.0 · automagicle

**Breaking:** Liveview moves into the mod, and one site serves many Minecraft servers. Servers on the standalone
Liveview mod have to remove it and make new keys (mod/CHANGELOG.md, "Coming from the standalone Liveview mod"),
and a single-server deploy of the website has to move its data over (README → Moving from the single-server
version).

### Mod 2.0.0

- Liveview is part of the mod, behind two keys made in game; the server decides who gets in; the mod is renamed
  mcstats. [Details](mod/CHANGELOG.md#200-2026-11-22).
- The jar changed twice more that day without a new number (who gets into Liveview, and the upload address for
  many servers).

### Website

- **Liveview.** Admins watch the world live from a new tab (needs mod 2.0.0).
- Roles for the site's operators (super admins), and Liveview permissions on the Roles page.

## 2026-11-22 · ShyGuyGameDev

### Website

- **Many servers on one site.** Each server's data is in its own Durable Object, and each has its own mod key.

## 2026-11-21 · automagicle

### Website

- **Chat log rules.** Admins hide kinds of messages, or ones matching some text, with show rules as exceptions,
  from Admin or by right-clicking a message.
- Deaths the server had no wording for read as a sentence, in team colors, with the weapon's color and tooltip.
- Combat: the running total rises kill by kill and can be zoomed and scrolled; the middle team's tooltip lists all
  of its kills and deaths.
- Hovering an advancement in the chat log shows what it is.
- Dropdown arrows and form notes line up.

## 2026-11-20 · mod 1.9.0 · automagicle

### Mod 1.9.0

- Each weapon and tool's tooltip is sent with the gear. [Details](mod/CHANGELOG.md#190-2026-11-20).

### Website

- **Redesign.** Square hairline panels, pixel numbers and titles, cut pixel corners and short 45-degree shadows, a
  softer light mode, and chat names in the teams' own colors. The wordmark and tab title read mcstats.
- Dark mode by default.
- The weapon under the player model shows in game colors with its tooltip and real enchantments (needs mod 1.9.0),
  the egg on its own line, and a list of everything they carry.
- An Analytics tab on Admin.
- Graphs scroll with the y-axis held still and nearby data ready; Players online always reaches at least 10.

## 2026-11-19 · automagicle

### Website

- Admin settings save with a Save button; teams over time are editable.
- Admins can give a death to a player from its right-click menu, see who has the kill, clear it, and add
  "(by name)" to the message.
- Combat: a middle team in the combat bar.
- Chat you send shows in place in the log, without the unread flash. The leaderboard note names the season.
- Player page fixes.

## 2026-11-18 · mod 1.7.1, 1.8.0 · automagicle

### Mod 1.8.0

- Whispers between the website and the game, `<web>` players in Tab suggestions, and messages sent to everyone one
  by one reach the chat log. [Details](mod/CHANGELOG.md#180-2026-11-18).
- The 1.8.0 jar changed twice more that day without a new number.

### Mod 1.7.1

- Web chat reconnects after a dashboard deploy. [Details](mod/CHANGELOG.md#171-2026-11-18).

### Website

- **Whispers.** `/w`, `/msg` and `/tell` from the Chat log (needs mod 1.8.0), and the chat log updates live.
- **Teams on Admin.** New teams, order, colors and where each is shown; a team change can count from now on, so
  what a player did before stays with their earlier team.
- The player card shows the past 24 hours; Usually on moves to the profile, averaged since the season began.
- Players online: a Share mode, the average split by team, thinner stacked team lines, a y-axis that fits the
  range, and sideways scroll pans.
- Web chat names keep their team color. Web chat tells the mod when it has lost the connection, and drops
  connections that have gone quiet.

## 2026-11-17 · automagicle

### Website

- **The Admin page**, and gaps after an outage filled in automatically.
- The live online list: badges, the count and the pill update the moment someone joins or leaves.
- Egg cards match the latest Egg SMP mod (Skyblocker, Woods, Combo, Sulfur and Purpur details, and the Doggo Egg).
- Far fewer database reads, and a banner when the database's daily limit is hit.
- Web chat: the dashboard answers the mod's pings itself, so a connection lost in a deploy is made again.

## 2026-11-16 · mod 1.6.1, 1.7.0 · automagicle

### Mod 1.7.0

- The full tab list is sent as who's online. [Details](mod/CHANGELOG.md#170-2026-11-16).

### Mod 1.6.1

- Web chat answers no longer get stuck, and late messages are dropped. [Details](mod/CHANGELOG.md#161-2026-11-16).

### Website

- Who's online merges the mod's list with the server-list ping (needs mod 1.7.0), and players it missed are filled
  in from joins and leaves.
- **Hidden players.** A list of players left out of Activity and Combat.
- **Player aliases.** Merge a player's accounts into one profile.
- Web chat: a clearer sending state and no false failures.
- Combat leaves out world-border deaths; in Activity, teams fill the bar and season shading ends at it.

## 2026-11-14 · mod 1.4.0, 1.5.0, 1.6.0 · automagicle

### Mod 1.6.0

- Advancements: the tree and each player's progress. [Details](mod/CHANGELOG.md#160-2026-11-14).

### Mod 1.5.0

- The weapon in a death message is sent with its tooltip. [Details](mod/CHANGELOG.md#150-2026-11-14).

### Mod 1.4.0

- How each death happened, and Egg SMP eggs in the gear report. [Details](mod/CHANGELOG.md#140-2026-11-14).
- Admins' web chat shows as `[Web] [Admin]` in game (added before 1.4.0 was numbered, so it's in this jar).

### Website

- **The Combat page**, and egg and combat cards on player pages (needs mod 1.4.0). The death log has the newest
  at the bottom and opens there.
- Player pages show advancements (needs mod 1.6.0), and the weapon's tooltip on hover (needs mod 1.5.0).
- Activity and chat log updates, 3D player model fixes, and smoother pinch zoom.
- Team name tags are hidden in the chat log; new header tabs.
- The season officially starts.

## 2026-11-13 · mod 1.2.0, 1.3.0 · automagicle

### Mod 1.3.0

- Web chat: messages typed on the dashboard show in game. [Details](mod/CHANGELOG.md#130-2026-11-13).

### Mod 1.2.0

- Each online player's gear is sent. [Details](mod/CHANGELOG.md#120-2026-11-13).

### Website

- **The 3D player model**, with armor, trims, the best weapon (held forward as in game) and the egg (needs mod
  1.2.0).
- **Web chat.** Roster players send game chat from the Chat log (needs mod 1.3.0).
- Season 2 starts November 15.

## 2026-11-06 · automagicle

### Website

- Team colors on the leaderboard, and a rotated, clearer heatmap.

## 2026-11-04 · automagicle

### Website

- **Season 2.** Season 1 is archived at /s1/, the main page starts blank, and teams arrive.
- Team rosters are kept in the database instead of a secret.

## 2026-10-30 · mod 1.0.1, 1.0.2, 1.1.0 · automagicle

### Mod 1.1.0

- Deaths and advancements are sent styled. [Details](mod/CHANGELOG.md#110-2026-10-30).

### Mod 1.0.2

- Cloudflare Access refusing the token is told apart from the dashboard refusing it.
  [Details](mod/CHANGELOG.md#102-2026-10-30).

### Mod 1.0.1

- A config file with a byte-order mark is read, and the console says more. [Details](mod/CHANGELOG.md#101-2026-10-30).

### Website

- Chat log: deaths in red, styled kill messages (needs mod 1.1.0), search, player cards, a paused status, and chat
  on player pages.
- A taller chat strip with exact name colors, and deaths on it as small diamonds.
- Pinch to zoom on the activity charts; player pages default to 6 hours and 24 hours.
- The players graphs keep one scale, up to the all-time peak. The chat log's graph scales to what's shown, with
  gridlines that glide to the new scale when paging.
- The folded online bar becomes a floating count at the bottom right.
- A script that tests a chat config file the way the mod sends.

## 2026-10-29 · mod 1.0.0 · automagicle

### Mod 1.0.0

- The first release: a server-side Fabric mod that sends chat, joins, leaves, deaths and advancements.
  [Details](mod/CHANGELOG.md#100-2026-10-29).
- The jar changed once more that night without a new number (team-colored names).

### Website

- **The Chat log.** A page for the game's chat that follows the players graph, with team-colored names and unread
  counts (deaths and advancements count too).
- **1d** (midnight to midnight) on Players online and the leaderboard; the leaderboard's 30d is gone.
- Players online shows the live 24 hours by default and pages back by whole days.
- A light/dark switch.

## 2026-10-28 · automagicle

### Website

- Player pages: loading placeholders, prefetching on hover, bars that grow in, and a player badge.
- A fixed 0–60 minute scale on hourly charts; Players online fits its y-axis to the peak.
- One-off empty readings while players stay on are repaired, past data included.

## 2026-10-27 · automagicle

### Website

- The first dashboard, for one server behind Cloudflare Access: players online with a trend line and who's online
  on hover, daily activity as a 14-day bar chart, a leaderboard with a date picker, live updates, adjustable time
  windows on every chart, player heads, and a note where the data starts.