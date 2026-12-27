import { modOnline } from './online.js';
import { afkOn, afkSteps } from './afk.js';

export const POLL_SECONDS = 60;

// A player missing for up to this long (e.g. a failed check or two) keeps the same session.
const SESSION_GAP = 210;

const ADDRESS_RE = /^[A-Za-z0-9.-]+(:\d{1,5})?$/;
const NIL_UUID = '00000000-0000-0000-0000-000000000000';

// What server software the status ping says the server runs, for handing its admins the right jar when its mod
// hasn't said (src/admin/admin.js modEdition). Paper and its forks put their name in the version ("Paper 1.21.4"), as do
// many Forge and Fabric servers; a Forge server also lists its mods. A vanilla-looking version ("1.21.4") says
// nothing, and neither does a proxy (Velocity, BungeeCord), since the mod runs on the servers behind it.
//   { edition: 'paper' | 'forge' | 'fabric' | null, name: the version text as the ping has it }, or null
export function softwareFrom(d) {
  if (!d?.online) return null;
  const name = String(d.version?.name_clean ?? d.version?.name_raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const said = `${name} ${d.software ?? ''}`;
  const mods = Array.isArray(d.mods) ? d.mods.map((m) => String(m?.name ?? '').toLowerCase()) : [];
  let edition = null;
  if (/velocity|bungee|waterfall/i.test(said)) edition = null;
  else if (/neoforge/i.test(said) || mods.includes('neoforge')) edition = null; // not one of the three editions
  else if (/\b(paper|purpur|spigot|bukkit|craftbukkit|folia|pufferfish|leaf|leaves|airplane|tuinity)\b/i.test(said)) edition = 'paper';
  else if (/\bforge\b/i.test(said) || mods.includes('forge') || mods.includes('fml')) edition = 'forge';
  else if (/\b(fabric|quilt)\b/i.test(said)) edition = 'fabric';
  return name || edition ? { edition, name } : null;
}

// A server with no address (it's optional on /new) is checked from the server mod's list alone.
// onPing(data): told what the status ping answered, when it answered (src/core/tenant.js keeps the server software).
export async function poll(env, nowSeconds, onPing = null) {
  const address = (env.MC_SERVER || '').trim();
  const pingable = ADDRESS_RE.test(address);

  const ts = Math.floor(nowSeconds / POLL_SECONDS) * POLL_SECONDS;

  const db = env.DB;
  let data = null;
  if (pingable) {
    try {
      const res = await fetch(`https://api.mcstatus.io/v2/status/java/${address}`, {
        headers: { 'User-Agent': 'mcserverstats (personal stats tracker)' },
      });
      if (!res.ok) throw new Error(`mcstatus.io responded ${res.status}`);
      data = await res.json();
      try { onPing?.(data); } catch { /* not worth the minute's check */ }
    } catch (err) {
      console.error('status check failed:', err.message);
    }
  }
  const mod = await modOnline(db, nowSeconds);
  // An API failure is not the server being offline, so without the mod's list either, record nothing.
  if (!data && !mod) return;

  const merged = mergeOnline(data, mod);
  if (merged.added) console.log(`the server mod's list added ${merged.added} player(s) the ping didn't name`);
  const { up, seen, max } = merged;
  let { online } = merged;

  const [dup, open, hidden, afkOpen, stintsOpen] = await db.batch([
    db.prepare('SELECT source FROM snapshots WHERE ts = ?').bind(ts),
    db.prepare(`SELECT id, uuid, start_ts FROM sessions WHERE end_ts >= ? AND source IS NULL AND ${notSinceVanished('sessions')}`).bind(ts - SESSION_GAP),
    db.prepare('SELECT name FROM hidden_players'),
    db.prepare('SELECT uuid, start_ts FROM afk WHERE end_ts >= ?').bind(ts - SESSION_GAP),
    db.prepare(`SELECT id, uuid, backend FROM stints WHERE end_ts >= ? AND source IS NULL AND ${notSinceVanished('stints')}`).bind(ts - SESSION_GAP),
  ]);
  // this minute was already recorded (unless only by an import: mcstats's own check takes its place, src/admin/imports/plan.js)
  if (dup.results.some((r) => r.source == null)) return;
  const imported = dup.results.length > 0;

  // Hidden players (the hidden_players table) aren't recorded or counted at all.
  const skip = new Set(hidden.results.map((r) => r.name.toLowerCase()));
  for (const [uuid, name] of seen) {
    if (!skip.has(name.toLowerCase())) continue;
    seen.delete(uuid);
    online = Math.max(0, online - 1);
  }

  const openByUuid = new Map(open.results.map((r) => [r.uuid, r.id]));
  const hourTs = Math.floor(ts / 3600) * 3600;

  // Who's AFK, by the mod's list (src/stats/afk.js): each one's stretch is begun or carried on to this check, and the
  // check keeps how many of its players they are.
  const away = new Map();
  if (afkOn(env) && mod && !mod.stopping) {
    for (const p of mod.players) if (Number.isFinite(p.afk) && seen.has(p.uuid)) away.set(p.uuid, p.afk);
  }
  const sessionStart = new Map(open.results.map((r) => [r.uuid, r.start_ts]));
  const afk = afkSteps(db, ts, POLL_SECONDS, away, (uuid) => sessionStart.get(uuid) ?? ts,
    new Set(afkOpen.results.map((r) => `${r.uuid}:${r.start_ts}`)));
  const afkNow = Math.min(afk.count, online);

  const stmts = [
    // vanished players are in none of what follows; that they were at this check is remembered while it could matter
    ...(mod?.vanished || []).map((p) => db.prepare('INSERT OR REPLACE INTO vanished (uuid, ts) VALUES (?, ?)').bind(p.uuid, ts)),
    db.prepare('DELETE FROM vanished WHERE ts < ?').bind(ts - SESSION_GAP),
    ...(imported ? [db.prepare('DELETE FROM snapshots WHERE ts = ?').bind(ts), db.prepare('DELETE FROM snapshot_backends WHERE ts = ?').bind(ts)] : []),
    db.prepare('INSERT INTO snapshots (ts, up, online, max, listed, afk) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(ts, up ? 1 : 0, online, max, seen.size, afkNow),
    db.prepare(
      `INSERT INTO hourly (hour_ts, samples, up_samples, online_sum, peak, afk_sum, active_peak) VALUES (?, 1, ?, ?, ?, ?, ?)
       ON CONFLICT(hour_ts) DO UPDATE SET
         samples = samples + 1,
         up_samples = up_samples + excluded.up_samples,
         online_sum = online_sum + excluded.online_sum,
         active_peak = max(COALESCE(active_peak, peak), excluded.active_peak),
         peak = max(peak, excluded.peak),
         afk_sum = afk_sum + excluded.afk_sum`
    ).bind(hourTs, up ? 1 : 0, online, online, afkNow, online - afkNow),
  ];

  // the address each player joined with (mod 2.19.0, src/stats/joins.js), kept with their session
  const hostOf = new Map(mod && !mod.stopping ? mod.players.filter((p) => p.host).map((p) => [p.uuid, p.host]) : []);
  for (const [uuid, name] of seen) {
    const id = openByUuid.get(uuid);
    const host = hostOf.get(uuid) ?? null;
    if (id !== undefined) {
      stmts.push(host
        ? db.prepare('UPDATE sessions SET end_ts = ?, host = COALESCE(host, ?) WHERE id = ?').bind(ts, host, id)
        : db.prepare('UPDATE sessions SET end_ts = ? WHERE id = ?').bind(ts, id));
    } else {
      stmts.push(
        db.prepare('INSERT INTO sessions (uuid, start_ts, end_ts, host) VALUES (?, ?, ?, ?)').bind(uuid, ts, ts, host),
        db.prepare(
          `INSERT INTO players (uuid, name, first_seen) VALUES (?, ?, ?)
           ON CONFLICT(uuid) DO UPDATE SET name = excluded.name, source = NULL`
        ).bind(uuid, name, ts)
      );
    }
  }

  // Time on each backend of a network (src/stats/backends.js): a stint per player per backend, carried on while they stay
  // there, the way sessions are. Each player is on the backend whose list names them; with no list from the mod at
  // all (the ping alone), on the unnamed one. A player only the ping names, on a network, is on no backend we know.
  const backendOf = new Map(mod && !mod.stopping ? mod.players.map((p) => [p.uuid, p.backend ?? '']) : []);
  const openStint = new Map(stintsOpen.results.map((r) => [`${r.uuid}|${r.backend}`, r.id]));
  const perBackend = new Map((mod?.backends || []).map((b) => [b.id, 0]));
  for (const uuid of seen.keys()) {
    const b = backendOf.get(uuid) ?? (mod ? null : '');
    if (b == null) continue;
    perBackend.set(b, (perBackend.get(b) || 0) + 1);
    const id = openStint.get(`${uuid}|${b}`);
    stmts.push(id !== undefined
      ? db.prepare('UPDATE stints SET end_ts = ? WHERE id = ?').bind(ts, id)
      : db.prepare('INSERT INTO stints (uuid, backend, start_ts, end_ts) VALUES (?, ?, ?, ?)').bind(uuid, b, ts, ts));
  }
  // and each backend's count at this check, for its own chart (only where the mod says who's where)
  if (mod && up) {
    for (const [b, n] of perBackend) stmts.push(db.prepare('INSERT OR REPLACE INTO snapshot_backends (ts, backend, online) VALUES (?, ?, ?)').bind(ts, b, n));
  }

  // (after the check's own row: a stretch counted back from before this check adds itself to the checks since)
  stmts.push(...afk.stmts, ...[...afk.hours, ...(imported ? [hourTs] : [])].map((h) => rebuildHour(db, h)));

  await db.batch(stmts);
  if (seen.size) await repairBlips(db, ts);
}

// SQL condition: the player of this row hasn't been vanished since it ended. A session is carried on over a missed check or
// two, but not over time they spent vanished.
const notSinceVanished = (t) => `NOT EXISTS (SELECT 1 FROM vanished v WHERE v.uuid = ${t}.uuid AND v.ts > ${t}.end_ts)`;

// An hour's figures worked out again from its checks (after some of them changed). An hour with no checks kept
// is left as it is.
export const REBUILD_HOUR_SQL = `INSERT INTO hourly (hour_ts, samples, up_samples, online_sum, peak, afk_sum, active_peak)
   SELECT ?1, COUNT(*), SUM(up), SUM(online), MAX(online), SUM(afk), MAX(online - afk) FROM snapshots WHERE ts >= ?1 AND ts < ?1 + 3600
   HAVING COUNT(*) > 0
   ON CONFLICT(hour_ts) DO UPDATE SET
     samples = excluded.samples, up_samples = excluded.up_samples,
     online_sum = excluded.online_sum, peak = excluded.peak,
     afk_sum = excluded.afk_sum, active_peak = excluded.active_peak`;
export const rebuildHour = (db, h) => db.prepare(REBUILD_HOUR_SQL).bind(h);

// What a check records, from the server-list ping (mcstatus.io's answer, or null if it failed) and the
// server mod's recent list of who's online (src/stats/online.js, or null without a recent one):
//   up      the server is running: the ping says so or the mod's list is recent (and not a shutdown);
//           a recent shutdown report wins over a ping that may still show the server as it was
//   seen    Map uuid -> name: everyone either names, once (by UUID, and by name in case the two disagree)
//   online  how many are on. With the mod's list: everyone in the union (its list is complete; the
//           ping's count can lag behind). Without it: the ping's count, or how many it named if that's more.
//           Someone the mod says is vanished is in neither, even if the ping names them.
//   added   how many the mod's list had that the ping didn't name
export function mergeOnline(data, mod) {
  const pingUp = data?.online === true;
  const modUp = !!mod && !mod.stopping;
  const up = mod ? modUp : pingUp;
  const seen = new Map();
  const names = new Set();
  const vanished = new Set((mod?.vanished || []).flatMap((p) => [p.uuid, p.name.toLowerCase()]));
  if (!up) return { up, seen, online: 0, max: null, added: 0 };
  const add = (uuid, name) => {
    const id = typeof uuid === 'string' ? uuid.toLowerCase() : '';
    if (!id || id === NIL_UUID || seen.has(id)) return false;
    const n = name || 'unknown';
    if (names.has(n.toLowerCase()) || vanished.has(id) || vanished.has(n.toLowerCase())) return false;
    seen.set(id, n);
    names.add(n.toLowerCase());
    return true;
  };
  if (pingUp) for (const p of data.players?.list ?? []) add(p.uuid, p.name_clean || p.name_raw);
  let added = 0;
  if (modUp) for (const p of mod.players) if (add(p.uuid, p.name)) added++;
  const reported = pingUp ? (data.players?.online ?? 0) : 0;
  const online = modUp ? seen.size : Math.max(reported, seen.size);
  return { up, seen, online, max: pingUp ? (data.players?.max ?? null) : null, added };
}

// Occasionally a check reports nobody online for a minute while everyone is still playing.
// Once players are seen again within SESSION_GAP, their sessions span that check, so an empty
// (or offline) reading in between is replaced by the number of players bridged across it.
// Only fully empty readings are touched: a smaller dip could be someone really relogging.
async function repairBlips(db, ts) {
  const res = await db.prepare(
    `UPDATE snapshots
     SET up = 1,
         online = (SELECT COUNT(*) FROM sessions x WHERE x.start_ts < snapshots.ts AND x.end_ts > snapshots.ts),
         afk = (SELECT COUNT(*) FROM afk a WHERE a.start_ts < snapshots.ts AND a.end_ts > snapshots.ts)
     WHERE ts > ?1 AND ts < ?2 AND (online = 0 OR up = 0)
       AND EXISTS (SELECT 1 FROM sessions x WHERE x.start_ts < snapshots.ts AND x.end_ts > snapshots.ts)
     RETURNING ts`
  ).bind(ts - SESSION_GAP, ts).all();
  const hours = new Set(res.results.map((r) => Math.floor(r.ts / 3600) * 3600));
  if (!hours.size) return;
  await db.batch([...hours].map((h) => rebuildHour(db, h)));
  console.log(`repaired ${res.results.length} empty reading(s)`);
}
