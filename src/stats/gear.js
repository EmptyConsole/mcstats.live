// What each player last wore and carried, reported by the server mod (POST /api/ingest/gear) for the
// 3D model on their page. Only the fields the dashboard uses are kept; everything is re-checked here.

import { cleanWorn, missingSkins, wornName } from './eaglerskins.js';
import { cleanTooltip } from './chat.js';
import { json, UUID_RE, ingestDenied, RARE } from '../core/util.js';
import { cleanLook, cleanSkull, lookRefs, missingAssets } from './pack.js';
import { EXTENSIONS } from '../pages/extensions.js';
import { syncGroups } from './groups.js';
import { syncTeams } from './teamsync.js';
import { fillWeapons } from './killformats.js';
import { listBackends } from './backends.js';

const MAX_BODY = 4 * 1024 * 1024; // weapons, tools, armor and named items carry their tooltips (mod 1.9.0, 2.5.0)
const MAX_PLAYERS = 100;
const MAX_ITEMS = 40;
const ID_RE = /^[a-z0-9_.:/-]{1,64}$/;
const PALETTE_RE = /^[a-z0-9_]{1,32}$/;
const NAME_RE = /^[A-Za-z0-9_.]{1,20}$/;
const OWNER_RE = /^[A-Za-z0-9_]{1,16}$/; // a Mojang account's name
// The particles a player may pick in game (/mcstats view → Your Profile, mod 2.2.0); public/js/dashboard/app.js draws each.
export const PARTICLES = ['flame', 'heart', 'end_rod', 'enchant', 'portal', 'firework', 'happy_villager', 'snowflake',
  'crit', 'electric_spark', 'sculk_soul', 'crimson_spore', 'small_gust', 'nautilus', 'smoke', 'ash', 'composter'];

const clean = (s, max) => s.replace(/[\u0000-\u001f\u007f]|§[0-9a-fk-or]/gi, '').trim().slice(0, max);

// { id, n?, glint?, model?, egg?, name?, tip?, asset?, trim?: { pattern, palette }, dye?, mmo?, skull?, skullName?, look? } or null
// tip: a weapon or tool's tooltip as the game shows it (mod 1.9.0), lines of { t, c?, i? } as in chat; from mod
//   2.5.0 armor and any named or MMOItems item have one too
// mmo: an MMOItems item's { type, id, tier? } (mod 2.5.0)
// skull: the skin a player head shows (src/stats/pack.js), look: how the server's resource pack draws it (src/stats/pack.js)
// skullName: whose head it is, for a head that names its player but carries no skin (mod 2.13.0): the game looks
//   that name up, so the dashboard does too (/api/skin/<name>)
const MMO_RE = /^[A-Z0-9_\-:]{1,48}$/;
function cleanItem(it) {
  if (!it || typeof it !== 'object' || typeof it.id !== 'string' || !ID_RE.test(it.id)) return null;
  const out = { id: it.id };
  if (Number.isInteger(it.n) && it.n > 1 && it.n < 1000) out.n = it.n;
  if (it.glint === true) out.glint = true;
  if (typeof it.model === 'string' && ID_RE.test(it.model)) out.model = it.model;
  if (it.egg === true) out.egg = true;
  if (typeof it.name === 'string' && clean(it.name, 50)) out.name = clean(it.name, 50);
  const tip = cleanTooltip(it.tip);
  if (tip) out.tip = tip;
  if (typeof it.asset === 'string' && ID_RE.test(it.asset)) out.asset = it.asset;
  const t = it.trim;
  if (t && typeof t.pattern === 'string' && ID_RE.test(t.pattern) && typeof t.palette === 'string' && PALETTE_RE.test(t.palette)) {
    out.trim = { pattern: t.pattern, palette: t.palette };
  }
  if (Number.isInteger(it.dye) && it.dye >= 0 && it.dye <= 0xffffff) out.dye = it.dye;
  const m = it.mmo;
  if (m && typeof m === 'object' && typeof m.type === 'string' && MMO_RE.test(m.type) && typeof m.id === 'string' && MMO_RE.test(m.id)) {
    out.mmo = { type: m.type, id: m.id };
    if (typeof m.tier === 'string' && MMO_RE.test(m.tier)) out.mmo.tier = m.tier;
  }
  const skull = cleanSkull(it.skull);
  if (skull) out.skull = skull;
  else if (it.id === 'player_head' && typeof it.skullName === 'string' && OWNER_RE.test(it.skullName)) out.skullName = it.skullName;
  const look = cleanLook(it.look);
  if (look) out.look = look;
  return out;
}

