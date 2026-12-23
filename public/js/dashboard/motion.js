// How players and mobs move smoothly in Liveview, live and in rewinds. No drawing in here, only numbers, so that it can be
// tested on its own (test/live/motion.test.js). liveview.js plays what comes in live (Stream, Track); rewind.js evens out what
// was recorded (evenTimes, Path).
//
// Two things make movement stutter, and neither is anyone moving unevenly:
//   when     A tick's work takes 5 ms one time and 30 the next, and the network adds its own. Taken as they are, those times make
//            someone running at a steady pace speed up and slow down twenty times a second. The game's ticks are evenly spaced
//            underneath, so the times are evened out before anything is drawn from them.
//   where    A player's own game sends where they are twenty times a second too, but not in step with the server: some ticks
//            hear nothing from them and the next hears twice. A tick of nothing in the middle of a run is skipped over, and
//            what's left is averaged with its neighbour, which is where the two-at-once cancels out.

export const TELEPORT = 8; // blocks from one sample to the next that nobody moves: they were put there
const FIELDS = ['x', 'y', 'z', 'yaw', 'head', 'pitch'];

export function unwrapAngle(prev, next) {
  if (!Number.isFinite(prev)) return next;
  return prev + (((next - prev) % 360 + 540) % 360 - 180);
}

// Cubic Hermite through p1 (at t1) and p2 (at t2), with tangents from the neighbours (Catmull-Rom on uneven times).
export function hermite(p0, p1, p2, p3, t0, t1, t2, t3, t) {
  const h = t2 - t1 || 1;
  const u = Math.max(0, Math.min(1, (t - t1) / h));
  const m1 = (p2 - p0) / ((t2 - t0) || 1) * h;
  const m2 = (p3 - p1) / ((t3 - t1) || 1) * h;
  const u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * p1 + (u3 - 2 * u2 + u) * m1 + (-2 * u3 + 3 * u2) * p2 + (u3 - u2) * m2;
}

/* ---------------- live ---------------- */

const GAPS = 48;
const HEARD = 120; // messages the network's delay is judged from: six seconds of players, twelve of mobs

// One kind of message (players' movement, or mobs'), as it keeps coming in: when each was really from, how far apart they are, and
// how late the network brings them. Times are the server's own when the mod says them (2.27.0), else those they came at.
export class Stream {
  // usual: ms between messages until it's known better; least, most: what that can be
  constructor(usual, least = 45, most = 260) {
    Object.assign(this, { usual, least, most });
    this.reset();
  }

  reset() {
    this.time = NaN; // the last message's, evened out
    this.period = this.usual;
    this.gaps = []; // between the last of them, as they were said to be
    this.gapAt = 0;
    this.raw = NaN;
    this.late = []; // how long after its time each came, on this page's clock
    this.at = 0;
    this.base = 0; // the least of those: the network at its quickest
    this.spread = 20; // and how much later than that nearly all are here
    this.again = (this.again || 0) + 1; // the tracks see by this that times have begun anew
  }

  // A new connection: it may be to another mod, or the server may have started again.
  begin() {
    this.reset();
    this.stamped = undefined;
  }

  // A message has come. sent: its time as the server wrote it, or null; now: this page's clock. Returns its evened time.
  hear(sent, now) {
    const raw = Number.isFinite(sent) ? sent : now;
    if (Number.isFinite(sent) !== this.stamped) { this.reset(); this.stamped = Number.isFinite(sent); }
    this.pace(raw - this.raw);
    this.raw = raw;
    const off = raw - this.time;
    if (!Number.isFinite(this.time) || off < -1000) { if (off < -1000) this.reset(); this.time = raw; }
    else {
      // (nothing is sent while nobody moves, so it may be some ticks on)
      const steps = Math.max(1, Math.round(off / this.period)), miss = off - steps * this.period;
      if (steps > 12 || Math.abs(miss) > 200) this.time = Math.max(this.time + 1, raw);
      else this.time += Math.max(1, steps * this.period + miss * 0.15);
    }
    const late = now - this.time;
    if (this.late.length < HEARD) this.late.push(late); else this.late[this.at++ % HEARD] = late;
    if (this.late.length < 12 || this.at % 4 === 0) {
      const sorted = Float64Array.from(this.late).sort();
      this.base = sorted[0];
      this.spread = Math.min(400, sorted[Math.floor((sorted.length - 1) * 0.95)] - sorted[0]);
    }
    return this.time;
  }

