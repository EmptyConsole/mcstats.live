// Admin → Server: the server's own details, changed from its dashboard.
//
//   GET  /api/admin/server   { name, slug, public, has_password, accent, tab_style, extensions, mod, can, … }
//   POST /api/admin/server   any of { name, accent, tab_style, about, layout, tz }  admins (tz: the time zone its
//                                                                               times are shown in, by location)
//                            and { icon: 'data:image/png;base64,…' | '' }     admins (a square PNG; '' removes it)
//                            and { join_link: 'new' | 'off' }                  admins: the link that lets players in
//                                                                               without the password (src/accounts/joinlink.js)
//                            and { commands_off: [ids], commands_fold: bool }  admins: which /mcstats commands are
//                                                                               off in game, and whether the Activity
//                                                                               page's commands box starts closed
//                                                                               (src/mod/commands.js)
//                            and { chat_link: { on, who, groups, cracked } }  admins: whether players can link their own
//                                                                               account to chat (src/accounts/chatlink.js)
//                            and { whispers: { on, send, receive, admins } }  admins: whispers to and from the website
//                                                                               (src/stats/whisper.js)
//                            and { pages: { chat_log, combat, liveview } }  admins: false switches that page off for everyone,
//                                                                               admins too (src/core/tenant.js pagesOff);
//                                                                               any of the three. Answered with pages_off
//                            and { slug, public, password + confirm }           owners
//                            and { indexable: bool }                            owners: let search engines index a
//                                                                               public server's pages (src/site/seo.js)
//                            and { mod_auto_update: bool }                      owners: let the mod download new
//                                                                               versions and put them in place of
//                                                                               itself (mod 2.14.0, src/live/link.js); off
//                                                                               unless switched on
//                            and { extension_options: { extension: { key: value } } }  admins: the settings of the extensions it
//                                                                               has (src/pages/extensions.js)
//                            and { extension_servers: { extension: [ids] | null } }  admins: which of a network's servers
//                                                                               an extension is for (null: all)
//                            and { group_source: 'luckperms' | 'classes' | 'hand' }  admins: where its players' groups
//                                                                               come from (src/stats/groups.js)
//                            and { group_use: { names, activity } }             admins: what they're used for
//                            and { team_source: '' | 'groups' | 'guilds' | 'classes' }  admins: with the Teams extension,
//                                                                               where its teams come from (src/stats/teamsync.js)
//                            and { tz_viewer: bool, tz_pick: bool }             admins: times in each viewer's own
//                                                                               zone, and whether viewers may pick one
//                            and { lang: '' | 'auto' | code }                    admins: the language its pages are in
//                                                                               (src/pages/lang.js)
//                            and { data_note: bool }                            admins: whether a leaderboard range
//                                                                               reaching back before the data says where
//                                                                               the data starts (on unless switched off)
//                            and { afk: bool }                                  admins: whether AFK time is recorded
//                                                                               and shown (src/stats/afk.js; on unless
//                                                                               switched off)
//                            and { afk_last: bool }                             admins: AFK players at the end of
//                                                                               Online now (on unless switched off)
//                            and { min_playtime: minutes | 0 }                  admins: leave players with less time on
//                                                                               the server than that out of the lists of
//                                                                               players (src/stats/hidden.js; 0 is off, as it
//                                                                               starts)
//                            and { extensions: [ids] }                              owners and admins (src/pages/extensions.js)
//
// It runs inside the server's Tenant object (src/core/tenant.js hands it over before the rest of the API), because
// what it changes lives in two places: the server's settings (in the object) and its row in the directory
// (name, address, join password).
//
// A new address moves the server: /<old> stops existing and cookies made for it no longer apply (they're
// Path=/<old>), so everyone joins again at the new one. Whoever changed it gets cookies for the new address
// with the answer. A new password ends every viewer session made with the old one; the same goes for them.
import { afkState } from '../stats/afk.js';
import { minPlaytime } from '../stats/hidden.js';