function cleanReport(p) {
  const armor = {};
  for (const slot of ['head', 'chest', 'legs', 'feet']) {
    const it = cleanItem(p.armor?.[slot]);
    if (it) armor[slot] = it;
  }
  const out = { armor };
  // The skin the server gives them (mod 2.13.0): the hash of its textures.minecraft.net address, from their own game
  // profile, so it's the skin other players see, a skin plugin's included (an offline-mode server's players have
  // none at Mojang). slim: 3-pixel arms.
  const skin = cleanSkull(p.skin?.hash);
  // (or the one they wear in Eaglercraft, mod 2.41.0: src/stats/eaglerskins.js)
  const worn = cleanWorn(p.skin);
  if (worn) out.skin = worn;
  else if (skin) out.skin = { hash: skin, ...(p.skin.slim === true && { slim: true }) };
  // The most health they can have (mod 2.40.0), 20 normally: plugins like lifesteal ones give and take it. The game's own limit is 1024.
  if (Number.isFinite(p.max_health) && p.max_health > 0 && p.max_health <= 2048) out.max_health = Math.round(p.max_health * 10) / 10;
  for (const hand of ['mainhand', 'offhand']) {
    const it = cleanItem(p[hand]);
    if (it) out[hand] = it;
  }
  out.items = (Array.isArray(p.items) ? p.items : []).slice(0, MAX_ITEMS).map(cleanItem).filter(Boolean);
  // Egg SMP: which egg they have (its number in the egg mod), its level (1 or 2) and its energy (0 to 5)
  const small = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;
  const e = p.egg;
  if (e && typeof e === 'object' && small(e.type, 999) && e.type > 0) {
    out.egg = { type: e.type };
    if (small(e.tier, 9)) out.egg.tier = e.tier;
    if (small(e.energy, 99)) out.egg.energy = e.energy;
  }
  // How they chose to be shown (mod 2.2.0): an item for each hand (picked from their inventory in game,
  // kept after they put it away) and a particle effect. { mainhand?, offhand?, particle? }
  const d = p.display;
  if (d && typeof d === 'object') {
    const display = {};
    for (const hand of ['mainhand', 'offhand']) {
      const it = cleanItem(d[hand]);
      if (it) display[hand] = it;
    }
    if (PARTICLES.includes(d.particle)) display.particle = d.particle;
    if (Object.keys(display).length) out.display = display;
  }
  // WysternClasses (mod 2.12.0): the class the plugin gives them, from %wysternclasses_class%, for the WysternCraft
  // Classes extension's badge under their name. The mod sends "" when they have none; that's left out, so a player who
  // drops their class loses the badge with their next report.
  const wc = typeof p.rpg?.wysternclass === 'string' ? clean(p.rpg.wysternclass, 48) : '';
  if (wc) out.wysternclass = wc;
  return out;
}

