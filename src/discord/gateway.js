// DiscordGateway: one for the whole app (named 'app'). It holds the bot's connection to Discord's Gateway, which is
// the only way a bot can be shown as online with a status under its name. Everything else the bot does goes over
// plain HTTP (interactions.js, relay.js) and works the same when this is down.
//
//   ensure()   connect if it isn't connected: called by the hourly cron (src/index.js), which is what starts it
//   state()    whether it's connected, and what last went wrong
//
// It's offline for six hours a day (REST, below): Cloudflare never lets an object sleep while it holds a connection it
// opened itself, so all day would take most of the time awake the site's plan includes (DISCORD.md, "Cost").
//
// It asks for no intents, so Discord sends it no messages, members or anything else from the Discord servers.
//
// The alarm is the heartbeat. It's kept in storage, so when a deploy or a restart takes the socket away, the next
// alarm finds none and connects again: nothing has to be running for it to come back. It resumes its old session
// when it can, because a bot may only start 1,000 new ones a day, and Discord resets its token past that; hence
// also the waits between failed tries and the daily cap.
import { DurableObject } from 'cloudflare:workers';
import { discordReady } from './api.js';

const SECOND = 1000;
const GATEWAY = 'https://gateway.discord.gg';
const QUERY = '/?v=10&encoding=json';
const HELLO_WAIT = 20 * SECOND; // Discord speaks first; no word by then and it's tried again
const MAX_WAIT = 10 * 60 * SECOND;
const MAX_SESSIONS = 200; // new sessions a day, far below Discord's 1,000
// When it's offline, in hours of the day in UTC: when the fewest people have a server's page open. Commands and posts go on as usual.
export const REST = { from: 8, to: 14 };
const FATAL = new Set([4004, 4010, 4011, 4012, 4013, 4014]); // a refused token or settings: trying again won't help
const OP = { DISPATCH: 0, HEARTBEAT: 1, IDENTIFY: 2, PRESENCE: 3, RESUME: 6, RECONNECT: 7, INVALID: 9, HELLO: 10, ACK: 11 };

// What's shown under the bot's name. Type 4 is a custom status: only `state` is shown, but Discord wants a name too.
export const STATUS = {
  since: null, afk: false, status: 'online',
  activities: [{ name: 'Custom Status', type: 4, state: 'Checking out mcstats.live' }],
};

// When this rest ends (ms), or 0 when it isn't resting.
export function restUntil(now = Date.now()) {
  const h = new Date(now).getUTCHours();
  return h >= REST.from && h < REST.to ? new Date(now).setUTCHours(REST.to, 0, 0, 0) : 0;
}

export async function keepOnline(env) {
  if (!discordReady(env) || !env.DISCORD_GATEWAY) return;
  await env.DISCORD_GATEWAY.get(env.DISCORD_GATEWAY.idFromName('app')).ensure();
}

