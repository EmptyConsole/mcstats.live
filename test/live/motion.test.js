// How evenly players are drawn moving, live and in a rewind (public/js/dashboard/motion.js): someone running at a steady pace has to
// look like it, whatever the server's ticks and the network do to when and in what steps their places come.
import { describe, expect, it } from 'vitest';
import { evenTimes, Path, Stream, Track, wingAim, WINGS_FOLDED } from '../../public/js/dashboard/motion.js';

// the same "random" numbers each time
function dice(seed) { let a = seed; return () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; }; }
const SPEED = 5.6 / 1000; // blocks a millisecond: sprinting
const at = (x, more = {}) => ({ x, y: 64, z: 0, yaw: 0, head: 0, pitch: 0, ...more });
// the speeds drawn from one frame to the next, as shares of the real one
const paces = (xs, ms) => xs.slice(1).map((x, i) => (x - xs[i]) / ms / SPEED);

// Plays `seconds` of someone running, as a page would get them. every: ticks between samples; stamped: whether the mod says when
function run({ every, stamped, seconds = 12, net = 25, work = 30, stopAt = Infinity, seed = 7 }) {
  const roll = dice(seed), stream = new Stream(every * 50), track = new Track(stream), mail = [];
  let heard = 0;
  for (let n = 0; n * 50 < seconds * 1000; n++) {
    // the player's own game: usually once a tick, now and then not at all and then twice
    if (roll() > 0.12) heard = n;
    if (n % every) continue;
    const sent = n * 50 + roll() * work; // the tick ends once its work is done
    const came = sent + 40 + roll() * roll() * net * 2;
    mail.push({ sent: 5_000_000 + sent, came: Math.max(came, mail.at(-1)?.came ?? 0), x: Math.min(heard * 50, stopAt) * SPEED });
  }
  const drawn = [];
  let last = null;
  for (let now = 0; now < seconds * 1000; now += 1000 / 60) {
    while (mail.length && mail[0].came <= now) {
      const m = mail.shift();
      if (m.x === last) { stream.hear(stamped ? m.sent : null, m.came); continue; } // (someone else moved: the message came, without them)
      last = m.x;
      track.add(stream.hear(stamped ? m.sent : null, m.came), at(m.x));
    }
    const p = track.play(now);
    if (now > 4000) drawn.push({ now, x: p?.x ?? 0 });
  }
  return drawn;
}

describe('players watched live', () => {
  it('run at a steady pace when they do, close behind where they are', () => {
    const drawn = run({ every: 1, stamped: true });
    const speeds = paces(drawn.map((d) => d.x), 1000 / 60);
    expect(Math.min(...speeds)).toBeGreaterThan(0.35);
    expect(Math.max(...speeds)).toBeLessThan(1.75);
    const behind = drawn.map((d) => d.now - d.x / SPEED).reduce((a, b) => a + b) / drawn.length;
    expect(behind).toBeLessThan(230); // 40 of it is the network's
  });

  it('with a mod that doesn’t say when, too', () => {
    // (it was 0.42 before, and now and then they ran backwards)
    const speeds = paces(run({ every: 2, stamped: false }).map((d) => d.x), 1000 / 60);
    expect(Math.sqrt(speeds.reduce((n, v) => n + (v - 1) ** 2, 0) / speeds.length)).toBeLessThan(0.2);
  });

  it('stop where they stopped', () => {
    const drawn = run({ every: 1, stamped: true, stopAt: 6000 });
    expect(drawn.at(-1).x).toBeCloseTo(6000 * SPEED, 3);
    expect(Math.max(...drawn.map((d) => d.x))).toBeLessThan(6000 * SPEED + 0.35);
  });

  it('are put where they went, not slid there', () => {
    const stream = new Stream(50), track = new Track(stream);
    for (let n = 0; n < 40; n++) track.add(stream.hear(n * 50, n * 50 + 30), at(n < 20 ? 0 : 500));
    for (let now = 900; now < 1500; now += 16) expect([0, 500]).toContain(track.play(now).x);
  });
});

describe('a recording', () => {
  it('has its ticks evened out, and only those that ran late', () => {
    const roll = dice(3), late = Array.from({ length: 200 }, (_, i) => i * 50 + roll() * 40);
    const even = evenTimes(late), gaps = [...even].slice(1).map((t, i) => t - even[i]).slice(6, -6);
    expect(Math.max(...gaps)).toBeLessThan(62);
    expect(Math.min(...gaps)).toBeGreaterThan(38);
    const right = Array.from({ length: 50 }, (_, i) => i * 50);
    expect([...evenTimes(right)]).toEqual(right);
    // the server stood still for two seconds: that stays
    const stuck = evenTimes([0, 50, 100, 150, 2150, 2200, 2250, 2300]);
    expect(stuck[4] - stuck[3]).toBe(2000);
  });

  it('shows a tick their game wasn’t heard in as the running it was, and a turn as sharp as it was', () => {
    // two ticks' worth of running after a tick of nothing, and a snap of the head in the middle
    const path = [0, 1, 2, 3, 3, 5, 6, 7, 8].map((x, i) => ({ t: i * 50, x: x * 0.28, y: 0, z: 0, yaw: i < 6 ? 0 : 90, pitch: 0, head: 0, bits: 0, since: null, ...(i === 4 && { held: 1 }) }));
    const shown = new Path(path, (t) => t, 50);
    const xs = Array.from({ length: 25 }, (_, i) => shown.at(75 + i * 10).x);
    const speeds = xs.slice(1).map((x, i) => (x - xs[i]) / 10 / (0.28 / 50));
    expect(Math.min(...speeds)).toBeGreaterThan(0.6);
    expect(Math.max(...speeds)).toBeLessThan(1.4);
    expect(shown.at(250).yaw).toBe(0);
    expect(shown.at(300).yaw).toBe(90);
  });
});

describe('an elytra’s wings', () => {
  it('are folded on the ground, wide open when gliding level or up, and fold in the steeper the dive', () => {
    expect(wingAim(false, false, 1)).toEqual(WINGS_FOLDED);
    for (const down of [0, -0.8]) expect(wingAim(true, false, down).z).toBeCloseTo(-Math.PI / 2);
    const dives = [0.2, 0.5, 0.9].map((down) => wingAim(true, false, down).z);
    expect(dives[0]).toBeLessThan(dives[1]);
    expect(dives[1]).toBeLessThan(dives[2]);
    expect(wingAim(true, false, 1).z).toBeCloseTo(WINGS_FOLDED.z);
    expect(wingAim(false, true, 0).z).toBeCloseTo(-Math.PI / 4); // sneaking
  });
});
