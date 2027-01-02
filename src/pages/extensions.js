// Extensions: features only some servers have, kept apart from the dashboard every server gets (Admin → Extensions,
// #/admin/extensions). They used to be called add-ons; what was stored or linked under that name still works (the
// Tenant's schema v11 renames the ADDONS, ADDON_OPTS and ADDONS_AUTO settings, src/pages/layout.js reads the old section
// ids, src/index.js redirects /addons/, src/admin/serveradmin.js takes the old field names, public/js/dashboard/app.js reads
// window.MCS_ADDONS).
//
// An extension is a folder, public/extensions/<id>/, with a script that registers itself with the dashboard
// (window.MCS_EXTENSIONS, read by public/js/dashboard/app.js: see "extensions" there for the hooks) and usually a stylesheet.
// A server has the extensions named in its EXTENSIONS setting (comma separated); the Worker puts only those on
// its page (src/index.js), so no other server loads or shows any of it. A server's owners and admins switch
// them on and off on Admin → Extensions.
//
// An extension can have a page of its own, with a tab in the top bar (the `page` hook in public/js/dashboard/app.js), and
// routes of its own in the Worker, which answer only where it's switched on (hasExtension, below).
//
// An extension can also have settings, which a server's admins set on Admin → Extensions once it has the extension, kept in
// the server's EXTENSION_OPTS setting: `options: { key: { name, about, type?, … } }`, each one of
//   (no type)        on or off (false until switched on)
//   type: 'text'     a line of text: `max` characters at most, `placeholder` (shown when it's empty, which is its
//                    default), `list: true` for ids separated by commas (each checked against ID_LIST_RE)
//   type: 'choice'   one of `choices: [[value, label]]`, the first by default
// `section` groups them under a small heading on Admin → Extensions. `under: '<key>'` puts one in a fold under that
// setting (shut at first), for finer choices most admins leave alone, like how amounts read in each place; `page`
// ('rpg', 'player', 'combat') heads it there with the page it's on. Settings with the same `link` (each extension's
// Amounts) share one fold: every extension's places, by page, each still kept by its own extension.
//
// An extension can also have a part in the Worker, server.js in its folder (bundled in here, never served as a file:
// public/.assetsignore), given as `server`: its own API routes (answered only where it's on, src/core/api.js) and what it
// keeps from each gear upload (src/stats/gear.js). See public/extensions/mmocore/server.js.
//
// An extension marked `auto` is switched on by itself the first time the mod's uploads have what it's for (src/core/tenant.js
// autoExtension), once: an admin who switches it off has it off.
//
// On a network, an extension can be for some of its servers only (Admin → Extensions → Show for, kept in EXTENSION_SERVERS:
// extensionServers, below): it then shows, and reads, only those servers' numbers. One that switches itself on is for the servers
// that have sent what it's for. `everywhere: true` is an extension that's about the whole network, which has no such choice.
//
// One that only changes what the site does with what the mod sends (EssentialsX Vanish) has no folder, scripts or styles.
//
// To add one: make the folder, list it here, and switch it on for the server.
import * as mmocoreServer from '../../public/extensions/mmocore/server.js';
import * as wysterncombatServer from '../../public/extensions/wysterncombat/server.js';
import * as wysternfishingServer from '../../public/extensions/wysternfishing/server.js';
import * as wysternclassesServer from '../../public/extensions/wysternclasses/server.js';
import * as boltpracticeServer from '../../public/extensions/boltpractice/server.js';
import * as vaultmoneyServer from '../../public/extensions/vaultmoney/server.js';

// The choices of a place's own amounts (an Amounts setting's `under` ones): as its extension's Amounts (blank), short
// or full.
const PLACE_CHOICES = [['', 'Default'], ['short', 'Short'], ['full', 'Full']];