const MAX_MIN_PLAYTIME = 600; // ten hours: past that it would hide nearly everyone
import { cleanTz, json } from '../core/util.js';
import { canManage, loadPerms } from '../accounts/roles.js';
import { forgetSlug, publicNameTaken, serverById, setPublicFlag, slugProblem } from '../core/directory.js';
import {
  clearCookie, cookie, DAY, hashPassword, joinLinkPath, MAX_PASSWORD, MIN_PASSWORD, passwordStamp, serverPath, signToken, VIEW_DAYS,
} from '../accounts/session.js';
import { limit, tooMany } from '../core/limiter.js';
import { EXTENSIONS, extensionList, extensionOptions, extensionServers, hasExtension, cleanOption } from '../pages/extensions.js';
import { lookOf } from '../pages/look.js';
import { cleanLang, LANGS } from '../pages/lang.js';
import { MOD } from '../mod/modinfo.gen.js';
import { BANNER_BGS, iconFromDataUrl, layoutOf } from '../pages/layout.js';
import { cleanCommandsOff, commandsOf } from '../mod/commands.js';
import { tellCommands, tellSelfUpdate, tellWhispers } from '../live/link.js';
import { chatLinkOf, cleanChatLink } from '../accounts/chatlink.js';
import { listBackends, liveName } from '../stats/backends.js';
import { cleanWhispers, whisperRules } from '../stats/whisper.js';
import { cleanGroupUse, GROUP_SOURCES, groupSourceOf, groupUseOf, restartGroups, syncGroups } from '../stats/groups.js';
import { cleanTeamUse, syncTeams, TEAM_SOURCES, teamSourcesSeen, teamUseOf } from '../stats/teamsync.js';

// Why the address can't be changed, or null. The old shared mod token finds the first server by its address
// (LEGACY_SLUG), so that server stays put until it has a key of its own and the shared token is gone.
const slugLock = (t) => (t.settings.LEGACY === '1' && (t.env.CHAT_INGEST_TOKEN || '').length >= 32
  ? 'This server still takes the old shared mod token, which finds it by this address. Give it its own key on /new and delete the CHAT_INGEST_TOKEN secret first.'
  : null);

// The pages its admins can switch off, and the setting each is ('1': off).
const PAGE_SETTINGS = { chat_log: 'CHAT_LOG_OFF', combat: 'COMBAT_OFF', liveview: 'LIVEVIEW_OFF' };

// Liveview was switched on or off: its relays (one for each backend) look again at who may be there. Admins who are watching are
// let go of within seconds, by the relay's own check (src/live/liveview.js recheck).
async function tellRelays(env) {
  if (!env.LIVEVIEW) return;
  const ids = new Set(['', ...(await listBackends(env.DB)).map((b) => b.id)]);
  await Promise.all([...ids].map((b) => env.LIVEVIEW.get(env.LIVEVIEW.idFromName(liveName(b))).fetch('https://relay/demo/changed', { method: 'POST' })
    .catch((err) => console.error('liveview relays:', err.message))));
}