export async function ingestGear(request, env) {
  // the mod's key for this server was checked before the request got here (src/core/tenant.js)
  const denied = ingestDenied(env);
  if (denied) return denied;

  const raw = await request.text();
  if (raw.length > MAX_BODY) return json({ error: 'too large' }, 413);
  let players;
  try {
    players = JSON.parse(raw).players;
  } catch {
    return json({ error: 'bad json' }, 400);
  }
  if (!Array.isArray(players) || players.length > MAX_PLAYERS) return json({ error: `expected { players: [...] }, at most ${MAX_PLAYERS}` }, 400);

  const now = Date.now();
  const stmt = env.DB.prepare(
    // (backend: which server of a network it's from, src/stats/backends.js; the latest wins, wherever it's from)
    `INSERT INTO gear (name, uuid, ts, data, backend) VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT(name) DO UPDATE SET uuid = excluded.uuid, ts = excluded.ts, data = excluded.data, backend = excluded.backend WHERE excluded.ts >= gear.ts`
  );
  // on a network, the latest from each of its servers is kept too (gearByServer)
  const perServer = (await listBackends(env.DB)).length > 1 ? env.DB.prepare(
    `INSERT INTO gear_backends (name, uuid, ts, data, backend) VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT(name, backend) DO UPDATE SET uuid = excluded.uuid, ts = excluded.ts, data = excluded.data WHERE excluded.ts >= gear_backends.ts`
  ) : null;
  // (and first the one from before it was a network, which this report is about to replace)
  const before = perServer && env.DB.prepare('INSERT OR IGNORE INTO gear_backends (name, backend, uuid, ts, data) SELECT name, backend, uuid, ts, data FROM gear WHERE name = ?1');
  // and the skin of a player Mojang doesn't know (no version-4 uuid), for their head (src/pages/heads.js). A server that gave them
  // one and no longer does takes it away; another of the network's that never had it doesn't.
  const skin = env.DB.prepare(
    `INSERT INTO skins (name, hash, backend, ts) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT(name) DO UPDATE SET hash = excluded.hash, backend = excluded.backend, ts = excluded.ts
     WHERE excluded.ts >= skins.ts AND (excluded.hash != skins.hash OR excluded.backend != skins.backend)`
  );
  const noSkin = env.DB.prepare('DELETE FROM skins WHERE name = ?1 AND backend = ?2 AND ts <= ?3');
  const rows = [];
  let stored = 0;
  const kept = []; // what the extensions keep from it (src/pages/extensions.js `server`)
  const looks = [];
  const skins = [];
  for (const p of players) {
    if (!p || typeof p !== 'object' || typeof p.name !== 'string' || !NAME_RE.test(p.name)) continue;
    if (!Number.isSafeInteger(p.ts) || p.ts > now + 5 * 60_000) continue;
    const uuid = typeof p.uuid === 'string' && UUID_RE.test(p.uuid) ? p.uuid.toLowerCase() : null;
    const report = cleanReport(p);
    const ts = Math.floor(p.ts / 1000), from = env.BACKEND || '';
    const put = [p.name, uuid, ts, JSON.stringify(report), from];
    if (before) rows.push(before.bind(p.name));
    rows.push(stmt.bind(...put));
    if (perServer) rows.push(perServer.bind(...put));
    const worn = wornName(report.skin);
    if (report.skin?.own) skins.push(report.skin.own);
    if (worn || (uuid && uuid[14] !== '4')) rows.push(report.skin ? skin.bind(p.name, worn ?? report.skin.hash, from, ts) : noSkin.bind(p.name, from, ts));
    stored++;
    kept.push({ name: p.name, uuid, ts: Math.floor(p.ts / 1000), report: p });
    for (const it of [...Object.values(report.armor), report.mainhand, report.offhand, ...report.items, report.display?.mainhand, report.display?.offhand]) if (it?.look) looks.push(it.look);
  }
  // the extensions' own parts of it (the MMOCore extension: RPG profiles), kept whether or not they're switched on
  for (const a of Object.values(EXTENSIONS)) if (a.server?.gear) rows.push(...await a.server.gear(env.DB, kept, env.BACKEND || ''));
  // an extension that switches itself on (src/pages/extensions.js `auto`) does so with the first upload that has what it's for
  for (const [id, a] of Object.entries(EXTENSIONS)) if (a.auto && a.server?.wants && kept.some((k) => a.server.wants(k.report))) env.AUTO_EXTENSION?.(id);
  if (rows.length) await env.DB.batch(rows);
  // a kill in the server's own words gets its weapon's tooltip, when it wasn't found before (src/stats/killformats.js)
  if (kept.length) await fillWeapons(env.DB, kept.map((k) => k.name)).catch((err) => console.error('kill formats:', err.message));
  // teams from MMOCore guilds or classes (src/stats/teamsync.js): kept in step with what these reports said
  if ((env.TEAM_SOURCE === 'guilds' || env.TEAM_SOURCE === 'classes') && kept.some((k) => k.report?.rpg)) await syncTeams(env).catch((err) => console.error('teams from guilds:', err.message));
  // and groups from MMOCore classes (src/stats/groups.js)
  if (env.GROUP_SOURCE === 'classes' && kept.some((k) => k.report?.rpg)) await syncGroups(env).catch((err) => console.error('groups from classes:', err.message));
  // the resource pack's files these looks use that aren't here yet: the mod uploads them next (src/stats/pack.js)
  // (and first the skins worn in Eaglercraft)
  const need = [...await missingSkins(env.DB, skins).catch(() => []), ...await missingAssets(env.DB, lookRefs(looks)).catch(() => [])];
  return json({ stored, ...(need.length && { need }) });
}

// The player's last report, as { ts, uuid, armor, mainhand?, offhand?, items, egg?, display? }, or null.
// The latest of these names' (one player's accounts) gear reports.
export async function gearFor(db, names) {
  const row = await db.prepare(`SELECT ts, uuid, data, backend FROM gear WHERE name IN (${names.map(() => '?').join(', ')}) ORDER BY ts DESC LIMIT 1`)
    .bind(...names).first();
  if (!row) return null;
  try {
    // backend: the server of a network it was reported from ('' on a single server)
    return { ts: row.ts, uuid: row.uuid, backend: row.backend ?? '', ...JSON.parse(row.data) };
  } catch {
    return null;
  }
}

