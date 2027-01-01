// A server's own kill and death messages (Admin → Chat and deaths → Kill and death messages). A plugin that words deaths its own way
// sends them as plain server messages, which say nothing of who killed whom. An admin writes the wording here with placeholders, like
// "☠ {subject} was slain by {killer} using {weapon}", and a line that fits is kept as a death: shown like the game's own, and counted on
// the Combat page.
//
// Only what the server itself says is ever read (kind 'system', the lines with an i in a circle on the Chat log), never what a player
// sends (chat, /say, /me, or from the website or Discord), so nobody can fake a kill by typing one. The whole line has to fit, from its
// first character to its last, and {subject} has to be a player the server has seen.
//
// kill_formats is the list. todo: the newest line in the log it hasn't been tried on yet, working back (readOld), or NULL once it's been
// through all of it. kill_format_reads says which lines each one read, and what they had before, so taking a format away puts them back.
import { applyRules, hiddenByRules, loadRules } from './chatrules.js';
import { deathInsert } from './combat.js';

export const MAX_FORMATS = 40;
const MAX_FORMAT = 200;
const MAX_LINE = 300; // a longer line is never a death message
const SAME_MS = 3000; // the game's own message for the same death comes this close to the plugin's
const GO = { lines: 5000, parts: 60, most: 2000 }; // how much of the log one go of readOld looks through: so many lines at a time, so many times, until it has read so many deaths
const PLAYER = '[A-Za-z0-9_.-]{1,32}';
const PARTS = { subject: `(?<subject>${PLAYER})`, killer: '(?<killer>\\S(?:.{0,62}?\\S)?)', weapon: '(?<weapon>\\S(?:.{0,98}?\\S)?)' };
const NAME_RE = /^[A-Za-z0-9_.]{1,20}$/;
const MOB_RE = /^(?!.*[a-z][A-Z])[A-Z][A-Za-z'’-]*(?: [A-Z][A-Za-z'’-]*){0,3}$/; // "Zombie Villager", but not "CommonPear"

// A format from the admin page, checked: { format, type }, or what's wrong with it. type: 'kill' or 'death'; left out, it's a kill when
// there's a {killer}.
export function cleanFormat(f) {
  if (!f || typeof f.format !== 'string') return 'Write the message with its placeholders.';
  const format = f.format.replace(/§[0-9a-fk-or]/gi, '').replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim();
  if (!format) return 'Write the message with its placeholders.';
  if (format.length > MAX_FORMAT) return `At most ${MAX_FORMAT} characters.`;
  const used = [...format.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]);
  const other = used.find((u) => !Object.hasOwn(PARTS, u));
  if (other !== undefined) return `{${other}} isn’t a placeholder. Use {subject}, {killer} and {weapon}.`;
  if (new Set(used).size !== used.length) return 'Use each placeholder once.';
  if (!used.includes('subject')) return 'Put {subject} where the name of the player who died goes.';
  if (/\}\s*\{/.test(format)) return 'Put some words between two placeholders.';
  if (format.replace(/\{[^{}]*\}/g, '').replace(/[^\p{L}\p{N}]/gu, '').length < 3) return 'Write the words of the message too, not only placeholders.';
  if (f.type != null && f.type !== 'kill' && f.type !== 'death') return 'A message is a kill or a death.';
  const type = f.type ?? (used.includes('killer') ? 'kill' : 'death');
  if (type === 'kill' && !used.includes('killer')) return 'A kill needs {killer} where the name of who did it goes.';
  return { format, type };
}

