// Counts what a server uses against its limits (src/usage/limits.js), inside its own Tenant object (src/core/tenant.js, t.meter),
// and tells its owner by email when it gets close (src/usage/page.js has the page, Admin → Usage).
//
// Kept in the server's own database: usage_days, a number for each metric and UTC day, so a week is the sum of its days. Two
// aren't counted there, since what they come to is known already, and one is a count of its own:
//   players  the player-minutes its checks add up (hourly.online_sum, src/stats/poll.js)
//   cache    what the copies of its world take up now, as its relays last said (LIVE_CACHE: { backend: bytes }, src/live/liveview.js)
//   log      what players said that's in the chat log (usage_stored). Counting the log reads all of it, so the count is kept, moved
//            as lines come and go, and made again once a day
//
// What happens at a limit, until the week is over or the limit is raised:
//   cache     nothing is added to the world kept for visitors; what's there is kept up to date (democopy.js over())
//   liveview  Liveview pauses: visitors have the kept world, admins are told why (src/live/liveview.js)
//   views     visitors' pages stop updating by themselves; members' go on (src/index.js, `slow`)
//   chat      what players say isn't added to the chat log; joins, deaths and the rest are (src/stats/chat.js)
//   log       it isn't reached: from 95% the oldest of what players said is deleted to make room (rollLog). Joins, deaths and the
//             rest are never deleted. Where its admins switched that off (CHAT_ROLL_OFF), it's as for chat
//   players   it has none: playtime is always recorded, and only counted
//   rewinds   new flags aren't recorded (src/moderation/ingest.js)
//
// check() runs every ten minutes (the alarm) and with the site's census: it brings the tier and limits over from the directory, puts
// what's been used there for /internal/servers, and sends the alerts.
import { sendEmail, usageEmail } from '../accounts/email.js';
import { liveName } from '../stats/backends.js';
import { visitedBackends } from '../live/democonfig.js';
import { cleanLimits, dayOf, levelOf, limitsOf, MB, METRIC_IDS, METRICS, NEAR, ROLL_AT, tierOf, WEEK, weekOf, weekStart } from './limits.js';

const KEEP_WEEKS = 12;
const TALK = ['chat', 'say', 'emote']; // what players said (src/stats/chat.js)
const ROLL_MAX = 1000; // how many lines one upload deletes at the most
const RECOUNT = 86400;
export const ALERT_TO = ['owner', 'admins'];
const nowSec = () => Math.floor(Date.now() / 1000);
const parsed = (text) => { try { return JSON.parse(text) || {}; } catch { return {}; } };

// Who's emailed about limits, and when: { near, over, to }. As it comes: at 90% and at the limit, the owner only.
export function alertsOf(text) {
  const a = parsed(text);
  return { near: a.near !== false, over: a.over !== false, to: ALERT_TO.includes(a.to) ? a.to : 'owner' };
}

export class UsageMeter {
  constructor(tenant) {
    this.t = tenant;
    this.sql = tenant.ctx.storage.sql;
    this.checking = null;
  }

  tier() { return tierOf(this.t.settings, this.t.id); }
  limits() { return limitsOf(this.tier(), this.t.settings.LIMITS); }

  add(metric, n = 1, now = nowSec()) {
    if (!(n > 0)) return;
    this.sql.exec('INSERT INTO usage_days (day, metric, n) VALUES (?, ?, ?) ON CONFLICT (day, metric) DO UPDATE SET n = n + excluded.n', dayOf(now), metric, n);
  }

  cacheBytes() {
    return Object.values(parsed(this.t.settings.LIVE_CACHE)).reduce((n, b) => n + (Number(b) || 0), 0);
  }

