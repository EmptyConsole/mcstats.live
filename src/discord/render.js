// What the bot's messages look like: embeds, charts and emoji for the commands (src/discord/commands.js)
// and the feeds (src/discord/relay.js). Custom emoji come from the app (src/discord/emoji.js); the pictures
// are the pixel sprites, and the graphs are PNG charts Discord fetches itself (src/discord/chart.js).
import { barChartUrl, lineChartUrl } from './chart.js';
import { EM } from './emoji.js';
import { clip, color, dur, esc, hours, nameMd, plural, stamp } from './text.js';
import { compareVersions } from '../mod/modupdate.js';

export const NO_PINGS = { parse: [] };
export const LINK = 5; // button style: a link

export const linkButton = (label, url, emoji = null) => ({ type: 2, style: LINK, label, url, ...(emoji ? { emoji } : {}) });
export const row = (...components) => ({ type: 1, components });

const footer = (srv) => ({ text: `mcstats.live · ${clip(srv.name, 60)}${srv.season > 1 ? ` · Season ${srv.season}` : ''}` });
export const embedColor = (srv) => color(srv.settings.ACCENT);
const originOf = (srv) => new URL(srv.page).origin;
const hexOf = (srv) => (embedColor(srv) >>> 0).toString(16).padStart(6, '0').slice(-6);
// ?v= so Discord's image cache drops faces fetched wrong before. The name goes along for offline-mode servers,
// whose uuids Mojang doesn't know: then the face is looked up by name, like the dashboard's skins.
export const faceUrl = (srv, uuid, name) => {
  if (!uuid) return null;
  const id = String(uuid).replace(/-/g, '').toLowerCase();
  const n = /^[A-Za-z0-9_]{1,16}$/.test(name || '') ? `&n=${name}` : '';
  return `${originOf(srv)}/api/discord/head/${id}.png?v=4${n}`;
};
export const spriteUrl = (srv, name) => `${originOf(srv)}/api/discord/sprite/${name}.png`;
export const playerUrl = (srv, uuid) => (uuid ? `${srv.page}#/player/${uuid}` : srv.page);
const headOf = (srv, uuid, name) => faceUrl(srv, uuid, name) || spriteUrl(srv, 'player');

const chartName = (n) => String(n ?? '').replace(/[^A-Za-z0-9_.]/g, '').slice(0, 16) || 'Player';
const safeName = (n) => nameMd(n).replace(/\\_/g, '_');

// The line at the top of every embed. Discord shows an author's name as plain text, so a custom emoji in it
// would come out as its code (<:mcstats:…>): the logo is the icon instead.
function brand(srv) {
  return { name: 'mcstats.live', icon_url: spriteUrl(srv, 'mcstats') };
}

const STATE = {
  up: ['status_up', 'is up'],
  down: ['status_down', 'is offline'],
  paused: ['status_paused', 'is paused'],
  unknown: ['status_unknown', 'hasn’t been checked lately'],
};

function dot(em, status) {
  if (status === 'up') return em.emerald;
  const [name] = STATE[status] || STATE.unknown;
  return em[name];
}

