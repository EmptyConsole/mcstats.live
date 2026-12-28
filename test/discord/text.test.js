// The Discord bot's days (src/discord/text.js): they start at midnight in the server's time zone, also when the clocks change.
import { expect, it } from 'vitest';
import { dayStart } from '../../src/discord/text.js';

const starts = (tz, iso) => new Date(dayStart(tz, Date.parse(iso) / 1000) * 1000).toISOString().slice(0, 16);

it('starts a day at its midnight, whatever the time', () => {
  expect(starts('UTC', '2026-05-05T09:30:00Z')).toBe('2026-05-05T00:00');
  expect(starts('Asia/Kolkata', '2026-05-05T03:30:00Z')).toBe('2026-05-04T18:30');
});
it('on the days the clocks change too', () => {
  expect(starts('America/New_York', '2026-03-08T16:00:00Z')).toBe('2026-03-08T05:00');
  expect(starts('America/New_York', '2026-11-01T16:00:00Z')).toBe('2026-11-01T04:00');
});
it('and where midnight is skipped or comes twice', () => {
  expect(starts('Africa/Cairo', '2026-04-24T12:00:00Z')).toBe('2026-04-23T22:00');
  expect(starts('America/Havana', '2026-11-01T18:00:00Z')).toBe('2026-11-01T04:00');
});
