// One Minecraft server's object. Everything recorded for the server lives in this object's own SQLite and
// nowhere else: its migrations (src/core/schema.js) run when it starts. It's named by the server's id
// (src/core/directory.js), which only the Worker hands out, so no request can name it on its own.
//
// It answers:
//   fetch   the server's API (/api/... with the /<slug> taken off), sent by the Worker with
//           X-MCS-Who (what the cookies proved: joined, and which account; src/index.js) or, for the mod's uploads, X-MCS-Ingest
//           (the key is checked here, against this server's own key table)
//   alarm   the once-a-minute status check (src/stats/poll.js) and the hourly gap fill, for this server only
//   RPC     setup, settings, keys, members, and the database for the server's other objects (query)
import { DurableObject } from 'cloudflare:workers';
import { localDb } from './sql.js';
import { DATA_TABLES, migrate } from './schema.js';
const NETWORK_TABLES = ['backends', 'backend_online', 'stints', 'snapshot_backends', 'gear_backends', 'skins', 'skin_images'];
// the game's own counts and the server's performance (mod 2.19.0: src/stats/gamestats.js, src/stats/perf.js)
const STATS_TABLES = ['player_stats', 'stat_hours', 'perf', 'backend_stats', 'backend_mob_hours'];
import { SETTING_RE, tenantEnv } from './tenantenv.js';
import { handleApi } from './api.js';
import { accountMode } from '../stats/cracked.js';
import { poll, softwareFrom } from '../stats/poll.js';
import { fillGaps } from '../stats/gapfill.js';
import { prunePerf } from '../stats/perf.js';
import { expireStage } from '../admin/imports/plan.js';
import { forgetPerms, loadPerms, ROLES, setRoleStmt } from '../accounts/roles.js';
import { clearCache } from './cache.js';
import { readOld } from '../stats/killformats.js';
import { cleanEmail, EMAIL_RE, emailTag, newJoinToken, sameString, sha256Hex } from '../accounts/session.js';
import { limit, tooMany } from './limiter.js';
import { cleanTz, json } from './util.js';
import { parseStart } from '../stats/seasons.js';
import { cleanAccent, TAB_STYLES } from '../pages/look.js';
import { cleanLang, LANGS } from '../pages/lang.js';
import { BANNER_BGS, cleanAbout, cleanAboutShort, cleanLayout, layoutSetting, MAX_ABOUT, MAX_ABOUT_SHORT } from '../pages/layout.js';
import { EXTENSIONS, extensionList, extensionOptions, extensionServers, cleanOption } from '../pages/extensions.js';
import { handleServerAdmin } from '../admin/serveradmin.js';
import { handleSeasons } from '../admin/seasonadmin.js';
import { modOnline } from '../stats/online.js';
import { homeNow, homeRest } from '../stats/homesummary.js';
import { cleanCommandsOff } from '../mod/commands.js';
import { GROUP_SOURCES, GROUP_USES } from '../stats/groups.js';
import { TEAM_SOURCES, TEAM_USES } from '../stats/teamsync.js';
import { cleanBackend, handleNetwork, linkName, listBackends, shownBackends } from '../stats/backends.js';
import { configFor, uploadOrigin } from '../site/site.js';
import { cleanAddress } from '../site/status.js';
import { sketcher } from '../site/playersketch.js';
import { chatLinkOf, cleanChatLink, noteLink } from '../accounts/chatlink.js';
import { notePlayer } from '../accounts/picture.js';
import { connectedPlayer } from '../accounts/connect.js';
import { isWhispers } from '../stats/whisper.js';
import { handlePlaces } from '../live/places.js';
import { makeRoom } from '../moderation/ingest.js';
import { canModerate } from '../moderation/moderation.js';
import { forMod } from '../moderation/plan.js';
import { staffList } from '../moderation/staff.js';
import { tellModeration } from '../live/link.js';
import { LiveTeller } from '../live/tell.js';
import { compareVersions } from '../mod/modupdate.js';
import { expiryFacts, isLinked } from '../accounts/expiry.js';
import { UsageMeter } from '../usage/meter.js';
import { handleUsage } from '../usage/page.js';
import { cleanLimits } from '../usage/limits.js';

const ADDRESS_RE = /^[A-Za-z0-9.-]+(:\d{1,5})?$/;
const MINUTE = 60_000;

// Settings anyone with access may see (the page and /new show them). The rest stay inside.
const PUBLIC_SETTINGS = ['TZ_NAME', 'TZ_VIEWER', 'TZ_PICK', 'CURRENT_SEASON', 'CHAT_RESETS', 'PUBLIC', 'INDEXABLE', 'ACCENT', 'TAB_STYLE', 'DATA_NOTE', 'TEAM_SOURCE', 'TEAM_USE', 'GROUP_SOURCE', 'GROUP_USE'];

const MAX_KEYS = 60; // keys of its Minecraft servers' own that aren't for one backend; past that the oldest stop (addKey)
const LIVEVIEW_OFF_AFTER = 60; // seconds (pagesOff)