export const EXTENSIONS = {
  eggsmp: {
    name: 'Nueva Eggs',
    about: 'Each player’s egg on their page (abilities, level, energy), in their 3D model’s off hand with its particles, and an Egg field on Admin → Players. For servers with the Nueva egg datapack.',
    scripts: ['/extensions/eggsmp/extension.js'],
    styles: ['/extensions/eggsmp/extension.css'],
  },
  advancements: {
    name: 'Advancements tab',
    about: 'An Advancements page, made for all-advancements runs: how far the whole server is, what’s left and who’s closest, who earned what first, and the same for each team. Needs the server mod.',
    scripts: ['/extensions/advancements/extension.js'],
    styles: ['/extensions/advancements/extension.css'],
    options: {
      shared: {
        name: 'Advancements are shared',
        about: 'For servers where everyone gets an advancement as soon as anyone earns it, so who earned it means nothing. The Advancements page then leaves players out: no names, no first-to-earn, no Players list.',
      },
    },
  },
  teams: {
    name: 'Teams',
    about: 'For servers with sides that play against each other, like factions: a team scoreboard and team kills in Combat, names and Activity charts by team, and each player’s teams over time. Set them up on Admin → Teams. Ranks and staff are groups, which every server has on Admin → Groups.',
    // nothing of its own in a folder: the dashboard's own pages show teams where it's on (src/stats/teamsync.js)
    scripts: [],
    styles: [],
    everywhere: true, // (a roster is the whole network's)
  },
  luckperms: {
    name: 'LuckPerms groups',
    about: 'Puts players in groups by their LuckPerms primary group, in its colour: on their page, in names everywhere, and in the Activity charts (Admin → Groups). Off, only the groups you set by hand show. Switched on by itself the first time the mod (2.9.0) reports players’ groups.',
    // nothing of its own in a folder: src/stats/groups.js makes the groups, and the dashboard shows groups on every server
    scripts: [],
    styles: [],
    everywhere: true, // (a player's group is kept once for the whole network)
    // switched on by itself, once, by the first upload with players' groups (src/core/tenant.js autoExtension)
    auto: true,
  },
  essentialsvanish: {
    name: 'EssentialsX Vanish',
    about: 'Players in /vanish are hidden on the site too: not in Online now, the online count or the Discord bot, and the time isn’t counted as played. This server’s owners and admins still see them, marked Vanished. Switched off, they show and count like anyone else. Works with other vanish plugins that mark players the same way. Needs the Paper plugin (mod 2.33.0); switched on by itself the first time someone vanishes.',
    everywhere: true, // (who's hidden is hidden on every page, whichever server they're on)
    // nothing on the page or in a folder of its own: src/stats/online.js drops the mod's "vanished" marks where it's off
    scripts: [],
    styles: [],
    // switched on by itself, once, by the first list with someone vanished on it, so nobody is shown before an admin finds this
    auto: true,
  },
  wysterncombat: {
    name: 'WysternCraft Combat',
    about: 'For servers with the WysternKills plugin: a bounty board on the Combat page (the most wanted, how much is on everyone’s heads, bounties raised and claimed, the best bounty hunters), kill streaks, and the plugin’s own PvP kills, deaths and K/D in the leaderboard and on each player’s page with their bounty over time. Needs the Paper plugin (mod 2.10.0) and PlaceholderAPI; switched on by itself the first time it reports bounties.',
    scripts: ['/extensions/wysterncombat/extension.js'],
    styles: ['/extensions/wysterncombat/extension.css'],
    server: wysterncombatServer,
    // switched on by itself, once, by the first upload with WysternKills' numbers (src/stats/gear.js, server.wants)
    auto: true,
    // its places in the layout (src/pages/layout.js; extension.js has the same with their names): the bounty board and its
    // company on the Combat page, between Teams and the chart, and a Bounty card beside Combat on player pages
    layout: {
      combat: { after: 'score', sections: [['pvpnow', 'full'], ['bounties', 'wide'], ['streaks', 'narrow'], ['bountyfeed', 'half'], ['hunters', 'half']] },
      player: { after: 'combat', sections: [['wanted', 'narrow']] },
    },
    options: {
      board: {
        section: 'Combat page',
        type: 'choice', choices: [['plugin', 'WysternKills (all time)'], ['log', 'Deaths in the range picked']],
        name: 'Leaderboard counts',
        about: 'What the Combat leaderboard opens on: the plugin’s own PvP kills, deaths, K/D, streaks and bounties, or kills and deaths from the death log for the range picked at the top. Visitors can switch, and their pick is remembered.',
      },
      symbol: {
        section: 'Bounties',
        type: 'text', max: 4, placeholder: 'the plugin’s',
        name: 'Currency symbol',
        about: 'Put before every bounty, like $ or ⛃. Blank uses the one the plugin writes (%wysternkills_bounty_formatted%).',
      },
      format: {
        section: 'Bounties',
        type: 'choice', choices: [['short', 'Short (5K)'], ['full', 'Full (5,000)']],
        name: 'Amounts', link: 'amounts',
        about: 'How bounties read on the board and in tiles. Hovering one always shows the exact amount. In full, amounts listed together all have cents, or none do when they’re (nearly) all whole.',
      },
      // how bounties read in each place, when it isn't their Amounts (Admin → Extensions puts these with MMOCore RPG's in
      // one list, by page: `link`)
      format_tiles: { section: 'Bounties', under: 'format', page: 'combat', type: 'choice', choices: PLACE_CHOICES, name: 'On heads now tile', about: 'All the bounties on players’ heads, at the top of the Combat page.' },
      format_wanted: { section: 'Bounties', under: 'format', page: 'combat', type: 'choice', choices: PLACE_CHOICES, name: 'Most wanted', about: 'The biggest bounty, at the top of the bounty board.' },
      format_board: { section: 'Bounties', under: 'format', page: 'combat', type: 'choice', choices: PLACE_CHOICES, name: 'Bounty board', about: 'Everyone after the most wanted.' },
      format_leaderboard: { section: 'Bounties', under: 'format', page: 'combat', type: 'choice', choices: PLACE_CHOICES, name: 'Leaderboard’s Bounty column', about: 'On the Combat leaderboard, showing WysternKills’ counts.' },
      format_hunters: { section: 'Bounties', under: 'format', page: 'combat', type: 'choice', choices: PLACE_CHOICES, name: 'Bounty hunters', about: 'How much each has claimed.' },
      format_feed: { section: 'Bounties', under: 'format', page: 'combat', type: 'choice', choices: PLACE_CHOICES, name: 'Bounty activity', about: 'Bounties raised, dropped and claimed.' },
      format_card: { section: 'Bounties', under: 'format', page: 'player', type: 'choice', choices: PLACE_CHOICES, name: 'Bounty on them', about: 'The big amount on their Bounty card.' },
      format_claimed: { section: 'Bounties', under: 'format', page: 'player', type: 'choice', choices: PLACE_CHOICES, name: 'Bounties claimed', about: 'What they’ve claimed, on their Bounty card.' },
      format_cardfeed: { section: 'Bounties', under: 'format', page: 'player', type: 'choice', choices: PLACE_CHOICES, name: 'Their bounty activity', about: 'The latest bounty news on their Bounty card.' },
      nofeed: { section: 'Bounties', name: 'No bounty activity', about: 'Leave out the feed of bounties raised and claimed and streaks reached, and the bounty hunters.' },
    },
  },
  wysternfishing: {
    name: 'WysternCraft Fishing',
    about: 'For servers with the WysternFishing plugin: a Fishing card on each player’s page with their catches, unique catches and sea creatures, where they rank on the server, how far they are from the top, their catches over time, and the server’s top fishers. Needs the Paper plugin (mod 2.11.0) and PlaceholderAPI; switched on by itself the first time it reports fishing.',
    scripts: ['/extensions/wysternfishing/extension.js'],
    styles: ['/extensions/wysternfishing/extension.css'],
    server: wysternfishingServer,
    // switched on by itself, once, by the first upload with WysternFishing's numbers (src/stats/gear.js, server.wants)
    auto: true,
    // its place in the layout (src/pages/layout.js; extension.js has the same with its name): a Fishing card on player pages,
    // after Combat (and the WysternCraft Combat extension's Bounty card), before Activity
    layout: {
      player: { after: 'wanted', sections: [['fishing', 'full']] },
    },
  },
  wysternclasses: {
    name: 'WysternCraft Classes',
    about: 'For servers with the WysternClasses plugin: each player’s class under their name on their page, in cyan. With the MMOCore RPG extension on too, this class shows there instead of MMOCore’s. Needs the Paper plugin (mod 2.12.0) and PlaceholderAPI; switched on by itself the first time it reports classes.',
    scripts: ['/extensions/wysternclasses/extension.js'],
    styles: ['/extensions/wysternclasses/extension.css'],
    server: wysternclassesServer,
    // switched on by itself, once, by the first upload from a server with WysternClasses (src/stats/gear.js, server.wants)
    auto: true,
  },
  boltpractice: {
    name: 'Bolt Practice Stats',
    about: 'For practice servers with Refine Development’s Bolt plugin: Elo, wins, win streaks and K/D on the Combat page and player pages. Needs the Paper plugin (mod 2.40.0) and PlaceholderAPI; switched on by itself the first time it reports them.',
    scripts: ['/extensions/boltpractice/extension.js'],
    styles: ['/extensions/boltpractice/extension.css'],
    server: boltpracticeServer,
    // switched on by itself, once, by the first upload with Bolt's numbers (src/stats/gear.js, server.wants)
    auto: true,
    layout: {
      player: { after: 'extensionwide', sections: [['bolt', 'full']] },
    },
  },
  vaultmoney: {
    name: 'Vault Money',
    about: 'For servers with a Vault economy: a “most money” board for each server, with its own currency name. Needs the Paper plugin, PlaceholderAPI and its Vault expansion.',
    scripts: ['/extensions/vaultmoney/extension.js'],
    styles: ['/extensions/vaultmoney/extension.css'],
    server: vaultmoneyServer,
    // (never switched on by itself: most servers have Vault, and how rich everyone is isn't for every one of them to show)
    layout: {
      home: { after: 'blocks', sections: [['mostmoney', 'half']] },
      player: { after: 'combat', sections: [['vaultmoney', 'narrow']] },
    },
    options: {
      symbol: { type: 'text', max: 4, placeholder: 'none', name: 'Currency symbol', about: 'Put before every balance, like $. Blank shows the number alone.' },
      balance: { type: 'text', max: 24, placeholder: 'Balance', name: 'Money is called', about: 'Like “Coins”. Currencies of your own keep the names in mcstats-rpg.properties.' },
      format: { type: 'choice', choices: [['short', 'Short (1.2M)'], ['full', 'Full (1,234,567)']], name: 'Amounts', about: 'The exact amount shows when you hover.' },
    },
  },
  mmocore: {
    name: 'MMOCore RPG',
    about: 'For RPG servers built on MMOCore: each player’s level, class, professions, attributes, stats, skills and equipment on their page (custom items included), their money (balance and Sky Banker bank), their level over time, and an RPG tab with the top levels, the richest players, classes, professions, guilds and recent level-ups. Needs the Paper plugin and PlaceholderAPI.',
    scripts: ['/extensions/mmocore/extension.js'],
    styles: ['/extensions/mmocore/extension.css'],
    server: mmocoreServer,
    // its places in the layout (src/pages/layout.js; public/extensions/mmocore/extension.js has the same with their names): a Money
    // section on player pages after the Character card, and its own Profiles page (#/rpg), every board on it a block
    // that can be moved, sized, renamed or hidden (the one-currency boards start hidden: show two side by side).
    layout: {
      player: { after: 'extension', sections: [['money', 'wide']] },
      // (a second place on the same page: after the RPG profile)
      player2: { page: 'player', after: 'extensionwide', sections: [['collections', 'full']] },
      rpg: {
        own: true,
        sections: [['levels', 'wide'], ['classes', 'narrow'], ['richest', 'wide'], ['recent', 'narrow'], ['profs', 'half'], ['guilds', 'half'],
          ['profsum', 'half'], ['profavg', 'half'], ['collections', 'half'],
          ['money1', 'half', true], ['money2', 'half', true], ['money3', 'half', true], ['money4', 'half', true]],
        tiles: [['chars'], ['avg'], ['top'], ['gained'], ['wealth', true], ['richestp', true]],
      },
    },
    options: {
      notab: {
        section: 'RPG tab',
        name: 'No RPG tab',
        about: 'Keep the RPG stats on players’ pages only, without the RPG tab of top levels, classes and guilds.',
      },
      tab: {
        section: 'RPG tab',
        type: 'text', max: 16, placeholder: 'RPG',
        // also on Admin → Layout & UI, with the other tabs' names
        tabName: 'rpg',
        name: 'Tab name',
        about: 'What the tab in the top bar (and its page) is called, like “Profiles”, “Classes” or your RPG’s own name.',
      },
      profile: {
        section: 'Player pages',
        type: 'choice', choices: [['short', 'Short'], ['full', 'Everything']],
        name: 'RPG profile opens',
        about: 'Short shows the top professions and the key stats, with Show more for the rest; Everything opens it all. Each visitor’s own pick is remembered over this.',
      },
      noequip: { section: 'Player pages', name: 'Leave out equipment', about: 'No equipment slots on the Character card (the 3D model still wears it).' },
      noquest: { section: 'Player pages', name: 'Leave out quests', about: 'Don’t show the quest a player is on.' },
      noguilds: { section: 'Player pages', name: 'Leave out guilds and parties', about: 'Don’t show which guild or party anyone is in, on their page or on the RPG tab.' },
      notags: { section: 'Player pages', name: 'No guild tags beside names', about: 'Players’ guild tags (like [DRG]) aren’t put after their names around the site, in leaderboards, the online list and player cards. Their guild still shows on their page.' },
      nocollections: { section: 'Player pages', name: 'Leave out collections', about: 'No collections on players’ pages or the RPG tab, even when the plugin sends them (mod 2.9.0, with a collections plugin set up in its mcstats-rpg.properties).' },
      chatbadge: { section: 'Chat log', name: 'Guild badges in the chat log', about: 'Put each player’s guild badge (their guild’s tag in its color) before their name in the chat log. A [TAG] the game already puts there is replaced by it.' },
      chatcolor: { section: 'Chat log', name: 'Names in their guild’s color', about: 'Color each player’s name in the chat log by their guild, instead of the game’s or their team’s color. Players in no guild keep theirs.' },
      keystats: {
        section: 'Stats',
        type: 'text', list: true, max: 400, placeholder: 'attack_damage, max_health, max_mana, defense …',
        name: 'Key stats',
        about: 'The stats a short RPG profile shows, in order, by their MMOCore or MythicLib id. Blank picks the usual ones. Ones a player doesn’t have are skipped.',
      },
      hidestats: {
        section: 'Stats',
        type: 'text', list: true, max: 400, placeholder: 'luck, pvp_damage …',
        name: 'Stats left out',
        about: 'Stats never shown, by id, even when the plugin sends them.',
      },
      nomoney: { section: 'Money', name: 'Leave out money', about: 'No money on players’ pages or the RPG tab, even when the plugin sends it.' },
      balance: {
        section: 'Money', type: 'text', max: 24, placeholder: 'Balance',
        name: 'The balance is called',
        about: 'What players’ money in hand (Vault’s balance) is called, like “Coins” or “Purse”.',
      },
      bank: {
        section: 'Money', type: 'text', max: 24, placeholder: 'Bank',
        name: 'The bank is called',
        about: 'What money in Sky Banker’s bank is called.',
      },
      symbol: {
        section: 'Money', type: 'text', max: 4, placeholder: '$',
        name: 'Currency symbol',
        about: 'Put before every amount, like $ or ⛃. Blank shows the number alone.',
      },
      format: {
        section: 'Money', type: 'choice', choices: [['short', 'Short (1.2M)'], ['full', 'Full (1,234,567)']],
        name: 'Amounts', link: 'amounts',
        about: 'How amounts read in lists and tiles. A player’s Money card always has the exact amount too. In full, amounts listed together all have cents, or none do when they’re (nearly) all whole.',
      },
      // how amounts read in each place, when it isn't Amounts (listed by page, with WysternCraft Combat's bounties: `link`)
      format_tiles: { section: 'Money', under: 'format', page: 'rpg', type: 'choice', choices: PLACE_CHOICES, name: 'Money in total tile', about: 'Everyone’s money added up.' },
      format_tilerich: { section: 'Money', under: 'format', page: 'rpg', type: 'choice', choices: PLACE_CHOICES, name: 'Richest player tile', about: 'The richest player’s net worth.' },
      format_richest: { section: 'Money', under: 'format', page: 'rpg', type: 'choice', choices: PLACE_CHOICES, name: 'Richest board', about: 'A column per currency and the total.' },
      format_boards: { section: 'Money', under: 'format', page: 'rpg', type: 'choice', choices: PLACE_CHOICES, name: 'One-currency boards', about: 'The Balance, Bank and other currencies’ own boards.' },
      format_guilds: { section: 'Money', under: 'format', page: 'rpg', type: 'choice', choices: PLACE_CHOICES, name: 'Guilds board', about: 'Each guild’s money.' },
      format_card: { section: 'Money', under: 'format', page: 'player', type: 'choice', choices: PLACE_CHOICES, name: 'Money card', about: 'The big amount of each currency (the exact one stays under it).' },
      format_bank: { section: 'Money', under: 'format', page: 'player', type: 'choice', choices: PLACE_CHOICES, name: 'Room left in the bank', about: 'On the Money card, with Sky Banker.' },
      format_bankcost: { section: 'Money', under: 'format', page: 'player', type: 'choice', choices: PLACE_CHOICES, name: 'Next bank tier’s cost', about: 'On the Money card, with Sky Banker.' },
      stamina: {
        section: 'Names',
        type: 'text', max: 24, placeholder: 'Stamina',
        name: 'Stamina is called',
        about: 'Mana takes each class’s own name from MMOCore; stamina and stellium can be renamed here.',
      },
      stellium: { section: 'Names', type: 'text', max: 24, placeholder: 'Stellium', name: 'Stellium is called', about: '' },
    },
  },
};

