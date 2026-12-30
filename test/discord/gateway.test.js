// The bot's status (src/discord/gateway.js): connecting to a fake Discord Gateway, the status it shows, heartbeats,
// and coming back after the connection is lost.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { keepOnline, REST, restUntil, STATUS } from '../../src/discord/gateway.js';

let sockets, n = 0;
const stub = () => env.DISCORD_GATEWAY.get(env.DISCORD_GATEWAY.idFromName(`test-${n}`));
const inside = (fn) => runInDurableObject(stub(), fn);
const settle = () => new Promise((r) => setTimeout(r, 30));

// (only the date is faked, so that the tests pass at any hour; timers run as they are. The day is far ahead because alarms go by the
// real clock: one set for a day that's gone by goes off at once, in the middle of a test)
const day = (hour, minute = 0) => Date.UTC(2100, 0, 1, hour, minute);
const at = (hour, minute = 0) => vi.setSystemTime(day(hour, minute));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  at(REST.to + 1);
  n++;
  sockets = [];
  vi.stubGlobal('fetch', async (url) => {
    const [client, server] = Object.values(new WebSocketPair());
    const s = { url: String(url), got: [], server, code: null };
    server.accept();
    server.addEventListener('message', (e) => { s.got.push(JSON.parse(e.data)); });
    server.addEventListener('close', (e) => { s.code = e.code; });
    s.say = async (m) => { server.send(JSON.stringify(m)); await settle(); };
    sockets.push(s);
    return new Response(null, { status: 101, webSocket: client });
  });
});
afterEach(async () => {
  await inside(async (o, state) => { o.drop(); await state.storage.deleteAlarm(); });
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// Everything touching a socket runs inside the object, which owns both ends here.
const start = (o) => o.ensure();
const hello = (s) => s.say({ op: 10, d: { heartbeat_interval: 40_000 } });
const ready = (s) => s.say({ op: 0, s: 1, t: 'READY', d: { session_id: 'abc', resume_gateway_url: 'wss://resume.discord.gg/' } });

describe('the bot’s status', () => {
  it('connects with no intents and shows the status', () => inside(async (o) => {
    await start(o);
    await hello(sockets[0]);
    const id = sockets[0].got[0];
    expect(id.op).toBe(2);
    expect(id.d.intents).toBe(0);
    expect(id.d.presence).toEqual(STATUS);
    await ready(sockets[0]);
    expect(await o.ensure()).toEqual({ connected: true, error: null });
    expect(sockets).toHaveLength(1);
  }));

  it('heartbeats on the alarm, and reconnects and resumes when one goes unanswered', () => inside(async (o) => {
    await start(o);
    await hello(sockets[0]);
    await ready(sockets[0]);
    await o.alarm();
    await settle();
    expect(sockets[0].got.at(-1)).toEqual({ op: 1, d: 1 });
    await o.alarm(); // never answered
    await settle();
    expect(sockets[0].code).toBe(4000);
    await o.alarm();
    expect(sockets[1].url).toMatch(/^https:\/\/resume\.discord\.gg\/\?v=10/);
    await hello(sockets[1]);
    expect(sockets[1].got[0]).toMatchObject({ op: 6, d: { session_id: 'abc', seq: 1 } });
    await sockets[1].say({ op: 0, s: 2, t: 'RESUMED', d: {} });
    expect(sockets[1].got[1]).toEqual({ op: 3, d: STATUS });
    expect(o.state().connected).toBe(true);
  }));

  it('starts a new session when Discord says the old one is gone', () => inside(async (o) => {
    await start(o);
    await hello(sockets[0]);
    await ready(sockets[0]);
    await sockets[0].say({ op: 9, d: false });
    await o.alarm();
    await hello(sockets[1]);
    expect(sockets[1].got[0].op).toBe(2);
  }));

  it('stops when the token is refused', () => inside(async (o, state) => {
    await start(o);
    await hello(sockets[0]);
    sockets[0].server.close(4004);
    await settle();
    expect(o.state()).toEqual({ connected: false, error: 'Discord refused the connection (4004).' });
    expect(await state.storage.getAlarm()).toBe(null);
  }));

  it('never starts more than its share of sessions in a day', () => inside(async (o, state) => {
    state.storage.kv.put('sessions', { day: Math.floor(Date.now() / 86_400_000), n: 200 });
    await start(o);
    await hello(sockets[0]);
    expect(sockets[0].got).toEqual([]);
    expect(o.state().connected).toBe(false);
  }));

  it('is offline for six hours a day, then comes back with a new session', () => inside(async (o, state) => {
    expect(REST.to - REST.from).toBe(6);
    at(REST.from - 1, 59);
    expect(restUntil()).toBe(0);
    await start(o);
    await hello(sockets[0]);
    await ready(sockets[0]);
    at(REST.from);
    await o.alarm(); // the next heartbeat
    await settle();
    expect(sockets[0].code).toBe(1000);
    expect(o.state()).toEqual({ connected: false, error: null });
    expect(await state.storage.getAlarm()).toBe(day(REST.to));
    at(REST.to - 1, 59);
    await o.ensure(); // the hourly cron
    expect(sockets).toHaveLength(1);
    expect(await state.storage.getAlarm()).toBe(day(REST.to));
    at(REST.to);
    await o.alarm();
    await hello(sockets[1]);
    expect(sockets[1].got[0].op).toBe(2);
  }));

  it('does nothing without a bot token', async () => {
    await keepOnline({ ...env, DISCORD_BOT_TOKEN: '' });
    expect(sockets).toHaveLength(0);
    expect(await runDurableObjectAlarm(stub())).toBe(false);
  });
});