  // How far apart they are: the average of the usual gaps, leaving out where nobody moved and where two came at once.
  pace(gap) {
    if (!(gap >= 0 && gap < 1000)) return;
    if (this.gaps.length < GAPS) this.gaps.push(gap); else this.gaps[this.gapAt % GAPS] = gap;
    if (++this.gapAt < 6 || this.gapAt % 4) return;
    const middle = Float64Array.from(this.gaps).sort()[this.gaps.length >> 1];
    let sum = 0, n = 0;
    for (const g of this.gaps) if (g > middle * 0.4 && g < middle * 1.6) { sum += g; n++; }
    if (n) this.period = Math.max(this.least, Math.min(this.most, sum / n));
  }
}

const KEEP = 16;
const MISSING = 6000; // ms after a tick that wasn't heard in, until they're drawn as close behind as someone with none

// Someone's last second of places, played back just far enough behind that the next one is nearly always here.
export class Track {
  // skips: how many of its stream's messages it may be missing from without having stood still (1 for players: a tick their
  // game wasn't heard in; mobs further off are only in every other one)
  constructor(stream, skips = 1) {
    Object.assign(this, { stream, skips, list: [], clock: NaN, clockAt: 0, snap: true, off: null, coasting: false, with: null, missed: -Infinity, again: stream.again });
  }

  // s: { x, y, z, yaw, head, pitch }, angles as they come (any turn of 360)
  add(t, s, elsewhere = false) {
    const { list, stream } = this;
    if (this.again !== stream.again) { this.again = stream.again; this.clear(); }
    let last = list.at(-1);
    if (last && t <= last.t) { if (t < last.t - 1000) this.clear(); else t = last.t + 1; last = list.at(-1); }
    const next = { t, x: s.x, y: s.y, z: s.z, yaw: unwrapAngle(last?.yaw, s.yaw), head: unwrapAngle(last?.head, s.head), pitch: s.pitch };
    if (last && (elsewhere || Math.hypot(next.x - last.x, next.y - last.y, next.z - last.z) > TELEPORT)) this.clear();
    else if (last && t - last.t > (this.skips + 2.5) * stream.period) list.push({ ...last, t: t - stream.period }); // stood still until just before
    else if (last && t - last.t > (this.skips + 0.5) * stream.period) this.missed = t;
    list.push(next);
    if (list.length > KEEP) list.splice(0, list.length - KEEP);
  }

  clear() {
    this.list.length = 0;
    this.clock = NaN;
    this.snap = true;
    this.off = null;
    this.coasting = false;
  }

  // How far behind the network at its quickest this is played: the time to the next sample, half of one more for the averaging, and
  // whatever the network needs. One more for someone whose game now and then isn't heard in a tick: they'd run out of places each time.
  lag() {
    const { period, spread, time } = this.stream;
    return period * (this.skips + (time - this.missed < MISSING ? 1.5 : 0.5)) + spread + 4;
  }

  // The time that's played at `now`. with: another track to keep to, a rider's with what they ride, or they'd run ahead of it.
  target(now) {
    const t = this.with ?? this;
    return now - t.stream.base - t.lag();
  }

  // The nth point the curve goes through: halfway between two samples, in place and in time. The last stands for itself.
  point(i) {
    const { list } = this, b = list[Math.max(0, Math.min(list.length - 1, i))], a = list[Math.max(0, Math.min(list.length - 1, i - 1))];
    if (a === b) return b;
    const out = { t: (a.t + b.t) / 2 };
    for (const f of FIELDS) out[f] = (a[f] + b[f]) / 2;
    return out;
  }