// /online, and the one status message that stays edited in a channel.
export function onlineEmbed(srv, online, { today = null, teams = new Map(), live = false, em = EM } = {}) {
  const mark = dot(em, online.status);
  const words = (STATE[online.status] || STATE.unknown)[1];
  const of = online.max ? ` of ${online.max}` : '';
  const title = online.status === 'up'
    ? `${mark} ${srv.name}: ${online.online}${of} online`
    : `${mark} ${srv.name} ${words}`;
  const t = Date.now() / 1000;
  const lines = online.players.slice(0, 24).map((p) => {
    const team = teams.get(p.name.toLowerCase());
    const how = p.since ? dur(t - p.since) : 'online';
    return `**${nameMd(p.name)}** · ${how}${team ? ` · ${esc(team)}` : ''}`;
  });
  if (online.players.length > 24) lines.push(`and ${online.players.length - 24} more`);
  if (online.status === 'up' && online.online > online.players.length) lines.push(`and ${online.online - online.players.length} not named by the server`);
  if (online.status === 'up' && !online.online) lines.push('Nobody’s on right now.');
  const fields = [];
  if (online.status === 'up') fields.push({ name: `${em.grass} Online`, value: `**${online.online}**${of}`, inline: true });
  if (today) fields.push({ name: `${em.clock} Peak today`, value: `**${today.peak}**`, inline: true });
  if (srv.season > 1) fields.push({ name: 'Season', value: `**${srv.season}**`, inline: true });
  const desc = [lines.join('\n')];
  if (online.status === 'down' && online.status_api?.last?.ts) desc.push(`Last checked ${stamp(online.status_api.last.ts)}`);
  const embed = {
    author: brand(srv),
    title: clip(title, 256),
    description: clip(desc.filter(Boolean).join('\n\n'), 4000) || ' ',
    color: embedColor(srv),
    url: srv.page,
    footer: footer(srv),
    ...(fields.length ? { fields } : {}),
    ...(live ? { timestamp: new Date().toISOString() } : {}),
  };
  if (today?.values?.length) embed.image = { url: lineChartUrl(originOf(srv), today.values, embedColor(srv)) };
  return embed;
}

// One small card per person who's on, with their head. Kept to a handful so the message stays a page.
export function onlineFaces(srv, online, teams = new Map(), em = EM) {
  const t = Date.now() / 1000;
  return online.players.slice(0, 8).map((p) => {
    const team = teams.get(p.name.toLowerCase());
    const how = p.since ? `on for ${dur(t - p.since)}` : 'online now';
    return {
      title: clip(safeName(p.name), 256),
      url: playerUrl(srv, p.uuid),
      description: `${how}${team ? `\n${esc(team)}` : ''}`,
      color: embedColor(srv),
      thumbnail: { url: headOf(srv, p.uuid, p.name) },
    };
  });
}

// /server.
export function serverEmbed(srv, { online, today, week, stats = false, em = EM }) {
  const mark = dot(em, online.status);
  const words = (STATE[online.status] || STATE.unknown)[1];
  const state = online.status === 'up' ? `Up · ${online.online} online` : words.replace(/^is /, '').replace(/^./, (c) => c.toUpperCase());
  const bits = [`${mark} **${state}**`];
  if (srv.settings.MC_SERVER) bits.push(`\`${esc(srv.settings.MC_SERVER).replace(/\\/g, '')}\``);
  const fields = [];
  if (stats && today) fields.push({ name: `${em.clock} Peak today`, value: `**${today.peak}**`, inline: true });
  if (stats && week) {
    fields.push({ name: `${em.grass} This week`, value: `**${week.players}** ${week.players === 1 ? 'player' : 'players'}`, inline: true });
    fields.push({ name: `${em.clock} Played`, value: `**${hours(week.secs)}**`, inline: true });
  }
  const embed = {
    author: brand(srv),
    title: clip(`${srv.name}${srv.season > 1 ? ` · Season ${srv.season}` : ''}`, 256),
    url: srv.page,
    description: bits.join('\n'),
    color: embedColor(srv),
    footer: footer(srv),
    ...(fields.length ? { fields } : {}),
  };
  if (stats && today?.values?.length) embed.image = { url: lineChartUrl(originOf(srv), today.values, embedColor(srv)) };
  return embed;
}

const TAB = { playtime: 'Playtime', combat: 'Combat', advancements: 'Advancements' };
const TAB_EMOJI = { playtime: ['clock', '🕒'], combat: ['sword', '⚔'], advancements: ['star', '★'] };

const CAUSE_ICON = {
  melee: 'sword', shot: 'bow', explosion: 'tnt', fall: 'feather', fire: 'fire', lava: 'lava', drown: 'water',
  void: 'pearl', border: 'barrier', magic: 'potion', wither: 'wither', sonic: 'sculk', lightning: 'bolt',
  crush: 'anvil', suffocation: 'grass', starve: 'apple', freeze: 'snow', thorns: 'thorn', other: 'skull', player: 'sword',
};
const CAUSE_CHART = {
  melee: 'Mobs', shot: 'Shot', explosion: 'Blast', fall: 'Fall', fire: 'Fire', lava: 'Lava', drown: 'Drown',
  void: 'Void', border: 'Border', magic: 'Magic', wither: 'Wither', sonic: 'Warden', lightning: 'Bolt',
  crush: 'Crush', suffocation: 'Wall', starve: 'Starve', freeze: 'Freeze', thorns: 'Thorns', other: 'Other', player: 'Players',
};

