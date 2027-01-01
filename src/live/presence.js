// Who's online right now, pushed to open pages the moment someone joins or leaves.
//
// The once-a-minute check (src/stats/poll.js) still records the player counts the charts are drawn from;
// this is only the "live" part of the page: the online badges, the online count and the live pill.
//
// Two things feed it, both from the server mod, and both sent within a second or two of a change:
//   - join, leave and server start/stop lines from the chat log (src/stats/chat.js forwards them here), which
//     move a badge in or out at once and give the exact time someone joined;
//   - the mod's full list of who's in the tab list (src/stats/online.js forwards it here), sent on every
//     change and every 20 seconds regardless (an unchanged one is passed on every other time, and none
//     while no page is open: src/live/tell.js, and catchUp below). That list is the final word: anything the chat lines got
//     wrong (a line lost or sent late) is put right by the next one.
// The list also says who's AFK (mod 2.17.0, src/stats/afk.js), so a badge turns to "AFK" the moment the mod notices and
// back the moment the player moves again.
// And who's vanished (mod 2.33.0): those are kept apart (st.vanished), and only the pages of this server's admins are sent
// them, as a list of their own beside everyone else's. Every other page is told nothing, not even that something changed.
// With no list for ONLINE_FRESH_SECONDS (the mod isn't running, or the server is asleep) what this
// knows is marked stale, and pages go back to the once-a-minute check's numbers.
// On a network (src/stats/backends.js) each backend sends its own list and its own lines: each list is kept apart
// (st.lists), and the page gets them together, each player saying which backend they're on. A player leaving
// one backend for another is a leave there and a join here, so a leave only counts on the backend it came from.
//
// Pages connect with a WebSocket (GET /api/live, signed in like the rest of /api/). Sockets hibernate
// between updates, so an open page costs next to nothing; what's known is kept in this object's own
// storage so a wake-up doesn't need the database. Hidden players are left out and other accounts are
// shown as the player they belong to, as everywhere else.
//
// That only holds while what's sent gets there. A page that stops reading but never says goodbye (a laptop asleep, a phone
// that suspended the tab) leaves messages waiting for it, and an object with those can't sleep: each more list makes it
// worse, and once it's stuck even closing the connection doesn't help. So a page that hasn't pinged for QUIET_MS is let go
// before much has piled up (dropQuiet). One that wakes up later connects again by itself.
//
// The same connection carries the rest of what a page should hear about at once:
//   - whispers (src/stats/whisper.js), to the pages of the two people in each;
//   - who has the dashboard open (each page says who's signed in when it connects), which pages use to
//     suggest names after /w, and which goes to the server mod (via ServerLink) so a whisper typed in
//     game can reach someone who's only on the website;
//   - whether the server mod's web chat connection is up, so the message box can say so right away;
//   - new chat as it's logged, so pages needn't ask for it (src/live/tell.js says how often).
import { DurableObject } from 'cloudflare:workers';
import { siblingEnv } from '../core/tenantenv.js';
import { selectIn } from '../core/sql.js';
import { ONLINE_FRESH_SECONDS } from '../stats/online.js';
import { json } from '../core/util.js';
import { backendIds, linkName } from '../stats/backends.js';

const INFO_MS = 5 * 60_000; // hidden players and aliases are read again after this long
const JOIN_MEMORY_MS = 120_000; // a join line older than this doesn't give anyone's start time
const SESSION_GAP = 210; // as in poll.js
const MAX_VIEWERS = 200;
const LET_IN_MS = 30 * 60_000; // how long after connecting a page is sent chat without being checked again
const QUIET_MS = 100_000; // pages ping every 30 seconds, or once a minute in a background tab

export const presence = (env) => env.PRESENCE.get(env.PRESENCE.idFromName('server'));

