import { distributionMean } from '../../engine/distributions';
import type { Distribution } from '../../engine/types';

/**
 * Mean of a distribution, for display beside its editor. This is the engine's
 * own `distributionMean`, so the readout is what a run uses even when the
 * values are out of order (the engine clamps "most likely" into the range).
 */
export function distMean(dist: Distribution): number {
  return distributionMean(dist);
}

/** Convert to another kind, keeping the centre of the distribution roughly where it was. */
export function convertDistribution(dist: Distribution, kind: Distribution['kind']): Distribution {
  if (dist.kind === kind) return dist;
  const centre = dist.kind === 'fixed' ? dist.value : dist.kind === 'triangular' ? dist.mode : dist.median;
  const round = (n: number) => Math.round(n * 100) / 100;
  switch (kind) {
    case 'fixed':
      return { kind: 'fixed', value: round(distMean(dist)) };
    case 'triangular':
      return { kind: 'triangular', min: round(centre * 0.6), mode: round(centre), max: round(centre * 1.8) };
    case 'lognormal':
      return { kind: 'lognormal', median: round(centre), sigma: 0.3 };
  }
}

/** Problems that make a distribution meaningless. Empty when it is fine. */
export function distributionProblem(dist: Distribution): string | undefined {
  switch (dist.kind) {
    case 'fixed':
      return dist.value < 0 ? 'Must not be negative.' : undefined;
    case 'triangular':
      if (dist.min < 0) return 'Minimum must not be negative.';
      if (dist.min > dist.mode || dist.mode > dist.max) return 'Needs minimum ≤ most likely ≤ maximum.';
      return undefined;
    case 'lognormal':
      if (dist.median <= 0) return 'Median must be above 0.';
      if (dist.sigma < 0) return 'Spread must not be negative.';
      return undefined;
  }
}

export function formatNumber(n: number, digits = 1): string {
  if (!Number.isFinite(n)) return '–';
  const f = 10 ** digits;
  return String(Math.round(n * f) / f);
}

/** "1 stage", "2 stages". Pass `many` for irregular plurals: plural(n, 'person', 'people'). */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