// The item emoji for a death, from its cause and mob when we have them, otherwise from the sentence.
export function deathIcon(em, e) {
  // (the sentence begins with who died, and a player can have the word in their name)
  if (e.mob ? /creeper/i.test(e.mob) : !e.killer && /\bcreeper\b/i.test(String(e.text || '').replace(/^\S+/, ''))) return em.creeper;
  if (e.killer || /slain|was killed by/i.test(e.text || '')) return em.sword;
  if (e.cause && CAUSE_ICON[e.cause]) return em[CAUSE_ICON[e.cause]];
  const text = String(e.text || '');
  if (/shot|arrow/i.test(text)) return em.bow;
  if (/lava/i.test(text)) return em.lava;
  if (/burn|fire|flames/i.test(text)) return em.fire;
  if (/drown/i.test(text)) return em.water;
  if (/fell|fall|high place|ground/i.test(text)) return em.feather;
  if (/blew up|explod/i.test(text)) return em.tnt;
  if (/void|out of the world/i.test(text)) return em.pearl;
  if (/magic|potion|witch/i.test(text)) return em.potion;
  if (/wither/i.test(text)) return em.wither;
  if (/starv/i.test(text)) return em.apple;
  if (/froze|freeze/i.test(text)) return em.snow;
  if (/lightning/i.test(text)) return em.bolt;
  if (/sonic|warden/i.test(text)) return em.sculk;
  if (/thorn/i.test(text)) return em.thorn;
  if (/anvil|squashed|crush/i.test(text)) return em.anvil;
  return em.skull;
}