  // What was used in one week, by metric. cache: what there is now, whichever week that is.
  used(week = weekOf(nowSec())) {
    const from = weekStart(week);
    const out = Object.fromEntries(METRIC_IDS.map((k) => [k, 0]));
    for (const r of this.sql.exec('SELECT metric, SUM(n) AS n FROM usage_days WHERE day >= ? AND day < ? GROUP BY metric', week, dayOf(from + WEEK)).toArray()) if (r.metric in out) out[r.metric] = r.n;
    out.players = (this.sql.exec('SELECT SUM(online_sum) AS n FROM hourly WHERE hour_ts >= ? AND hour_ts < ?', from, from + WEEK).one().n || 0) / 60;
    out.cache = this.cacheBytes() / MB;
    out.log = this.logSize();
    return out;
  }

  // Whether a limit has been reached. Cheap enough to ask at every upload: a week is seven rows.
  over(metric) {
    if (this.limits()[metric] == null) return false;
    const week = weekOf(nowSec());
    const n = metric === 'log' ? this.logSize() : metric === 'cache' ? this.used(week)[metric]
      : this.sql.exec('SELECT SUM(n) AS n FROM usage_days WHERE metric = ? AND day >= ?', metric, week).one().n || 0;
    return n >= this.limits()[metric];
  }

  // Every metric with its limit: [{ id, stored, used, limit, level }]
  now(week = weekOf(nowSec())) {
    const used = this.used(week), limits = this.limits();
    return METRIC_IDS.map((id) => ({ id, stored: !!METRICS[id].stored, used: used[id], limit: limits[id], level: levelOf(used[id], limits[id]), ...(id === 'log' && { roll: this.rolls() }) }));
  }

  // The ones worth a banner on its admins' pages (src/admin/admin.js me()), or null. A chat log that's making room for itself
  // stays at 95% for good, and nothing is wrong with it.
  warnings() {
    const week = weekOf(nowSec());
    const list = this.now(week).filter((m) => m.level && !(m.id === 'log' && this.rolling()));
    return list.length ? { week, resets: weekStart(week) + WEEK, tier: this.tier(), list } : null;
  }

  // The weeks before this one, newest first, from the first that has anything: [{ week, used }]
  history(weeks = 8) {
    const out = [];
    const start = weekStart(weekOf(nowSec()));
    for (let i = 1; i <= weeks; i++) {
      const week = dayOf(start - i * WEEK), used = this.used(week);
      delete used.cache;
      delete used.log;
      out.push({ week, used });
    }
    while (out.length && Object.values(out.at(-1).used).every((n) => !n)) out.pop();
    return out;
  }

  // ---------- the chat log's size ----------

  // How many lines of what players said are in the log now.
  logSize(fresh = false) {
    const had = fresh ? null : this.sql.exec("SELECT n FROM usage_stored WHERE metric = 'log'").toArray()[0];
    if (had) return had.n;
    const { n } = this.sql.exec(`SELECT COUNT(*) AS n FROM chat WHERE kind IN (${TALK.map(() => '?')})`, ...TALK).one();
    this.sql.exec("INSERT INTO usage_stored (metric, n, counted_at) VALUES ('log', ?1, ?2) ON CONFLICT (metric) DO UPDATE SET n = ?1, counted_at = ?2", n, nowSec());
    return n;
  }
  // Lines came (or went, below 0). One that has never been counted is left for logSize() to count.
  moveLog(n) {
    if (n) this.sql.exec("UPDATE usage_stored SET n = MAX(0, n + ?) WHERE metric = 'log'", n);
  }

  // Whether the oldest lines are deleted to make room: unless its admins switched that off. A limit of 0 keeps nothing new, and
  // must not empty the log.
  rolls() { return this.t.settings.CHAT_ROLL_OFF !== '1' && this.limits().log > 0; }
  // And whether that has begun: not before its wait is over (CHAT_ROLL_FROM), nor before the directory has said which tier the
  // server is, or a partner's log would be cut to a Basic server's.
  rolling(now = nowSec()) {
    const from = Number(this.t.settings.CHAT_ROLL_FROM);
    return this.rolls() && this.t.settings.PARTNER != null && from > 0 && now >= from;
  }
  rollFrom() { return Number(this.t.settings.CHAT_ROLL_FROM) || 0; }

