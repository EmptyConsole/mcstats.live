// The MMOCore extension's part in the Worker (the rest of the extension is extension.js and extension.css here): each player's
// level, class, professions, attributes, stats and skills, kept and read back for the dashboard.
//
// It's bundled into the Worker through src/pages/extensions.js (`server`), and kept out of the site's public files by
// public/.assetsignore. The Worker asks it at two places:
//   gear(db, reports, backend)  every gear upload from the server mod (backend: which server of a network it's from), whether
//                      or not the extension is on (so switching it on shows what was already reported): statements to keep
//                      the RPG profiles in it
//   routes             its own API, answered only where the extension is switched on (src/core/api.js)
//
// The server mod (2.5.0, the Paper plugin with PlaceholderAPI) sends an `rpg` profile with each player's gear
// report, read from MMOCore's placeholders (%mmocore_level%, %mmocore_class%, %mmocore_profession_<id>% …) and
// any of the server owner's own (mcstats-rpg.properties). It's kept apart from the gear, in the server's database
// (the tables are made with the rest, src/core/schema.js v8 and v40), each row with the server of a network it's from:
//   rpg_backends  each player's latest profile on each server
//   rpg_history  a row whenever their level, class or one of their profession levels changed: their level over
//                time, and the RPG tab's recent level-ups
//   rpg_money_backends  their money at the end of each hour they were on (mod 2.9.0: Vault's balance, Sky Banker's bank,
//                the owner's own currencies), for their money over time (schema v9)
//
//   GET /api/rpg/player?name=<name>   { rpg: { ts, …profile } | null, history: [[ts, level, class, { prof: level }]] }
//   GET /api/rpg/summary              everyone's at once, for the RPG tab (not with the "No RPG tab" option)

import { canonName, canonUuid, playerGroup } from '../../../src/stats/aliases.js';
import { goesWith } from '../../../src/stats/backends.js';
import { notHidden } from '../../../src/stats/hidden.js';
import { json } from '../../../src/core/util.js';
import { noteGuilds } from '../../../src/stats/teamsync.js';

const ID_RE = /^[A-Za-z0-9_.:+-]{1,48}$/;
const ITEM_RE = /^[a-z0-9_.:/-]{1,64}$/;
const COLOR_RE = /^#[0-9a-f]{6}$/i;
const NAME_RE = /^[A-Za-z0-9_.]{1,20}$/;
const HISTORY_ROWS = 2000; // per player, the newest

const text = (s, max) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]|§[0-9a-fk-orx]/gi, '').trim().slice(0, max) : '');
const num = (v, lim = 1e15) => (Number.isFinite(v) && Math.abs(v) <= lim ? Math.round(v * 1000) / 1000 : null);
const int = (v, lim = 1e9) => (Number.isFinite(v) && Math.abs(v) <= lim ? Math.round(v) : null);
const pct = (v) => (Number.isFinite(v) ? Math.max(0, Math.min(100, Math.round(v * 10) / 10)) : null);
const id = (v) => (typeof v === 'string' && ID_RE.test(v) ? v : null);
// an object with only the keys that came through
const some = (o) => {
  const out = Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== '' && v !== undefined));
  return Object.keys(out).length ? out : null;
};

