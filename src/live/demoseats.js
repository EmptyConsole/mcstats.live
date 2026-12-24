// A server's visitors in Liveview (src/live/democonfig.js): eight at a time on the real server, the rest on a copy of it, in line.
// They come from the home page or from the server's own Liveview tab; it's one line for both.
//
// The visitors' sockets live in the same object as the admins' (LiveRelay, src/live/liveview.js), because the server's mod
// has one connection and it ends there. They're kept apart from the admins' in everything else: their own tag ('demo'),
// their own eight places beside the admins' eight, their own numbers on the mod's socket (from FIRST_V), and a list of
// the few things their page may send. What a demo viewer is shown, and that it can't touch anything, is the mod's doing
// (mod/…/liveview/hub/Demo.java); this never opens one on a mod that hasn't said it knows how ("demo", 2.23.0).
//
// A page's socket stays open whether it's on the real server or in line, and is told which:
//   { type: 'seat', live: true, used, of }     you're on the real server; its frames follow
//   { type: 'seat', live: false, why }         you're on the copy: 'full', 'two' (this connection has its two already), 'idle',
//                                              'busy' (the game is lagging), 'offline' or 'off'
//   { type: 'offer' }                          a place opened and you're first: answer { type: 'take' } within OFFER_MS
//   { type: 'seats', used, of }                how many are watching the real server, when that changes
//   { type: 'changed', state }                 that server's admins changed something on Admin → Liveview: GET /api/site/demo's answer, as it is now
//   { type: 'tiles', place, v, edits, radius, atlas }   (to a page that asked with ?tiles=2) you're live, but the terrain here comes
//                                              from the copy's tiles, numbered so (demokeep.js), as far as it has them; the rest and what
//                                              changes follows. v: 0, it doesn't after all
//   { type: 'edits', place, edits }            some of those tiles changed, or are there now: their numbers
// and it sends { type: 'place', id }, { type: 'take' }, { type: 'active' } (someone moved the mouse or pressed a key), and on
// the real server what an admin's page would for looking: camera, inventories and containers.
//
// A page that's closed gives its place up at once; one whose connection drops keeps it HOLD_MS. Someone who hasn't
// touched anything for IDLE_MS gives theirs up only if somebody is waiting.
import { FIRST_V, openMessage, relayVisitors, SEATS } from './democonfig.js';