// The format as a pattern over the whole line. Its words match as they are, but for how wide a space is and the invisible mark some
// symbols come with (☠ and ☠️ are the same one).
const VARIANT = /[\uFE0E\uFE0F]/g;
function compile(format) {
  const source = format.replace(VARIANT, '').split(/(\{[a-z]+\}|\s+)/).filter(Boolean).map((p) => {
    if (/^\s+$/.test(p)) return '\\s+';
    const name = /^\{([a-z]+)\}$/.exec(p)?.[1];
    if (name) return PARTS[name];
    return [...p].map((c) => c.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&') + (c > '\u007f' ? '[\\uFE0E\\uFE0F]?' : '')).join('');
  }).join('');
  return new RegExp(`^\\s*${source}\\s*$`, 'du');
}
// The longest plain word in it, to find the lines worth trying in the database.
const wordOf = (format) => (format.replace(/\{[^{}]*\}/g, ' ').match(/[A-Za-z0-9]+/g) || []).sort((a, b) => b.length - a.length)[0] || '';
const wordsLength = (format) => format.replace(/\{[^{}]*\}/g, '').length;

// The formats, the most exact first (the one with the most words of its own), ready to try.
export async function loadFormats(db) {
  const { results } = await db.prepare('SELECT id, format, type, todo FROM kill_formats ORDER BY id').all();
  return results.map((f) => ({ ...f, re: compile(f.format) })).sort((a, b) => wordsLength(b.format) - wordsLength(a.format) || a.id - b.id);
}

// Looks things up for the lines being read, each player and weapon once. deep: also in earlier death messages, when the killer doesn't
// carry the weapon any more (not for a whole log at a time).
function lookup(db, { deep = false } = {}) {
  const players = new Map(), weapons = new Map(), gear = new Map();
  const once = (map, key, get) => { if (!map.has(key)) map.set(key, get()); return map.get(key); };
  const carried = (name) => once(gear, name.toLowerCase(), async () => {
    const row = await db.prepare('SELECT data FROM gear WHERE name = ? COLLATE NOCASE').bind(name).first();
    try {
      const g = JSON.parse(row?.data || 'null');
      return g ? [g.mainhand, g.offhand, ...(g.items || []), g.display?.mainhand, g.display?.offhand].filter(Boolean) : [];
    } catch { return []; }
  });
  return {
    player: (name) => once(players, name.toLowerCase(), () => db.prepare('SELECT name, uuid FROM players WHERE name = ? COLLATE NOCASE ORDER BY first_seen DESC LIMIT 1').bind(name).first()),
    // what the killer has by that name, as their profile shows it: { c?, tip?, item? }
    weapon: (killer, name) => once(weapons, `${killer.toLowerCase()} ${name}`, async () => {
      const want = plain(name);
      const it = (await carried(killer)).find((x) => plain(x.name || x.id.replace(/^.*:/, '')) === want);
      if (it) {
        const base = it.id === 'mace' ? 2 : it.id === 'trident' ? 1 : 0; // (the color the game gives how rare it is, when its tooltip says none)
        return { c: it.tip?.[0]?.find((p) => p.c)?.c ?? ['#ffffff', '#55ffff', '#ff55ff'][Math.min(2, base + (it.glint ? 1 : 0))], tip: it.tip, item: it.id.replace(/^minecraft:/, '') };
      }
      if (!deep) return null;
      const row = await db.prepare(
        `SELECT c.rich, d.weapon_item AS item FROM deaths d JOIN chat c ON c.id = d.id
         WHERE d.killer = ?1 COLLATE NOCASE AND d.weapon = ?2 COLLATE NOCASE AND instr(c.rich, '"i":') > 0 ORDER BY d.id DESC LIMIT 1`
      ).bind(killer, name).first();
      try {
        const run = JSON.parse(row?.rich || '[]').filter((p) => p.w);
        return run.length ? { c: run.find((p) => p.c)?.c, tip: run.find((p) => p.i)?.i, item: row.item } : null;
      } catch { return null; }
    }),
  };
}
// A weapon's name without its looks: small capitals, symbols and spaces make no difference.
const SMALL = Object.fromEntries([...'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘꞯʀꜱᴛᴜᴠᴡʏᴢ'].map((c, i) => [c, 'abcdefghijklmnopqrstuvwyz'[i]]));
const plain = (s) => {
  const flat = [...String(s).normalize('NFKC')].map((c) => SMALL[c] || c).join('').toLowerCase();
  return flat.replace(/[^\p{L}\p{N}]/gu, '') || flat.trim();
};

// A weapon's name in a line, marked as the mod marks it in the game's own, with its color and tooltip when it was found (it).
function weaponPieces(t, it) {
  const inner = t.startsWith('[') && t.endsWith(']') && t.length > 2 ? t.slice(1, -1) : null;
  const tip = it ? it.tip ?? [[{ t: (inner ?? t).trim(), ...(it.c && { c: it.c }), i: 1 }]] : null;
  const piece = (text, more) => ({ t: text, ...(it?.c && { c: it.c }), w: 1, ...more });
  return inner == null ? [piece(t, tip && { i: tip })] : [piece('[', tip && { i: tip }), piece(inner), piece(']')];
}

// One line, read by the first format that fits it: { format, name, uuid, rich, death }, or null. name: who died; rich: the line with its
// players and weapon marked, as the mod marks the game's own (src/stats/chat.js cleanRich); death: who did it, for deathInsert.
async function readLine(find, formats, text) {
  if (text.length > MAX_LINE) return null;
  for (const f of formats) {
    const m = f.re.exec(text);
    if (!m) continue;
    const { subject, killer = null, weapon = null } = m.groups;
    if (weapon?.startsWith('[') && !weapon.endsWith(']')) continue; // (something more after the weapon)
    const victim = await find.player(subject);
    if (!victim) continue;
    const by = killer && NAME_RE.test(killer) ? await find.player(killer) : null;
    const death = {}, marks = [[m.indices.groups.subject, (t) => [{ t, p: victim.name }]]];
    if (by) {
      marks.push([m.indices.groups.killer, (t) => [{ t, p: by.name }]]);
      if (f.type === 'kill') Object.assign(death, { killer: by.name, killer_uuid: by.uuid });
    } else if (killer) {
      // a creature, by its name; or a player the server hasn't seen yet. Anything else isn't a name, so this isn't the wording meant.
      if (MOB_RE.test(killer)) death.mob = killer.toLowerCase().replace(/[^a-z]+/g, '_');
      else if (NAME_RE.test(killer) && f.type === 'kill') {
        death.killer = killer;
        marks.push([m.indices.groups.killer, (t) => [{ t, p: killer }]]);
      } else continue;
    }
    if (weapon) {
      const inner = weapon.replace(/^\[(.*)\]$/s, '$1').trim() || weapon;
      death.weapon = inner;
      const it = death.killer || by ? await find.weapon(by?.name ?? killer, inner) : null;
      if (it?.item) death.item = it.item;
      marks.push([m.indices.groups.weapon, (t) => weaponPieces(t, it)]);
    }
    const rich = [];
    let at = 0;
    for (const [[from, to], pieces] of marks.sort((a, b) => a[0][0] - b[0][0])) {
      if (from > at) rich.push({ t: text.slice(at, from) });
      rich.push(...pieces(text.slice(from, to)));
      at = to;
    }
    if (at < text.length) rich.push({ t: text.slice(at) });
    return { format: f.id, name: victim.name, uuid: victim.uuid, rich, death };
  }
  return null;
}

// ---------- lines as they arrive (src/stats/chat.js ingestChat) ----------

// A reader for one upload, or null when there are no formats. own: the game's own deaths in the same upload, [{ name, ts }]: a plugin that
// says a death again in its own words doesn't make it two.
export async function formatReader(env, own) {
  const formats = await loadFormats(env.DB);
  if (!formats.length) return null;
  const find = lookup(env.DB, { deep: true });
  const backend = env.BACKEND || '';
  return {
    async read(text, ts) {
      const r = await readLine(find, formats, text);
      if (!r) return null;
      const same = (n) => n.toLowerCase() === r.name.toLowerCase();
      if (own.some((d) => same(d.name) && Math.abs(d.ts - ts) <= SAME_MS)) return null;
      const said = await env.DB.prepare(
        `SELECT 1 FROM deaths WHERE ts_ms BETWEEN ?1 AND ?2 AND victim = ?3 COLLATE NOCASE AND backend = ?4
         AND id NOT IN (SELECT id FROM kill_format_reads)`
      ).bind(ts - SAME_MS, ts + SAME_MS, r.name, backend).first();
      return said ? null : r;
    },
    // the statement that keeps which format read a line that was just stored, and what it had before
    keep: (eventId, r, was) => env.DB.prepare(
      "INSERT OR IGNORE INTO kill_format_reads (id, format, was) SELECT id, ?2, ?3 FROM chat WHERE event_id = ?1 AND kind = 'death'"
    ).bind(eventId, r.format, was),
    // the game's own message for a death came after the plugin's: the plugin's is an ordinary line again
    async yield() {
      const ids = [];
      for (const d of own) {
        const { results } = await env.DB.prepare(
          `SELECT id FROM deaths WHERE ts_ms BETWEEN ?1 AND ?2 AND victim = ?3 COLLATE NOCASE AND backend = ?4 AND id IN (SELECT id FROM kill_format_reads)`
        ).bind(d.ts - SAME_MS, d.ts + SAME_MS, d.name, backend).all();
        ids.push(...results.map((x) => x.id));
      }
      if (ids.length) await putBack(env.DB, `id IN (${ids.map(Number).join()})`);
    },
  };
}

// What a line had before it was read, when it had anything (system lines rarely do).
export const wasOf = (uuid, name, rich) => (uuid || name || rich ? JSON.stringify({ uuid, name, rich }) : null);

// Players' gear just came in (src/stats/gear.js): a recent kill of theirs whose weapon wasn't found gets it now, if they carry it. On a network
// a player's gear is that of the server they're on, so a killer who had moved on by the time the line was read has it again when they're back.
export async function fillWeapons(db, names) {
  const { results } = await db.prepare(
    `SELECT d.id, d.killer, d.weapon, c.rich FROM (SELECT id FROM kill_format_reads ORDER BY id DESC LIMIT 200) r
     JOIN deaths d ON d.id = r.id JOIN chat c ON c.id = r.id WHERE d.killer IS NOT NULL AND d.weapon IS NOT NULL AND d.weapon_item IS NULL`
  ).all();
  const here = new Set(names.map((n) => n.toLowerCase())), find = lookup(db), stmts = [];
  for (const k of results) {
    if (!here.has(k.killer.toLowerCase())) continue;
    const it = await find.weapon(k.killer, k.weapon);
    if (!it) continue;
    const rich = JSON.parse(k.rich), at = rich.findIndex((p) => p.w);
    if (at < 0) continue;
    const run = rich.filter((p) => p.w);
    rich.splice(at, run.length, ...weaponPieces(run.map((p) => p.t).join(''), it));
    stmts.push(db.prepare('UPDATE chat SET rich = ? WHERE id = ?').bind(JSON.stringify(rich), k.id), db.prepare('UPDATE deaths SET weapon_item = ? WHERE id = ?').bind(it.item, k.id));
  }
  if (stmts.length) await db.batch(stmts);
}

// ---------- lines already in the log ----------

// Tries the formats that haven't been through the whole log yet on some more of it, newest first. Started when one is added, and carried on
// every minute (src/core/tenant.js alarm) until it's done. -> { read: how many lines became deaths, more: whether there's more to go }
export async function readOld(db, { lines, parts, most } = GO) {
  const formats = await loadFormats(db);
  const todo = formats.filter((f) => f.todo != null);
  if (!todo.length) return { read: 0, more: false };
  const rules = await loadRules(db).catch(() => []);
  const find = lookup(db);
  let read = 0, done = 0;
  for (const f of todo) {
    while (f.todo != null && done < parts && read < most) {
      done++;
      const last = (await db.prepare('SELECT id FROM chat WHERE id <= ? ORDER BY id DESC LIMIT 1 OFFSET ?').bind(f.todo, lines - 1).first())?.id ?? null;
      const from = last ?? 0;
      const { results } = await db.prepare(
        "SELECT id, ts_ms AS ts, uuid, name, text, rich, backend FROM chat WHERE id BETWEEN ?1 AND ?2 AND +kind = 'system' AND via IS NULL AND instr(text, ?3) > 0"
      ).bind(from, f.todo, wordOf(f.format)).all();
      const stmts = [];
      for (const row of results) {
        const r = await readLine(find, formats, row.text);
        if (!r) continue;
        const said = await db.prepare('SELECT 1 FROM deaths WHERE ts_ms BETWEEN ? AND ? AND victim = ? COLLATE NOCASE AND backend = ? AND id NOT IN (SELECT id FROM kill_format_reads)')
          .bind(row.ts - SAME_MS, row.ts + SAME_MS, r.name, row.backend).first();
        if (said) continue;
        read++;
        const rich = JSON.stringify(r.rich);
        stmts.push(
          db.prepare("UPDATE chat SET kind = 'death', uuid = ?2, name = ?3, rich = ?4, hidden = ?5 WHERE id = ?1")
            .bind(row.id, r.uuid, r.name, rich, hiddenByRules(rules, { kind: 'death', text: row.text, ts: row.ts }) ? 1 : 0),
          db.prepare('INSERT OR REPLACE INTO kill_format_reads (id, format, was) VALUES (?, ?, ?)').bind(row.id, r.format, wasOf(row.uuid, row.name, row.rich)),
          deathInsert(db, null, { name: r.name, text: row.text, rich: r.rich, death: r.death }, row.id));
      }
      f.todo = last == null ? null : last - 1;
      stmts.push(db.prepare('UPDATE kill_formats SET todo = ? WHERE id = ?').bind(f.todo, f.id));
      await db.batch(stmts);
    }
  }
  return { read, more: todo.some((f) => f.todo != null) };
}

// Lines that were read, as they were before: no longer deaths, here or on the Combat page. where: which, over kill_format_reads.
async function putBack(db, where) {
  const ids = `(SELECT id FROM kill_format_reads WHERE ${where})`;
  const was = (k) => `(SELECT json_extract(was, '$.${k}') FROM kill_format_reads r WHERE r.id = chat.id)`;
  const { n } = await db.prepare(`SELECT COUNT(*) AS n FROM kill_format_reads WHERE ${where}`).first();
  if (n) await db.batch([
    db.prepare(`DELETE FROM deaths WHERE id IN ${ids}`),
    db.prepare(`UPDATE chat SET kind = 'system', uuid = ${was('uuid')}, name = ${was('name')}, rich = ${was('rich')} WHERE id IN ${ids} AND kind = 'death'`),
    db.prepare(`DELETE FROM kill_format_reads WHERE ${where}`),
  ]);
  return n;
}

// ---------- Admin → Chat and deaths ----------

// [{ id, format, type, matches, reading }] in the order they were added. reading: still going through the log.
export async function formatsState(db) {
  const { results } = await db.prepare(
    `SELECT f.id, f.format, f.type, f.todo IS NOT NULL AS reading, (SELECT COUNT(*) FROM kill_format_reads r WHERE r.format = f.id) AS matches
     FROM kill_formats f ORDER BY f.id`
  ).all();
  return results.map((f) => ({ ...f, reading: !!f.reading }));
}

// Adds a format, and starts reading the log with it. -> what's wrong with it, or { read, more }
export async function addFormat(db, body) {
  const f = cleanFormat(body);
  if (typeof f === 'string') return f;
  const { results } = await db.prepare('SELECT format FROM kill_formats').all();
  if (results.length >= MAX_FORMATS) return `At most ${MAX_FORMATS} formats.`;
  if (results.some((r) => r.format === f.format)) return 'That format is on the list already.';
  await db.prepare('INSERT INTO kill_formats (format, type, created_at, todo) VALUES (?, ?, ?, (SELECT MAX(id) FROM chat))').bind(f.format, f.type, Date.now()).run();
  return readOld(db);
}

// Takes one away: the lines it read are what they were, unless another format fits them. -> how many lines
export async function deleteFormat(db, id) {
  const back = await putBack(db, `format = ${Number(id)}`);
  await db.prepare('DELETE FROM kill_formats WHERE id = ?').bind(id).run();
  if (back) {
    await db.prepare('UPDATE kill_formats SET todo = (SELECT MAX(id) FROM chat)').run();
    await readOld(db);
    if ((await loadRules(db)).length) await applyRules(db); // (a rule may be about server messages)
  }
  return back;
}