// The profile as the mod sends it (mod/README.md), re-checked; null when there's nothing in it.
function cleanRpg(r) {
  if (!r || typeof r !== 'object') return null;
  const out = {};
  out.src = r.src === 'mmocore' ? 'mmocore' : 'custom';
  const level = int(r.level, 1e6);
  if (level !== null && level >= 0) out.level = level;
  for (const k of ['exp', 'next']) { const v = num(r[k]); if (v !== null && v >= 0) out[k] = v; }
  if (pct(r.pct) !== null) out.pct = pct(r.pct);
  const c = r.class;
  if (c && typeof c === 'object') {
    const cls = some({
      id: id(typeof c.id === 'string' ? c.id.toLowerCase() : null),
      name: text(c.name, 40),
      color: typeof c.color === 'string' && COLOR_RE.test(c.color) ? c.color.toLowerCase() : null,
      icon: typeof c.icon === 'string' && ITEM_RE.test(c.icon) ? c.icon.replace(/^minecraft:/, '') : null,
      max: int(c.max, 1e6),
    });
    if (cls && (cls.id || cls.name)) out.class = cls;
  }
  const mana = text(r.mana_name, 24);
  if (mana) out.mana_name = mana;
  if (r.res && typeof r.res === 'object') {
    const res = some(Object.fromEntries(['health', 'mana', 'stamina', 'stellium'].map((k) => [k, num(r.res[k], 1e9)])));
    if (res) out.res = res;
  }
  if (r.points && typeof r.points === 'object') {
    const points = some(Object.fromEntries(['skill', 'class', 'attribute', 'reallocation', 'skill_tree'].map((k) => [k, int(r.points[k], 1e6)])));
    if (points) out.points = points;
  }
  const list = (v, max, f) => (Array.isArray(v) ? v.slice(0, max).map(f).filter(Boolean) : []);
  const attrs = list(r.attrs, 24, (a) => a && id(a.id) && some({ id: a.id, name: text(a.name, 32) || null, v: num(a.v, 1e6), spent: int(a.spent, 1e6), max: int(a.max, 1e6) }));
  if (attrs.length) out.attrs = attrs;
  const profs = list(r.profs, 32, (p) => p && id(p.id) && some({ id: p.id.toLowerCase(), name: text(p.name, 32) || null, level: int(p.level, 1e6), pct: pct(p.pct), exp: num(p.exp), next: num(p.next) }));
  if (profs.length) out.profs = profs;
  if (r.stats && typeof r.stats === 'object' && !Array.isArray(r.stats)) {
    const stats = {};
    for (const [k, v] of Object.entries(r.stats).slice(0, 64)) {
      const key = typeof k === 'string' && /^[a-z0-9_]{1,48}$/i.test(k) ? k.toLowerCase() : null;
      if (key && num(v, 1e12) !== null) stats[key] = num(v, 1e12);
    }
    if (Object.keys(stats).length) out.stats = stats;
  }
  const skills = list(r.skills, 12, (s) => s && (text(s.name, 40) || id(s.id)) && some({ slot: int(s.slot, 99), id: id(s.id), name: text(s.name, 40) || null, level: int(s.level, 1e5) }));
  if (skills.length) out.skills = skills;
  if (r.guild && typeof r.guild === 'object') {
    const guild = some({ name: text(r.guild.name, 40), tag: text(r.guild.tag, 12) });
    if (guild?.name) out.guild = guild;
  }
  const party = list(r.party, 12, (n) => (typeof n === 'string' && NAME_RE.test(n) ? n : null));
  if (party.length) out.party = party;
  if (r.quest && typeof r.quest === 'object') {
    const quest = some({ name: text(r.quest.name, 60), progress: text(r.quest.progress, 40), objective: text(r.quest.objective, 120) });
    if (quest?.name) out.quest = quest;
  }
  const extra = list(r.extra, 16, (e) => e && text(e.label, 32) && text(e.value, 64) !== '' && { label: text(e.label, 32), value: text(e.value, 64) });
  if (extra.length) out.extra = extra;
  const money = list(r.money, 10, cleanCurrency);
  if (money.length) out.money = money;
  const collections = cleanCollections(r.collections);
  if (collections) out.collections = collections;
  return Object.keys(out).length > 1 ? out : null;
}

// One currency (mod 2.9.0): { id, name, v, t?, total?: false, bank? }. bank is Sky Banker's account: its name, level,
// limit, the space left, how full it is (%), when interest is next paid, and the next upgrade's cost (or max: true).
const CURRENCY_ID = /^[a-z0-9_]{1,16}$/;
function cleanCurrency(c) {
  if (!c || typeof c !== 'object' || typeof c.id !== 'string' || !CURRENCY_ID.test(c.id) || num(c.v) === null) return null;
  const out = { id: c.id, name: text(c.name, 32) || c.id, v: num(c.v) };
  const shown = text(c.t, 32);
  if (shown) out.t = shown;
  if (c.total === false) out.total = false;
  const b = c.bank;
  if (b && typeof b === 'object') {
    const bank = some({
      account: text(b.account, 40), level: int(b.level, 1000), limit: num(b.limit), space: num(b.space),
      progress: pct(b.progress), interest: text(b.interest, 24), upgrade: b.max === true ? null : num(b.upgrade),
      max: b.max === true ? true : null,
    });
    if (bank) out.bank = bank;
  }
  return out;
}
// { currency id: amount }
const moneyOf = (p) => Object.fromEntries((p.money || []).map((c) => [c.id, c.v]));