  // Where they are now, or null. The clock runs steadily and only goes up to a tenth faster or slower to stay where it should be,
  // so it never jumps or runs backwards.
  play(now) {
    const { list } = this;
    if (!list.length) return null;
    const target = this.target(now);
    if (!(Math.abs(target - this.clock) < 1000)) this.clock = target;
    else this.clock += Math.max(0, now - this.clockAt) * (1 + Math.max(-0.1, Math.min(0.1, (target - this.clock) / 300)));
    const dt = Math.max(0, now - this.clockAt);
    this.clockAt = now;
    const out = this.where(this.clock);
    // where it was guessed they'd be isn't quite where they were: the difference is let go of over a moment instead of at once
    if (this.last && this.coasting !== this.coasted && !this.snapped) {
      this.off = {};
      for (const f of ['x', 'y', 'z']) this.off[f] = this.last[f] - out[f];
      if (Math.hypot(this.off.x, this.off.y, this.off.z) > 2) this.off = null;
    }
    this.coasted = this.coasting;
    this.snapped = this.snap;
    if (this.off) {
      const keep = Math.exp(-dt / 80);
      for (const f of ['x', 'y', 'z']) { this.off[f] *= keep; out[f] += this.off[f]; }
      if (Math.hypot(this.off.x, this.off.y, this.off.z) < 0.001) this.off = null;
    }
    this.last = out;
    return out;
  }

  where(t) {
    const { list, stream } = this, n = list.length, out = {};
    this.coasting = false;
    const end = list[n - 1];
    if (n === 1 || t <= list[0].t) { for (const f of FIELDS) out[f] = list[0][f]; return out; }
    const half = this.point(n - 1); // the last there's a curve to
    if (t >= half.t) {
      const before = list[n - 2], span = Math.max(1, end.t - before.t);
      if (t <= end.t) { // straight on to the last sample
        const u = (t - half.t) / Math.max(1, end.t - half.t);
        for (const f of FIELDS) out[f] = half[f] + (end[f] - half[f]) * u;
        return out;
      }
      for (const f of FIELDS) out[f] = end[f];
      // Messages have come since and they weren't in them: they've stopped. Otherwise the next is late, and they go on as they were.
      if (stream.time > end.t + (this.skips + 1.5) * stream.period) return out;
      this.coasting = true;
      const ahead = 60 * (1 - Math.exp(-(t - end.t) / 60)); // easing out, so that it never runs away
      for (const f of ['x', 'y', 'z']) out[f] += ((end[f] - before[f]) / span) * ahead;
      return out;
    }
    let i = 1;
    while (i < n - 2 && this.point(i + 1).t <= t) i++;
    if (t < this.point(1).t) { // from the first sample to the first point
      const a = list[0], b = this.point(1), u = (t - a.t) / Math.max(1, b.t - a.t);
      for (const f of FIELDS) out[f] = a[f] + (b[f] - a[f]) * u;
      return out;
    }
    const a = i > 1 ? this.point(i - 1) : list[0], b = this.point(i), c = this.point(i + 1), d = i + 2 < n ? this.point(i + 2) : end;
    for (const f of FIELDS) out[f] = hermite(a[f], b[f], c[f], d[f], a.t, b.t, c.t, d.t, t);
    // never below both ends of a piece: a curve overshooting into the ground on a landing
    out.y = Math.max(out.y, Math.min(b.y, c.y) - 0.05);
    return out;
  }
}

/* ---------------- recorded ---------------- */

const AROUND = 5; // ticks each way a tick's time is averaged over

// The times of a recording's ticks, evened out. Each is the average of those around it, as many before as after, which leaves an even
// row of them exactly as it was. Never across a gap: the server stood still there, and nothing was sent while nobody moved.
export function evenTimes(times) {
  const n = times.length;
  if (n < 3) return Float64Array.from(times);
  const gaps = Float64Array.from({ length: n - 1 }, (_, i) => times[i + 1] - times[i]).sort();
  const usual = gaps[gaps.length >> 1], gap = Math.max(180, usual * 3);
  const sums = new Float64Array(n + 1), from = new Int32Array(n), to = new Int32Array(n), out = new Float64Array(n);
  for (let i = 0; i < n; i++) { sums[i + 1] = sums[i] + times[i]; from[i] = i && times[i] - times[i - 1] <= gap ? from[i - 1] : i; }
  for (let i = n - 1; i >= 0; i--) to[i] = i < n - 1 && times[i + 1] - times[i] <= gap ? to[i + 1] : i;
  for (let i = 0; i < n; i++) {
    const r = Math.min(AROUND, i - from[i], to[i] - i);
    out[i] = (sums[i + r + 1] - sums[i - r]) / (2 * r + 1);
    if (i && out[i] <= out[i - 1]) out[i] = out[i - 1] + 1;
  }
  return out;
}

