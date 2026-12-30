// Who's online, pushed to open pages (src/live/presence.js): a page that stops answering is let go of, since messages waiting
// for it would keep the object awake, and billed, for as long as its connection lasts.
import { describe, expect, it } from 'vitest';
import { env, runInDurableObject } from 'cloudflare:test';

const stub = (name) => env.PRESENCE.get(env.PRESENCE.idFromName(name));
const settle = () => new Promise((r) => setTimeout(r, 50));
const watch = async (p, ign) => {
  const res = await p.fetch('https://presence/watch', { headers: { Upgrade: 'websocket', 'X-Viewer': JSON.stringify({ ign }) } });
  const page = { ws: res.webSocket, got: [], code: null };
  page.ws.addEventListener('message', (e) => page.got.push(e.data));
  page.ws.addEventListener('close', (e) => { page.code = e.code; });
  page.ws.accept();
  return page;
};
const report = (p) => p.fetch('https://presence/report', { method: 'POST', body: JSON.stringify({ backend: '', players: [] }) });
// As if every page had connected this long ago.
const age = (p, ms) => runInDurableObject(p, (_o, state) => {
  for (const ws of state.getWebSockets()) ws.serializeAttachment({ ...ws.deserializeAttachment(), at: Date.now() - ms });
});

describe('pages that stop answering', () => {
  it('are let go of, while one that still pings keeps its connection', async () => {
    const p = stub('quiet');
    const gone = await watch(p, 'Gone'), here = await watch(p, 'Here');
    await age(p, 101_000);
    here.ws.send('ping');
    await settle();
    expect(here.got).toContain('pong');
    const before = here.got.length;
    await report(p);
    await settle();
    expect(gone.code).toBe(4002);
    expect(here.code).toBe(null);
    expect(here.got.length).toBeGreaterThan(before);
    expect((await (await p.fetch('https://presence/state')).json()).web).toEqual(['Here']);
  });

  it('get as long as a background tab needs, which pings once a minute', async () => {
    const p = stub('slow');
    const page = await watch(p, 'Slow');
    await age(p, 70_000);
    await report(p);
    await settle();
    expect(page.code).toBe(null);
  });
});