function state(t, row, perms, seen = { groups: false, guilds: false, classes: false }, afkAfter = null) {
  const look = lookOf(t.settings);
  return {
    // where its teams come from, and what there is to take them from (players' groups and guilds the mod has sent)
    team_source: t.settings.TEAM_SOURCE || '',
    team_sources: seen,
    // what the teams are used for: { names, activity, combat }
    team_use: teamUseOf(t.settings),
    // where its players' groups come from, 'luckperms', 'classes' or 'hand', and what they're used for (src/stats/groups.js)
    group_source: groupSourceOf(t.settings),
    group_use: groupUseOf(t.settings),
    name: row.name,
    slug: row.slug,
    public: t.settings.PUBLIC === '1',
    // search engines may index its pages: only ever on while it's public (src/site/seo.js)
    indexable: t.settings.PUBLIC === '1' && t.settings.INDEXABLE === '1',
    has_password: row.has_password !== 0,
    // the link that lets players in without typing the name and password (src/accounts/joinlink.js), as a path on this site; null when there's none
    join_link: t.joinLink() ? joinLinkPath(row.slug, t.joinLink()) : null,
    // the zone its times are shown in, by location ("America/Los_Angeles"). Only how times read: what's recorded is the same in any zone
    tz: t.settings.TZ_NAME || 'UTC',
    // whether every viewer sees times in their own browser's zone instead, and whether they may pick one in the footer
    tz_viewer: t.settings.TZ_VIEWER !== '0',
    tz_pick: t.settings.TZ_PICK !== '0',
    // the language its pages are in: '' English, 'auto' each viewer's own, or a code (src/pages/lang.js), and the choices
    lang: t.settings.LANG || '',
    langs: Object.entries(LANGS).filter(([code]) => code !== 'en'),
    accent: look.accent,
    tab_style: look.tabs,
    // the description and icon on its Activity page, and how its pages are laid out (src/pages/layout.js)
    about: t.settings.ABOUT || '',
    // what phones show instead: '' the description's first sentence
    about_short: t.settings.ABOUT_SHORT || '',
    icon: t.settings.ICON_AT ? `/api/icon?v=${t.settings.ICON_AT}` : null,
    // whether the owner shows that header: '1', '0', or '' for as it comes (shown once there's an icon)
    banner: t.settings.BANNER || '',
    // what's behind it: '' the plain card, or 'art', 'accent', 'night' (BANNER_BGS in src/core/tenant.js)
    banner_bg: t.settings.BANNER_BG || '',
    layout: layoutOf(t.settings),
    // whether a leaderboard range reaching back before the data says "Data starts …" rather than the season
    data_note: t.settings.DATA_NOTE !== '0',
    // whether AFK time is recorded and shown (src/stats/afk.js), and what the mod last said makes a player AFK (seconds
    // without input; null from a mod that doesn't report it)
    afk: t.settings.AFK !== '0',
    afk_after: afkAfter,
    // whether AFK players are at the end of Online now
    afk_last: t.settings.AFK_LAST !== '0',
    // the mod's config file as it comes, and where each edition keeps it, for the config file builder (Admin → Server),
    // which fills it in on the page; nothing is sent back (the key stays blank: it's only shown once, on /new)
    config_template: MOD.config_template,
    config_files: { fabric: MOD.config_file, paper: MOD.paper?.config_file, forge: MOD.forge?.config_file },
    // players with less time on the server than this many minutes are left out of its lists of players; 0 when that's off (src/stats/hidden.js)
    min_playtime: minPlaytime(t.settings) / 60,
    // which /mcstats commands are switched off, and whether the Activity page's commands box starts closed
    commands: commandsOf(t.settings),
    // whether players can link their own Minecraft account to chat from the website, and which (src/accounts/chatlink.js)
    chat_link: chatLinkOf(t.settings.CHAT_LINK),
    // whether people can whisper from the website and be whispered to there, and whether admins see every whisper (src/stats/whisper.js)
    whispers: whisperRules(t.settings.WHISPERS),
    // whether the mod may update itself (off unless its owners switched it on)
    mod_auto_update: t.settings.MOD_AUTO_UPDATE === '1',
    extensions: extensionList(t.settings),
    // on a network, the ones that are for some of its servers only: { extension: [backend ids] }
    extension_servers: extensionServers(t.settings),
    // the settings of the extensions it has, for its admins (Admin → Extensions): [{ extension, key, name, about, section?, type?,
    // choices?, max?, placeholder?, list?, under?, page?, link?, value }] (value: true|false, a choice, or text)
    extension_options: Object.entries(extensionOptions(t.settings)).flatMap(([extension, opts]) =>
      Object.entries(opts).map(([key, value]) => {
        const { name, about, section, type, choices, max, placeholder, list, tabName, under, page, link } = EXTENSIONS[extension].options[key];
        return { extension, key, name, about, ...(section && { section }), ...(under && { under }), ...(page && { page }), ...(link && { link }), ...(type && { type }), ...(choices && { choices }), ...(max && { max }), ...(placeholder && { placeholder }), ...(list && { list }), ...(tabName && { tab_name: tabName }), value };
      })),
    // what this sign-in may change: everyone here has the admin permission; owner (an owner or admin, src/accounts/roles.js
    // canManage) adds the address, password and visibility
    can: { owner: canManage(perms) },
    slug_locked: slugLock(t),
    // the mod this site offers (src/mod/modinfo.gen.js, read from mod/)
    mod: { version: MOD.version, jar: MOD.jar, jar_url: `/downloads/${MOD.jar}`, minecraft: MOD.minecraft_built, downloads: MOD.downloads },
    // the extensions it could have, for those who switch them (owners and admins)
    ...(canManage(perms) && { known_extensions: Object.entries(EXTENSIONS)
      .map(([id, a]) => ({ id, name: a.name, about: a.about, ...(a.options && { settings: true }), ...(a.everywhere && { everywhere: true }) })) }),
  };
}