// Collections (mod 2.9.0; Wystern Collections' placeholders): { cats: [{ id, items: [{ id, name?, l, a, n?, p?, m? }] }],
// tiers?, started?, maxed?, total?, rank? }: each collection's level, amount, the next level's requirement, how far
// to it (%), and the highest level.
const COLL_ID = /^[a-z0-9_]{1,48}$/;
function cleanCollections(c) {
  if (!c || typeof c !== 'object' || !Array.isArray(c.cats)) return null;
  let n = 0;
  const cats = [];
  for (const cat of c.cats.slice(0, 16)) {
    if (!cat || typeof cat.id !== 'string' || !COLL_ID.test(cat.id) || !Array.isArray(cat.items)) continue;
    const items = [];
    for (const it of cat.items) {
      if (++n > 200) break;
      if (!it || typeof it.id !== 'string' || !COLL_ID.test(it.id)) continue;
      const one = some({ id: it.id, name: text(it.name, 40) || null, l: int(it.l, 1e4), a: num(it.a), n: num(it.n), p: pct(it.p), m: int(it.m, 1e4) });
      if (one && (one.l != null || one.a != null)) items.push(one);
    }
    if (items.length) cats.push({ id: cat.id, items });
  }
  if (!cats.length) return null;
  const totals = some({ tiers: int(c.tiers, 1e6), started: int(c.started, 1e6), maxed: int(c.maxed, 1e6), total: int(c.total, 1e6), rank: int(c.rank, 1e7) });
  return { cats, ...totals };
}
// { collection id: amount }, and the tiers (levels) unlocked across them
const collAmounts = (c) => Object.fromEntries((c?.cats || []).flatMap((cat) => cat.items.filter((it) => Number.isFinite(it.a)).map((it) => [it.id, it.a])));
const collTiers = (c) => (Number.isFinite(c?.tiers) ? c.tiers : (c?.cats || []).reduce((t, cat) => t + cat.items.reduce((u, it) => u + (it.l || 0), 0), 0));

// What a history row remembers of a profile: its level, class and each profession's level.
const profLevels = (p) => Object.fromEntries((p.profs || []).filter((x) => Number.isInteger(x.level)).map((x) => [x.id, x.level]));

// Statements to keep these players' profiles: [{ name, uuid, ts (seconds), rpg }]. A history row is added when
// the level, class or a profession level differs from what was last kept (or there was nothing yet).
async function storeRpg(db, reports, backend) {
  if (!reports.length) return [];
  const names = reports.map((r) => r.name);
  const { results } = await db.prepare(`SELECT name, ts, level, class, data FROM rpg_backends WHERE backend = ? AND name IN (${names.map(() => '?').join(', ')})`).bind(backend, ...names).all();
  const had = new Map(results.map((r) => [r.name, r]));
  const out = [];
  for (const { name, uuid, ts, rpg } of reports) {
    const old = had.get(name);
    if (old && old.ts > ts) {
      // an older report arriving late: its hour's money is still worth having, if that hour has none yet
      if (rpg.money) out.push(db.prepare('INSERT OR IGNORE INTO rpg_money_backends (name, backend, hour, data) VALUES (?, ?, ?, ?)').bind(name, backend, Math.floor(ts / 3600) * 3600, JSON.stringify(moneyOf(rpg))));
      continue;
    }
    const cls = rpg.class?.id || rpg.class?.name || null;
    const profs = profLevels(rpg);
    let oldProfs = {};
    try { oldProfs = old ? profLevels(JSON.parse(old.data)) : {}; } catch { /* unreadable: counts as changed */ }
    const changed = !old || old.level !== (rpg.level ?? null) || old.class !== cls
      || Object.entries(profs).some(([k, v]) => oldProfs[k] !== v);
    out.push(db.prepare(
      `INSERT INTO rpg_backends (name, uuid, ts, level, class, data, backend) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
       ON CONFLICT(name, backend) DO UPDATE SET uuid = excluded.uuid, ts = excluded.ts, level = excluded.level, class = excluded.class, data = excluded.data`
    ).bind(name, uuid, ts, rpg.level ?? null, cls, JSON.stringify(rpg), backend));
    if (changed) out.push(db.prepare('INSERT INTO rpg_history (name, ts, level, class, profs, backend) VALUES (?, ?, ?, ?, ?, ?)').bind(name, ts, rpg.level ?? null, cls, JSON.stringify(profs), backend));
    // their money this hour (the last report in the hour stands)
    if (rpg.money) {
      out.push(db.prepare('INSERT INTO rpg_money_backends (name, hour, data, backend) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(name, hour, backend) DO UPDATE SET data = excluded.data')
        .bind(name, Math.floor(ts / 3600) * 3600, JSON.stringify(moneyOf(rpg)), backend));
    }
  }
  return out;
}

