import { describe, expect, it } from 'vitest';
import { distributionMean, sample } from './distributions';
import { createRng } from './rng';
import type { Distribution } from './types';

describe('rng', () => {
  it('gives the same stream for the same seed and a different one for another seed', () => {
    const a = createRng(42);
    const b = createRng(42);
    const c = createRng(43);
    const xs = Array.from({ length: 20 }, () => a.next());
    expect(Array.from({ length: 20 }, () => b.next())).toEqual(xs);
    expect(Array.from({ length: 20 }, () => c.next())).not.toEqual(xs);
  });

  it('stays in [0, 1) with a mean near 0.5', () => {
    const r = createRng(1);
    let sum = 0;
    for (let i = 0; i < 20000; i++) {
      const x = r.next();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
      sum += x;
    }
    expect(sum / 20000).toBeCloseTo(0.5, 1);
  });

  it('normal() has mean 0 and standard deviation 1', () => {
    const r = createRng(5);
    let sum = 0;
    let sq = 0;
    const n = 20000;
    for (let i = 0; i < n; i++) {
      const x = r.normal();
      sum += x;
      sq += x * x;
    }
    expect(Math.abs(sum / n)).toBeLessThan(0.03);
    expect(Math.sqrt(sq / n)).toBeCloseTo(1, 1);
  });

  it('fork depends on the seed and label only, not on draws already made', () => {
    const a = createRng(9);
    const b = createRng(9);
    for (let i = 0; i < 100; i++) a.next();
    expect(a.fork('x').next()).toBe(b.fork('x').next());
    expect(b.fork('x').next()).not.toBe(b.fork('y').next());
    expect(b.fork(1).next()).not.toBe(b.fork('1').next());
    expect(createRng(10).fork('x').next()).not.toBe(b.fork('x').next());
  });

  it('accepts odd seeds', () => {
    for (const seed of [0, -1, 1.5, 2 ** 40, NaN, Infinity]) {
      const x = createRng(seed).next();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
    expect(createRng(-1).next()).not.toBe(createRng(1).next());
  });
});

describe('distributions', () => {
  const cases: Distribution[] = [
    { kind: 'triangular', min: 2, mode: 3, max: 10 },
    { kind: 'triangular', min: 0, mode: 0, max: 6 },
    { kind: 'lognormal', median: 5, sigma: 0.4 },
    { kind: 'lognormal', median: 1, sigma: 0.1 },
  ];

  it.each(cases)('sample mean of %o matches distributionMean over 20k draws', (dist) => {
    const r = createRng(123);
    let sum = 0;
    for (let i = 0; i < 20000; i++) {
      const x = sample(dist, r);
      expect(x).toBeGreaterThanOrEqual(0);
      sum += x;
    }
    const mean = distributionMean(dist);
    expect(Math.abs(sum / 20000 - mean) / mean).toBeLessThan(0.02);
  });

  it('triangular stays inside its bounds', () => {
    const r = createRng(4);
    for (let i = 0; i < 5000; i++) {
      const x = sample({ kind: 'triangular', min: 2, mode: 3, max: 10 }, r);
      expect(x).toBeGreaterThanOrEqual(2);
      expect(x).toBeLessThanOrEqual(10);
    }
  });

  it('fixed is exact and draws nothing', () => {
    const r = createRng(1);
    const probe = createRng(1).next();
    expect(sample({ kind: 'fixed', value: 3.25 }, r)).toBe(3.25);
    expect(distributionMean({ kind: 'fixed', value: 3.25 })).toBe(3.25);
    expect(r.next()).toBe(probe);
  });

  it('never returns a negative or NaN value, even for bad input', () => {
    const r = createRng(2);
    expect(sample({ kind: 'fixed', value: -4 }, r)).toBe(0);
    expect(sample({ kind: 'fixed', value: NaN }, r)).toBe(0);
    expect(sample({ kind: 'triangular', min: -5, mode: -4, max: -1 }, r)).toBe(0);
    expect(sample({ kind: 'triangular', min: 3, mode: 3, max: 3 }, r)).toBe(3);
    // min and max swapped, mode outside: still inside the range
    const x = sample({ kind: 'triangular', min: 8, mode: 20, max: 2 }, r);
    expect(x).toBeGreaterThanOrEqual(2);
    expect(x).toBeLessThanOrEqual(8);
  });
});
