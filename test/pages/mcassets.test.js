// Game textures out of Mojang's jar (src/pages/mcassets.js): however many are asked for at once, its table of contents is loaded once.
// (Each request loading its own is what ran the Worker out of memory.) Mojang's side is a tiny jar made here.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFromJar } from '../../src/pages/mcassets.js';

const enc = new TextEncoder();
const num = (n, size) => Array.from({ length: size }, (_, i) => (n >>> (8 * i)) & 255);
// A zip of stored (uncompressed) files, with only the fields the reader looks at filled in.
function jar(files) {
  const body = [], dir = [];
  for (const [name, text] of Object.entries(files)) {
    const n = [...enc.encode(name)], data = [...enc.encode(text)], at = body.length;
    body.push(...num(0x04034b50, 4), ...Array(22).fill(0), ...num(n.length, 2), 0, 0, ...n, ...data);
    dir.push(...num(0x02014b50, 4), ...Array(6).fill(0), 0, 0, ...Array(8).fill(0), ...num(data.length, 4), ...num(data.length, 4), ...num(n.length, 2), ...Array(12).fill(0), ...num(at, 4), ...n);
  }
  return new Uint8Array([...body, ...dir, ...num(0x06054b50, 4), ...Array(8).fill(0), ...num(dir.length, 4), ...num(body.length, 4), 0, 0]);
}

describe('many textures at once, in an isolate that has none of it yet', () => {
  afterEach(() => vi.unstubAllGlobals());
  const files = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`assets/minecraft/textures/block/b${i}.png`, `picture ${i}`]));
  const mojang = (version, broken = () => false) => {
    const bytes = jar(files), seen = { manifest: 0, tail: 0 };
    vi.stubGlobal('fetch', async (to, init) => {
      await new Promise((r) => { setTimeout(r, 15); });
      const url = String(to), range = /bytes=(\d*)-(\d+)/.exec(init?.headers?.Range || '');
      if (url.includes('version_manifest')) { seen.manifest++; if (broken()) throw new Error('Mojang is away'); return Response.json({ versions: [{ id: version, url: 'https://mojang.test/meta' }] }); }
      if (url === 'https://mojang.test/meta') return Response.json({ downloads: { client: { url: 'https://mojang.test/client.jar' } } });
      if (!range[1]) { seen.tail++; return new Response(bytes.slice(-Number(range[2])), { status: 206 }); }
      return new Response(bytes.slice(Number(range[1]), Number(range[2]) + 1), { status: 206 });
    });
    return seen;
  };
  const all = (version) => Promise.allSettled(Object.keys(files).map(async (f) => new TextDecoder().decode(await readFromJar(version, f))));

  it('loads the table of contents once, and everyone gets their own file', async () => {
    const seen = mojang('test-1');
    expect((await all('test-1')).map((r) => r.value)).toEqual(Object.values(files));
    expect(seen).toEqual({ manifest: 1, tail: 1 });
    expect(await readFromJar('test-1', 'assets/minecraft/textures/block/none.png')).toBeNull();
  });

  it('doesn’t keep a failure: those waiting are told, and the next one tries again', async () => {
    let away = true;
    const seen = mojang('test-2', () => away);
    const out = await all('test-2');
    expect(out.every((r) => r.status === 'rejected' && r.reason.message === 'Mojang is away')).toBe(true);
    expect(seen.manifest).toBeLessThan(5);
    away = false;
    expect((await all('test-2')).map((r) => r.value)).toEqual(Object.values(files));
  });
});
