// The estimate of different players across servers (src/site/playersketch.js): how close it is at every size, that
// someone on several servers counts once, and that a sketch says nothing without the site's key.
import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { overDays, sketcher, union } from '../../src/site/playersketch.js';

const uuids = (from, n) => Array.from({ length: n }, (_, i) => `00000000-0000-4000-8000-${String(from + i).padStart(12, '0')}`);
const about = async (...servers) => {
  const u = union();
  for (const s of servers) u.add(await sketcher(env)(s), s.length);
  return u.about();
};

describe('about how many different players', () => {
  it('nobody, one and a few are exact', async () => {
    expect(await about([])).toBe(0);
    expect(await about(uuids(0, 1), uuids(0, 1), uuids(0, 1))).toBe(1);
    expect(await about(uuids(0, 20), uuids(10, 20))).toBe(30);
  });

  it('counts someone on two servers once, within a few percent at every size', async () => {
    // half of each server is on the other: n and a half different, which adding up would make 2n
    for (const n of [300, 1500, 6000, 12000]) {
      const got = await about(uuids(0, n), uuids(n / 2, n));
      expect(Math.abs(got / (n * 1.5) - 1), `${n}: ${got}`).toBeLessThan(0.05); // (three times the usual error)
    }
  });

  it('is never more than the servers added up, nor less than the biggest', async () => {
    const same = uuids(0, 5000);
    expect(await about(same, same)).toBeGreaterThanOrEqual(5000);
    expect(await about(uuids(0, 5000))).toBe(5000);
  });

  it('says how many there had been by each day, ending at the total', async () => {
    const days = (list) => list.flatMap(([day, ids]) => ids.map((u) => [u, day]));
    const byDay = (list) => sketcher(env).byDay(days(list));
    const a = await byDay([['2026-12-01', uuids(0, 20)], ['2026-12-03', uuids(20, 5)]]);
    const b = await byDay([['2026-12-02', uuids(10, 20)], ['2026-12-03', uuids(100, 1)]]);
    expect(a.map(([day, n]) => [day, n])).toEqual([['2026-12-01', 20], ['2026-12-03', 5]]);
    // the ten on both count on the day the first server saw them; the five new to one had been on the other
    expect(overDays([a, b])).toEqual([['2026-12-01', 20], ['2026-12-02', 30], ['2026-12-03', 31]]);
    expect(overDays([])).toEqual([]);
    // thousands, over many days: never falls, and ends where the whole sketches do
    const many = (from) => Array.from({ length: 30 }, (_, i) => [`2026-11-${String(i + 1).padStart(2, '0')}`, uuids(from + i * 100, 100)]);
    const got = overDays([await byDay(many(0)), await byDay(many(1500))]);
    expect(got).toHaveLength(30);
    got.forEach(([, n], i) => expect(n).toBeGreaterThanOrEqual(got[i - 1]?.[1] ?? 0));
    expect(got.at(-1)[1]).toBe(await about(uuids(0, 3000), uuids(1500, 3000)));
  });

  it('a sketch is the same however a UUID is written, is another with another key, and stays small', async () => {
    const id = 'ABCDEF00-0000-4000-8000-0000000000B1';
    const one = await sketcher(env)([id]);
    expect(one).toHaveLength(4);
    expect(await sketcher(env)([id.toLowerCase().replaceAll('-', '')])).toBe(one);
    expect(await sketcher({ SESSION_SECRET: 'x'.repeat(40) })([id])).not.toBe(one);
    expect(await sketcher(env)(uuids(0, 12000))).toHaveLength(4097);
  });
});
