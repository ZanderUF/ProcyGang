/**
 * Small deterministic pseudo-random number generator (mulberry32 with a
 * murmur-style seed scrambler). No Math.random, no Date: the same seed always
 * gives the same stream, in any JavaScript runtime.
 *
 * `fork(label)` derives an independent stream from the generator's ORIGINAL
 * seed and the label only. It does not depend on how many numbers have been
 * drawn, so streams stay stable when unrelated parts of a scenario change.
 */

export interface Rng {
  /** Uniform in [0, 1). */
  next(): number;
  /** Standard normal (mean 0, std dev 1). */
  normal(): number;
  /** Independent child stream, a pure function of this stream's seed and the label. */
  fork(label: string | number): Rng;
}

function mix32(input: number): number {
  let x = input | 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return x >>> 0;
}

/** FNV-1a over the UTF-16 code units. */
function hashString(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function seedKey(seed: number): number {
  if (!Number.isFinite(seed)) return mix32(0x9e3779b9);
  if (Number.isInteger(seed) && Math.abs(seed) <= Number.MAX_SAFE_INTEGER) {
    const a = Math.abs(seed);
    const lo = a % 4294967296;
    const hi = Math.floor(a / 4294967296);
    return mix32((lo ^ mix32(hi + 0x9e3779b9 + (seed < 0 ? 1 : 0))) + 0x7f4a7c15);
  }
  return mix32(hashString(String(seed)) + 0x7f4a7c15);
}

function fromKey(key: number): Rng {
  let state = key >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    normal(): number {
      // Box-Muller; 1 - u keeps the log argument in (0, 1].
      const u = 1 - next();
      const v = next();
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    },
    fork(label: string | number): Rng {
      const tag = typeof label === 'number' ? `#${label}` : `$${label}`;
      return fromKey(mix32(key ^ mix32(hashString(tag) + 0x9e3779b9)));
    },
  };
}

export function createRng(seed: number): Rng {
  return fromKey(seedKey(seed));
}