// The last of a sorted list whose time is at or before t, or -1. from: where it was last time, which is nearly always it.
export function lastAt(list, t, from = 0, time = (x) => x.t) {
  let i = Math.min(from, list.length - 1);
  if (i >= 0 && time(list[i]) <= t) {
    while (i + 1 < list.length && time(list[i + 1]) <= t) { if (++i - from > 8) break; }
    if (i + 1 >= list.length || time(list[i + 1]) > t) return i;
  }
  let lo = 0, hi = list.length - 1, best = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (time(list[mid]) <= t) { best = mid; lo = mid + 1; } else hi = mid - 1; }
  return best;
}

// Where someone in a recording is drawn, from { t, x, y, z, yaw, pitch, head, bits, since, held }, held being how many ticks
// they stood still for before the next. Which way they look is as it was recorded, straight from one tick to the next: a sudden
// turn is what a rewind is watched for. Only where they are is smoothed, by a few hundredths of a block.
export class Path {
  // even: a sample's time, evened out; width: ms each way that a place is averaged over
  constructor(list, even, width) {
    this.width = width;
    this.looks = list.map((s) => ({ ...s, t: even(s.t) }));
    // one tick of nothing in the middle of moving wasn't a stop: their game just wasn't heard from in it
    this.places = this.looks.filter((s, i, all) => !(s.held === 1 && i > 1 && i + 1 < all.length && moved(all[i - 2], s) && moved(s, all[i + 1])));
    this.lookAt = this.placeAt = 0;
  }

  place(t) {
    const list = this.places, i = this.placeAt = Math.max(0, lastAt(list, t, this.placeAt)), a = list[i], b = list[i + 1];
    if (!b || t <= a.t || b.t - a.t > 1000 || far(a, b) > TELEPORT) return a;
    const u = (t - a.t) / (b.t - a.t);
    return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, z: a.z + (b.z - a.z) * u };
  }

  at(t) {
    if (!this.looks.length) return null;
    const i = this.lookAt = Math.max(0, lastAt(this.looks, t, this.lookAt)), a = this.looks[i], b = this.looks[i + 1];
    const u = !b || t <= a.t || b.t - a.t > 1000 || far(a, b) > TELEPORT ? 0 : (t - a.t) / (b.t - a.t);
    const turn = (k) => (u ? a[k] + (((b[k] - a[k]) % 360 + 540) % 360 - 180) * u : a[k]);
    const before = this.place(t - this.width), after = this.place(t + this.width), here = this.place(t);
    const near = far(before, here) < TELEPORT / 2 && far(here, after) < TELEPORT / 2;
    const mix = (k) => (near ? (before[k] + here[k] * 2 + after[k]) / 4 : here[k]);
    return { x: mix('x'), y: mix('y'), z: mix('z'), yaw: turn('yaw'), pitch: u ? a.pitch + (b.pitch - a.pitch) * u : a.pitch, head: turn('head'), bits: a.bits, since: a.since };
  }
}
const far = (a, b) => Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
const moved = (a, b) => far(a, b) > 0.001;

// ---------- an elytra's wings ----------
// Where the game holds the left wing, in radians (ElytraAnimationState, 26.2 client jar, javap); the right one mirrors it. down: how
// steeply someone flying is falling, 1 is straight down. Wide open when level or climbing, and folding in as they dive.
export const WINGS_FOLDED = { x: Math.PI / 12, y: 0, z: -Math.PI / 12 };
export function wingAim(flying, crouching, down) {
  if (!flying) return crouching ? { x: Math.PI * 2 / 9, y: Math.PI / 36, z: -Math.PI / 4 } : WINGS_FOLDED;
  const open = down > 0 ? 1 - Math.min(1, down) ** 1.5 : 1;
  return { x: Math.PI / 12 + open * (Math.PI / 9 - Math.PI / 12), y: 0, z: -Math.PI / 12 - open * (Math.PI / 2 - Math.PI / 12) };
}
