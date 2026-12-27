// The changelogs on /internal/changelog (src/site/changelog.js): that the real files are read whole, and who may read them.
import { beforeAll, describe, expect, it } from 'vitest';
import FULL from '../../CHANGELOG.md?raw';
import MOD from '../../mod/CHANGELOG.md?raw';
import { areaOf, parseFull, parseMod } from '../../src/site/changelog.js';
import { accountCookie, call } from '../helpers.js';

const get = (cookie) => call('/api/internal/changelog', { cookie });
let op;
beforeAll(async () => { op = await accountCookie('operator@example.org'); });

describe('the page’s data', () => {
  it('has every day, release and bullet of the real files', async () => {
    const d = await (await get(op)).json();
    const days = [...FULL.matchAll(/^## (\d{4}-\d\d-\d\d)/gm)].map((m) => m[1]);
    expect(d.full.filter((e) => e.date).map((e) => e.date)).toEqual(days);
    expect(d.mod.map((e) => e.version)).toEqual([...MOD.matchAll(/^## (\d+\.\d+\.\d+)/gm)].map((m) => m[1]));
    const bullets = (md, from) => md.slice(md.search(from)).split('\n').filter((l) => /^\s*- /.test(l)).length;
    const got = (log) => log.flatMap((e) => e.sections.flatMap((s) => s.items)).filter((i) => i.text).reduce((n, i) => n + 1 + i.more.length, 0);
    expect(got(d.full)).toBeGreaterThanOrEqual(bullets(FULL, /^## Unreleased/m)); // (the words under a mod release count too)
    expect(got(d.mod)).toBeGreaterThanOrEqual(bullets(MOD, /^## \d/m));
    for (const e of d.full.filter((x) => x.date)) expect(e.who, `${e.id}: a heading ends with a name (AGENTS.md)`).toBeTruthy();
    for (const e of d.full) expect(e.who || '').not.toMatch(/claude|cursor|copilot|codex/i);
    const ids = new Set(d.areas.map((a) => a.id));
    for (const e of [...d.full, ...d.mod]) for (const s of e.sections) for (const i of s.items) expect(ids.has(i.area), i.text).toBe(true);
    // a release's "Details" link lands on it
    const releases = new Set(d.mod.map((e) => e.id));
    for (const [, id] of FULL.matchAll(/\(mod\/CHANGELOG\.md#([^)]+)\)/g)) expect(releases.has(id), id).toBe(true);
  });

  it('is for everyone who may see any internal page, nobody else, and only to read', async () => {
    const helper = await accountCookie('reader@example.org');
    expect((await get('')).status).toBe(403);
    expect((await get(helper)).status).toBe(403);
    const grant = (pages) => call('/api/internal/roles', { method: 'POST', cookie: op, body: { email: 'reader@example.org', pages } });
    expect((await grant(['github'])).status).toBe(200);
    expect((await get(helper)).status).toBe(200);
    expect((await call('/internal/changelog', { cookie: helper })).status).toBe(200);
    expect((await call('/api/internal/servers', { cookie: helper })).status).toBe(403);
    await call('/api/internal/roles', { method: 'POST', cookie: op, body: { email: 'reader@example.org', remove: true } });
    expect((await get(helper)).status).toBe(403);
    expect((await call('/api/internal/changelog', { method: 'POST', cookie: op, body: {} })).status).toBe(405);
  });
});

describe('reading the files', () => {
  const full = parseFull(`# Changelog

## How it's kept

- Not a change.

## Unreleased

Nothing yet.

## 2026-12-28 · mod 3.0.0, 3.0.1 · Ann Lee

**Breaking:** make a new key,
or it stops.

### Website

- **Chat log: one** thing
  over two lines.
  - And a part of it.
- Fixed: the Combat page.

### Mod 3.0.0

New keys. [Details](mod/CHANGELOG.md#300-2026-12-28)

## 2026-12-28 · Bob

### Discord bot

- Posts faster.

## 2026-11-28 · Paper plugin · Bob

### Website

- Older.

## 2026-11-27 · mod 2.0.0

### Website

- Old.
`);
  it('takes the versions, a note and the name from a heading', () => {
    expect(full.map((e) => [e.id, e.who, e.versions, e.note])).toEqual([
      ['2026-12-28-ann-lee', 'Ann Lee', ['3.0.0', '3.0.1'], null], ['2026-12-28-bob', 'Bob', [], null], ['2026-11-28-bob', 'Bob', [], 'Paper plugin'], ['2026-11-27', null, ['2.0.0'], null],
    ]);
  });
  it('joins lines, keeps bullets under a bullet, and marks what’s breaking', () => {
    const [breaking, web, mod] = full[0].sections;
    expect(breaking).toMatchObject({ part: null, items: [{ text: '**Breaking:** make a new key, or it stops.', breaking: true }] });
    expect(web).toMatchObject({ part: 'website', items: [{ text: '**Chat log: one** thing over two lines.', more: ['And a part of it.'], area: 'chat' }, { area: 'combat' }] });
    expect(mod).toMatchObject({ title: 'Mod 3.0.0', part: 'mod' });
    expect(full[1].sections[0]).toMatchObject({ part: 'discord', items: [{ area: 'discord' }] });
  });
  it('says a mod release is by whoever’s day has it', () => {
    const mod = parseMod('# Mod\n\n## 3.0.0 (2026-12-28)\n\n**Urgent:** update now.\n\nNew keys.\n\n### Liveview\n\n- Smoother.\n\n## 2.0.0 (2026-11-01)\n\nOnly words.\n', full);
    expect(mod).toMatchObject([
      { id: '300-2026-12-28', version: '3.0.0', who: 'Ann Lee', urgent: 'update now.', summary: 'New keys.', sections: [{ title: 'Liveview', part: 'mod', items: [{ area: 'liveview' }] }] },
      { version: '2.0.0', who: null, summary: null, sections: [{ items: [{ text: 'Only words.' }] }] },
    ]);
  });
  it('files a change under the first part of the site it mentions', () => {
    expect(areaOf('**Admin → Liveview**: a chat')).toBe('liveview');
    expect(areaOf('The home page’s Liveview')).toBe('home');
    expect(areaOf('Dropdown arrows line up (needs mod 2.0.0).')).toBe('other');
  });
});