// The extensions a server's settings switch on, in the order above; names this site doesn't have are dropped.
export const extensionList = (settings) => {
  const on = new Set(String(settings?.EXTENSIONS || '').split(',').map((s) => s.trim()));
  return Object.keys(EXTENSIONS).filter((id) => on.has(id));
};

// Whether a server (its settings, or the env made from them: src/core/tenantenv.js) has an extension switched on.
export const hasExtension = (settings, id) => extensionList(settings).includes(id);

// Which of a network's servers each extension is for, where it isn't all of them: { extensionId: [backend ids] }.
export function extensionServers(settings) {
  let saved = {};
  try { saved = JSON.parse(settings?.EXTENSION_SERVERS || '{}') || {}; } catch { /* unreadable: all of them */ }
  return Object.fromEntries(Object.entries(saved).filter(([id, list]) => EXTENSIONS[id] && !EXTENSIONS[id].everywhere && Array.isArray(list)));
}

// A list setting's ids: letters, digits, _ . - : (stat ids, item ids).
const ID_LIST_RE = /^[A-Za-z0-9_.:-]{1,48}$/;

// A setting's value as given, checked against its kind: the value to keep, or undefined if it isn't one.
export function cleanOption(spec, v) {
  if (!spec.type) return typeof v === 'boolean' ? v : undefined;
  if (spec.type === 'choice') return spec.choices.some(([c]) => c === v) ? v : undefined;
  if (spec.type === 'text') {
    if (typeof v !== 'string') return undefined;
    const t = v.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
    if (t.length > (spec.max || 60)) return undefined;
    if (!spec.list) return t;
    const ids = t.split(',').map((x) => x.trim()).filter(Boolean);
    return ids.every((x) => ID_LIST_RE.test(x)) ? ids.join(', ') : undefined;
  }
  return undefined;
}
// What a setting is until it's set: off, the first choice, or empty text.
const optionDefault = (spec) => (!spec.type ? false : spec.type === 'choice' ? spec.choices[0][0] : '');

// The settings of the extensions a server has, as they're set: { extensionId: { key: value } } (true|false, a choice, or
// text). Settings of extensions it doesn't have, and ones this site doesn't know, aren't there.
export function extensionOptions(settings) {
  let saved = {};
  try { saved = JSON.parse(settings?.EXTENSION_OPTS || '{}') || {}; } catch { /* unreadable: all as they come */ }
  const out = {};
  for (const id of extensionList(settings)) {
    if (!EXTENSIONS[id].options) continue;
    out[id] = Object.fromEntries(Object.entries(EXTENSIONS[id].options).map(([key, spec]) => {
      const v = cleanOption(spec, saved?.[id]?.[key]);
      return [key, v === undefined ? optionDefault(spec) : v];
    }));
  }
  return out;
}
export const extensionOption = (settings, id, key) => extensionOptions(settings)[id]?.[key] === true;
