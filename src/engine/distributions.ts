import type { Rng } from './rng';
import type { Distribution } from './types';

/** Draw from a distribution. The result is never negative and never NaN. */
export function sample(dist: Distribution, rng: Rng): number {
  let value: number;
  switch (dist.kind) {
    case 'fixed':
      value = dist.value;
      break;
    case 'triangular': {
      const min = Math.min(dist.min, dist.max);
      const max = Math.max(dist.min, dist.max);
      const mode = Math.min(max, Math.max(min, dist.mode));
      const u = rng.next();
      const range = max - min;
      if (!(range > 0)) {
        value = min;
      } else {
        const cut = (mode - min) / range;
        value =
          u < cut
            ? min + Math.sqrt(u * range * (mode - min))
            : max - Math.sqrt((1 - u) * range * (max - mode));
      }
      break;
    }
    case 'lognormal':
      value = dist.median * Math.exp(dist.sigma * rng.normal());
      break;
  }
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** Theoretical mean (of the unclamped distribution; negative means read as 0). */
export function distributionMean(dist: Distribution): number {
  let mean: number;
  switch (dist.kind) {
    case 'fixed':
      mean = dist.value;
      break;
    case 'triangular': {
      const min = Math.min(dist.min, dist.max);
      const max = Math.max(dist.min, dist.max);
      const mode = Math.min(max, Math.max(min, dist.mode));
      mean = (min + mode + max) / 3;
      break;
    }
    case 'lognormal':
      mean = dist.median * Math.exp((dist.sigma * dist.sigma) / 2);
      break;
  }
  return Number.isFinite(mean) && mean > 0 ? mean : 0;
}

/** Exponential with the given mean; 0 when the mean is not positive. */
export function sampleExponential(mean: number, rng: Rng): number {
  if (!(mean > 0)) return 0;
  return -mean * Math.log(1 - rng.next());
}

/** Largest sigma lognormalNoise uses; larger values are read as this. */
export const MAX_NOISE_SIGMA = 2;

/**
 * Lognormal multiplier with MEAN 1 (median exp(-sigma^2/2)), so a larger sigma
 * widens the spread without making the average longer. Exactly 1 when sigma is
 * not a positive number; sigma above MAX_NOISE_SIGMA is read as that.
 */
export function lognormalNoise(sigma: number, rng: Rng): number {
  if (!(sigma > 0)) return 1;
  const s = Math.min(sigma, MAX_NOISE_SIGMA);
  return Math.exp(s * rng.normal() - (s * s) / 2);
}