// /player and /me. tab: playtime (the default), combat or advancements.
export function playerEmbed(srv, c, tab = 'playtime', em = EM) {
  const head = [];
  if (c.team) head.push(esc(c.team));
  if (c.first_seen) head.push(`first seen ${stamp(c.first_seen, 'D')}`);
  head.push(c.online
    ? `${em.emerald} on now${c.since ? ` (${dur(Date.now() / 1000 - c.since)})` : ''}`
    : c.last_seen ? `last seen ${stamp(c.last_seen)}` : 'not seen lately');
  const fields = [];
  let chart = null;
  if (tab === 'combat' && c.combat) {
    fields.push(
      { name: `${em.sword} Kills`, value: `**${c.combat.kills}**`, inline: true },
      { name: `${em.skull} Deaths`, value: `**${c.combat.deaths}**`, inline: true },
      { name: `${em.diamond} KDR`, value: `**${kdr(c.combat.kills, c.combat.deaths)}**`, inline: true },
    );
    const causes = Object.entries(c.combat.causes).sort((a, b) => b[1] - a[1]).slice(0, 6);
    if (causes.length) {
      head.push('', causes.map(([k, n]) => `${deathIcon(em, { cause: k === 'player' ? 'melee' : k, killer: k === 'player' ? 'x' : null })} **${n}** ${k === 'player' ? 'by players' : labelCause(k)}`).join('\n'));
    }
    chart = barChartUrl(originOf(srv), ['Kills', 'Deaths'], [c.combat.kills, c.combat.deaths], embedColor(srv));
  } else if (tab === 'advancements' && c.advancements) {
    fields.push({ name: `${em.star} Done`, value: `**${c.advancements.count}** of ${c.advancements.of}`, inline: true });
    if (c.advancements.newest) head.push(`Newest: **${esc(c.advancements.newest.title)}** (${stamp(c.advancements.newest.at)})`);
    const left = Math.max(0, c.advancements.of - c.advancements.count);
    chart = barChartUrl(originOf(srv), ['Done', 'Left'], [c.advancements.count, left], embedColor(srv), { max: c.advancements.of || 1 });
  } else {
    fields.push(
      { name: `${em.clock} Season`, value: `**${hours(c.season_secs)}**${c.season_rank ? `\n#${c.season_rank} of ${c.season_players}` : ''}`, inline: true },
      { name: `${em.book} All time`, value: `**${hours(c.all_secs)}**`, inline: true },
    );
    if (c.combat) fields.push({ name: `${em.diamond} KDR`, value: `**${kdr(c.combat.kills, c.combat.deaths)}**\n${c.combat.kills} kills · ${c.combat.deaths} deaths`, inline: true });
    if (c.advancements) fields.push({ name: `${em.star} Advancements`, value: `**${c.advancements.count}** of ${c.advancements.of}`, inline: true });
    if (c.season_top) {
      const name = chartName(c.name);
      chart = barChartUrl(originOf(srv), [name, 'Top'], [c.season_secs / 3600, c.season_top / 3600], embedColor(srv), { unit: 'H', max: c.season_top / 3600 });
    }
  }
  return {
    author: brand(srv),
    title: clip(safeName(c.name), 256),
    url: playerUrl(srv, c.uuid),
    description: clip(head.filter((x) => x != null).join('\n'), 4000),
    color: embedColor(srv),
    footer: footer(srv),
    thumbnail: { url: headOf(srv, c.uuid, c.name) },
    fields,
    ...(chart ? { image: { url: chart } } : {}),
  };
}

function kdr(kills, deaths) {
  const k = Number(kills) || 0;
  const d = Number(deaths) || 0;
  if (!d) return k ? '∞' : '0';
  const n = k / d;
  return n >= 10 ? n.toFixed(1) : n.toFixed(2);
}

function labelCause(k) {
  const words = {
    melee: 'by mobs', shot: 'shot', explosion: 'explosions', fall: 'falling', fire: 'fire', lava: 'lava', drown: 'drowning',
    void: 'the void', border: 'the border', magic: 'magic', wither: 'wither', sonic: 'the warden', lightning: 'lightning',
    crush: 'crushed', suffocation: 'suffocation', starve: 'starving', freeze: 'freezing', thorns: 'thorns', other: 'other',
  };
  return words[k] || k;
}

// The tab buttons under a player card (stateless: the player and tab are in the custom_id).
export function playerButtons(srv, c, tab = 'playtime', em = EM) {
  const tabs = ['playtime', ...(c.combat ? ['combat'] : []), ...(c.advancements ? ['advancements'] : [])];
  const buttons = tabs.length > 1
    ? tabs.map((t) => {
      const [ename, unicode] = TAB_EMOJI[t];
      return { type: 2, style: t === tab ? 1 : 2, label: TAB[t], emoji: em.btn(ename, unicode), custom_id: `player:v1:${t}:${c.name}`, disabled: t === tab };
    })
    : [];
  return [row(...buttons, linkButton('View on mcstats.live', playerUrl(srv, c.uuid), em.btn('compass', '🧭')))];
}

export const TOP_WORDS = { playtime: 'Playtime', kills: 'Kills', deaths: 'Deaths', kd: 'KDR', advancements: 'Advancements' };
const TOP_ICON = { playtime: 'clock', kills: 'sword', deaths: 'skull', kd: 'diamond', advancements: 'star' };

function place(em, i) {
  if (i === 0) return em.rank1;
  if (i === 1) return em.rank2;
  if (i === 2) return em.rank3;
  return `\`${String(i + 1).padStart(2)}\``;
}

// /top. rows are [{ name, value (shown), n (a number for the bar) }], already ranked.
export function topEmbed(srv, by, periodWords, rows, page = 0, em = EM) {
  const start = page * 10;
  const shown = rows.slice(start, start + 10);
  const lines = shown.map((r, i) => `${place(em, start + i)} **${nameMd(r.name)}**  ${r.value}`);
  const icon = em[TOP_ICON[by]] || em.trophy;
  const names = shown.map((r) => chartName(r.name));
  const embed = {
    author: brand(srv),
    title: clip(`${icon} ${TOP_WORDS[by]} · ${periodWords} · ${srv.name}`, 256),
    url: srv.page,
    color: embedColor(srv),
    footer: footer(srv),
    description: lines.length ? clip(lines.join('\n'), 4000) : 'Nobody yet.',
  };
  if (names.length === shown.length && shown.some((r) => r.n > 0)) {
    embed.image = { url: barChartUrl(originOf(srv), names, shown.map((r) => r.n), embedColor(srv), {
      rank: start === 0,
      unit: by === 'playtime' ? 'H' : '',
      max: rows[0]?.n || 0,
    }) };
  }
  return embed;
}

export function topButtons(by, period, total, page) {
  const pages = Math.max(1, Math.ceil(Math.min(total, 50) / 10));
  const nav = pages > 1 ? [
    { type: 2, style: 2, label: '◀', custom_id: `top:v1:${by}:${period}:${page - 1}`, disabled: page <= 0 },
    { type: 2, style: 2, label: `${page + 1} / ${pages}`, custom_id: `top:v1:noop:${by}:${period}`, disabled: true },
    { type: 2, style: 2, label: '▶', custom_id: `top:v1:${by}:${period}:${page + 1}`, disabled: page >= pages - 1 },
  ] : [];
  return nav.length ? [row(...nav)] : [];
}

// /seen.
export function seenEmbed(srv, { name, uuid, online, since, last }, em = EM) {
  const who = safeName(name);
  const description = online
    ? `${em.emerald} **${nameMd(name)}** is on **${esc(srv.name)}** now${since ? `, for ${dur(Date.now() / 1000 - since)}` : ''}.`
    : `**${nameMd(name)}** was last on **${esc(srv.name)}** ${stamp(last)} (${stamp(last, 'f')}).`;
  return {
    author: brand(srv),
    title: clip(who, 256),
    url: playerUrl(srv, uuid),
    description,
    color: embedColor(srv),
    thumbnail: { url: headOf(srv, uuid, name) },
    footer: footer(srv),
  };
}

// /deaths. The lines keep their icons; the picture groups what did them.
export function deathsEmbed(srv, name, list, em = EM) {
  const lines = list.map((d) => `${deathIcon(em, d)} ${esc(d.text)} · ${stamp(d.ts)}`);
  const one = name && list[0]?.uuid && list.every((d) => d.name && d.name.toLowerCase() === name.toLowerCase());
  const counts = new Map();
  for (const d of list) {
    const key = d.killer ? 'Players' : (CAUSE_CHART[d.cause] || 'Other');
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const causes = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  return {
    author: brand(srv),
    title: clip(`${em.skull} Latest deaths${name ? ` · ${name}` : ''} · ${srv.name}`, 256),
    url: `${srv.page}#/combat`,
    color: embedColor(srv),
    description: lines.length ? clip(lines.join('\n'), 4000) : 'No deaths this season.',
    footer: footer(srv),
    thumbnail: { url: one ? headOf(srv, list[0].uuid, list[0].name) : spriteUrl(srv, 'skull') },
    ...(causes.length ? { image: { url: barChartUrl(originOf(srv), causes.map((c) => c[0]), causes.map((c) => c[1]), embedColor(srv), { max: causes[0][1] }) } } : {}),
  };
}

// One feed line for an event from the game (src/discord/relay.js).
export function eventLine(e, em = EM) {
  const line = eventText(e, em);
  // on a network, which of its servers it happened on (src/stats/backends.js)
  return e.where && e.kind !== 'season' ? `${line} · ${esc(e.where)}` : line;
}

function eventText(e, em) {
  const who = e.name ? `**${nameMd(e.name)}**` : '';
  switch (e.kind) {
    case 'join': return `▶ ${who} joined${e.online != null ? ` (${e.online} online)` : ''}`;
    case 'leave': return `◀ ${who} left${e.secs ? ` after ${dur(e.secs)}` : ''}`;
    case 'death': return `${deathIcon(em, e)} ${esc(e.text)}`;
    case 'advancement': return `${em.star} ${esc(e.text)}`;
    case 'server': return `${/stop|down|offline|clos/i.test(e.text) ? em.status_down : em.emerald} ${esc(e.text)}`;
    case 'season': return `**Season ${e.n}** has started`;
    default: return esc(e.text);
  }
}

// The daily summary.
export function digestEmbed(srv, d, em = EM) {
  const fields = [
    { name: `${em.grass} Players`, value: `**${d.players}**`, inline: true },
    { name: `${em.clock} Played`, value: `**${hours(d.secs)}**`, inline: true },
    { name: `${em.trophy} Peak`, value: `**${d.peak}**${d.peak_at ? ` at ${stamp(d.peak_at, 't')}` : ''}`, inline: true },
  ];
  const lines = [];
  if (d.top?.length) {
    lines.push(d.top.slice(0, 3).map((p, i) => `${place(em, i)} **${nameMd(p.name)}**  ${dur(p.secs)}`).join('\n'));
  }
  if (d.deaths != null) lines.push(`${em.skull} ${plural(d.deaths, 'death')}${d.top_killer ? ` · ${em.sword} most kills **${nameMd(d.top_killer.name)}** (${d.top_killer.kills})` : ''}`);
  const fresh = [];
  if (d.advancements) fresh.push(`${em.star} ${plural(d.advancements, 'advancement')}`);
  if (d.new_players.length) fresh.push(`${plural(d.new_players.length, 'new player')}: ${d.new_players.slice(0, 8).map(nameMd).join(', ')}`);
  if (fresh.length) lines.push(fresh.join(' · '));
  const embed = {
    author: brand(srv),
    title: clip(`Yesterday on ${srv.name}`, 256),
    url: srv.page,
    description: clip(lines.join('\n\n'), 4000) || 'A quiet day.',
    color: embedColor(srv),
    footer: footer(srv),
    fields,
  };
  if (d.values?.length) embed.image = { url: lineChartUrl(originOf(srv), d.values, embedColor(srv)) };
  if (d.top?.[0]) embed.thumbnail = { url: headOf(srv, d.top[0].uuid, d.top[0].name) };
  return embed;
}

// The daily post: the summary, with its icons, and a playtime picture scaled to that day's top.
export function digestEmbeds(srv, d, em = EM) {
  const embeds = [digestEmbed(srv, d, em)];
  const top = (d.top || []).filter((p) => p.secs > 0).slice(0, 8);
  const names = top.map((p) => chartName(p.name));
  if (top.length && names.length === top.length) {
    embeds.push({
      title: `${em.clock} Playtime`,
      color: embedColor(srv),
      image: { url: barChartUrl(originOf(srv), names, top.map((p) => p.secs / 3600), embedColor(srv), { rank: true, unit: 'H', max: top[0].secs / 3600 }) },
    });
  }
  return embeds;
}

// /mcstats help, once the guild is linked.
export function helpEmbed(srv, em = EM) {
  const s = srv.config.share;
  const lines = [
    `Linked to **${esc(srv.name)}**.`,
    '',
    '`/online` who’s on, with heads and today’s chart',
    '`/server` up or down, the day, this week',
    '`/dashboard` the link',
    ...(s.stats ? ['`/player` `/seen` `/top` `/me` stats, heads and bars'] : []),
    ...(s.deaths && srv.hasMod ? ['`/deaths` the latest deaths · `/top by:kills`'] : []),
    ...(srv.config.bridge.say !== 'off' ? ['`/say` send a message into the game'] : []),
    '`/mcstats connect` link your Discord account to your player',
    '`/mcstats status` `/mcstats setup` for people with Manage Server',
  ];
  return {
    author: brand(srv),
    title: 'mcstats.live',
    description: clip(lines.join('\n'), 4000),
    color: embedColor(srv),
    url: srv.page,
    thumbnail: { url: spriteUrl(srv, 'mcstats') },
  };
}

// A newer server mod, for /mcstats status: the dashboard's update notice (public/js/dashboard/app.js renderModUpdate and Admin →
// Mod and commands) in Discord's words. `u` is modUpdateNotice() from src/admin/admin.js; its `auto` says how the mod's
// update of itself is going: 'soon' (a mod from 2.15.0 is left a few minutes to do it), 'live', 'staged',
// 'downloading', 'failed', 'manual' or 'off'. Returns { lines, buttons, act }: act is whether an admin has
// something to do (download a jar or restart for an urgent one), which /mcstats help mentions.
const EDITION_WORDS = {
  fabric: { name: 'Fabric', folder: 'mods' },
  paper: { name: 'Paper', folder: 'plugins' },
  forge: { name: 'Forge', folder: 'mods' },
};
export function modUpdateNotice(srv, u) {
  if (!u) return null;
  const a = u.auto || null;
  const origin = originOf(srv);
  const changed = linkButton('What changed', `${srv.page}#/admin/mod`);
  const head = `${u.urgent ? '**Urgent mod update.** ' : '**Mod update.** '}`;
  if (a?.state === 'soon') {
    return { act: false, buttons: [changed], lines: [`⬆️ ${head}mcstats ${u.latest} is out. The server updates its mod (${u.current}) itself within a few minutes, without a restart: nothing to do.`] };
  }
  if (a?.state === 'live') {
    return { act: false, buttons: [changed], lines: [`⬆️ ${head}The server is starting mcstats ${u.latest} in place of ${u.current}, without a restart.`] };
  }
  if (a?.state === 'staged') {
    const itself = a.restart === 'when_empty';
    return {
      act: !!u.urgent && !itself,
      buttons: [changed],
      lines: [`⬆️ ${head}mcstats ${u.latest} is downloaded and in place of ${u.current}. It starts the next time the Minecraft server restarts`
        + (itself ? ', which the mod does by itself once nobody has been on for 5 minutes.'
          : u.urgent ? '. It fixes something serious, so restart soon.' : '; nothing else to do.')
        + (a.note ? ` It couldn’t start without a restart: ${esc(a.note)}.` : '')],
    };
  }
  const why = a?.state === 'downloading' ? ' The server is downloading it to update itself; to do it by hand instead:'
    : a?.state === 'failed' ? ` The server couldn’t update itself${a.error ? ` (${esc(clip(a.error, 200))})` : ''} and tries again later. To update it by hand:`
      : a?.state === 'manual' ? ` The server can’t update itself${a.error ? ` (${esc(clip(a.error, 200))})` : ''}. To update it:`
        : a?.state === 'off' ? ' Updating itself is off on this server (`auto_update=false` in mcstats-chat.properties). To update it:'
          : ' To update it:';
  const ed = EDITION_WORDS[u.edition];
  const how = ed && u.jar_url
    ? `download **${esc(u.jar)}** (for ${ed.name}), put it in the server’s \`${ed.folder}\` folder in place of the old mcstats jar, and restart the server. The config file stays as it is.`
    : 'download the jar for the server’s software (Paper’s goes in the `plugins` folder, Fabric’s and Forge’s in `mods`), put it in place of the old mcstats jar, and restart the server.';
  const jars = ed && u.jar_url ? [linkButton(`Download for ${ed.name}`, `${origin}${u.jar_url}`)]
    : Object.entries(u.jars || {}).filter(([e, j]) => EDITION_WORDS[e] && j?.url).map(([e, j]) => linkButton(`For ${EDITION_WORDS[e].name}`, `${origin}${j.url}`));
  return {
    act: true,
    buttons: [...jars, changed],
    lines: [
      `${u.urgent ? '⚠️' : '⬆️'} ${head}The server runs mcstats ${u.current}; ${u.latest} is out${u.behind > 1 ? ` (${u.behind} releases newer)` : ''}`
        + `${u.urgent ? ' and fixes something serious, so update it soon.' : '.'}${why} ${how}`,
      ...(u.urgent && u.urgent_why?.length ? [`Why it’s urgent: ${esc(clip(u.urgent_why.join(' · '), 300))}`] : []),
      ...(!a && compareVersions(u.current, '2.14.0') < 0 ? ['From 2.14.0 on, the mod can download new versions and start them itself, most of them without a restart, once it’s switched on under Admin → Mod on the dashboard.']
        : !a && !u.self_update ? ['Or let the mod do it: switch on Updates under Admin → Mod on the dashboard.'] : []),
    ],
  };
}