export async function handleServerAdmin(t, request, url, who) {
  const env = t.serverEnv();
  const perms = await loadPerms(env, who);
  if (!who.email || !perms.admin) return json({ error: 'forbidden' }, 403);
  let row = await serverById(t.env, t.id);
  if (!row) return json({ error: 'not found' }, 404);
  if (request.method === 'GET') return json(state(t, row, perms, await teamSourcesSeen(env.DB), (await afkState(env)).after));
  if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return json({ error: 'wrong origin' }, 403);
  if (!(request.headers.get('Content-Type') || '').startsWith('application/json')) return json({ error: 'expected JSON' }, 415);
  let b;
  try {
    const raw = await request.text();
    if (raw.length > 100_000) return json({ error: 'too large' }, 413); // an icon is up to 64 KB, as base64
    b = JSON.parse(raw);
  } catch {
    return json({ error: 'bad json' }, 400);
  }
  if (!b || typeof b !== 'object') return json({ error: 'bad json' }, 400);
  // (the names from when extensions were add-ons, from a page loaded before the rename)
  if (b.addons !== undefined && b.extensions === undefined) b.extensions = b.addons;
  if (b.addon_options !== undefined && b.extension_options === undefined) b.extension_options = b.addon_options;
  const bad = (error, field) => json({ error, field }, 400);
  const owner = canManage(perms);
  const has = (k) => b[k] !== undefined && b[k] !== null;

  // ---- check everything first, so a refused change leaves nothing half done ----
  const patch = {};
  if (has('name')) {
    const name = String(b.name).trim().replace(/\s+/g, ' ');
    if (!name || name.length > 60) return bad('The name is 1 to 60 characters.', 'name');
    if (name !== row.name) patch.NAME = name;
  }
  if (has('tz')) {
    const tz = cleanTz(b.tz);
    if (!tz) return bad('Pick a time zone by place, like Europe/London.', 'tz');
    if (tz !== (t.settings.TZ_NAME || 'UTC')) patch.TZ_NAME = tz;
  }
  if (has('lang')) {
    const lang = cleanLang(b.lang);
    if (lang == null) return bad('Pick a language from the list.', 'lang');
    if (lang !== (t.settings.LANG || '')) patch.LANG = lang;
  }
  if (has('accent')) patch.ACCENT = String(b.accent);
  if (has('tab_style')) patch.TAB_STYLE = String(b.tab_style);
  if (has('team_source')) {
    if (!TEAM_SOURCES.includes(b.team_source)) return bad('Teams come from the roster, LuckPerms groups, MMOCore guilds or MMOCore classes.', 'team_source');
    if (b.team_source !== (t.settings.TEAM_SOURCE || '')) patch.TEAM_SOURCE = b.team_source;
  }
  const groupsWere = groupSourceOf(t.settings);
  if (has('group_source')) {
    const source = b.group_source === 'luckperms' ? '' : b.group_source;
    if (b.group_source === '' || !GROUP_SOURCES.includes(source)) return bad('Groups come from LuckPerms, MMOCore classes, or are set by hand.', 'group_source');
    if (source !== (t.settings.GROUP_SOURCE || '')) patch.GROUP_SOURCE = source;
  }
  if (has('group_use')) {
    const use = cleanGroupUse(b.group_use);
    if (use == null) return bad('Say which of names and activity the groups are used for.', 'group_use');
    patch.GROUP_USE = use;
  }
  if (has('team_use')) {
    const use = cleanTeamUse(b.team_use);
    if (use == null) return bad('Say which of names, activity and combat the teams are used for.', 'team_use');
    patch.TEAM_USE = use;
  }
  if (has('tz_viewer')) patch.TZ_VIEWER = b.tz_viewer === false || b.tz_viewer === '0' ? '0' : '';
  if (has('tz_pick')) patch.TZ_PICK = b.tz_pick === false || b.tz_pick === '0' ? '0' : '';
  if (has('data_note')) patch.DATA_NOTE = b.data_note === false || b.data_note === '0' ? '0' : '';
  if (has('min_playtime')) {
    const m = b.min_playtime === false ? 0 : Number(b.min_playtime);
    if (!Number.isInteger(m) || m < 0 || m > MAX_MIN_PLAYTIME) return bad(`The least playtime to be listed is a whole number of minutes, up to ${MAX_MIN_PLAYTIME}.`, 'min_playtime');
    patch.MIN_PLAYTIME = m ? String(m) : '';
  }
  if (has('afk')) patch.AFK = b.afk === false || b.afk === '0' ? '0' : '';
  if (has('afk_last')) patch.AFK_LAST = b.afk_last === false || b.afk_last === '0' ? '0' : '';
  if (has('banner')) patch.BANNER = b.banner === true || b.banner === '1' ? '1' : '0';
  if (has('banner_bg')) {
    if (b.banner_bg !== '' && !BANNER_BGS.includes(b.banner_bg)) return bad('The header backdrop is plain, the icon’s art, the accent color or night.', 'banner_bg');
    patch.BANNER_BG = b.banner_bg;
  }
  if (has('about')) patch.ABOUT = String(b.about);
  if (has('about_short')) patch.ABOUT_SHORT = String(b.about_short);
  if (has('layout')) {
    if (typeof b.layout !== 'object' || Array.isArray(b.layout)) return bad('That isn’t a layout.', 'layout');
    patch.LAYOUT = JSON.stringify(b.layout);
  }
  let commandsOff;
  if (has('commands_off')) {
    commandsOff = Array.isArray(b.commands_off) ? cleanCommandsOff(b.commands_off) : null;
    if (commandsOff == null) return bad('That isn’t a list of /mcstats commands.', 'commands_off');
    if (commandsOff !== (cleanCommandsOff(t.settings.COMMANDS_OFF) || '')) patch.COMMANDS_OFF = commandsOff;
    else commandsOff = undefined;
  }
  if (has('chat_link')) {
    patch.CHAT_LINK = cleanChatLink(b.chat_link);
    if (patch.CHAT_LINK == null) return bad('That isn’t a setting for players linking themselves.', 'chat_link');
  }
  if (has('whispers')) {
    patch.WHISPERS = cleanWhispers(b.whispers);
    if (patch.WHISPERS == null) return bad('That isn’t a setting for whispers.', 'whispers');
  }
  if (has('pages')) {
    const keys = typeof b.pages === 'object' && !Array.isArray(b.pages) ? Object.keys(b.pages) : [];
    if (!keys.length || keys.some((k) => !Object.hasOwn(PAGE_SETTINGS, k) || typeof b.pages[k] !== 'boolean')) return bad('Say which of the Chat log, Combat and Liveview pages are on.', 'pages');
    for (const k of keys) patch[PAGE_SETTINGS[k]] = b.pages[k] ? '' : '1';
  }
  let selfUpdate;
  if (has('mod_auto_update')) {
    selfUpdate = b.mod_auto_update === true || b.mod_auto_update === '1';
    if (selfUpdate !== (t.settings.MOD_AUTO_UPDATE === '1')) patch.MOD_AUTO_UPDATE = selfUpdate ? '1' : '';
    else selfUpdate = undefined;
  }
  if (has('commands_fold')) patch.COMMANDS_FOLD = b.commands_fold === false || b.commands_fold === '0' ? '0' : '';
  let icon;
  if (has('icon')) {
    if (b.icon === '') icon = null;
    else {
      const got = iconFromDataUrl(b.icon);
      if (got.error) return bad(got.error, 'icon');
      icon = got.bytes;
    }
  }

  const ownerOnly = ['slug', 'public', 'password', 'banner', 'indexable'].filter((k) => has(k) && b[k] !== '');
  if (ownerOnly.length && !owner) return json({ error: 'Only the server’s owners and admins can change its address, password, who can see it, whether search engines may index it, or whether the header shows.' }, 403);
  // it puts new code on their Minecraft server, so it's for the same people
  if (has('mod_auto_update') && !owner) return json({ error: 'Only the server’s owners and admins can choose whether the mod updates itself.' }, 403);

  const password = typeof b.password === 'string' ? b.password : '';
  if (password) {
    if (password.length < MIN_PASSWORD || password.length > MAX_PASSWORD) return bad(`The password is ${MIN_PASSWORD} to ${MAX_PASSWORD} characters.`, 'password');
    if (password !== b.confirm) return bad('The two passwords aren’t the same.', 'confirm');
  }
  if (has('public')) {
    const pub = b.public === true || b.public === '1';
    // a server can only be made private once it has a password to join with
    if (!pub && row.has_password === 0 && !password) return bad('Set a join password to make it private, so players can still get in.', 'password');
    if (pub !== (t.settings.PUBLIC === '1')) patch.PUBLIC = pub ? '1' : '';
  }
  // search engines: only a public server, and a server made private stops being indexable (so making it public
  // again later doesn't put it back in search without being asked)
  const willBePublic = 'PUBLIC' in patch ? patch.PUBLIC === '1' : t.settings.PUBLIC === '1';
  let indexable = null;
  if (has('indexable')) {
    const on = b.indexable === true || b.indexable === '1';
    if (on && !willBePublic) return bad('Only a public server can be shown in search engines. Make it public first.', 'indexable');
    indexable = on;
  } else if (!willBePublic && t.settings.INDEXABLE === '1') indexable = false;
  if (indexable !== null && indexable !== (t.settings.INDEXABLE === '1')) patch.INDEXABLE = indexable ? '1' : '';
  let slug = null;
  if (has('slug') && String(b.slug).trim().toLowerCase() !== row.slug) {
    slug = String(b.slug).trim().toLowerCase();
    const locked = slugLock(t);
    if (locked) return bad(locked, 'slug');
    const problem = slugProblem(slug);
    if (problem) return bad(problem, 'slug');
    if (await t.env.DIRECTORY.prepare('SELECT 1 FROM servers WHERE slug = ?').bind(slug).first()) return json({ error: 'That address is taken. Pick another.', field: 'slug' }, 409);
    const lim = await limit(t.env, [[`move:${t.id}`, 5, 86400]]);
    if (!lim.ok) return tooMany(lim.retry);
  }
  // a public server's name is its own: with no password, /join finds it by the name alone (src/core/directory.js)
  if (willBePublic && (patch.NAME || 'PUBLIC' in patch)) {
    const taken = await publicNameTaken(t.env, patch.NAME || row.name, t.id);
    if (taken) return json({ error: taken, field: patch.NAME ? 'name' : 'public' }, 409);
  }
  if (has('extensions')) {
    if (!Array.isArray(b.extensions) || b.extensions.some((id) => !EXTENSIONS[id])) return bad('That isn’t an extension this site has.');
    // owners and admins switch them
    const now = new Set(extensionList(t.settings)), want = new Set(b.extensions);
    const changed = Object.keys(EXTENSIONS).filter((id) => now.has(id) !== want.has(id));
    if (changed.length && !owner) return json({ error: 'forbidden' }, 403);
  }
  // an extension's options: only of an extension the server has (or is being given in this same change)
  if (has('extension_options')) {
    const o = b.extension_options;
    const on = new Set(has('extensions') ? b.extensions : extensionList(t.settings));
    const ok = o && typeof o === 'object' && !Array.isArray(o) && Object.entries(o).every(([id, opts]) => on.has(id) && opts && typeof opts === 'object'
      && Object.entries(opts).every(([key, v]) => EXTENSIONS[id]?.options?.[key] && cleanOption(EXTENSIONS[id].options[key], v) !== undefined));
    if (!ok) return bad('One of the extension settings isn’t one it can take (too long, or not a list of ids).', 'extension_options');
  }
  // which servers of a network they're for
  if (has('extension_servers')) {
    const o = b.extension_servers;
    const on = new Set(has('extensions') ? b.extensions : extensionList(t.settings));
    const known = new Set((await listBackends(env.DB)).map((x) => x.id));
    const ok = o && typeof o === 'object' && !Array.isArray(o) && Object.entries(o).every(([id, list]) => on.has(id) && !EXTENSIONS[id].everywhere
      && (list === null || (Array.isArray(list) && list.length && list.length <= known.size && list.every((x) => known.has(x)))));
    if (!ok) return bad('Pick at least one of the network’s servers for each extension, or all of them.', 'extension_servers');
  }
  if (has('join_link') && b.join_link !== 'new' && b.join_link !== 'off') return bad('expected join_link: "new" or "off"', 'join_link');

  // ---- then change it ----
  if (Object.keys(patch).length) {
    const out = await t.updateSettings(patch);
    if (out.error) {
      const field = patch.ACCENT !== undefined && /accent/i.test(out.error) ? 'accent' : /short description/.test(out.error) ? 'about_short' : /description/.test(out.error) ? 'about' : /layout/.test(out.error) ? 'layout' : undefined;
      return bad(out.error, field);
    }
  }
  // the mod takes the commands away as soon as it hears (and hears again whenever it connects)
  let told;
  if (commandsOff !== undefined) {
    told = await tellCommands(env, commandsOff.split(',').filter(Boolean));
    console.log(`server: ${who.email} set the /mcstats commands switched off on ${row.slug} to [${commandsOff}]${told ? '' : ' (the mod isn’t connected)'}`);
  }
  if (has('pages')) {
    console.log(`server: ${who.email} set pages on ${row.slug}: ${JSON.stringify(b.pages)}`);
    // the Chat log's also decides whether there are whispers, which the mod is told; and Liveview's visitors go at once
    if ('CHAT_LOG_OFF' in patch) await tellWhispers(env);
    if ('LIVEVIEW_OFF' in patch) t.ctx.waitUntil(tellRelays(env));
  }
  if ('WHISPERS' in patch) {
    await tellWhispers(env);
    console.log(`server: ${who.email} set whispers on ${row.slug} to [${patch.WHISPERS}]`);
  }
  // a connected mod hears at once: offered the newer jar, or no longer
  let selfTold;
  if (selfUpdate !== undefined) {
    selfTold = await tellSelfUpdate(env, selfUpdate);
    console.log(`server: ${who.email} ${selfUpdate ? 'let the mod update itself on' : 'stopped the mod updating itself on'} ${row.slug}${selfTold ? '' : ' (the mod isn’t connected)'}`);
  }
  if (icon !== undefined) await t.setIcon(icon);
  if (has('join_link')) {
    await t.setJoinLink(b.join_link === 'new');
    console.log(`server: ${who.email} ${b.join_link === 'new' ? 'made a new join link for' : 'turned off the join link of'} ${row.slug}`);
  }
  if (has('extensions')) await t.setExtensions(b.extensions);
  // (groups from LuckPerms are the LuckPerms extension's, so choosing them switches it on)
  if (b.group_source === 'luckperms' && !hasExtension(t.settings, 'luckperms')) await t.setExtensions([...extensionList(t.settings), 'luckperms']);
  if (has('extension_options')) await t.setExtensionOptions(b.extension_options);
  if (has('extension_servers')) t.setExtensionServers(b.extension_servers);
  const sets = [];
  if (patch.NAME) sets.push(t.env.DIRECTORY.prepare('UPDATE servers SET name = ? WHERE id = ?').bind(patch.NAME, t.id));
  if ('PUBLIC' in patch) sets.push(setPublicFlag(t.env, t.id, patch.PUBLIC === '1'));
  if ('INDEXABLE' in patch) {
    sets.push(t.env.DIRECTORY.prepare('UPDATE servers SET indexable = ? WHERE id = ?').bind(patch.INDEXABLE ? 1 : 0, t.id));
    console.log(`server: ${who.email} ${patch.INDEXABLE ? 'let search engines index' : 'stopped search engines indexing'} ${row.slug}`);
  }
  if (password) {
    const h = await hashPassword(password);
    sets.push(t.env.DIRECTORY.prepare('UPDATE servers SET join_salt = ?, join_hash = ?, join_iter = ?, has_password = 1 WHERE id = ?').bind(h.join_salt, h.join_hash, h.join_iter, t.id));
  }
  const cookies = [];
  if (slug) {
    try {
      await t.env.DIRECTORY.batch([...sets.splice(0), t.env.DIRECTORY.prepare('UPDATE servers SET slug = ? WHERE id = ?').bind(slug, t.id)]);
    } catch (err) {
      if (/UNIQUE/i.test(String(err?.message))) return json({ error: 'That address is taken. Pick another.', field: 'slug' }, 409);
      throw err;
    }
    t.put('SLUG', slug);
    t.load();
    forgetSlug(slug);
    cookies.push(clearCookie('mcs_view', serverPath(row.slug)));
    console.log(`server: ${who.email} moved ${row.slug} to ${slug}`);
  }
  if (sets.length) await t.env.DIRECTORY.batch(sets);
  if (password) await t.accessChanged();
  forgetSlug(row.slug);
  if (password) console.log(`server: ${who.email} set a new join password for ${slug || row.slug}`);

  row = await serverById(t.env, t.id);
  if (slug || password) {
    // the old cookies stopped applying (another path, or the old password's stamp): new ones for whoever did this
    const now = Math.floor(Date.now() / 1000);
    const path = serverPath(row.slug);
    cookies.push(cookie('mcs_view', await signToken(t.env, { k: 'view', s: t.id, p: passwordStamp(row), x: now + VIEW_DAYS * DAY }), { path, maxAge: VIEW_DAYS * DAY }));
  }
  const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  for (const c of cookies) headers.append('Set-Cookie', c);
  // groups and teams from the game: in step with it at once
  const groupsNow = groupSourceOf(t.settings);
  if (groupsNow !== groupsWere) {
    const change = groupsWere !== 'hand' && groupsNow !== 'hand' ? restartGroups : syncGroups;
    await change(t.serverEnv()).catch((err) => console.error('groups:', err.message));
  }
  if (patch.TEAM_SOURCE || has('extensions')) await syncTeams(t.serverEnv()).catch((err) => console.error('teams:', err.message));
  return new Response(JSON.stringify({ ...state(t, row, perms, await teamSourcesSeen(env.DB), (await afkState(env)).after), pages_off: await t.pagesOff(), ...(slug && { moved: serverPath(row.slug) }), ...(told !== undefined && { commands_told: told }), ...(selfTold !== undefined && { mod_told: selfTold }) }), { headers });
}