// Tell the presence object something, without letting a problem there break the request it came from. -> its answer, or null
export async function tellPresence(env, path, body) {
  if (!env.PRESENCE) return null;
  try {
    const res = await presence(env).fetch(`https://presence${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });
    return res.ok ? await res.json() : null;
  } catch (err) {
    console.error(`presence ${path}:`, err.message);
    return null;
  }
}

export class Presence extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // one per server, named by its id; this.env is that server's (its database, its other objects)
    this.env = siblingEnv(env, ctx);
    // pages keep their socket open with a ping now and then; answered without waking the object
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    this.info = null; // { at, hidden: Set, alias: Map lowercased alias -> { name, uuid } }
    this.ready = ctx.blockConcurrencyWhile(async () => {
      // st: { reportAt (ms the last list arrived), up, stopping, players: [{ uuid, name, afk? }] (as the server
      // names them; afk: when an AFK player stopped, unix seconds), since: { uuid: ms }, joins: { lowercased name: ms } }
      this.st = (await ctx.storage.get('st')) || { reportAt: 0, up: false, stopping: false, players: [], since: {}, joins: {} };
      this.st.vanished ??= []; // [{ uuid, name, backend }], as players; never sent to a page that isn't an admin's
    });
  }

  async save() {
    await this.ctx.storage.put('st', this.st);
  }

  async fetch(request) {
    await this.ready;
    const path = new URL(request.url).pathname;

    if (path === '/watch') {
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return json({ error: 'expected a WebSocket' }, 426);
      const viewers = this.pages();
      if (!viewers.length) await this.catchUp();
      if (viewers.length >= MAX_VIEWERS) viewers[0].close(4001, 'too many viewers');
      const [client, server] = Object.values(new WebSocketPair());
      // who's signed in on that page (set by src/core/api.js): { ign } for a roster player, { admin: true }, or {}
      let viewer = {};
      try { viewer = JSON.parse(request.headers.get('X-Viewer') || '{}') || {}; } catch {}
      server.serializeAttachment({ ign: typeof viewer.ign === 'string' ? viewer.ign : null, admin: viewer.admin === true, staff: viewer.staff === true, at: Date.now(), access: typeof viewer.access === 'string' ? viewer.access : null });
      this.ctx.acceptWebSocket(server);
      await this.syncWeb();
      server.send(JSON.stringify(await this.view(viewer.staff === true)));
      return new Response(null, { status: 101, webSocket: client });
    }

    // who's in game and who's on the website, for sending a whisper (src/live/link.js); where: each player's backend.
    // vanished: on, but only for admins to know
    if (path === '/state') {
      if (!this.pages().length) await this.catchUp();
      const on = this.st.up ? this.st.players : [];
      const vanished = this.st.up ? this.st.vanished : [];
      return json({
        game: on.map((p) => p.name), vanished: vanished.map((p) => p.name),
        where: Object.fromEntries([...on, ...vanished].map((p) => [p.name, p.backend ?? ''])), web: this.webNames(),
      });
    }

    if (request.method !== 'POST') return json({ error: 'not found' }, 404);
    const body = await request.json().catch(() => null);

    // a backend's list: { backend, players: [{ uuid, name, afk?, vanished? }], stopping }, already checked by src/stats/online.js
    if (path === '/report' && body && Array.isArray(body.players)) {
      const now = Date.now();
      await this.dropQuiet(now);
      const before = this.key(), beforeVanished = this.key(this.st.vanished);
      await this.take([{ ...body, backend: typeof body.backend === 'string' ? body.backend : '', at: now }], now);
      // a change goes out at once; an unchanged list still goes out, so pages know it's current
      await this.broadcast(before !== this.key(), beforeVanished !== this.key(this.st.vanished));
      return json({ ok: true, pages: this.pages().length });
    }

    // newly logged chat (src/live/tell.js): { events, chat, access }. events: its join, leave and server lines, [{ ts, kind, uuid,
    // name, text }]. chat: the lines as a page would get them from /api/chat, or null when pages are to ask for them.
    if (path === '/events' && body && Array.isArray(body.events)) {
      if (await this.apply(body.events)) {
        await this.save();
        await this.broadcast(true);
      }
      this.sendChat(body);
      return json({ ok: true, pages: this.pages().length });
    }

    // a whisper, to the pages of the two people in it: { whisper: { id, ts, sender, target, text, via, admins } }. When the
    // server's admins see every one, their pages are told there's a new one, and fetch it (which asks who they are again).
    if (path === '/whisper' && body?.whisper) {
      const w = body.whisper;
      const msg = JSON.stringify({ type: 'whisper', whisper: w });
      const sender = String(w.sender).toLowerCase(), target = String(w.target).toLowerCase();
      if (w.via !== 'players') this.send(msg, (v) => (v.admin ? sender === '@admin' : !!v.ign && (v.ign.toLowerCase() === sender || v.ign.toLowerCase() === target)));
      if (w.admins) this.send(JSON.stringify({ type: 'whispers' }), (v) => !!v.staff);
      return json({ ok: true });
    }

    // a backend's web chat connection came up or went down (src/live/link.js): { up, backend }. Messages can reach the
    // game while any backend's is up.
    if (path === '/link' && body) {
      this.st.links ??= {};
      this.st.links[typeof body.backend === 'string' ? body.backend : ''] = body.up === true;
      this.st.link = Object.values(this.st.links).some(Boolean);
      await this.save();
      this.send(JSON.stringify({ type: 'link', up: this.st.link }));
      return json({ ok: true });
    }

    // an admin changed the hidden players or the aliases
    if (path === '/invalidate') {
      this.info = null;
      await this.ctx.storage.delete('info');
      await this.broadcast(true);
      return json({ ok: true });
    }

    return json({ error: 'not found' }, 404);
  }

  // Backends' lists, newer than the ones it has: [{ backend, players, stopping, at (ms) }].
  async take(lists, now) {
    const prev = new Set([...this.st.players, ...this.st.vanished].map((p) => p.uuid));
    const wasVanished = new Set(this.st.vanished.map((p) => p.uuid));
    this.st.lists ??= {};
    for (const { backend, players, stopping, at } of lists) {
      this.st.lists[backend] = {
        at, stopping: !!stopping,
        players: stopping ? [] : players.map((p) => ({ uuid: p.uuid, name: p.name, backend, ...(Number.isFinite(p.afk) && { afk: p.afk }), ...(p.vanished === true && { vanished: true }) })),
      };
    }
    this.merge(now);
    const missing = [];
    for (const p of [...this.st.players, ...this.st.vanished]) if (!prev.has(p.uuid) && !this.st.since[p.uuid]) missing.push(p);
    // someone who stops being vanished is on from now: an earlier time would say they'd been there all along
    for (const p of this.st.players) if (wasVanished.has(p.uuid)) this.st.since[p.uuid] = now;
    await this.fillSince(missing, now);
    this.prune(now);
    await this.save();
  }

  // No list is passed on while no page is open (src/live/tell.js list), so what's known may be old: when someone needs it, the
  // newest lists are read from where src/stats/online.js stored them.
  async catchUp() {
    try {
      const { results } = await this.env.DB.prepare('SELECT backend, ts, players, stopping FROM backend_online').all();
      const newer = results.filter((r) => r.ts * 1000 > (this.st.lists?.[r.backend]?.at ?? 0));
      if (newer.length) await this.take(newer.map((r) => ({ backend: r.backend, players: JSON.parse(r.players), stopping: !!r.stopping, at: r.ts * 1000 })), Date.now());
    } catch (err) {
      console.error('presence catch up:', err.message); // (the mod's next list comes within 20 seconds)
    }
  }

  // What a list looks like, to tell whether it changed.
  key(players = this.st.players) {
    return `${this.st.up ? 1 : 0}|${players.map((p) => `${p.uuid}:${p.name}:${p.backend ?? ''}${p.afk ? ':afk' : ''}`).sort().join(',')}`;
  }

  // Every backend's list that's recent enough, together: who's on (each player once, on the backend whose list is
  // newest), whether any of it is up, and when the last list came. A list too old to trust no longer counts.
  merge(now) {
    const fresh = Object.values(this.st.lists || {}).filter((l) => now - l.at <= ONLINE_FRESH_SECONDS * 1000).sort((a, b) => a.at - b.at);
    const who = new Map();
    for (const l of fresh) for (const p of l.players) who.set(p.uuid, p);
    this.st.players = [...who.values()].filter((p) => !p.vanished);
    this.st.vanished = [...who.values()].filter((p) => p.vanished);
    this.st.reportAt = fresh.length ? fresh[fresh.length - 1].at : this.st.reportAt;
    this.st.up = fresh.some((l) => !l.stopping);
    this.st.stopping = !!fresh.length && fresh.every((l) => l.stopping);
  }

  // Chat lines move the list on until the next full list arrives. A line older than the last list is
  // already in it (the mod sends its lines before its list), so only newer ones count.
  async apply(events) {
    const now = Date.now();
    let changed = false;
    for (const e of events) {
      if (!e || !Number.isFinite(e.ts) || now - e.ts > JOIN_MEMORY_MS) continue;
      const lname = typeof e.name === 'string' ? e.name.toLowerCase() : '';
      const backend = typeof e.backend === 'string' ? e.backend : '';
      if (e.kind === 'join' && lname) this.st.joins[lname] = e.ts;
      // (a line older than its own backend's last list is already in that list)
      if (e.ts <= (this.st.lists?.[backend]?.at ?? this.st.reportAt)) continue;
      if (e.kind === 'server') {
        // a backend starting or stopping: its players are gone; the network is up while another backend is
        const stopped = /stopp/i.test(e.text || '');
        const left = this.st.players.filter((p) => (p.backend ?? '') !== backend);
        if (left.length !== this.st.players.length) changed = true;
        this.st.players = left;
        this.st.vanished = this.st.vanished.filter((p) => (p.backend ?? '') !== backend);
        if (this.st.lists?.[backend]) this.st.lists[backend] = { ...this.st.lists[backend], at: e.ts, stopping: stopped, players: [] };
        const others = Object.entries(this.st.lists || {}).some(([b, l]) => b !== backend && !l.stopping && now - l.at <= ONLINE_FRESH_SECONDS * 1000);
        const up = !stopped || others;
        if (this.st.up !== up) changed = true;
        this.st.up = up;
        this.st.stopping = !up;
        continue;
      }
      if (!lname) continue;
      const at = this.st.players.findIndex((p) => p.name.toLowerCase() === lname);
      // a leave from a backend they've already moved on from changes nothing
      if (e.kind === 'leave' && at >= 0 && (this.st.players[at].backend ?? '') === backend) {
        this.st.players.splice(at, 1);
        changed = true;
      } else if (this.st.vanished.some((p) => p.name.toLowerCase() === lname)) {
        // vanished as far as the last list knows: the next one says whether they still are, and whether they've left
      } else if (e.kind === 'join' && typeof e.uuid === 'string' && e.uuid) {
        if (at >= 0) {
          // moved here from another backend: the same session, on a new backend
          if ((this.st.players[at].backend ?? '') !== backend) { this.st.players[at] = { ...this.st.players[at], backend }; changed = true; }
          continue;
        }
        const p = { uuid: e.uuid.toLowerCase(), name: e.name, backend };
        this.st.players.push(p);
        this.st.since[p.uuid] = e.ts;
        this.st.up = true;
        this.st.stopping = false;
        changed = true;
      }
    }
    this.prune(now);
    return changed;
  }

  // When each newly listed player came on: their join line if it's recent, otherwise the start of the
  // session the minute checks have open for them, otherwise now.
  async fillSince(players, now) {
    const lookup = [];
    for (const p of players) {
      const joined = this.st.joins[p.name.toLowerCase()];
      if (joined && now - joined < JOIN_MEMORY_MS) this.st.since[p.uuid] = joined;
      else lookup.push(p);
    }
    if (!lookup.length) return;
    let open = new Map();
    try {
      const results = await selectIn(this.env.DB, lookup.map((p) => p.uuid),
        (marks) => `SELECT uuid, MIN(start_ts) AS start_ts FROM sessions WHERE end_ts >= ? AND uuid IN (${marks}) GROUP BY uuid`,
        [Math.floor(now / 1000) - SESSION_GAP]);
      open = new Map(results.map((r) => [r.uuid, r.start_ts * 1000]));
    } catch (err) {
      console.error('presence sessions:', err.message);
    }
    for (const p of lookup) this.st.since[p.uuid] = open.get(p.uuid) ?? now;
  }

  // Forget start times for players no longer on, and join lines too old to use.
  prune(now) {
    const on = new Set([...this.st.players, ...this.st.vanished].map((p) => p.uuid));
    for (const uuid of Object.keys(this.st.since)) if (!on.has(uuid)) delete this.st.since[uuid];
    for (const [n, t] of Object.entries(this.st.joins)) if (now - t > JOIN_MEMORY_MS) delete this.st.joins[n];
  }

  // Hidden players and aliases, read now and then (and kept in storage, so waking up doesn't read them again).
  async loadInfo() {
    if (!this.info) {
      const saved = await this.ctx.storage.get('info');
      if (saved) this.info = { at: saved.at, hidden: new Set(saved.hidden), alias: new Map(saved.alias) };
    }
    if (this.info && Date.now() - this.info.at < INFO_MS) return this.info;
    try {
      const [hidden, aliases] = await this.env.DB.batch([
        this.env.DB.prepare('SELECT name FROM hidden_players'),
        this.env.DB.prepare(
          `SELECT pa.alias, pa.name, (SELECT p2.uuid FROM players p2 WHERE p2.name = pa.name ORDER BY p2.first_seen DESC LIMIT 1) AS uuid
           FROM player_aliases pa`
        ),
      ]);
      this.info = {
        at: Date.now(),
        hidden: new Set(hidden.results.map((r) => r.name.toLowerCase())),
        alias: new Map(aliases.results.map((r) => [r.alias.toLowerCase(), { name: r.name, uuid: r.uuid }])),
      };
      await this.ctx.storage.put('info', { at: this.info.at, hidden: [...this.info.hidden], alias: [...this.info.alias] });
    } catch (err) {
      console.error('presence info:', err.message);
      // keep using what was read before; with nothing yet, hide nobody rather than fail
      this.info ??= { at: 0, hidden: new Set(), alias: new Map() };
    }
    return this.info;
  }

  // What pages get: { type, fresh, up, stopping, report_at, players: [{ uuid, name, start_ts, afk? }] }, with
  // hidden players left out and each person once, under their main account (afk: since when, unix seconds; someone
  // on with two accounts is AFK only if both are). staff: for this server's admins, who also get vanished: [{ uuid, name,
  // start_ts, backend }], the players on whom nobody else is to know about.
  async view(staff = false) {
    const { hidden, alias } = await this.loadInfo();
    const people = new Map();
    for (const p of this.st.players) {
      const main = alias.get(p.name.toLowerCase());
      const name = main?.name || p.name;
      if (hidden.has(name.toLowerCase()) || hidden.has(p.name.toLowerCase())) continue;
      const uuid = main?.uuid || p.uuid;
      const since = Math.floor((this.st.since[p.uuid] || Date.now()) / 1000);
      const seen = people.get(name.toLowerCase());
      if (seen) {
        seen.start_ts = Math.min(seen.start_ts, since);
        if (seen.afk && p.afk) seen.afk = Math.max(seen.afk, p.afk);
        else delete seen.afk;
      } else people.set(name.toLowerCase(), { uuid, name, start_ts: since, backend: p.backend ?? '', ...(p.afk && { afk: p.afk }) });
    }
    const players = [...people.values()].sort((a, b) => a.start_ts - b.start_ts || a.name.localeCompare(b.name));
    const vanished = [];
    if (staff && this.st.up) {
      for (const p of this.st.vanished) {
        const main = alias.get(p.name.toLowerCase());
        const name = main?.name || p.name;
        if (hidden.has(name.toLowerCase()) || hidden.has(p.name.toLowerCase()) || people.has(name.toLowerCase())) continue;
        if (vanished.some((v) => v.name.toLowerCase() === name.toLowerCase())) continue;
        vanished.push({ uuid: main?.uuid || p.uuid, name, start_ts: Math.floor((this.st.since[p.uuid] || Date.now()) / 1000), backend: p.backend ?? '' });
      }
      vanished.sort((a, b) => a.start_ts - b.start_ts || a.name.localeCompare(b.name));
    }
    const fresh = this.st.reportAt > 0 && Date.now() - this.st.reportAt <= ONLINE_FRESH_SECONDS * 1000;
    return {
      type: 'presence',
      fresh,
      link: this.st.link ?? null, // the server mod's web chat connection
      web: this.webNames().filter((n) => !hidden.has(n.toLowerCase())), // on the website (for /w suggestions)
      up: this.st.up,
      stopping: this.st.stopping,
      report_at: Math.floor(this.st.reportAt / 1000),
      sent_at: Math.floor(Date.now() / 1000),
      players: this.st.up ? players : [],
      ...(staff && { vanished }),
    };
  }

  // changed: whether what everyone sees changed; vanishedChanged: whether who's vanished did, which only admins' pages hear of.
  async broadcast(changed, vanishedChanged = false) {
    if (!this.pages().length) return;
    this.send(JSON.stringify({ ...(await this.view(true)), changed: changed || vanishedChanged }), (v) => !!v.staff);
    if (changed || !vanishedChanged) this.send(JSON.stringify({ ...(await this.view()), changed }), (v) => !v.staff);
  }

  // The open pages' sockets. One let go of stays in getWebSockets() until its page answers, which it may never do.
  pages() {
    return this.ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN);
  }

  // Lets go of pages that have stopped pinging (see the top). Done with each list from the mod, which is what would pile up.
  async dropQuiet(now) {
    let dropped = false;
    for (const ws of this.pages()) {
      const heard = Math.max(this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0, ws.deserializeAttachment()?.at ?? 0);
      if (!heard || now - heard <= QUIET_MS) continue;
      try { ws.close(4002, 'went quiet'); } catch {}
      dropped = true;
    }
    if (dropped) await this.syncWeb();
  }

  // To every open page, or those whose viewer (who's signed in there) passes `to`.
  send(msg, to = null) {
    for (const ws of this.pages()) {
      if (to && !to(ws.deserializeAttachment() || {})) continue;
      try { ws.send(msg); } catch {}
    }
  }

  // New chat, to every open page. The lines themselves only go to those that were let in lately, and since who may look last
  // changed (access). One that connected before that is told to connect again (renew), and asks for the lines meanwhile: both
  // check who it is, so someone taken off a private server reads nothing more there.
  sendChat({ chat, access }) {
    if (!chat || typeof access !== 'string') return this.send(JSON.stringify({ type: 'chat' }));
    const now = Date.now(), lines = JSON.stringify({ type: 'chat', ...chat }), renew = JSON.stringify({ type: 'chat', renew: true });
    for (const ws of this.pages()) {
      const a = ws.deserializeAttachment() || {};
      try { ws.send(a.access === access && now - a.at < LET_IN_MS ? lines : renew); } catch {}
    }
  }

  // The roster players with the dashboard open, one each (leaving out a page that's closing).
  webNames(closing = null) {
    const names = new Map();
    for (const ws of this.pages()) {
      if (ws === closing) continue;
      const ign = ws.deserializeAttachment()?.ign;
      if (ign) names.set(ign.toLowerCase(), ign);
    }
    return [...names.values()].sort((a, b) => a.localeCompare(b));
  }

  // When who's on the website changes: tell the server mod, and the pages (for /w suggestions).
  async syncWeb(closing = null) {
    const names = this.webNames(closing);
    const key = names.join(',');
    this.webKey ??= (await this.ctx.storage.get('webKey')) ?? '';
    if (key === this.webKey) return;
    this.webKey = key;
    await this.ctx.storage.put('webKey', key);
    if (this.env.LINK) {
      // every backend's mod hears it (src/stats/backends.js): a whisper can be typed in game on any of them
      let ids = [''];
      try { ids = await backendIds(this.env.DB); } catch { /* just the unnamed one */ }
      await Promise.all(ids.map(async (b) => {
        try {
          await this.env.LINK.get(this.env.LINK.idFromName(linkName(b))).fetch('https://link/web', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ names }),
          });
        } catch (err) {
          console.error('presence web list:', err.message);
        }
      }));
    }
    await this.broadcast(false);
  }

  async webSocketMessage() {} // pages only listen

  async webSocketClose(ws, code) {
    try { ws.close(code === 1005 || code === 1006 ? 1000 : code, 'closed'); } catch {}
    await this.ready;
    await this.syncWeb(ws);
  }

  async webSocketError(ws) {
    try { ws.close(1011, 'error'); } catch {}
    await this.ready;
    await this.syncWeb(ws);
  }
}
