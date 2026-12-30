// About how many different Minecraft players there are across every server, each counted once however many servers they
// play on, without a list of who plays where (the site analytics' "Different players"; src/site/census.js).
//
// Each server's own object (Tenant.census()) makes a sketch of its players: a HyperLogLog. A player's UUID becomes a keyed
// hash, the same on every server. Its first 12 bits pick one of 4,096 buckets, and the bucket keeps only the most zeros
// any hash in it had before its first one. The hashes themselves are never stored and never leave that object. Taking
// the bigger number of each bucket makes two servers' sketches into the sketch of both together, so someone on both adds
// nothing the second time, and how high the numbers are says how many players there are, give or take about 1.6%.
//
// A sketch names nobody, but with SESSION_SECRET it could be asked "might this player be here?", and a small server's
// would be a fair hint. So it's treated as private: it stays in server_census, and only the totals reach the page.
//
// As text: 's' and three characters for each bucket in use (two for which, one for its number), or 'd' and one for every
// bucket once that's shorter. So a small server's is a few characters and the largest is 4 KB.
import { keyed } from '../accounts/session.js';

const BITS = 12;
const BUCKETS = 1 << BITS;
const CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const enc = new TextEncoder();

// Makes sketches for one server, hashing each player only once however many sketches they're in:
// const sketch = sketcher(env); await sketch(uuids) -> text
export function sketcher(env) {
  const places = new Map(); // uuid -> [bucket, number]
  const placeOf = async (uuid) => {
    const id = String(uuid).toLowerCase().replaceAll('-', '');
    const h = new DataView(await keyed(env, 'census-player', enc.encode(id)));
    const a = h.getUint32(0), rest = (a << BITS) >>> 0;
    // (the zeros at the start of the 52 bits after the bucket's, and one more: 1 to 53)
    places.set(uuid, [a >>> (32 - BITS), (rest ? Math.clz32(rest) : 32 - BITS + Math.clz32(h.getUint32(4))) + 1]);
  };
  return async (uuids) => {
    const fresh = uuids.filter((u) => !places.has(u));
    for (let i = 0; i < fresh.length; i += 500) await Promise.all(fresh.slice(i, i + 500).map(placeOf));
    const buckets = new Uint8Array(BUCKETS);
    for (const u of uuids) {
      const [b, n] = places.get(u);
      if (n > buckets[b]) buckets[b] = n;
    }
    return write(buckets);
  };
}

function write(buckets) {
  let used = '';
  buckets.forEach((n, b) => { if (n) used += CHARS[b >> 6] + CHARS[b & 63] + CHARS[n]; });
  return used.length < BUCKETS ? `s${used}` : `d${Array.from(buckets, (n) => CHARS[n]).join('')}`;
}

// Puts servers' sketches together: add(text, n) for each, n being how many players that server counted, then about().
export function union() {
  const buckets = new Uint8Array(BUCKETS);
  const put = (b, n) => { if (n > buckets[b]) buckets[b] = n; };
  let sum = 0, most = 0;
  return {
    add(text, n) {
      sum += n;
      most = Math.max(most, n);
      const at = (i) => CHARS.indexOf(text[i]);
      if (text[0] === 'd') for (let b = 0; b < BUCKETS; b++) put(b, at(b + 1));
      else for (let i = 1; i + 2 < text.length; i += 3) put(at(i) * 64 + at(i + 1), at(i + 2));
    },
    // The estimate, to three figures. Never more than the servers' own counts added up, nor less than the biggest of
    // them, which are both certain.
    about() {
      const n = estimate(buckets);
      const step = 10 ** Math.max(0, Math.floor(Math.log10(n || 1)) - 2);
      return Math.max(most, Math.min(sum, Math.round(n / step) * step));
    },
  };
}

// How many players the buckets suggest: Otmar Ertl's estimator ("New cardinality estimation algorithms for HyperLogLog
// sketches", 2017), which is as good for a handful as for millions, where the original one needs corrections. (Its term
// for buckets that are full is left out: with 52 bits to count in, none ever is.)
function estimate(buckets) {
  let empty = 0, sum = 0;
  for (const n of buckets) {
    if (n) sum += 2 ** -n;
    else empty++;
  }
  if (empty === BUCKETS) return 0;
  let x = empty / BUCKETS, z = x, y = 1, was;
  do { x *= x; was = z; z += x * y; y *= 2; } while (z !== was);
  return BUCKETS ** 2 / (2 * Math.LN2 * (BUCKETS * z + sum));
}