// GET /api/rpg/player?name=…: one player's profile (their newest account's) and the history of all of their accounts.
async function rpgPlayer(env, url, { opts, where }) {
  const db = env.DB;
  const name = url.searchParams.get('name') || '';
  if (!NAME_RE.test(name)) return json({ error: 'bad name' }, 400);
  const group = await playerGroup(db, { name });
  if (!group) return json({ rpg: null, history: [] });
  if (await db.prepare('SELECT 1 FROM hidden_players WHERE name = ?').bind(group.name).first()) return json({ error: 'not found' }, 404);
  const marks = group.names.map(() => '?').join(', ');
  const [latest, hist, cash] = await db.batch([
    db.prepare(`SELECT ts, data, backend FROM rpg_backends WHERE name IN (${marks})${where('backend')} ORDER BY ts DESC LIMIT 1`).bind(...group.names),
    db.prepare(`SELECT ts, level, class, profs, backend FROM rpg_history WHERE name IN (${marks})${where('backend')} ORDER BY ts DESC LIMIT ${HISTORY_ROWS}`).bind(...group.names),
    // their money over the last 90 days, by the hour (their accounts' hours together: the newest wins)
    db.prepare(`SELECT hour, data, backend FROM rpg_money_backends WHERE name IN (${marks}) AND hour >= ?${where('backend')} ORDER BY hour DESC LIMIT 6600`).bind(...group.names, Math.floor(Date.now() / 1000) - 90 * 86400),
  ]);
  let rpg = null;
  const row = latest.results[0];
  if (row) try { rpg = { ts: row.ts, ...JSON.parse(row.data) }; } catch { /* unreadable */ }
  if (rpg && opts.noguilds) { delete rpg.guild; delete rpg.party; }
  if (rpg && opts.noquest) delete rpg.quest;
  if (rpg && opts.nomoney) delete rpg.money;
  if (rpg && opts.nocollections) delete rpg.collections;
  // [[hour, { currency id: amount }]], oldest first
  const money = [];
  if (!opts.nomoney) {
    const hours = new Map();
    for (const m of cash.results) {
      // (on a network, the money on the server their profile is from: another's is other money)
      if (hours.has(m.hour) || (row && !goesWith(m, row.backend))) continue;
      try { hours.set(m.hour, JSON.parse(m.data)); } catch { /* unreadable: skip that hour */ }
    }
    money.push(...[...hours].sort((a, b) => a[0] - b[0]));
  }
  const history = hist.results.filter((h) => !row || goesWith(h, row.backend)).reverse().map((h) => {
    let profs = {};
    try { profs = JSON.parse(h.profs || '{}'); } catch { /* none */ }
    return [h.ts, h.level, h.class, profs];
  });
  // where they rank for each currency (and the total), among everyone with a profile: { id: [rank, of] }
  let ranks = null;
  if (rpg?.money?.length) {
    const { results } = await db.prepare(`SELECT name, data FROM rpg_backends WHERE backend = ? AND ${notHidden('name')} LIMIT 5000`).bind(row.backend).all();
    const mine = new Set(group.names.map((n) => n.toLowerCase()));
    const totalOf = (list) => list.filter((c) => c.total !== false).reduce((t, c) => t + c.v, 0);
    const others = [];
    for (const r of results) {
      if (mine.has(String(r.name).toLowerCase())) continue;
      try { const m = JSON.parse(r.data).money; if (m?.length) others.push(m); } catch { /* unreadable: not counted */ }
    }
    ranks = {};
    for (const c of rpg.money) {
      const theirs = others.map((m) => m.find((x) => x.id === c.id)?.v).filter(Number.isFinite);
      ranks[c.id] = [1 + theirs.filter((v) => v > c.v).length, theirs.length + 1];
    }
    const total = totalOf(rpg.money);
    ranks.total = [1 + others.filter((m) => totalOf(m) > total).length, others.length + 1];
  }
  return json({ rpg, history, money, ...(ranks && { ranks }) });
}