// On a network, what they last had on each of its servers the pages show, and which of them their 3D model starts on:
// { gears: [{ backend, ts, uuid, armor, … }] latest first, gear_server: its id, or null }. That's the one an admin picked
// (Admin → Network, GEAR_SERVER), else the one they've played on most; where there's no gear of theirs from it, the next most
// played that has any. One without their skin gets it from the latest that has it: on some networks only one server gives them it. One with a skin worn
// in Eaglercraft gets the latest too, as it's the same player's on all of them and only the latest picture is kept.
//   shown: the network's servers; played: theirs by time played, most first ([{ id }], from stints)
export async function gearByServer(env, names, shown, played) {
  const { results } = await env.DB.prepare(
    `SELECT backend, uuid, ts, data FROM gear_backends WHERE name IN (${names.map(() => '?').join(', ')}) ORDER BY ts DESC`
  ).bind(...names).all();
  const all = [];
  for (const r of results) {
    if (all.some((g) => g.backend === r.backend)) continue; // (an older one, of another of their accounts)
    try { all.push({ ts: r.ts, uuid: r.uuid, backend: r.backend, ...JSON.parse(r.data) }); } catch { /* not one we can read */ }
  }
  const skin = all.find((g) => g.skin)?.skin;
  const gears = all.filter((g) => shown.some((b) => b.id === g.backend)).map((g) => (skin && (!g.skin || wornName(g.skin)) ? { ...g, skin } : g));
  const pick = env.GEAR_SERVER?.[0] === '=' ? [env.GEAR_SERVER.slice(1)] : [];
  const gear_server = [...pick, ...played.map((b) => b.id), ...gears.map((g) => g.backend)].find((id) => gears.some((g) => g.backend === id)) ?? null;
  return { gears, gear_server };
}

// Each named item they carry (a custom name, as on an anvil) as the game styles it, found in the chat
// log: a death message names the weapon it was done with, with its colors and tooltip (src/stats/chat.js
// cleanRich). The server mod reports only the plain name with the gear, so this is how the dashboard
// can show it as in game without asking the mod for more. Their own kills come first, then the latest.
//   -> { [plain name]: { name: [{ t, c? }], tip: [[{ t, c?, i? }]] or null, ts (ms) } }
// Items no message has named yet are left out (the page draws them from their item id).
export async function gearStyles(db, gear, names) {
  const wanted = new Set();
  // (items the server mod sent with their own tooltip, from 1.9.0, don't need one from the chat log)
  for (const it of [gear?.mainhand, gear?.offhand, gear?.display?.mainhand, gear?.display?.offhand, ...(gear?.items || [])]) if (it?.name && !it.tip) wanted.add(it.name);
  if (!wanted.size) return {};
  const mine = new Set(names.map((n) => n.toLowerCase()));
  const { results } = await db.prepare(
    `SELECT c.ts_ms AS ts, c.rich, d.killer FROM chat c LEFT JOIN deaths d ON d.id = c.id
     WHERE c.kind = 'death' AND c.${RARE} AND c.rich IS NOT NULL AND (c.rich LIKE '%"w":1%' OR c.text LIKE '%[%]%')
     ORDER BY c.ts_ms DESC LIMIT 3000`
  ).all();
  const out = {};
  const rank = {}; // name -> 0 for one of their own kills, 1 for anyone's
  for (const r of results) {
    let pieces;
    try { pieces = JSON.parse(r.rich); } catch { continue; }
    const item = weaponIn(pieces);
    if (!item || !wanted.has(item.plain)) continue;
    const k = r.killer && mine.has(r.killer.toLowerCase()) ? 0 : 1;
    const had = out[item.plain];
    // newest first, so a later row only wins by being theirs, or by having a tooltip where the other didn't
    if (had && (rank[item.plain] < k || (rank[item.plain] === k && (had.tip || !item.tip)))) continue;
    out[item.plain] = { name: item.name, tip: item.tip, ts: r.ts };
    rank[item.plain] = k;
  }
  return out;
}

// The weapon named in a death message's pieces: the ones the server mod marked (w), or in older
// messages the [bracketed] part that isn't a player. Its name without the brackets, and its tooltip.
function weaponIn(pieces) {
  let run = pieces.filter((p) => p.w);
  if (!run.length) {
    const from = pieces.findIndex((p) => !p.p && p.t.trimStart().startsWith('['));
    const to = from < 0 ? -1 : pieces.findIndex((p, k) => k >= from && p.t.trimEnd().endsWith(']'));
    if (to < 0 || pieces.slice(from, to + 1).some((p) => p.p)) return null;
    run = pieces.slice(from, to + 1);
  }
  const tip = run.find((p) => p.i)?.i || null;
  const name = run.map((p) => ({ t: p.t, ...(p.c ? { c: p.c } : {}) }));
  name[0] = { ...name[0], t: name[0].t.replace(/^\s*\[/, '') };
  name[name.length - 1] = { ...name.at(-1), t: name.at(-1).t.replace(/\]\s*$/, '') };
  const shown = name.filter((p) => p.t);
  const plain = shown.map((p) => p.t).join('').trim();
  return plain ? { name: shown, tip, plain } : null;
}
