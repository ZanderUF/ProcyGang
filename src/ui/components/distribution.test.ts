import { describe, expect, it } from 'vitest';
import { distributionMean } from '../../engine/distributions';
import type { Distribution } from '../../engine/types';
import { convertDistribution, distMean, distributionProblem, plural } from './distribution';

describe('distMean', () => {
  it('is the engine mean, also when the three points are out of order', () => {
    const outOfOrder: Distribution = { kind: 'triangular', min: 0, mode: 1e9, max: 1 };
    expect(distMean(outOfOrder)).toBeCloseTo(2 / 3, 10);
    expect(distributionProblem(outOfOrder)).toMatch(/minimum/i);
    const cases: Distribution[] = [
      outOfOrder,
      { kind: 'triangular', min: 1, mode: 2, max: 4 },
      { kind: 'triangular', min: 5, mode: 2, max: 1 },
      { kind: 'fixed', value: 3 },
      { kind: 'fixed', value: -3 },
      { kind: 'lognormal', median: 10, sigma: 0.3 },
    ];
    for (const d of cases) expect(distMean(d)).toBe(distributionMean(d));
  });

  it('converting to fixed keeps the engine mean', () => {
    expect(convertDistribution({ kind: 'triangular', min: 1, mode: 2, max: 6 }, 'fixed')).toEqual({
      kind: 'fixed',
      value: 3,
    });
  });
});

describe('plural', () => {
  it('uses the singular only for exactly one', () => {
    expect(plural(1, 'stage')).toBe('1 stage');
    expect(plural(0, 'stage')).toBe('0 stages');
    expect(plural(2, 'group')).toBe('2 groups');
    expect(plural(1, 'person', 'people')).toBe('1 person');
    expect(plural(3, 'person', 'people')).toBe('3 people');
    expect(plural(2, 'process', 'processes')).toBe('2 processes');
  });
});