// GET /api/rpg/summary: everyone's latest profile (a player's accounts as one, their newest), and the last level-ups.
//   { players: [{ name, uuid, ts, level, pct, class: {…}, profs: { id: level }, guild? }],
//     levels_7d: levels gained by everyone in the last 7 days,
//     classes: { id: { name, color, icon } }, profs: { id: name },
//     recent: [{ name, uuid, ts, level?: [from, to], class?: [from, to], profs?: [[id, level]] }] (one per update),
//     money: { id: { name, total } } the currencies anyone has (players' own are players[].money: { id: amount }),
//     collections: [{ id, items: [{ id, name }] }] the collections anyone has, by category (players' own are
//       players[].coll: { id: amount }, with players[].tiers), and each player's profsum: their profession levels added up,
//     guilds: [{ name, tag, members, level }] (unless guilds are left out) }
async function rpgSummary(env, url, { opts, where }) {
  if (opts.notab) return json({ error: 'not found' }, 404);
  const db = env.DB;
  const main = canonName('r.name');
  const noGuilds = !!opts.noguilds;
  const noMoney = !!opts.nomoney;
  const noColl = !!opts.nocollections;
  const currencies = {};
  const catalog = new Map(); // category -> Map(collection id -> name)
  const weekAgo = Math.floor(Date.now() / 1000) - 7 * 86400;
  const [latest, recentRows, week] = await db.batch([
    db.prepare(`SELECT ${main} AS main, ${canonUuid('r.name', 'r.uuid')} AS uuid, r.ts, r.data FROM rpg_backends r WHERE ${notHidden(main)}${where('r.backend')} ORDER BY r.ts DESC LIMIT 5000`),
    // two rows each, to see what changed: the change and the one before it
    db.prepare(
      `SELECT ${canonName('h.name')} AS main, h.name AS acct, h.ts, h.level, h.class, h.profs,
              (SELECT json_array(p.level, p.class, p.profs) FROM rpg_history p WHERE p.name = h.name AND p.backend = h.backend AND p.ts < h.ts ORDER BY p.ts DESC LIMIT 1) AS prev
       FROM rpg_history h WHERE ${notHidden(canonName('h.name'))}${where('h.backend')} ORDER BY h.ts DESC LIMIT 120`
    ),
    // levels gained in the last 7 days, by everyone
    db.prepare(
      `SELECT COALESCE(SUM(h.level - (SELECT p.level FROM rpg_history p WHERE p.name = h.name AND p.backend = h.backend AND p.ts < h.ts ORDER BY p.ts DESC LIMIT 1)), 0) AS n
       FROM rpg_history h WHERE h.ts >= ?1 AND h.level > (SELECT p.level FROM rpg_history p WHERE p.name = h.name AND p.backend = h.backend AND p.ts < h.ts ORDER BY p.ts DESC LIMIT 1)
         AND ${notHidden(canonName('h.name'))}${where('h.backend')}`
    ).bind(weekAgo),
  ]);
  const players = [];
  const seen = new Set();
  const classes = {}, profNames = {};
  const guilds = new Map();
  for (const row of latest.results) {
    const key = String(row.main).toLowerCase();
    if (seen.has(key)) continue; // newest first: their newest account's profile
    seen.add(key);
    let p;
    try { p = JSON.parse(row.data); } catch { continue; }
    const cls = p.class?.id || p.class?.name || null;
    if (cls && !classes[cls]) classes[cls] = { name: p.class.name || cls, ...(p.class.color && { color: p.class.color }), ...(p.class.icon && { icon: p.class.icon }), ...(p.class.max && { max: p.class.max }) };
    for (const pr of p.profs || []) profNames[pr.id] ??= pr.name || pr.id;
    const one = { name: row.main, uuid: row.uuid || null, ts: row.ts, level: p.level ?? null, ...(p.pct != null && { pct: p.pct }), ...(cls && { class: cls }), profs: profLevels(p) };
    const sum = (p.profs || []).reduce((t, x) => t + (Number.isInteger(x.level) ? x.level : 0), 0);
    if (p.profs?.length) one.profsum = sum;
    if (!noColl && p.collections) {
      one.coll = collAmounts(p.collections);
      one.tiers = collTiers(p.collections);
      for (const cat of p.collections.cats) {
        if (!catalog.has(cat.id)) catalog.set(cat.id, new Map());
        for (const it of cat.items) if (!catalog.get(cat.id).get(it.id)) catalog.get(cat.id).set(it.id, it.name || null);
      }
    }
    if (!noMoney && p.money?.length) {
      one.money = moneyOf(p);
      for (const c of p.money) currencies[c.id] ??= { name: c.name, ...(c.total === false && { total: false }) };
    }
    if (!noGuilds && p.guild?.name) {
      one.guild = p.guild.name;
      const g = guilds.get(p.guild.name) || { name: p.guild.name, ...(p.guild.tag && { tag: p.guild.tag }), members: 0, levels: 0 };
      g.members++;
      g.levels += p.level || 0;
      guilds.set(p.guild.name, g);
    }
    players.push(one);
  }
  const recent = [];
  for (const h of recentRows.results) {
    if (!h.prev) continue; // the first thing reported about them is where they started, not a level-up
    let prev, profs;
    try { prev = JSON.parse(h.prev); profs = JSON.parse(h.profs || '{}'); } catch { continue; }
    const [pLevel, pClass, pProfsRaw] = prev;
    let pProfs = {};
    try { pProfs = JSON.parse(pProfsRaw || '{}'); } catch { /* none */ }
    const uuid = players.find((p) => p.name.toLowerCase() === String(h.main).toLowerCase())?.uuid || null;
    // one entry per update: its level and class changes, and the professions that went up in it, highest first
    const one = { name: h.main, uuid, ts: h.ts };
    if (h.level != null && pLevel != null && h.level > pLevel) one.level = [pLevel, h.level];
    if (h.class && pClass && h.class !== pClass) one.class = [pClass, h.class];
    const ups = Object.entries(profs).filter(([k, v]) => Number.isInteger(pProfs[k]) && v > pProfs[k]).sort((a, b) => b[1] - a[1]);
    if (ups.length) one.profs = ups.map(([k, v]) => [k, v]);
    if (one.level || one.class || one.profs) recent.push(one);
    if (recent.length >= 60) break;
  }
  return json({
    players,
    levels_7d: week.results[0]?.n || 0,
    classes,
    profs: profNames,
    recent: recent.slice(0, 60),
    ...(!noMoney && { money: currencies }),
    ...(!noColl && catalog.size && { collections: [...catalog].map(([id, items]) => ({ id, items: [...items].map(([cid, name]) => ({ id: cid, ...(name && { name }) })) })) }),
    ...(!noGuilds && { guilds: [...guilds.values()].map((g) => ({ name: g.name, ...(g.tag && { tag: g.tag }), members: g.members, level: Math.round(g.levels / g.members) })).sort((a, b) => b.members - a.members || b.level - a.level).slice(0, 50) }),
  });
}

