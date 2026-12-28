// The numbers behind the Discord bot's posts (src/discord/data.js), from a server whose answers are made up here.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { daySummary, lastHours } from '../../src/discord/data.js';

const H = 3600;
const at = (iso) => Date.parse(iso) / 1000;

// A server whose hours each peaked at the number `peaks` gives for their start; it answers for the hours asked for only.
function server(tz, peaks) {
  const hours = Object.entries(peaks).map(([iso, n]) => [at(iso), 60, 60, n * 60, n, 0, n]);
  return {
    tz, season: 1, hasMod: false, config: { share: {} },
    async view(path) {
      const q = new URL(path, 'https://x').searchParams;
      if (path.startsWith('/api/leaderboard')) return { players: [{ name: 'Steve', secs: H, first_seen: 0 }] };
      return { rows: hours.filter(([ts]) => ts >= Number(q.get('from')) && ts <= Number(q.get('to'))) };
    },
  };
}

describe('the daily summary', () => {
  it('has each hour of the day in its chart, from midnight to midnight', async () => {
    const d = await daySummary(server('UTC', { '2026-05-03T23:00:00Z': 9, '2026-05-04T00:00:00Z': 3, '2026-05-04T23:00:00Z': 5, '2026-05-05T00:00:00Z': 8 }), at('2026-05-05T09:00:00Z'));
    expect(d.values).toHaveLength(24);
    expect(d.values[0]).toBe(3);
    expect(d.values[23]).toBe(5);
    expect(d.peak).toBe(5);
  });
  it('and in a time zone half an hour off, the hour its midnight is in', async () => {
    // midnight in India is 18:30 UTC
    const d = await daySummary(server('Asia/Kolkata', { '2026-05-03T18:00:00Z': 4, '2026-05-04T17:00:00Z': 2 }), at('2026-05-05T03:30:00Z'));
    expect(d.values).toHaveLength(24);
    expect(d.values[0]).toBe(4);
    expect(d.values[23]).toBe(2);
  });
});

describe('the last 24 hours', () => {
  afterEach(() => vi.useRealTimers());
  it('charts them all, and counts the peak from midnight only', async () => {
    vi.useFakeTimers({ now: new Date('2026-05-05T09:30:00Z'), toFake: ['Date'] });
    const d = await lastHours(server('UTC', { '2026-05-04T20:00:00Z': 12, '2026-05-05T00:00:00Z': 4, '2026-05-05T08:00:00Z': 3 }));
    expect(d.values).toHaveLength(24);
    expect(Math.max(...d.values)).toBe(12);
    expect(d.peak).toBe(4);
  });
});