export class Tenant extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.id = ctx.id.name;
    this.db = localDb(ctx.storage);
    this.meter = new UsageMeter(this); // what it uses, and its limits (src/usage/)
    this.live = new LiveTeller(this); // what its other objects hear of the mod's uploads (src/live/tell.js)
    ctx.blockConcurrencyWhile(async () => {
      migrate(ctx.storage);
      this.load();
      await this.arm();
      // the directory's copy of the address came after many servers were made: each fills its own in the first time
      // it starts (not waited for; tried again next start if it fails)
      if (this.settings.SLUG && this.settings.DIR_SYNC !== '1') this.ctx.waitUntil(this.syncDirectory());
      if (this.settings.FIRST_UPLOAD_AT && this.settings.LINKED_SYNC !== '1') this.ctx.waitUntil(this.syncLinked());
    });
  }

  // The directory keeps a copy of the server's game address, for the landing page's status lookup to find public
  // servers by address (src/site/status.js; whether it's public has its own copy, setPublicFlag in src/core/directory.js).
  // Written whenever the address changes.
  // A failure is logged and never stops what changed the setting: the lookup only misses this server until next time.
  async syncDirectory() {
    const address = cleanAddress(this.settings.MC_SERVER || '') || null;
    try {
      await this.env.DIRECTORY.prepare('UPDATE servers SET address = ? WHERE id = ?').bind(address, this.id).run();
    } catch (err) {
      console.error('directory sync:', err.message);
      return;
    }
    if (this.settings.DIR_SYNC !== '1') { this.put('DIR_SYNC', '1'); this.load(); }
  }

  // The directory's copy of when the mod first sent something (servers.linked_at): the sitemap, setup and the sweep for pages
  // nobody uses go by it. A failure is tried again the next time this object starts.
  async syncLinked() {
    try {
      await this.env.DIRECTORY.prepare('UPDATE servers SET linked_at = ? WHERE id = ?').bind(Number(this.settings.FIRST_UPLOAD_AT), this.id).run();
    } catch (err) {
      console.error('linked sync:', err.message);
      return;
    }
    this.put('LINKED_SYNC', '1');
    this.load();
  }

  load() {
    this.settings = Object.fromEntries(this.ctx.storage.sql.exec('SELECT key, value FROM settings').toArray().map((r) => [r.key, r.value]));
  }

  put(key, value) {
    if (value == null || value === '') this.ctx.storage.sql.exec('DELETE FROM settings WHERE key = ?', key);
    else this.ctx.storage.sql.exec('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, String(value));
  }

  get tenant() {
    return { id: this.id, slug: this.settings.SLUG ?? null, name: this.settings.NAME ?? null };
  }

  serverEnv(extra = {}) {
    // (STORAGE: the object's own storage, for work too big for one batch: an import, src/admin/imports/plan.js)
    // (TENANT_SELF, STAFF_CHANGED: Moderation's own settings, and telling the mod when the staff changed: src/moderation/)
    return tenantEnv(this.env, this.tenant, this.db, this.settings, {
      MOD_HEARD: (wait) => this.modHeard(wait), STORAGE: this.ctx.storage, TENANT_SELF: this, STAFF_CHANGED: () => this.staffChanged(), ...extra });
  }

  // Its join password is another one now, which the directory keeps: pages open since before are checked again before any more
  // chat is pushed to them (src/live/tell.js access).
  async accessChanged() {
    this.put('ACCESS_AT', Date.now());
    this.load();
  }

  // Admin → Moderation's settings (src/moderation/plan.js checked them). Returns the server's env as it now is.
  setModeration(settings) {
    this.put('MODERATION', JSON.stringify(settings));
    this.load();
    return this.serverEnv();
  }

  // For this server's relays: the locations visitors may be shown, and how (src/live/democonfig.js). Coordinates, so for them only.
  // room, spent: how many bytes of its world that relay (its backend's) may keep, and whether Liveview's hours are up (src/usage/).
  async visitorSettings(backend = '') {
    const { LIVE_PLACES, LIVE_VISITORS, LIVEVIEW_OFF } = this.settings;
    return { LIVE_PLACES, LIVE_VISITORS, LIVEVIEW_OFF, ...this.meter.forRelay(backend) };
  }

  // A relay says how long the mod has been connected for Liveview since it last did. -> whether that's all there is this week
  async noteLiveview(seconds = 0) {
    this.meter.add('liveview', Math.max(0, Math.min(seconds, 86400)) / 3600);
    return this.meter.over('liveview');
  }

  // What the mod is told of them, with who the staff are (src/live/link.js, each time it connects and when any of it changes).
  async moderationForMod() {
    return forMod(this.serverEnv(), await staffList(this.db));
  }

  // The staff by Minecraft name changed: the mod hears, and nobody's remembered permissions are from before.
  async staffChanged() {
    const env = this.serverEnv();
    for (const r of this.ctx.storage.sql.exec('SELECT email FROM user_perms').toArray()) forgetPerms(env, r.email);
    await tellModeration(env);
  }

  // Its tier and any limits of its own, as the site's operators set them on /internals/servers. The directory has them; this is the
  // copy everything here goes by (src/usage/limits.js). The mod hears when the tier changes, since rewinds go by it.
  async applyPlan({ tier, limits }) {
    const partner = tier === 'partner' ? '1' : '0', was = this.settings.PARTNER;
    const own = cleanLimits(limits), text = Object.keys(own).length ? JSON.stringify(own) : '';
    if (was === partner && (this.settings.LIMITS || '') === text) return;
    const before = this.meter.tier();
    this.put('PARTNER', partner);
    this.put('LIMITS', text);
    this.load();
    if (this.meter.tier() !== before) await tellModeration(this.serverEnv());
  }
  async setPlan(plan) {
    await this.applyPlan(plan);
    await this.meter.check();
  }

  // When the mod last got an upload in (any of /api/ingest/*), kept in memory only: { at (ms), path }, or null since
  // this object started. It sends who's online every 20 seconds whatever its settings, web chat off included, so
  // Admin → Connections' test (src/admin/admin.js link.test) can tell the mod is alive without the web chat connection.
  // modHeard(wait) answers at once if it was heard in the last 25 seconds, otherwise waits up to `wait` ms for the
  // next upload; null if none came.
  noteHeard(path) {
    this.heard = { at: Date.now(), path };
    const waiting = this.heardWaiters || [];
    this.heardWaiters = [];
    for (const done of waiting) done(this.heard);
  }
  modHeard(wait = 0) {
    if (this.heard && Date.now() - this.heard.at < 25_000) return Promise.resolve(this.heard);
    if (!wait) return Promise.resolve(this.heard || null);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.heardWaiters = (this.heardWaiters || []).filter((f) => f !== done);
        resolve(null);
      }, wait);
      const done = (h) => { clearTimeout(timer); resolve(h); };
      (this.heardWaiters ||= []).push(done);
    });
  }

  // Whether the once-a-minute check has anything to go on: an address to ping, or the server mod, which
  // reports who's online by itself (the address is optional on /new, and without one the mod's list is
  // the whole check: src/stats/poll.js).
  collecting() {
    if (this.settings.PAUSED === '1' || this.settings.CLOSED_AT) return false;
    return ADDRESS_RE.test(this.settings.MC_SERVER || '') || !!this.settings.FIRST_UPLOAD_AT;
  }

  // The status check runs while there's something to check and nothing has paused the server.
  async arm() {
    const want = !!this.settings.SLUG && this.collecting();
    const at = await this.ctx.storage.getAlarm();
    if (want && at == null) await this.ctx.storage.setAlarm(Math.ceil((Date.now() + 1) / MINUTE) * MINUTE);
    if (!want && at != null) await this.ctx.storage.deleteAlarm();
  }

  async alarm() {
    const now = Math.floor(Date.now() / 1000);
    try {
      if (this.collecting()) {
        const env = this.serverEnv();
        await poll(env, now, (d) => this.noteSoftware(d));
        // a kill or death format added lately goes through more of the log (src/stats/killformats.js)
        const old = await readOld(env.DB).catch((err) => { console.error('kill formats:', err.message); return { read: 0 }; });
        if (old.read) await clearCache(env.DB);
        // what's been used against its limits, for its operators and its alerts (src/usage/meter.js)
        if (Math.floor(now / 60) % 10 === 3) await this.meter.check().catch((err) => console.error('usage:', err.message));
        // once an hour, fill in minutes an outage kept from being recorded (src/stats/gapfill.js)
        if (Math.floor(now / 60) % 60 === 7) {
          await fillGaps(env, now);
          await makeRoom(env); // rewinds past their time (src/moderation/ingest.js)
          await prunePerf(env.DB, now); // and drop performance figures past their time (src/stats/perf.js)
          expireStage(this.ctx.storage.sql); // and an import nobody finished (src/admin/imports/plan.js)
        }
      }
    } finally {
      await this.arm();
    }
  }

  // ---------- RPC: for the Worker and this server's other objects ----------

  // The database, for this server's other objects (sql.js remoteDb): [{ q, p, mode }] in one transaction.
  async query(ops) {
    return this.db.run(ops);
  }

  // Throws away a server that was never used, for starting setup over (/new): everything it has is
  // emptied. Refused once the mod has sent anything, or for the server from before servers had their own.
  async discardUnused() {
    if (this.settings.FIRST_UPLOAD_AT || this.settings.LEGACY === '1') return { error: 'in use' };
    await this.wipe();
    return { ok: true };
  }

  // Everything this server has, gone, and left empty, as a server that was never made.
  async wipe() {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    migrate(this.ctx.storage);
    this.load();
  }

  // ---------- leaving, and closing when nobody's left (src/accounts/closing.js) ----------

  // `email` leaves this server: Remove on "Your servers". Their role here goes. Someone else still on it means
  // the server carries on, except that its only owner can't leave them without one. The last person leaving
  // closes it, and only when they've said they mean that (close), since a closed server is deleted after a week.
  // People are the members with an mcstats account: an invitation nobody has taken up doesn't keep a server open.
  //   { left: false }                        they had no role here (they only joined with the password, say)
  //   { left: true, owner }                  gone; owner: an owner still here, for the directory's record
  //   { last: true }                         they're the last one: asked again with close
  //   { closed: true, closed_at }            they were, and the server is closed now
  //   { error: 'only_owner' | 'legacy' }
  // check: only says which of these it would be; nothing changes (deleting an account asks every server first).
  async leave(email, { close = false, check = false } = {}) {
    const e = cleanEmail(email);
    const sql = this.ctx.storage.sql;
    const mine = sql.exec('SELECT role FROM user_perms WHERE email = ?', e).toArray()[0];
    if (!mine || this.settings.CLOSED_AT) return { left: false };
    const others = sql.exec('SELECT email, role FROM user_perms WHERE email != ?', e).toArray();
    const people = new Set(await this.withAccounts(others.map((r) => r.email)));
    // an owner with an account first, for who the directory says owns it
    const owners = others.filter((r) => r.role === 'owner').map((r) => r.email).sort((a, b) => people.has(b) - people.has(a));
    if (people.size) {
      if (mine.role === 'owner' && !owners.length) return { error: 'only_owner' };
      if (check) return { left: true, owner: owners[0] ?? null };
      sql.exec('DELETE FROM user_perms WHERE email = ?', e);
      forgetPerms(this.serverEnv(), e);
      return { left: true, owner: owners[0] ?? null };
    }
    // the server from before servers had their own is the site's operators' to keep or not
    if (this.settings.LEGACY === '1') return { error: 'legacy' };
    if (!close || check) return { last: true };
    const at = Math.floor(Date.now() / 1000);
    this.ctx.storage.transactionSync(() => {
      this.put('CLOSED_AT', at);
      this.put('CLOSED_BY', e);
      this.put('CLOSED_ROLE', mine.role);
      sql.exec('DELETE FROM user_perms WHERE email = ?', e);
    });
    forgetPerms(this.serverEnv(), e);
    this.load();
    await this.arm(); // no more status checks while it's closed
    return { closed: true, closed_at: at };
  }

  // `email`'s mcstats account is being deleted (src/accounts/deleting.js), after it left: its linked player goes, and its
  // page views are kept under a random name, so the analytics count the same.
  async forgetAccount(email) {
    const e = cleanEmail(email);
    const sql = this.ctx.storage.sql;
    sql.exec('DELETE FROM player_accounts WHERE email = ?', e);
    sql.exec('UPDATE site_visits SET visitor = ? WHERE lower(visitor) = ?', `deleted-${crypto.randomUUID()}`, e);
    const env = this.serverEnv();
    forgetPerms(env, e);
    await Promise.all([notePlayer(env, e, null), noteLink(env, e, null)]);
  }

  // The emails, of these, that have an mcstats account.
  async withAccounts(emails) {
    const out = [];
    for (let i = 0; i < emails.length; i += 50) {
      const part = emails.slice(i, i + 50);
      const { results } = await this.env.DIRECTORY.prepare(`SELECT email FROM accounts WHERE email IN (${part.map(() => '?').join(', ')})`).bind(...part).all();
      out.push(...results.map((r) => r.email));
    }
    return out;
  }

  // Undoes closing, before it's deleted: whoever closed it is back with the role they had.
  async reopen() {
    if (!this.settings.CLOSED_AT) return { error: 'open' };
    const email = this.settings.CLOSED_BY;
    const role = ROLES.includes(this.settings.CLOSED_ROLE) ? this.settings.CLOSED_ROLE : 'owner';
    await setRoleStmt(this.db, email, role, 'reopened').run();
    forgetPerms(this.serverEnv(), email);
    this.ctx.storage.transactionSync(() => {
      for (const k of ['CLOSED_AT', 'CLOSED_BY', 'CLOSED_ROLE']) this.put(k, '');
    });
    this.load();
    await this.arm();
    return { ok: true, email, role };
  }

  // A closed server's week is up: everything it recorded is deleted. Refused for one that isn't closed.
  async purgeClosed() {
    if (!this.settings.CLOSED_AT) return { error: 'open' };
    await this.wipe();
    return { ok: true };
  }

  // ---------- pages nobody uses (src/accounts/expiry.js) ----------

  // What that goes by: when the mod was first and last heard from, and what its owners have been warned of.
  async expiryFacts() {
    return { ...expiryFacts(this.settings), slug: this.settings.SLUG ?? null, expired: this.settings.EXPIRED_AT != null };
  }

  // Its owners have been emailed: { kind: 'unlinked' | 'inactive', warned_at, delete_at, final_at? }. The next upload clears it
  // (noteUpload). Refused if the mod was heard from while the email was being sent.
  async setExpiry(next) {
    const f = expiryFacts(this.settings);
    if (f.kept || next.kind !== (f.first ? 'inactive' : 'unlinked') || (f.last || null) !== (next.last ?? null)) return { error: 'heard' };
    this.put('EXPIRY', JSON.stringify(next));
    this.load();
    return { ok: true };
  }

  // Exempt from that, or not (/internals/servers). Either way it starts over: one that stops being exempt gets both emails first.
  async setExempt(on) {
    this.put('EXPIRY_KEEP', on ? '1' : '0');
    this.put('EXPIRY', '');
    this.load();
    return { ok: true };
  }

  // Everything it recorded is deleted, if its owners were warned twice, its time is up, and its mod still hasn't been heard from.
  async expire(at) {
    const f = expiryFacts(this.settings), e = f.expiry;
    if (!e?.final_at || e.delete_at > at || (e.kind === 'unlinked') !== !f.first || f.kept || f.paused || this.settings.CLOSED_AT) return { error: 'in use' };
    await this.wipe();
    this.put('EXPIRED_AT', at); // (so that the next run can finish, if the directory's rows couldn't be deleted after this)
    this.load();
    return { ok: true };
  }

  // Who to write to about the server: its owners who have an mcstats account.
  async ownerEmails() {
    return this.meter.recipients('owners');
  }

  // Makes the server (or finishes making it, if that was interrupted): its name, its owner, its first settings.
  async setup({ slug, name, owner, settings = {}, legacy = false, paused = false }) {
    this.ctx.storage.transactionSync(() => {
      if (!this.settings.SLUG) {
        this.put('SLUG', slug);
        this.put('CREATED_AT', Math.floor(Date.now() / 1000));
      }
      this.put('NAME', name);
      if (legacy) {
        this.put('LEGACY', '1');
        // the server from before servers had their own is Egg SMP: it keeps its eggs (src/pages/extensions.js)
        if (this.settings.EXTENSIONS == null) this.put('EXTENSIONS', 'eggsmp');
      }
      if (paused) this.put('PAUSED', '1');
      for (const [k, v] of Object.entries(settings)) if (SETTING_RE.test(k)) this.put(k, v);
    });
    this.load();
    // While old data is being copied in (paused), its tables must hold exactly what's copied, so the
    // counts can be compared: the owner is added when the copy is finished (finishImport).
    if (owner && this.settings.PAUSED !== '1') {
      await setRoleStmt(this.db, cleanEmail(owner), 'owner', 'setup').run();
      forgetPerms(this.serverEnv(), cleanEmail(owner));
    }
    this.load();
    await this.arm();
    await this.syncDirectory();
    return this.info();
  }

  async info() {
    const key = this.ctx.storage.sql.exec('SELECT created_at FROM api_keys WHERE backend IS NULL ORDER BY created_at DESC LIMIT 1').toArray()[0];
    const members = this.ctx.storage.sql.exec('SELECT COUNT(*) AS n FROM user_perms').one().n;
    const visible = Object.fromEntries(PUBLIC_SETTINGS.filter((k) => this.settings[k] != null).map((k) => [k, this.settings[k]]));
    return {
      ...this.tenant,
      settings: visible,
      mc_server: this.settings.MC_SERVER ?? null,
      current_season: Number(this.serverEnv().CURRENT_SEASON) || 1,
      public: this.settings.PUBLIC === '1',
      paused: this.settings.PAUSED === '1',
      legacy: this.settings.LEGACY === '1',
      key_created_at: key?.created_at ?? null,
      first_upload_at: Number(this.settings.FIRST_UPLOAD_AT) || null,
      last_upload_at: Number(this.settings.LAST_UPLOAD_AT) || null,
      members,
    };
  }

  // A new mod key (its hash). The old one is deleted in the same transaction: it stops working at once. A network's
  // backends' own keys (src/stats/backends.js) are left as they are.
  async setKey(keyHash) {
    const now = Math.floor(Date.now() / 1000);
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec('DELETE FROM api_keys WHERE backend IS NULL');
      this.ctx.storage.sql.exec('INSERT INTO api_keys (key_hash, created_at) VALUES (?, ?)', keyHash, now);
    });
    return now;
  }

  // A key for a Minecraft server that used the setup code (src/accounts/linking.js), beside any others: a network's servers each
  // get their own. old: the hash of the key that Minecraft server had until now. It stops working, unless this is a network,
  // whose other servers may have the same one in their files. -> { backend } or { error }
  async addKey({ keyHash, backend = '', old = null }) {
    const sql = this.ctx.storage.sql, now = Math.floor(Date.now() / 1000);
    const had = old ? sql.exec('SELECT backend FROM api_keys WHERE key_hash = ?', old).toArray()[0] : null;
    const id = backend || had?.backend || '';
    const locked = this.settings.LOCKED_KEYS === '1' || (!!id && had?.backend === id);
    if (locked && !id) return { error: 'This network only takes keys made for one of its servers. Add that server’s name at the end, like /mcstats setup ABCD-1234 survival.' };
    const network = sql.exec('SELECT COUNT(*) AS n FROM backends').one().n > 1;
    this.ctx.storage.transactionSync(() => {
      if (locked) sql.exec('DELETE FROM api_keys WHERE backend = ?', id);
      else if (had && !network) sql.exec('DELETE FROM api_keys WHERE key_hash = ?', old);
      sql.exec('INSERT INTO api_keys (key_hash, created_at, backend) VALUES (?, ?, ?)', keyHash, now, locked ? id : null);
      sql.exec('DELETE FROM api_keys WHERE backend IS NULL AND key_hash NOT IN (SELECT key_hash FROM api_keys WHERE backend IS NULL ORDER BY created_at DESC, rowid DESC LIMIT ?)', MAX_KEYS);
    });
    return { backend: id };
  }

  // Whether `token` is this server's mod key: { ok, paused, backend }. The first server also takes the old shared
  // CHAT_INGEST_TOKEN. An upload that gets in is noted, for /new's "waiting for your server".
  // said: the backend the mod's config names (backend=, mod 2.18.0; '' for none). A key made for one backend on
  // Admin → Network (src/stats/backends.js) uploads as that backend whatever the config says, and with LOCKED_KEYS on
  // only those keys work.
  async verifyKey(token, said = '') {
    let ok = false, backend = cleanBackend(said) || '', keyed = 'shared';
    if (typeof token === 'string' && token.length >= 32 && token.length <= 200) {
      const legacy = this.settings.LEGACY === '1' && (this.env.CHAT_INGEST_TOKEN || '').length >= 32;
      if (legacy && (await sameString(token, this.env.CHAT_INGEST_TOKEN))) ok = true;
      else {
        const row = this.ctx.storage.sql.exec('SELECT backend FROM api_keys WHERE key_hash = ?', await sha256Hex(token)).toArray()[0];
        ok = !!row;
        if (row?.backend != null) { backend = row.backend; keyed = 'locked'; }
      }
      if (ok && keyed === 'shared' && this.settings.LOCKED_KEYS === '1') ok = false;
    }
    // a closed server's key stops working at once (src/accounts/closing.js), as the directory's lookups do
    if (this.settings.CLOSED_AT) ok = false;
    if (ok && this.noteUpload()) await this.arm(); // the mod's first upload starts the checks on a server with no address
    if (ok) this.noteBackend(backend, keyed);
    return { ok, paused: this.settings.PAUSED === '1', backend };
  }

  // A network's backends (src/stats/backends.js): each one that uploads is in the table, with when it was last heard
  // from (written at most once a minute) and which key it used. The list the pages get is kept here until it changes.
  noteBackend(id, keyed) {
    const now = Math.floor(Date.now() / 1000);
    this.backendNoted ??= new Map();
    const was = this.backendNoted.get(id);
    if (was && now - was.at < 60 && was.keyed === keyed) return;
    this.backendNoted.set(id, { at: now, keyed });
    const sql = this.ctx.storage.sql;
    const known = sql.exec('SELECT 1 FROM backends WHERE id = ?', id).toArray().length > 0;
    if (!known && sql.exec('SELECT COUNT(*) AS n FROM backends').one().n >= 24) return; // full: Admin → Network says so
    sql.exec(`INSERT INTO backends (id, first_seen, last_seen, keyed) VALUES (?1, ?2, ?2, ?3)
      ON CONFLICT(id) DO UPDATE SET last_seen = ?2, keyed = ?3, first_seen = COALESCE(first_seen, ?2)`, id, now, keyed);
    if (!known) this.forgetBackends();
  }

  // Whether it knows the skin of any player Mojang doesn't (src/pages/heads.js): then its pages ask for them.
  hasSkins() {
    return this.ctx.storage.sql.exec('SELECT 1 FROM skins LIMIT 1').toArray().length > 0;
  }

  async shownBackends() {
    this.backendList ??= await shownBackends(this.db);
    return this.backendList;
  }

  // after Admin → Network changes the list: read it again, and note the next upload from a forgotten backend
  forgetBackends() {
    this.backendList = null;
    this.backendNoted = null;
  }

  // The server software the status ping last named (src/stats/poll.js softwareFrom), kept as PING_SOFTWARE when it changes.
  noteSoftware(data) {
    const s = softwareFrom(data);
    if (!s) return;
    const v = JSON.stringify(s);
    if (v === this.settings.PING_SOFTWARE) return;
    this.put('PING_SOFTWARE', v);
    this.load();
  }

  // Returns true for the server's first upload ever.
  noteUpload() {
    const now = Math.floor(Date.now() / 1000);
    const first = !this.settings.FIRST_UPLOAD_AT;
    if (first) this.put('FIRST_UPLOAD_AT', now);
    if (now - (Number(this.settings.LAST_UPLOAD_AT) || 0) >= 60) this.put('LAST_UPLOAD_AT', now);
    if (this.settings.EXPIRY) this.put('EXPIRY', ''); // it's in use: nothing is deleted (src/accounts/expiry.js)
    this.load();
    if (first) this.ctx.waitUntil(this.syncLinked());
    return first;
  }

  // Whether the mod's web chat is switched off in its config (web_chat=false), as each upload says (mod 2.7.0,
  // X-MCS-Web-Chat). WEB_CHAT_OFF is when an upload last said "off", written at most once a minute like
  // LAST_UPLOAD_AT; an upload saying "on", or an older mod saying nothing, clears it. src/live/link.js webChatOff()
  // reads it, so the dashboard says web chat was turned off rather than that the server isn't connected.
  // Which mod is uploading, from its User-Agent ("mcstats-chat/2.9.0 (Minecraft 1.21.11) Paper"): handed to the server's
  // ServerLink when it changes, which keeps the version the admin page's update notice and site analytics go by.
  // (Its web chat connection says the same when it connects, but a mod with web chat and Liveview off never does.)
  noteAgent(agent, backend = '') {
    this.agentSeen ??= new Map();
    const day = Math.floor(Date.now() / 86_400_000);
    if (!agent || !/mcstats-chat\//.test(agent) || `${day} ${agent}` === this.agentSeen.get(backend)) return;
    this.agentSeen.set(backend, `${day} ${agent}`);
    this.noteModVersion(agent, backend, day);
    const env = this.serverEnv();
    if (!env.LINK) return;
    // (each backend of a network has its own connection, which keeps its own mod's version)
    const stub = env.LINK.get(env.LINK.idFromName(linkName(backend)));
    this.ctx.waitUntil(stub.fetch('https://link/agent', { method: 'POST', headers: { 'X-MCS-Agent': agent } }).catch(() => {}));
  }

  // The same version kept here too, with the day it was last heard, for the pages to list the commands that mod has
  // (src/mod/commands.js): MOD_VERSIONS, { backend: [version, day] } as JSON ('' is a single server's).
  noteModVersion(agent, backend, day) {
    const version = /mcstats-chat\/(\d+\.\d+\.\d+)/.exec(agent)?.[1];
    if (!version) return;
    let all = {};
    try { all = JSON.parse(this.settings.MOD_VERSIONS || '{}'); } catch { /* starts over */ }
    if (all[backend]?.[0] === version && all[backend][1] === day) return;
    this.put('MOD_VERSIONS', JSON.stringify({ ...all, [backend]: [version, day] }));
    this.load();
  }

  noteWebChat(said) {
    const now = Math.floor(Date.now() / 1000);
    if (said === 'off') {
      if (now - (Number(this.settings.WEB_CHAT_OFF) || 0) < 60) return;
      this.put('WEB_CHAT_OFF', now);
    } else if (this.settings.WEB_CHAT_OFF) {
      this.put('WEB_CHAT_OFF', '');
    } else return;
    this.load();
  }

  // Whether the mod records what players say (record_chat in its config), as each upload says (mod 2.31.0,
  // X-MCS-Record-Chat). CHAT_UNRECORDED is the backends that last said "off", as a JSON list ('' is a single server's).
  // It stays while the server is down, so the Chat log page doesn't come and go with it; an upload saying "on", or an
  // older mod saying nothing, takes that backend off the list.
  noteRecordChat(said, backend = '') {
    const off = this.unrecordedList();
    if ((said === 'off') === off.includes(backend)) return;
    const next = said === 'off' ? [...off, backend] : off.filter((b) => b !== backend);
    this.put('CHAT_UNRECORDED', next.length ? JSON.stringify(next) : '');
    this.load();
  }

  unrecordedList() {
    try { return JSON.parse(this.settings.CHAT_UNRECORDED || '[]'); } catch { return []; }
  }

  // Whether Liveview is on in the mod's config, as the mod says over its web chat connection (src/live/link.js) each time it
  // connects and when it changes. LIVEVIEW_MOD_OFF is the backends that last said it's off, and since when: like
  // CHAT_UNRECORDED it stays while the server is down.
  noteLiveviewMod(on, backend = '') {
    if (on) (this.liveOnAt ??= new Map()).set(backend, Date.now());
    const off = this.liveviewModOff();
    if (on === !(backend in off)) return;
    if (on) delete off[backend]; else off[backend] = Math.floor(Date.now() / 1000);
    this.put('LIVEVIEW_MOD_OFF', Object.keys(off).length ? JSON.stringify(off) : '');
    this.load();
  }

  liveviewModOff() {
    try { return JSON.parse(this.settings.LIVEVIEW_MOD_OFF || '{}'); } catch { return {}; }
  }

  // A mod with web chat and Liveview both off never opens that connection (mod 2.8.0), so it can't say so there. Its uploads
  // still say web chat is off: with that, and no connection, Liveview is off too. Asked at most once a minute.
  noteUnlinked(webChat, agent, backend = '') {
    const version = /mcstats-chat\/(\d+\.\d+\.\d+)/.exec(agent || '')?.[1];
    if (webChat !== 'off' || !version || compareVersions(version, '2.8.0') < 0 || backend in this.liveviewModOff()) return;
    const now = Date.now();
    this.unlinkedAsked ??= new Map();
    if (now - (this.unlinkedAsked.get(backend) || 0) < 60_000) return;
    this.unlinkedAsked.set(backend, now);
    const env = this.serverEnv();
    if (!env.LINK) return;
    this.ctx.waitUntil((async () => {
      const { linked } = await (await env.LINK.get(env.LINK.idFromName(linkName(backend))).fetch('https://link/status')).json();
      // (it may have connected, and said it's on, while this was asked)
      if (!linked && !((this.liveOnAt?.get(backend) || 0) >= now)) this.noteLiveviewMod(false, backend);
    })().catch((err) => console.error('liveview off:', err.message)));
  }

  // The pages nobody gets, admins included, and why: { chat_log, combat, liveview }, each ['site'] (switched off by its admins on
  // the website), ['mod'] (in the mod's config: record_chat=false, liveview=false) or both; a page that's on isn't there. On a
  // network the mod's word counts only when every backend that isn't hidden has it off. Liveview has to have been off for a
  // minute: a mod that's starting says so too, until its Liveview is ready.
  async pagesOff() {
    const chat = this.unrecordedList(), late = Date.now() / 1000 - LIVEVIEW_OFF_AFTER;
    const live = Object.entries(this.liveviewModOff()).filter(([, since]) => since <= late).map(([b]) => b);
    const shown = chat.length || live.length ? (await listBackends(this.db)).filter((b) => !b.hidden) : [];
    const all = (off) => shown.length > 0 && shown.every((b) => off.includes(b.id));
    const why = (key, mod) => [...(this.settings[key] === '1' ? ['site'] : []), ...(mod ? ['mod'] : [])];
    const out = { chat_log: why('CHAT_LOG_OFF', all(chat)), combat: why('COMBAT_OFF', false), liveview: why('LIVEVIEW_OFF', all(live)) };
    return Object.fromEntries(Object.entries(out).filter(([, v]) => v.length));
  }

  // For its relays, while someone watches (src/live/liveview.js recheck).
  liveviewSwitchedOff() {
    return this.settings.LIVEVIEW_OFF === '1';
  }

  // Changes from /new's settings step. Returns info(), or { error }.
  async updateSettings(patch) {
    const clean = {};
    for (const [k, raw] of Object.entries(patch || {})) {
      const v = raw == null ? '' : String(raw).trim();
      if (k === 'NAME') {
        if (!v || v.length > 60) return { error: 'The name is 1 to 60 characters.' };
        clean.NAME = v;
      } else if (!SETTING_RE.test(k) || k === 'EXTENSIONS' || k === 'EXTENSION_OPTS') { // extensions have their own ways in (setExtensions, setExtensionOptions)
        return { error: `unknown setting ${k}` };
      } else if (k === 'MC_SERVER') {
        if (v && !ADDRESS_RE.test(v)) return { error: 'The server address is a host name or IP, with :port if it isn’t 25565.' };
        clean[k] = v;
      } else if (k === 'PUBLIC' || k === 'INDEXABLE') {
        clean[k] = v === '1' || v === 'true' ? '1' : '';
      } else if (k === 'CHAT_LOG_OFF' || k === 'COMBAT_OFF' || k === 'LIVEVIEW_OFF') {
        clean[k] = v === '1' ? '1' : '';
      } else if (k === 'ACCENT') {
        const a = cleanAccent(v);
        if (v && !a) return { error: 'The accent is blue, green, or a color like #3d8a26.' };
        clean[k] = a || '';
      } else if (k === 'TAB_STYLE') {
        if (v && !TAB_STYLES.includes(v)) return { error: `The tab style is ${TAB_STYLES.join(' or ')}.` };
        clean[k] = v;
      } else if (k === 'LAYOUT') {
        const layout = cleanLayout(v);
        if (!layout) return { error: 'That isn’t a layout.' };
        clean[k] = layoutSetting(layout);
      } else if (k === 'ABOUT') {
        const about = cleanAbout(raw);
        if (about.length > MAX_ABOUT) return { error: `The description is at most ${MAX_ABOUT} characters.` };
        clean[k] = about;
      } else if (k === 'ABOUT_SHORT') {
        const short = cleanAboutShort(raw);
        if (short.length > MAX_ABOUT_SHORT) return { error: `The short description is at most ${MAX_ABOUT_SHORT} characters.` };
        clean[k] = short;
      } else if (k === 'BANNER') {
        // the header at the top of the Activity page: '1' shown, '0' hidden, '' as it comes (shown once there's an icon)
        clean[k] = v === '1' || v === '0' ? v : '';
      } else if (k === 'BANNER_BG') {
        // what's behind that header: '' the plain card, 'art' the icon blown up behind it (like the home page's
        // partner banners), 'accent' the server's accent color, 'night' a deep purple
        if (v && !BANNER_BGS.includes(v)) return { error: `The header backdrop is plain, ${BANNER_BGS.join(', ')}.` };
        clean[k] = v;
      } else if (k === 'COMMANDS_OFF') {
        // the /mcstats commands switched off in game (src/mod/commands.js)
        const off = cleanCommandsOff(v);
        if (off == null) return { error: 'That isn’t a list of /mcstats commands.' };
        clean[k] = off;
      } else if (k === 'MOD_AUTO_UPDATE') {
        // '1': the mod is offered new versions to put in place of itself (src/live/link.js); '' (as it comes): it isn't
        clean[k] = v === '1' ? '1' : '';
      } else if (k === 'BROADCAST_ASK') {
        clean[k] = v === '0' ? '0' : '';
      } else if (k === 'WHISPERS') {
        // which whispers are switched off (src/stats/whisper.js)
        if (!isWhispers(v)) return { error: 'That isn’t a setting for whispers.' };
        clean[k] = v;
      } else if (k === 'CHAT_LINK') {
        // players linking their own Minecraft account to chat from the website (src/accounts/chatlink.js)
        let set = null;
        try { set = v ? cleanChatLink(JSON.parse(v)) : ''; } catch { /* not JSON */ }
        if (set == null) return { error: 'That isn’t a setting for players linking themselves.' };
        clean[k] = set;
      } else if (k === 'COMMANDS_FOLD') {
        // the In-game commands box on the Activity page: '0' starts open, '' (as it comes) closed
        clean[k] = v === '0' ? '0' : '';
      } else if (k === 'TZ_NAME') {
        // by location, so it follows that place's clock changes; '' is UTC
        const tz = v ? cleanTz(v) : '';
        if (tz == null) return { error: 'That isn’t a time zone (e.g. Europe/London).' };
        clean[k] = tz;
      } else if (k === 'LANG') {
        // the language its pages are in (src/pages/lang.js): '' English, 'auto' each viewer's own, or a language's code
        const lang = cleanLang(v);
        if (lang == null) return { error: `The language is one of ${Object.values(LANGS).join(', ')}, or each viewer’s own.` };
        clean[k] = lang;
      } else if (k === 'TZ_VIEWER') {
        // '0': every viewer sees times in TZ_NAME; '' (as it comes): in their own zone
        clean[k] = v === '0' ? '0' : '';
      } else if (k === 'TZ_PICK') {
        // '0': viewers can't pick their own zone in the footer; '' (as it comes): they can
        clean[k] = v === '0' ? '0' : '';
      } else if (k === 'DATA_NOTE') {
        // '0': the leaderboard names the season; '' (as it comes): it says where the data starts
        clean[k] = v === '0' ? '0' : '';
      } else if (k === 'AFK') {
        // '0': AFK time isn't recorded or shown (src/stats/afk.js); '' (as it comes): it is, when the mod reports it
        clean[k] = v === '0' ? '0' : '';
      } else if (k === 'AFK_LAST') {
        // '0': AFK players keep their place in Online now; '' (as it comes): they're at the end of it
        clean[k] = v === '0' ? '0' : '';
      } else if (k === 'TEAM_SOURCE') {
        // where the teams come from (src/stats/teamsync.js): '' the roster, 'groups', 'guilds', 'classes'
        if (!TEAM_SOURCES.includes(v)) return { error: 'Teams come from the roster, LuckPerms groups, MMOCore guilds or MMOCore classes.' };
        clean[k] = v;
      } else if (k === 'GROUP_SOURCE') {
        // where the groups come from (src/stats/groups.js): '' LuckPerms, 'classes', 'hand'
        if (!GROUP_SOURCES.includes(v)) return { error: 'Groups come from LuckPerms, MMOCore classes, or are set by hand.' };
        clean[k] = v;
      } else if (k === 'GROUP_USE') {
        // what the groups are used for (src/stats/groups.js groupUseOf): some of names, activity, or '-'
        const on = String(v || '').split(',').filter(Boolean);
        if (!(v === '-' || v === '' || (on.length && on.every((x) => GROUP_USES.includes(x))))) return { error: 'Groups are used for names and activity.' };
        clean[k] = v;
      } else if (k === 'TEAM_USE') {
        // what the teams are used for (src/stats/teamsync.js teamUseOf): some of names, activity, combat, or '-'
        const on = String(v || '').split(',').filter(Boolean);
        if (!(v === '-' || v === '' || (on.length && on.every((x) => TEAM_USES.includes(x))))) return { error: 'Teams are used for names, activity and combat.' };
        clean[k] = v;
      } else if (k === 'CURRENT_SEASON') {
        const n = Number(v || 1);
        if (!Number.isInteger(n) || n < 1 || n > 99) return { error: 'The season is a number from 1 to 99.' };
        clean[k] = String(n);
      } else if (k === 'LOCKED_KEYS') {
        return { error: 'Which keys work is set on Admin → Network.' };
      } else if (k === 'NETWORK_TINT') {
        // '0': a network's top bar stays plain with one server picked; '' (as it comes): it has a tint of its color
        clean[k] = v === '0' ? '0' : '';
      } else if (k === 'GEAR_SERVER') {
        // whose gear a player's 3D model shows first on a network (src/stats/gear.js)
        if (v && (v[0] !== '=' || cleanBackend(v.slice(1)) == null)) return { error: 'That isn’t one of the network’s backends.' };
        clean[k] = v;
      } else if (/^SEASON\d{1,2}_BACKEND$/.test(k)) {
        // the one backend a season applies to on a network (src/stats/seasons.js); '' every backend
        const b = cleanBackend(v);
        if (b == null) return { error: 'That isn’t one of the network’s backends.' };
        clean[k] = b;
      } else if (k === 'CHAT_RESETS') {
        if (v.split(/[\s,]+/).filter(Boolean).some((t) => parseStart(t) == null)) return { error: 'Chat resets are dates (e.g. 2026-11-15T18:00:00-08:00), separated by commas.' };
        clean[k] = v;
      } else {
        if (v && parseStart(v) == null) return { error: `${k} is a date like 2026-11-15T18:00:00-08:00.` };
        clean[k] = v;
      }
    }
    this.ctx.storage.transactionSync(() => {
      for (const [k, v] of Object.entries(clean)) this.put(k, v);
    });
    this.load();
    await clearCache(this.db);
    await this.arm();
    if ('MC_SERVER' in clean) await this.syncDirectory();
    return this.info();
  }

  // The join link (src/accounts/joinlink.js): its token, or null when the server has none.
  joinLink() {
    return this.settings.JOIN_LINK || null;
  }

  // on: a new link, which replaces the one before (that one stops working at once). off: no link.
  async setJoinLink(on) {
    this.put('JOIN_LINK', on ? newJoinToken() : '');
    this.load();
    return this.joinLink();
  }

  async joinLinkOk(token) {
    const have = this.joinLink();
    return !!have && typeof token === 'string' && (await sameString(token, have));
  }

  // Which extensions this server has (src/pages/extensions.js). Only the site's operators set this.
  async setExtensions(ids) {
    // '-' for none at all, so "switched off" is remembered apart from "never set"
    this.put('EXTENSIONS', [...new Set(ids)].filter((id) => EXTENSIONS[id]).join(',') || '-');
    this.load();
    return extensionList(this.settings);
  }

  // An extension the mod's uploads found a use for (the LuckPerms extension, once players' groups arrive) is switched
  // on the first time, and never again by itself: an admin who switches it off has it off (EXTENSIONS_AUTO remembers).
  // Returns { extensions } when it switched it on (the setting as it now is), else null.
  // backend: the server of a network that sent it. The extension is then for that one, and for each other one the first
  // time it sends the same (EXTENSIONS_AUTO has id@backend for those: one an admin takes off again stays off).
  autoExtension(id, backend = '') {
    if (!EXTENSIONS[id]?.auto) return null;
    const done = (this.settings.EXTENSIONS_AUTO || '').split(',').filter(Boolean);
    const network = !EXTENSIONS[id].everywhere && this.ctx.storage.sql.exec('SELECT COUNT(*) AS n FROM backends').one().n > 1;
    const at = `${id}@${backend}`;
    if (done.includes(id)) {
      const servers = network && !done.includes(at) ? extensionServers(this.settings)[id] : null;
      if (servers) {
        this.put('EXTENSIONS_AUTO', [...done, at].join(','));
        this.setExtensionServers({ [id]: [...new Set([...servers, backend])] });
      }
      return null;
    }
    this.put('EXTENSIONS_AUTO', [...done, id, ...(network ? [at] : [])].join(','));
    if (network) this.setExtensionServers({ [id]: [backend] });
    const on = extensionList(this.settings);
    if (!on.includes(id)) this.put('EXTENSIONS', [...on, id].join(','));
    this.load();
    console.log(`extensions: switched on ${id} for ${this.settings.SLUG} (its first upload with what it's for)`);
    return { extensions: this.settings.EXTENSIONS };
  }

  // Which of a network's servers its extensions are for: { extensionId: [backend ids], or null for all of them }. Only the
  // ones named change.
  setExtensionServers(changes) {
    const now = { ...extensionServers(this.settings), ...changes };
    this.put('EXTENSION_SERVERS', JSON.stringify(Object.fromEntries(Object.entries(now).filter(([, list]) => list))));
    this.load();
    return extensionServers(this.settings);
  }

  // The server's icon (src/pages/layout.js iconFromDataUrl made sure it's a square PNG), or null to remove it.
  // ICON_AT is when it last changed: the page asks for /api/icon?v=<ICON_AT>, so a new one is fetched at once.
  // The settings of its extensions (src/pages/extensions.js), as { extensionId: { key: value } }: only the ones named change.
  // Its admins set these. Returns them all as they are now.
  async setExtensionOptions(changes) {
    let saved = {};
    try { saved = JSON.parse(this.settings.EXTENSION_OPTS || '{}') || {}; } catch { /* start again */ }
    for (const [id, opts] of Object.entries(changes || {})) {
      for (const [key, v] of Object.entries(opts || {})) {
        const spec = EXTENSIONS[id]?.options?.[key];
        const value = spec && cleanOption(spec, v);
        if (value === undefined) continue;
        saved[id] = { ...saved[id], [key]: value };
      }
    }
    this.put('EXTENSION_OPTS', JSON.stringify(saved));
    this.load();
    return extensionOptions(this.settings);
  }

  async setIcon(bytes) {
    this.ctx.storage.transactionSync(() => {
      if (bytes) {
        this.ctx.storage.sql.exec('INSERT INTO server_icon (id, png, updated_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET png = excluded.png, updated_at = excluded.updated_at',
          bytes, Date.now());
        this.put('ICON_AT', Date.now());
      } else {
        this.ctx.storage.sql.exec('DELETE FROM server_icon');
        this.put('ICON_AT', '');
      }
    });
    this.load();
  }

  icon() {
    const row = this.ctx.storage.sql.exec('SELECT png FROM server_icon WHERE id = 1').toArray()[0];
    return row ? new Uint8Array(row.png) : null;
  }

  async addMember(email, role, by) {
    const e = cleanEmail(email);
    if (!EMAIL_RE.test(e) || !ROLES.includes(role) || role === 'owner') return { error: 'bad member' };
    await setRoleStmt(this.db, e, role, by).run();
    forgetPerms(this.serverEnv(), e);
    return { ok: true };
  }

  // What the cookies proved ({ viewer, email }, checked by the Worker) amounts to here:
  //   { email }        a member of this server, signed in to their mcstats account
  //   { email: null }  may look: joined with the password, or the server is public. If they're signed in
  //                    to an account that isn't a member, it's named as `account`, only so the page can
  //                    say why that account can't do more; it carries no access of its own.
  //   null             not let in
  async access(proof) {
    if (proof?.email) {
      const env = this.serverEnv();
      const perms = await loadPerms(env, { email: proof.email });
      if (perms.role) return { email: proof.email };
    }
    if (proof?.viewer || this.settings.PUBLIC === '1') return { email: null, account: proof?.email || null };
    return null;
  }

  // For the Worker's own handling of a request (WebSockets, textures): who it is, and what it needs.
  // member: the signed-in account has a role here. admin: it may open the
  // admin pages here (so the page gets their dictionary too, src/index.js). moderate: it may open Admin → Moderation.
  // view: one of its pages is being opened, which is counted; slow: past its limit of those, so this page, unless it's a member's,
  // isn't to update by itself (src/usage/meter.js). off: with view, the pages nobody gets (pagesOff)
  // live: it's for the connection that pushes what's new (/api/live): access is what src/live/tell.js knows it by
  async gate(proof, { view = false, live = false } = {}) {
    const who = await this.access(proof);
    if (live && who) this.live.opening();
    const perms = who?.email ? await loadPerms(this.serverEnv(), { email: who.email }) : null;
    if (view && who) this.meter.add('views');
    const slow = view && !perms?.role && this.meter.over('views');
    return { who, slow, member: !!perms?.role, admin: !!perms?.admin, moderate: canModerate(perms), tenant: this.tenant, settings: { ...this.settings }, backends: await this.shownBackends(), skins: view && this.hasSkins(), off: view ? await this.pagesOff() : {}, ...(live && who && { access: await this.live.access() }) };
  }

  // One row of an account's "Your servers" list (src/accounts/myservers.js): what the account is here, and who's on now.
  //   email   the signed-in account
  //   viewer  it joined with the current password, and that hasn't run out (the directory remembers; the
  //           cookie itself is only sent to this server's pages)
  // Someone who can't see the server gets its name and nothing more: { access: false }.
  async card({ email = null, viewer = false } = {}) {
    const env = this.serverEnv();
    const perms = email ? await loadPerms(env, { email }) : null;
    const isPublic = this.settings.PUBLIC === '1';
    const access = !!(perms?.role || viewer || isPublic);
    const out = { name: this.settings.NAME ?? null, public: isPublic, role: perms?.role ?? null, viewer: !!viewer, access };
    out.linked = isLinked(this.settings);
    if (!access) return out;
    if (perms?.admin) out.expiry = expiryFacts(this.settings);
    // for /account: whether players can link themselves here, and the player this account is
    out.linking = chatLinkOf(this.settings.CHAT_LINK).on;
    out.player = email ? await connectedPlayer(this.db, email) : null;
    return { ...out, ...(await this.onlineNow()) };
  }

  // Who's on right now: { status: 'up' | 'down' | 'paused' | 'unknown', online, players: [names], max }.
  // From the mod's own list while it's fresh, otherwise the last minute's status check if it's recent.
  // Hidden players are left out, and aliases shown as the player they belong to, as on the stats page.
  async onlineNow() {
    if (this.settings.PAUSED === '1') return { status: 'paused', online: 0, players: [], max: null };
    const now = Math.floor(Date.now() / 1000);
    const sql = this.ctx.storage.sql;
    const hidden = new Set(sql.exec('SELECT name FROM hidden_players').toArray().map((r) => r.name.toLowerCase()));
    const alias = new Map(sql.exec('SELECT alias, name FROM player_aliases').toArray().map((r) => [r.alias.toLowerCase(), r.name]));
    const shown = (names) => {
      const seen = new Map();
      for (const n of names) {
        if (typeof n !== 'string' || hidden.has(n.toLowerCase())) continue;
        const c = alias.get(n.toLowerCase()) || n;
        if (!seen.has(c.toLowerCase())) seen.set(c.toLowerCase(), c);
      }
      return [...seen.values()];
    };
    const snap = sql.exec('SELECT ts, up, online, max FROM snapshots ORDER BY ts DESC LIMIT 1').toArray()[0];
    const recent = snap && now - snap.ts <= 3 * 60 ? snap : null;
    const mod = await modOnline(this.db, now);
    if (mod) {
      const players = mod.stopping ? [] : shown(mod.players.map((p) => p.name));
      return { status: mod.stopping ? 'down' : 'up', online: players.length, players, max: recent?.max ?? null };
    }
    if (!recent) return { status: 'unknown', online: 0, players: [], max: null };
    const names = sql.exec('SELECT p.name FROM sessions s JOIN players p ON p.uuid = s.uuid WHERE s.end_ts = ? ORDER BY s.start_ts', recent.ts).toArray().map((r) => r.name);
    const players = shown(names);
    // the ping names at most a dozen players; the count it gives is the whole server's, less the hidden ones
    const hiddenOn = names.filter((n) => hidden.has(n.toLowerCase())).length;
    const online = recent.up ? Math.max(players.length, recent.online - hiddenOn) : 0;
    return { status: recent.up ? 'up' : 'down', online, players: recent.up ? players : [], max: recent.max ?? null };
  }

  // For the site's home page, when this is the server it shows (src/site/home.js): what anyone sees here, in little. Null
  // unless the server is public, whoever's asking.
  async homeNow() {
    return this.settings.PUBLIC === '1' ? homeNow(this.serverEnv({ WHO: { email: null, account: null } })) : null;
  }
  async homeRest(player) {
    return this.settings.PUBLIC === '1' ? homeRest(this.serverEnv({ WHO: { email: null, account: null } }), player) : null;
  }

  // For its banner on the site's home page (src/site/partners.js): what its admins wrote for its own page. Null unless it's public.
  async banner() {
    const { PUBLIC, ABOUT, MC_SERVER, ICON_AT } = this.settings;
    if (PUBLIC !== '1') return null;
    // (the banner shows without its cracked/premium tag rather than not at all)
    const accounts = await accountMode(this.db).catch((err) => { console.error('banner:', err.message); return null; });
    return { about: ABOUT || '', address: MC_SERVER || '', icon_at: ICON_AT || null, accounts };
  }

  // For the site analytics (src/site/census.js): what this server amounts to, in counts. Its members' emails go out
  // as tags (session.js emailTag), so the census can tell how many servers an account belongs to, and in what
  // role, without any address leaving this object. No names: not the server's, not its players'.
  async census() {
    // (a server that isn't checking itself, being paused or having nothing to check, says what it has used here)
    await this.meter.check().catch((err) => console.error('usage:', err.message));
    const sql = this.ctx.storage.sql;
    const now = Math.floor(Date.now() / 1000);
    const count = (q, ...p) => Number(sql.exec(q, ...p).one().n) || 0;
    const members = { owner: [], admin: [], member: [] };
    for (const r of sql.exec('SELECT email, role FROM user_perms').toArray()) {
      if (!r.email) continue;
      members[members[r.role] ? r.role : 'member'].push(await emailTag(this.env, r.email));
    }
    const since = (n) => now - n * 86400;
    const online = await this.onlineNow().catch(() => null);
    const discord = sql.exec('SELECT guild_id FROM discord_link WHERE id = 1').toArray()[0];
    let extensions = [];
    try { extensions = extensionList(this.settings); } catch { /* none */ }
    // Minecraft players: everyone ever seen, everyone with a session ending in the last 1, 7 and 30 days, and everyone
    // who was on in the 7 days before the last 7 (p7). With some of them a sketch,
    // which the site's count of different players across servers is made from: it names nobody (src/site/playersketch.js)
    const who = (q, ...p) => sql.exec(q, ...p).toArray().map((r) => r.uuid);
    const seen = sql.exec("SELECT uuid, date(first_seen, 'unixepoch') AS day FROM players ORDER BY first_seen").toArray().map((r) => [r.uuid, r.day]);
    const all = seen.map(([uuid]) => uuid);
    // The same without what was imported (src/admin/imports/plan.js), by the day mcstats itself first saw each: a player an import
    // brought in counts from their first session here, if there is one, and one it only moved back from when they'd been first seen
    const imported = count('SELECT COUNT(*) AS n FROM import_players') > 0;
    const own = imported && sql.exec(`SELECT uuid, date(at, 'unixepoch') AS day FROM (
        SELECT p.uuid, CASE WHEN i.uuid IS NULL THEN p.first_seen WHEN i.added = 0 THEN i.first_seen
          ELSE (SELECT MIN(s.start_ts) FROM sessions s WHERE s.uuid = p.uuid AND s.source IS NULL) END AS at
        FROM players p LEFT JOIN import_players i ON i.uuid = p.uuid)
      WHERE at IS NOT NULL ORDER BY at`).toArray().map((r) => [r.uuid, r.day]);
    const d7 = who('SELECT DISTINCT uuid FROM sessions WHERE end_ts >= ?', since(7));
    const p7 = who('SELECT DISTINCT uuid FROM sessions WHERE end_ts >= ? AND start_ts < ?', since(14), since(7));
    // and those two without imported sessions, only when something was imported (the page's "only mcstats.live")
    const own7 = imported && who('SELECT DISTINCT uuid FROM sessions WHERE end_ts >= ? AND source IS NULL', since(7));
    const ownP7 = imported && who('SELECT DISTINCT uuid FROM sessions WHERE end_ts >= ? AND start_ts < ? AND source IS NULL', since(14), since(7));
    const sketch = sketcher(this.env);
    return {
      created_at: Number(this.settings.CREATED_AT) || null,
      public: this.settings.PUBLIC === '1',
      paused: this.settings.PAUSED === '1',
      address: ADDRESS_RE.test(this.settings.MC_SERVER || ''),
      season: Number(this.settings.CURRENT_SEASON) || 1,
      extensions,
      first_upload_at: Number(this.settings.FIRST_UPLOAD_AT) || null,
      last_upload_at: Number(this.settings.LAST_UPLOAD_AT) || null,
      members,
      players: {
        total: all.length,
        d1: count('SELECT COUNT(DISTINCT uuid) AS n FROM sessions WHERE end_ts >= ?', since(1)),
        d7: d7.length,
        p7: p7.length,
        d30: count('SELECT COUNT(DISTINCT uuid) AS n FROM sessions WHERE end_ts >= ?', since(30)),
      },
      sketch: {
        total: await sketch(all),
        days: await sketch.byDay(seen), // (by the UTC day each was first seen, as the site's other growth charts count)
        own_days: own ? await sketch.byDay(own) : null, // (null: nothing imported, so the same as days)
        d7: await sketch(d7),
        p7: await sketch(p7),
        // ([sketch, how many players]; null: the same as d7 and p7)
        own_d7: own7 ? [await sketch(own7), own7.length] : null,
        own_p7: ownP7 ? [await sketch(ownP7), ownP7.length] : null,
      },
      online: online ? { status: online.status, n: online.online } : null,
      // chat lines the mod logged in the last 7 days (players talking, not joins or deaths)
      chat_7d: count("SELECT COUNT(*) AS n FROM chat WHERE kind = 'chat' AND ts_ms >= ?", since(7) * 1000),
      discord: {
        linked: !!discord,
        feeds: sql.exec('SELECT DISTINCT feed FROM discord_feeds WHERE feed != \'commands\'').toArray().map((r) => r.feed),
        players: count('SELECT COUNT(*) AS n FROM discord_players'),
      },
    };
  }

  // ---------- RPC: copying the old database in (scripts/legacy/copy-tenant.mjs) ----------

  async counts() {
    return Object.fromEntries(DATA_TABLES.map((t) => [t, this.ctx.storage.sql.exec(`SELECT COUNT(*) AS n FROM ${t}`).one().n]));
  }

  // The players and when mcstats's own checks begin and end (src/site/ops.js: for scripts/dev/fake-plan.mjs). Nothing private.
  async playerSummary() {
    const sql = this.ctx.storage.sql;
    return {
      players: sql.exec('SELECT uuid, name, first_seen, source FROM players ORDER BY first_seen').toArray(),
      first_check: sql.exec('SELECT MIN(ts) AS ts FROM snapshots WHERE source IS NULL').one().ts,
      last_check: sql.exec('SELECT MAX(ts) AS ts FROM snapshots WHERE source IS NULL').one().ts,
      // the earliest of anything mcstats recorded itself (seconds; chat and deaths to the ms)
      first_session: sql.exec('SELECT MIN(start_ts) AS ts FROM sessions WHERE source IS NULL').one().ts,
      first_chat_ms: sql.exec('SELECT MIN(ts_ms) AS ts FROM chat').one().ts,
      first_death_ms: sql.exec('SELECT MIN(ts_ms) AS ts FROM deaths WHERE source IS NULL').one().ts,
      backends: sql.exec('SELECT id, name FROM backends ORDER BY first_seen').toArray(),
    };
  }

  // A page of a few tables' rows, by id (src/site/ops.js), for adding to a test server's made-up history.
  async readRows(table, after = 0) {
    if (!['sessions', 'stints', 'deaths'].includes(table)) return { error: `can't read ${table}` };
    const rows = this.ctx.storage.sql.exec(`SELECT * FROM ${table} WHERE id > ? ORDER BY id LIMIT 5000`, after).toArray();
    return { rows, next: rows.length === 5000 ? rows.at(-1).id : null };
  }

  // rows: [[...values]] in the order of `columns`; replaces rows with the same key, so a chunk can be sent twice.
  async importRows(table, columns, rows) {
    // (and a network's own tables, src/stats/backends.js, and the stats and performance tables: a test server's made-up
    // history comes in this way too)
    if (![DATA_TABLES, NETWORK_TABLES, STATS_TABLES].some((l) => l.includes(table))) return { error: `unknown table ${table}` };
    const known = new Set(this.ctx.storage.sql.exec(`PRAGMA table_info(${table})`).toArray().map((c) => c.name));
    if (!Array.isArray(columns) || !columns.length || !columns.every((c) => typeof c === 'string' && known.has(c))) return { error: 'unknown columns' };
    if (!Array.isArray(rows) || rows.length > 5000 || rows.some((r) => !Array.isArray(r) || r.length !== columns.length)) return { error: 'bad rows' };
    const q = `INSERT OR REPLACE INTO ${table} (${columns.map((c) => `"${c}"`).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`;
    this.ctx.storage.transactionSync(() => {
      for (const r of rows) this.ctx.storage.sql.exec(q, ...r.map((v) => (v === undefined ? null : v)));
    });
    return { ok: true, rows: rows.length };
  }

  // After the copy: the copied permissions become roles (admin where the admin page was allowed), the owner
  // stays the owner (a copied row may have replaced theirs), and uploads and status checks start again.
  // admins: the old ADMIN_EMAIL logins, who were admins by default; someone whose permissions were changed
  // keeps them, as an admin.
  async finishImport({ owner, admins = [] } = {}) {
    this.ctx.storage.sql.exec("UPDATE user_perms SET role = 'admin' WHERE admin = 1 AND role = 'member'");
    const env = this.serverEnv();
    for (const raw of admins) {
      const e = cleanEmail(raw);
      if (!EMAIL_RE.test(e) || e === cleanEmail(owner)) continue;
      const had = this.ctx.storage.sql.exec('SELECT 1 FROM user_perms WHERE email = ?', e).toArray().length;
      if (had) this.ctx.storage.sql.exec("UPDATE user_perms SET role = 'admin' WHERE email = ?", e);
      else await setRoleStmt(this.db, e, 'admin', 'copy').run();
      forgetPerms(env, e);
    }
    if (owner) {
      await setRoleStmt(this.db, cleanEmail(owner), 'owner', 'copy').run();
      forgetPerms(env, cleanEmail(owner));
    }
    this.put('PAUSED', '');
    this.load();
    await clearCache(this.db);
    await this.arm();
    return this.info();
  }

  // ---------- HTTP ----------

  async fetch(request) {
    const url = new URL(request.url);
    if (request.headers.get('X-MCS-Ingest') === '1') {
      const auth = request.headers.get('Authorization') || '';
      const { ok, paused, backend } = await this.verifyKey(auth.startsWith('Bearer ') ? auth.slice(7).trim() : '', request.headers.get('X-MCS-Backend') || '');
      if (!ok) return json({ error: 'unauthorized' }, 401);
      this.noteHeard(url.pathname);
      this.noteWebChat(request.headers.get('X-MCS-Web-Chat'));
      this.noteRecordChat(request.headers.get('X-MCS-Record-Chat'), backend || '');
      this.noteAgent(request.headers.get('User-Agent'), backend);
      this.noteUnlinked(request.headers.get('X-MCS-Web-Chat'), request.headers.get('User-Agent'), backend || '');
      // while the server's old data is being copied in, uploads wait (the mod keeps them and tries again)
      if (paused) return json({ error: 'paused' }, 503);
      // AUTO_EXTENSION: an upload that finds what an extension is for switches it on, once (src/pages/extensions.js `auto`)
      return handleApi(request, this.serverEnv({ INGEST_OK: true, BACKEND: backend, AUTO_EXTENSION: (id) => this.autoExtension(id, backend) }), url, this.ctx);
    }
    let proof = null;
    try {
      proof = JSON.parse(request.headers.get('X-MCS-Who') || 'null');
    } catch { /* nobody */ }
    if (url.pathname.startsWith('/api/auth/')) return this.auth(request, url, proof);
    const who = await this.access(proof);
    // the server's own details (name, address, password, look): they live here and in the directory
    if (who && url.pathname === '/api/admin/server') return handleServerAdmin(this, request, url, who);
    // its seasons too: they're this object's settings
    if (who && url.pathname === '/api/admin/seasons') return handleSeasons(this, request, url, who);
    // a network's backends, their keys and names (Admin → Network, src/stats/backends.js)
    if (who && url.pathname === '/api/admin/network') {
      return handleNetwork(this, request, url, who, (key) => configFor(uploadOrigin(this.env, url), key));
    }
    // what it has used of its limits (Admin → Usage)
    if (who && url.pathname === '/api/admin/usage') return handleUsage(this, request, url, who);
    // Liveview's locations, and what the home page's visitors may do (Admin → Liveview)
    if (who && url.pathname === '/api/admin/liveview') return handlePlaces(this, request, url, who);
    // its icon (Admin → Server), for anyone who may look at its pages
    if (who && url.pathname === '/api/icon' && request.method === 'GET') {
      const png = this.icon();
      if (!png) return json({ error: 'not found' }, 404);
      const fresh = url.searchParams.get('v') === String(this.settings.ICON_AT);
      return new Response(png, { headers: { 'Content-Type': 'image/png', 'Cache-Control': fresh ? 'private, max-age=31536000, immutable' : 'private, no-cache' } });
    }
    return handleApi(request, this.serverEnv(who ? { WHO: who } : {}), url, this.ctx);
  }

  // Who's signed in is the site's business (an mcstats account, src/accounts/account.js); being someone *here* is this
  // server's:
  //   POST /api/auth/enter   the signed-in account becomes a member of this server, if it can see it (its
  //                          password, or it's public). Asked for, never automatic: the server's owner sees
  //                          members' emails, so just looking at a server doesn't hand yours over. Only the
  //                          button on the server's own page asks (public/js/dashboard/tenant.js); no link can.
  async auth(request, url, proof) {
    if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) return json({ error: 'wrong origin' }, 403);
    const from = request.headers.get('Sec-Fetch-Site');
    if (from && from !== 'same-origin') return json({ error: 'wrong origin' }, 403);
    if (!(request.headers.get('Content-Type') || '').startsWith('application/json')) return json({ error: 'expected JSON' }, 415);
    if (!this.settings.SLUG || url.pathname !== '/api/auth/enter') return json({ error: 'not found' }, 404);
    const email = cleanEmail(proof?.email);
    if (!EMAIL_RE.test(email)) return json({ error: 'Sign in to mcstats.live first.', reason: 'signed_out' }, 401);
    const r = await limit(this.env, [[`enter:${this.id}:${email}`, 20, 3600]]);
    if (!r.ok) return tooMany(r.retry);
    const env = this.serverEnv();
    const perms = await loadPerms(env, { email });
    if (!perms.role) {
      // someone who can't see the server learns nothing about it
      if (!(proof?.viewer || this.settings.PUBLIC === '1')) return json({ error: 'unauthorized' }, 401);
      await setRoleStmt(this.db, email, 'member', 'sign-in').run();
      forgetPerms(env, email);
    }
    return json({ ok: true, email });
  }
}