export const PER_IP = 2; // live places for one internet connection
const MAX_SOCKETS = 400; // on the real server and in line together
const MAX_SOCKETS_IP = 6;
const OFFER_MS = 5_000;
const HOLD_MS = 10_000;
const IDLE_MS = 5 * 60_000;
const TICK_MS = 20_000; // how often the line is looked at while anyone's there
const COOL_MS = { busy: 120_000, other: 60_000 }; // after the mod sent the demos away
const COOL_MOST = 15 * 60_000; // it's twice as long each time the server turns out to be busy still, up to this, so nobody flips back and forth
const MAX_PLACES_PER_MIN = 40;
const CONFIG_MS = 15_000; // how long the settings are gone by before they're looked at again (its admins changing them is heard at once)
const LOOKS = /^\{"type":"(camera|subscribe_inventory|unsubscribe_inventory|open_container|close_container)"/;
const NEEDS = { subscribe_inventory: 'inventories', open_container: 'chests' }; // what its server's admins can switch off
const FULL = 4429, BAD = 4400;

export class DemoSeats {
  // relay: the LiveRelay this belongs to
  constructor(relay) {
    this.relay = relay;
    this.ctx = relay.ctx;
    this.live = null; // v -> socket, for frames
    this.able = null; // { at, ok, why }
    this.cfg = null; // { at, value: config() }
    this.work = Promise.resolve(); // one change to the line at a time
  }

  sockets() {
    return this.ctx.getWebSockets('demo').filter((ws) => ws.readyState === WebSocket.OPEN);
  }

  liveSockets() {
    if (!this.live) {
      this.live = new Map();
      for (const ws of this.sockets()) {
        const a = ws.deserializeAttachment();
        if (a?.v) this.live.set(a.v, ws);
      }
    }
    // one that has gone is out at once, whenever its close is heard of
    for (const [v, ws] of this.live) if (ws.readyState !== WebSocket.OPEN) this.live.delete(v);
    return this.live;
  }

  set(ws, change) {
    ws.serializeAttachment({ ...ws.deserializeAttachment(), ...change });
  }

  // Whether visitors can be on the real server now: { ok, why }; copy: whether the copy can be filled in, which doesn't need them to be let on. Asked of the mod's other connection (ServerLink), which knows
  // what the mod said about itself.
  async can(fresh = false) {
    if (!fresh && this.able && Date.now() - this.able.at < 10_000) return this.able;
    const cfg = await this.config();
    const cool = (await this.ctx.storage.get('demo_cool')) || null;
    let out;
    if (!cfg) out = { ok: false, why: 'offline' };
    else if (cfg.spent) out = { ok: false, why: 'off' }; // its Liveview hours for the week are used up (src/usage/): the copy, as when its admins switch it off
    else if (cool && Date.now() < cool.until) out = { ok: false, why: cool.why };
    else {
      const live = await this.relay.demoLive();
      out = live ? { ok: cfg.live, ...(!cfg.live && { why: 'off' }), copy: true, keeps: !!live.keeps, eyes: !!live.eyes } : { ok: false, why: cfg.live ? 'offline' : 'off' };
    }
    this.able = { ...out, at: Date.now() };
    return this.able;
  }

  // The places, and what visitors may do there; null when there are no visitors here. The coordinates go to the mod and nowhere else.
  async config() {
    if (this.cfg && Date.now() - this.cfg.at < CONFIG_MS) return this.cfg.value;
    let value;
    try { value = await relayVisitors(this.relay.env); } catch (err) { console.error('liveview visitors:', err.message); value = this.cfg?.value ?? null; }
    this.cfg = { at: Date.now(), value };
    return value;
  }

  // Its admins changed something: what's remembered of it is from before.
  forget() {
    this.cfg = null;
    this.able = null;
  }

  // Runs `fn` after whatever is already changing the line.
  turn(fn) {
    this.work = this.work.then(fn).catch((err) => console.error('liveview demo:', err.stack || err.message));
    return this.work;
  }

  // GET /demo/watch?place=&token=&tiles=, X-Demo: { ip }
  async watch(request, url) {
    let who;
    try { who = JSON.parse(request.headers.get('X-Demo') || ''); } catch { who = null; }
    const cfg = await this.config();
    const place = cfg?.places.find((p) => p.id === url.searchParams.get('place')) || cfg?.places[0];
    if (!who?.ip || !place) return new Response(null, { status: 404 });
    const [client, server] = Object.values(new WebSocketPair());
    const all = this.sockets();
    if (all.length >= MAX_SOCKETS || all.filter((ws) => ws.deserializeAttachment().ip === who.ip).length >= MAX_SOCKETS_IP) {
      this.ctx.acceptWebSocket(server, ['refused']);
      server.close(FULL, 'too many pages are watching');
      return new Response(null, { status: 101, webSocket: client });
    }
    const now = Date.now();
    server.serializeAttachment({ demo: true, v: 0, place: place.id, ip: who.ip, since: now, active: now, offer: 0, fresh: true, token: crypto.randomUUID(), tiles: url.searchParams.get('tiles') === '2' });
    this.ctx.acceptWebSocket(server, ['demo']);
    const token = url.searchParams.get('token') || '';
    await this.turn(async () => {
      this.relay.tell(server, { type: 'token', token: server.deserializeAttachment().token });
      const held = await this.held();
      const mine = token && held.find((h) => h.token === token);
      if (mine) await this.keepHeld(held.filter((h) => h !== mine));
      if (mine && (await this.can()).ok) await this.seat(server);
      await this.settle();
    });
    return new Response(null, { status: 101, webSocket: client });
  }

  // Places kept a moment for pages whose connection dropped: [{ token, ip, until }].
  async held() {
    return ((await this.ctx.storage.get('demo_held')) || []).filter((h) => h.until > Date.now());
  }

  keepHeld(list) {
    return list.length ? this.ctx.storage.put('demo_held', list) : this.ctx.storage.delete('demo_held');
  }

  // Puts the line in order: who's sent to the copy, who's offered a place, who gets one. Runs in turn().
  async settle() {
    const now = Date.now();
    const can = await this.can();
    const all = this.sockets().map((ws) => ({ ws, a: ws.deserializeAttachment() }));
    if (!can.ok) {
      for (const { ws, a } of all) {
        if (a.v) this.leave(ws, can.why);
        else if (a.why !== can.why || a.fresh || a.offer) this.wait(ws, can.why);
      }
      return this.count();
    }
    for (const { ws, a } of all) if (a.offer && a.offer <= now) this.set(ws, { offer: 0, since: now }); // didn't answer: to the back
    const held = await this.held();
    const waiting = () => this.sockets().map((ws) => ({ ws, a: ws.deserializeAttachment() }))
      .filter(({ a }) => !a.v && !a.offer && !a.idle && !(a.cool > Date.now())).sort((x, y) => x.a.since - y.a.since);
    const taken = (ip) => [...this.liveSockets().values()].filter((w) => w.deserializeAttachment().ip === ip).length
      + this.sockets().filter((w) => { const a = w.deserializeAttachment(); return a.offer && a.ip === ip; }).length
      + held.filter((h) => h.ip === ip).length;
    const free = () => SEATS - this.liveSockets().size - held.length - this.sockets().filter((w) => w.deserializeAttachment().offer).length;

    for (const { ws, a } of waiting()) {
      if (taken(a.ip) >= PER_IP) {
        if (a.fresh || a.why !== 'two') this.wait(ws, 'two');
        continue;
      }
      if (free() <= 0) {
        // somebody who walked away from their screen makes room, now that there's someone to make it for
        const idle = [...this.liveSockets().values()].map((w) => ({ w, at: w.deserializeAttachment().active })).sort((x, y) => x.at - y.at)[0];
        if (idle && now - idle.at > IDLE_MS) {
          this.leave(idle.w, 'idle');
          this.set(idle.w, { idle: true });
        }
      }
      if (free() <= 0) {
        if (a.fresh || a.why !== 'full') this.wait(ws, 'full');
      } else if (a.fresh) {
        await this.seat(ws); // it has only just asked, so there's nobody to ask back
      } else {
        this.set(ws, { offer: now + OFFER_MS });
        this.relay.tell(ws, { type: 'offer' });
      }
    }
    this.count();
  }

  async seat(ws) {
    const live = this.liveSockets();
    let v = FIRST_V;
    while (live.has(v)) v++;
    this.set(ws, { v, offer: 0, fresh: false, idle: false, why: null, active: Date.now() });
    live.set(v, ws);
    this.relay.tell(ws, { type: 'seat', live: true, used: live.size, of: SEATS });
    if (this.relay.mod()) await this.open(ws);
    else if (!(await this.relay.askMod())) {
      this.able = { ok: false, why: 'offline', at: Date.now() };
      this.leave(ws, 'offline');
    }
  }

  // Tells the mod about a viewer, or that it went to another place (the same number again).
  async open(ws) {
    const a = ws.deserializeAttachment();
    const cfg = await this.config();
    const place = cfg?.places.find((p) => p.id === a.place);
    if (!a.v || !place) return;
    const kept = a.tiles && await this.relay.keep.ready(place, ws);
    const now = ws.deserializeAttachment();
    if (now.v !== a.v || now.place !== a.place) return; // gone, or somewhere else, by now
    this.set(ws, { on: this.relay.modAt(), kept });
    if (kept) this.relay.keep.welcome(ws, place.id);
    else if (a.tiles) this.relay.tell(ws, { type: 'tiles', place: place.id, v: 0 });
    this.relay.toMod(`o${JSON.stringify(openMessage(a.v, place, cfg.radius, kept ? 'copied' : null))}`);
    this.relay.keep.look();
  }

  // Off the real server and onto the copy.
  leave(ws, why) {
    const a = ws.deserializeAttachment();
    if (a.v) {
      this.liveSockets().delete(a.v);
      this.relay.toMod(`g${a.v}`);
    }
    this.wait(ws, why, { since: Date.now() });
  }

  wait(ws, why, change = {}) {
    this.set(ws, { v: 0, offer: 0, fresh: false, kept: false, why, ...change });
    this.relay.tell(ws, { type: 'seat', live: false, why });
  }

  // How many are on the real server, told to them when it changes ("Watching" beside the view).
  count() {
    this.relay.keep.look();
    const used = this.liveSockets().size;
    if (used === this.said) return;
    this.said = used;
    for (const ws of this.liveSockets().values()) this.relay.tell(ws, { type: 'seats', used, of: SEATS });
  }

  async fromPage(ws, a, message) {
    const look = LOOKS.exec(message)?.[1];
    if (look) {
      if (a.v && (!NEEDS[look] || (await this.config())?.may[NEEDS[look]])) this.relay.toMod(`m${a.v} ${message}`);
      if (look === 'camera' && a.v) try { this.relay.keep.moved(ws, a, JSON.parse(message)); } catch {}
      return;
    }
    let m;
    try { m = JSON.parse(message); } catch { m = null; }
    if (m?.type === 'active') {
      this.set(ws, { active: Date.now(), ...(a.idle ? { idle: false, since: Date.now() } : {}) });
      if (a.idle) await this.turn(() => this.settle());
    } else if (m?.type === 'take') {
      await this.turn(async () => {
        const now = ws.deserializeAttachment();
        if (!now.offer || now.offer < Date.now() || !(await this.can()).ok) return this.settle();
        await this.seat(ws);
        return this.settle();
      });
    } else if (m?.type === 'place') {
      const place = (await this.config())?.places.find((p) => p.id === m.id);
      const minute = Math.floor(Date.now() / 60_000);
      const moves = a.minute === minute ? (a.moves || 0) + 1 : 1;
      if (!place || moves > MAX_PLACES_PER_MIN) {
        try { ws.close(BAD, 'bad place'); } catch {}
        return;
      }
      this.set(ws, { place: place.id, active: Date.now(), minute, moves, kept: false });
      this.relay.keep.at.delete(ws); // they start at the location itself
      if (ws.deserializeAttachment().v && this.relay.mod()) await this.open(ws);
    } else {
      try { ws.close(BAD, 'bad message'); } catch {}
    }
  }

  // The mod's socket opened: everyone with a place gets it, if this mod can.
  modUp() {
    return this.turn(async () => {
      const can = await this.can(true);
      const at = this.relay.modAt();
      // (one seated since it connected has been opened on it already)
      if (can.ok) for (const ws of this.liveSockets().values()) if (ws.deserializeAttachment().on !== at) await this.open(ws);
      await this.settle();
    });
  }

  // Its server's admins changed the places, how far visitors may go or what they may do (src/live/places.js). Everyone hears, and
  // whoever's on the real server is opened on it again, so that nothing is left of what they could see before.
  changed(state) {
    return this.turn(async () => {
      const cfg = await this.config();
      if (!cfg) {
        for (const ws of this.sockets()) try { ws.close(1000, 'nothing to show'); } catch {}
        return;
      }
      for (const ws of this.sockets()) {
        if (!cfg.places.some((p) => p.id === ws.deserializeAttachment().place)) this.set(ws, { place: cfg.places[0].id, kept: false });
        this.relay.tell(ws, { type: 'changed', state });
      }
      this.able = null;
      const can = await this.can();
      if (can.ok && this.relay.mod()) for (const ws of this.liveSockets().values()) await this.open(ws);
      await this.settle();
    });
  }

  // It closed, or never opened: everyone's on the copy until it's back.
  modGone() {
    this.able = { ok: false, why: 'offline', at: Date.now() };
    return this.turn(() => this.settle());
  }

  // The mod won't have this viewer: { v, code }. Busy and off are about the server, so they go for everyone. But one who's sent the ground
  // by the mod costs it far more than those who have it from the copy, so when such a one is too much the others stay (mod 2.28.1).
  refused(v, code) {
    const ws = this.liveSockets().get(v);
    return this.turn(async () => {
      const why = code === 'busy' ? 'busy' : 'offline';
      if (why === 'busy' && ws && !ws.deserializeAttachment().kept && [...this.liveSockets().values()].some((w) => w !== ws && w.deserializeAttachment().kept)) {
        this.leave(ws, why);
        this.set(ws, { cool: Date.now() + COOL_MS.busy });
        return this.settle();
      }
      const now = Date.now(), last = await this.ctx.storage.get('demo_cool');
      // (they're all sent away at once, each with a message of its own: that's one time)
      if (!(last?.why === why && now < last.until)) {
        const still = why === 'busy' && last?.why === 'busy' && now - last.until < COOL_MS.busy;
        const ms = why === 'busy' ? (still ? Math.min(COOL_MOST, (last.ms || COOL_MS.busy) * 2) : COOL_MS.busy) : COOL_MS.other;
        await this.ctx.storage.put('demo_cool', { why, ms, until: now + ms });
      }
      this.able = null;
      if (ws) this.leave(ws, why);
      await this.settle();
    });
  }

  async closed(ws, code) {
    const a = ws.deserializeAttachment();
    if (!a.v) return a.offer ? this.turn(() => this.settle()) : undefined;
    const now = this.liveSockets().get(a.v);
    if (now === ws) this.live.delete(a.v);
    // unless its number is someone else's by now: the mod was told to start them afresh
    if (!now || now === ws) this.relay.toMod(`g${a.v}`);
    return this.turn(async () => {
      // 1000 and 1001 are the page leaving; anything else is a connection that dropped, which may be back in a moment
      if (code !== 1000 && code !== 1001) await this.keepHeld([...(await this.held()), { token: a.token, ip: a.ip, until: Date.now() + HOLD_MS }]);
      await this.settle();
    });
  }

  // From the object's alarm.
  async tick() {
    if (!this.sockets().length) return;
    this.able = null;
    await this.turn(() => this.settle());
  }

  // When the line should be looked at again, or null when nobody's there.
  async next() {
    const now = Date.now();
    const due = [
      ...this.sockets().map((ws) => ws.deserializeAttachment().offer).filter(Boolean),
      ...(await this.held()).map((h) => h.until),
    ];
    if (this.sockets().length) due.push(now + TICK_MS);
    return due.length ? Math.max(now + 250, Math.min(...due)) : null;
  }
}