  // Whether what players say is still added to the log.
  takesTalk() { return !this.over('chat') && (this.rolls() || !this.over('log')); }

  // Deletes the oldest of what players said, as far as it's past 95% of the limit. -> how many lines went
  // (each kind's oldest by its own index, so it never reads past the joins and deaths that stay)
  rollLog() {
    if (!this.rolling()) return 0;
    const extra = Math.min(ROLL_MAX, this.logSize() - Math.floor(this.limits().log * ROLL_AT));
    if (extra <= 0) return 0;
    const oldest = TALK.map((k) => `SELECT * FROM (SELECT id, ts_ms FROM chat WHERE kind = '${k}' ORDER BY ts_ms, id LIMIT ?1)`).join(' UNION ALL ');
    const gone = this.sql.exec(`DELETE FROM chat WHERE id IN (SELECT id FROM (${oldest}) ORDER BY ts_ms, id LIMIT ?1) RETURNING id`, extra).toArray().length;
    this.moveLog(-gone);
    return gone;
  }

  // ---------- Liveview ----------

  // How much a relay may keep (its other backends' share taken off) and whether Liveview's hours are up.
  forRelay(backend) {
    const others = Object.entries(parsed(this.t.settings.LIVE_CACHE)).reduce((n, [b, bytes]) => (b === backend ? n : n + (Number(bytes) || 0)), 0);
    return { room: Math.max(0, this.limits().cache * MB - others), spent: this.over('liveview') };
  }

  // What one relay's copies take, kept when it's changed.
  noteCache(backend, bytes) {
    const all = parsed(this.t.settings.LIVE_CACHE);
    if ((all[backend] || 0) === bytes) return;
    if (bytes > 0) all[backend] = bytes; else delete all[backend];
    this.t.put('LIVE_CACHE', Object.keys(all).length ? JSON.stringify(all) : '');
    this.t.load();
  }

  // Asks the relays of the worlds visitors can see, and of any that had something before.
  async askRelays() {
    const { t } = this;
    const env = t.serverEnv();
    if (!env.LIVEVIEW) return;
    const home = !!t.env.HOME_SERVER && t.settings.SLUG === t.env.HOME_SERVER;
    const worlds = new Set([...(home ? [''] : visitedBackends(t.settings)), ...Object.keys(parsed(t.settings.LIVE_CACHE))]);
    await Promise.all([...worlds].map(async (b) => {
      try {
        const res = await env.LIVEVIEW.get(env.LIVEVIEW.idFromName(liveName(b))).fetch('https://relay/bytes');
        if (res.ok) this.noteCache(b, Number((await res.json()).bytes) || 0);
      } catch (err) {
        console.error('usage: relay:', err.message);
      }
    }));
  }

  // ---------- with the directory ----------

  // The tier and limits as the site's operators set them. Before there were tiers in the directory a server could be made a
  // partner on its own Admin page, which only its own object knew: one of those is put there now.
  async syncPlan() {
    const { t } = this;
    const row = await t.env.DIRECTORY.prepare('SELECT tier, limits FROM server_limits WHERE server_id = ?').bind(t.id).first();
    if (!row && t.settings.PARTNER === '1') {
      await t.env.DIRECTORY.prepare("INSERT OR IGNORE INTO server_limits (server_id, tier, set_by, set_at) VALUES (?, 'partner', 'its own setting', ?)").bind(t.id, nowSec()).run();
      return;
    }
    await t.applyPlan({ tier: row?.tier === 'partner' ? 'partner' : 'basic', limits: cleanLimits(row?.limits) });
  }