// Every gear upload: [{ name, uuid, ts (seconds), report (as the mod sent it) }] -> statements keeping the RPG
// profiles in it.
// Their guilds go to player_groups too, for teams from guilds (src/stats/teamsync.js; src/stats/gear.js syncs after).
export async function gear(db, reports, backend = '') {
  const profiles = reports.map(({ name, uuid, ts, report }) => ({ name, uuid, ts, rpg: cleanRpg(report.rpg) })).filter((r) => r.rpg);
  const out = await storeRpg(db, profiles, backend);
  if (profiles.some((p) => p.rpg.src === 'mmocore')) {
    const { stmts } = await noteGuilds(db, profiles.filter((p) => p.rpg.src === 'mmocore').map((p) => ({ name: p.name, uuid: p.uuid, guild: p.rpg.guild || null })));
    out.push(...stmts);
  }
  return out;
}

// GET /api/rpg/tags: { tags: { name: { tag, guild } } }, each player's guild tag (their guild's own, else its initials)
// for the dashboard to put after their name (the extension's nameTag hook), and in the chat log when the admins
// switched that on. Nothing with guilds left out, or with tags off everywhere.
async function rpgTags(env, url, { opts, where }) {
  if (opts.noguilds || (opts.notags && !opts.chatbadge && !opts.chatcolor)) return json({ tags: {} });
  const main = canonName('r.name');
  const { results } = await env.DB.prepare(`SELECT ${main} AS main, json_extract(r.data, '$.guild') AS guild FROM rpg_backends r
    WHERE json_extract(r.data, '$.guild.name') IS NOT NULL AND ${notHidden(main)}${where('r.backend')} ORDER BY r.ts DESC LIMIT 5000`).all();
  const tags = {};
  for (const r of results) {
    if (r.main in tags) continue; // newest first
    let g;
    try { g = JSON.parse(r.guild); } catch { continue; }
    const tag = g.tag || g.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 4).toUpperCase();
    tags[r.main] = { tag, guild: g.name };
  }
  return json({ tags });
}

export const routes = { '/api/rpg/player': rpgPlayer, '/api/rpg/summary': rpgSummary, '/api/rpg/tags': rpgTags };

// (for the tests)
export { cleanRpg };
