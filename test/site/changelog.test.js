// The changelog: that CHANGELOG.md's headings are kept as AGENTS.md says, and who may see /internals/changelog, which lists the commits.
import { beforeAll, describe, expect, it } from 'vitest';
import FULL from '../../CHANGELOG.md?raw';
import PAGE from '../../public/js/site/internal.js?raw';
import { reviewed, TAG_IDS } from '../../src/site/changelogtags.js';
import { accountCookie, call } from '../helpers.js';

let op;
beforeAll(async () => { op = await accountCookie('operator@example.org'); });

it('every day in CHANGELOG.md ends with a GitHub username, a person’s', () => {
  const days = [...FULL.matchAll(/^## (\d{4}-\d\d-\d\d.*)$/gm)].map((m) => m[1]);
  expect(days.length).toBeGreaterThan(0);
  for (const d of days) {
    const [, ...rest] = d.split(' · '), who = rest[0] === rest.at(-1) || /^\d+x commits$/.test(rest.at(-1)) ? rest[0] : rest.at(-1);
    expect(who, d).toMatch(/^[A-Za-z0-9-]+$/); // (not the names they commit as, which can have spaces)
    expect(['ShyGuy', 'Fang Hai Sen'], d).not.toContain(who);
    expect(who, d).not.toMatch(/claude|cursor|copilot|codex/i);
  }
});

it('a section says how many commits it has, when it’s more than one', () => {
  const kept = FULL.slice(FULL.search(/^## \d/m), FULL.search(/^# By day$/m));
  for (const s of kept.split(/^(?=## )/m)) {
    const [h] = s.split('\n'), n = (s.match(/^### /gm) || []).length;
    expect(n, h).toBeGreaterThan(0);
    expect(/ · (\d+)x commits$/.exec(h)?.[1], h).toBe(n > 1 ? String(n) : undefined);
  }
});

describe('the page', () => {
  it('is only for those given it', async () => {
    const helper = await accountCookie('reader@example.org');
    const see = async () => [(await call('/internals/changelog', { cookie: helper })).status, (await call('/js/site/internal.js', { cookie: helper })).status];
    const grant = (body) => call('/api/internal/roles', { method: 'POST', cookie: op, body: { email: 'reader@example.org', ...body } });
    expect(await see()).toEqual([403, 403]);
    await grant({ pages: ['github'] });
    expect(await see()).toEqual([403, 403]);
    expect((await grant({ pages: ['changelog'] })).status).toBe(200);
    expect(await see()).toEqual([200, 200]);
    expect((await call('/api/internal/servers', { cookie: helper })).status).toBe(403);
    await grant({ remove: true });
    expect(await see()).toEqual([403, 403]);
  });
});

describe('tags', () => {
  const sha = 'a'.repeat(40), other = 'b'.repeat(40);
  const read = async (cookie = op) => (await call('/api/internal/changelog', { cookie })).json();
  const tag = (body, cookie = op, headers) => call('/api/internal/changelog', { method: 'POST', cookie, body, headers });

  it('the page and the Worker have the same ones, each with a color of its own', () => {
    const rows = [...PAGE.slice(PAGE.indexOf('const TAGS = ['), PAGE.indexOf('const OTHER =')).matchAll(/^ {4}\['(\w+)', '[^']+', '(#[0-9a-f]{6})', /gm)];
    expect(rows.map((m) => m[1])).toEqual(TAG_IDS);
    expect(new Set(rows.map((m) => m[2])).size).toBe(TAG_IDS.length);
  });

  it('the ones given by hand are all real, and many commits have several', () => {
    const all = Object.entries(reviewed());
    expect(all.length).toBe(689);
    for (const [commit, tags] of all) {
      expect(commit).toMatch(/^[0-9a-f]{7}$/);
      expect(tags.length, commit).toBeGreaterThan(0); // (nothing is left in Everything else)
      for (const t of tags) expect(TAG_IDS, commit).toContain(t);
    }
    expect(reviewed().f2e84f1).toEqual(['combat', 'networks']);
    expect(reviewed()['500b375']).toEqual(['merge']);
    expect(reviewed().db90237).toEqual(['accounts', 'seo', 'fixes']);
    expect(all.filter(([, t]) => t.length > 1).length).toBeGreaterThan(300);
  });

  it('can be changed, emptied and put back', async () => {
    expect(await read()).toMatchObject({ edit: true, picked: {} });
    expect(await (await tag({ sha, tags: ['networks', 'combat', 'networks'] })).json()).toEqual({ ok: true, sha, tags: ['networks', 'combat'] });
    await tag({ sha: other, tags: [] });
    expect((await read()).picked).toEqual({ [sha]: ['networks', 'combat'], [other]: [] });
    await tag({ sha, tags: ['chat'] });
    expect(await (await tag({ sha: other, tags: null })).json()).toEqual({ ok: true, sha: other, tags: null });
    expect((await read()).picked).toEqual({ [sha]: ['chat'] });
    for (const bad of [{ sha: 'abc', tags: [] }, { tags: [] }, { sha, tags: ['nope'] }, { sha, tags: 'chat' }, { sha }]) expect((await tag(bad)).status).toBe(400);
    expect((await read()).picked).toEqual({ [sha]: ['chat'] });
  });

  it('only by whoever was given the page, and never by a temporary link', async () => {
    const email = 'tagger@example.org', helper = await accountCookie(email);
    const grant = (body) => call('/api/internal/roles', { method: 'POST', cookie: op, body: { email, ...body } });
    for (const cookie of ['', helper]) expect([(await call('/api/internal/changelog', { cookie })).status, (await tag({ sha, tags: [] }, cookie)).status]).toEqual([403, 403]);
    await grant({ pages: ['github'] });
    expect((await tag({ sha, tags: [] }, helper)).status).toBe(403);
    expect((await tag({ sha, tags: [] }, op, { Origin: 'https://evil.example' })).status).toBe(403);
    const made = await (await call('/api/internal/links', { method: 'POST', cookie: op, body: { minutes: 60 } })).json();
    const link = (await call(new URL(made.url).pathname)).headers.get('Set-Cookie').split(';')[0];
    for (const cookie of [link, `${helper}; ${link}`]) {
      expect((await read(cookie)).edit).toBe(false);
      expect((await tag({ sha, tags: [] }, cookie)).status).toBe(403);
    }
    await grant({ pages: ['changelog'] });
    for (const cookie of [helper, `${helper}; ${link}`]) expect((await read(cookie)).edit).toBe(true);
    expect((await tag({ sha, tags: ['mod'] }, helper)).status).toBe(200);
    await grant({ remove: true });
  });
});