export class DiscordGateway extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.kv = ctx.storage.kv; // session { id, url }, seq, tries, sessions { day, n }, error
    this.ws = null;
    this.connecting = false;
    this.every = 0; // ms between heartbeats, once Discord has said
    this.acked = true;
    this.ready = false;
  }

  async ensure() {
    if (!this.ws && !this.connecting) await this.connect();
    return this.state();
  }

  state() {
    return { connected: !!this.ws && this.ready, error: this.kv.get('error') ?? null };
  }

  async alarm() {
    if (!discordReady(this.env)) return this.drop();
    if (this.connecting) return this.wake(HELLO_WAIT);
    if (!this.ws || restUntil()) return this.connect();
    // no Hello, or the last heartbeat was never answered: the connection is dead even if the socket looks open
    if (!this.every || !this.acked) return this.lost('Discord stopped answering.');
    this.beat();
    await this.wake(this.every);
  }

  wake(ms) {
    return this.ctx.storage.setAlarm(Date.now() + ms);
  }

  // Connects; or, in the hours it's offline, lets go of any connection and comes back when they're over.
  async connect() {
    const until = restUntil();
    if (until) {
      this.drop(1000); // ends the session, so Discord shows it offline at once
      this.forget();
      this.kv.delete('tries');
      return this.ctx.storage.setAlarm(until);
    }
    this.connecting = true;
    try {
      await this.wake(HELLO_WAIT);
      const res = await fetch(`${this.kv.get('session')?.url || GATEWAY}${QUERY}`, { headers: { Upgrade: 'websocket' } });
      const ws = res.webSocket;
      if (!ws) throw new Error(`Discord answered HTTP ${res.status}.`);
      Object.assign(this, { ws, every: 0, acked: true, ready: false });
      // an old socket's last events mustn't touch the one that replaced it
      ws.addEventListener('message', (e) => { if (this.ws === ws) this.heard(JSON.parse(e.data)); });
      ws.addEventListener('close', (e) => { if (this.ws === ws) this.closed(e.code); });
      ws.addEventListener('error', () => { if (this.ws === ws) this.lost('The connection failed.'); });
      ws.accept();
    } catch (err) {
      this.kv.delete('session'); // its own address may be what's failing: start from the main one
      await this.lost(err.message);
    } finally {
      this.connecting = false;
    }
  }

  send(op, d) {
    this.ws?.send(JSON.stringify({ op, d }));
  }

  beat() {
    this.acked = false;
    this.send(OP.HEARTBEAT, this.kv.get('seq') ?? null);
  }

  async heard({ op, d, s, t }) {
    if (s != null) this.kv.put('seq', s);
    if (op === OP.HELLO) {
      this.every = d.heartbeat_interval;
      await this.wake(this.every * Math.random()); // the first at a random moment, as Discord asks
      const session = this.kv.get('session');
      if (session) return this.send(OP.RESUME, { token: this.env.DISCORD_BOT_TOKEN, session_id: session.id, seq: this.kv.get('seq') ?? null });
      return this.identify();
    }
    if (op === OP.HEARTBEAT) return this.beat();
    if (op === OP.ACK) {
      this.acked = true;
      if (this.ready) this.kv.delete('tries'); // it has held for a heartbeat, so it's a good connection
      return;
    }
    if (op === OP.RECONNECT) return this.lost(null);
    if (op === OP.INVALID) {
      if (!d) this.forget();
      return this.lost(null);
    }
    if (op !== OP.DISPATCH) return;
    if (t === 'READY') this.kv.put('session', { id: d.session_id, url: d.resume_gateway_url.replace(/^wss:/, 'https:').replace(/\/$/, '') });
    if (t === 'READY' || t === 'RESUMED') {
      this.ready = true;
      this.kv.delete('error');
      // a resumed session keeps the status it had, which a deploy may have changed
      if (t === 'RESUMED') this.send(OP.PRESENCE, STATUS);
    }
  }

  async identify() {
    const day = Math.floor(Date.now() / 86_400_000);
    const had = this.kv.get('sessions');
    const n = had?.day === day ? had.n : 0;
    if (n >= MAX_SESSIONS) {
      this.drop();
      this.fail('Too many new connections today.');
      return this.wake((day + 1) * 86_400_000 - Date.now());
    }
    this.kv.put('sessions', { day, n: n + 1 });
    this.send(OP.IDENTIFY, {
      token: this.env.DISCORD_BOT_TOKEN, intents: 0, presence: STATUS,
      properties: { os: 'cloudflare', browser: 'mcstats', device: 'mcstats' },
    });
  }

  async closed(code) {
    if (FATAL.has(code)) {
      // stays down until the cron's next ensure(), so a new token is picked up within the hour
      this.drop();
      this.forget();
      this.fail(`Discord refused the connection (${code}).`);
      return this.ctx.storage.deleteAlarm();
    }
    if (code === 4007 || code === 4009) this.forget(); // the session itself is no good any more
    return this.lost(`The connection closed (${code}).`);
  }

  // Not connected any more: again in a moment, waiting longer each time it fails.
  async lost(why) {
    this.drop();
    if (why) this.fail(why);
    const tries = this.kv.get('tries') ?? 0;
    this.kv.put('tries', tries + 1);
    await this.wake(Math.min(MAX_WAIT, 5 * SECOND * 2 ** Math.min(tries, 10)));
  }

  fail(why) {
    this.kv.put('error', why);
    console.error('discord gateway:', why);
  }

  forget() {
    this.kv.delete('session');
    this.kv.delete('seq');
  }

  // Lets the socket go. 4000 and not 1000, which would end the session, so it couldn't be resumed.
  drop(code = 4000) {
    const ws = this.ws;
    Object.assign(this, { ws: null, every: 0, ready: false });
    try { ws?.close(code); } catch { /* already closed */ }
  }
}