  // One at a time: a check that's still going is the one everyone waits for.
  check() {
    return (this.checking ??= this.run().finally(() => { this.checking = null; }));
  }
  async run() {
    const { t } = this;
    if (!t.settings.SLUG || t.settings.CLOSED_AT) return;
    await this.syncPlan();
    await this.askRelays();
    const now = nowSec(), week = weekOf(now);
    this.sql.exec('DELETE FROM usage_days WHERE day < ?', dayOf(weekStart(week) - KEEP_WEEKS * WEEK));
    const counted = this.sql.exec("SELECT counted_at FROM usage_stored WHERE metric = 'log'").toArray()[0];
    if (!counted || counted.counted_at < now - RECOUNT) this.logSize(true);
    // a log that's far past its limit (one that was there before the limit, say) is caught up with here, a piece at a time
    for (let i = 0; i < 10 && this.rollLog() === ROLL_MAX; i++);
    const list = this.now(week);
    // (with when its mod was last heard from, 0 for never, which /internal/servers shows: src/site/internal.js)
    const heard = Number(t.settings.LAST_UPLOAD_AT || t.settings.FIRST_UPLOAD_AT) || 0;
    const data = JSON.stringify({ ...Object.fromEntries(list.map((m) => [m.id, Math.round(m.used * 10) / 10])), heard });
    await t.env.DIRECTORY.prepare('INSERT INTO server_usage (server_id, week, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (server_id, week) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at')
      .bind(t.id, week, data, now).run();
    await this.alert(list, week);
  }

  // ---------- alerts ----------

  // One email for everything that has passed 90% or its limit since the last: each is told of once a week. What's stored can stay
  // near its limit for good, so that's told of once, and again only after it has been well under.
  async alert(list, week) {
    const { t } = this;
    const want = alertsOf(t.settings.USAGE_ALERTS);
    const keyOf = (m, level) => `${m.id}:${level}:${m.stored ? 'stored' : week}`;
    const told = (key) => this.sql.exec('SELECT 1 FROM usage_alerts WHERE key = ?', key).toArray().length > 0;
    const fresh = [], keys = [];
    for (const m of list) {
      if (m.stored && m.used < m.limit * (NEAR - 0.1)) this.sql.exec('DELETE FROM usage_alerts WHERE key IN (?, ?)', keyOf(m, 'near'), keyOf(m, 'over'));
      if (!m.level || told(keyOf(m, m.level))) continue;
      for (const level of m.level === 'over' ? ['near', 'over'] : ['near']) if (!told(keyOf(m, level))) keys.push(keyOf(m, level));
      if (want[m.level]) fresh.push(m);
    }
    if (!keys.length) return;
    // noted before anything is sent, so that nothing is ever sent twice; taken back if none of it could be
    for (const key of keys) this.sql.exec('INSERT OR IGNORE INTO usage_alerts (key, at) VALUES (?, ?)', key, nowSec());
    this.sql.exec('DELETE FROM usage_alerts WHERE at < ? AND key NOT LIKE \'%:stored\'', nowSec() - KEEP_WEEKS * WEEK);
    if (!fresh.length) return;
    const to = await this.recipients(want.to);
    if (!to.length) return;
    const origin = (t.env.SITE_ORIGIN || '').replace(/\/+$/, '');
    const mail = usageEmail({ name: t.settings.NAME || t.settings.SLUG, link: `${origin}/${t.settings.SLUG}#/admin/usage`, tier: this.tier(), list: fresh, resets: weekStart(week) + WEEK });
    const sent = await Promise.all(to.map((email) => sendEmail(t.env, { to: email, ...mail })));
    console.log(`usage: ${t.settings.SLUG} ${fresh.map((m) => `${m.id} ${m.level}`).join(', ')}: emailed ${sent.filter(Boolean).length} of ${to.length}`);
    if (!sent.some(Boolean)) for (const key of keys) this.sql.exec('DELETE FROM usage_alerts WHERE key = ?', key);
  }

  // Only people with an mcstats account: an invitation nobody has taken up isn't someone to write to.
  async recipients(to) {
    const rows = this.sql.exec(`SELECT email FROM user_perms WHERE role = 'owner'${to === 'admins' ? " OR (role = 'admin' AND admin = 1)" : ''}`).toArray();
    return this.t.withAccounts(rows.map((r) => r.email));
  }
}
