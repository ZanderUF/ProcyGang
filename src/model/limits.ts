/**
 * Largest values the editors accept and the validation allows. One place, so
 * a field, its message and the check on an imported file agree.
 */
import { MAX_NOISE_SIGMA } from '../engine/distributions';

/** Batches count up from the seed, so it stays far below the largest whole number a double holds exactly. */
export const MAX_SEED = 999_999_999;
/** The engine reads a larger person variability as this (see `lognormalNoise`). */
export const MAX_VARIABILITY = MAX_NOISE_SIGMA;
/** 200 years of working days. */
export const MAX_TARGET_DAY = 52_000;
export const MAX_BUDGET = 1_000_000_000_000;
/** A deliverable 1,000 times the nominal size. */
export const MAX_SIZE = 1_000;
export const MAX_BUILD_QUANTITY = 1_000_000;
export const MAX_COST_PER_DAY = 1_000_000;
export const MAX_MATERIAL_COST = 1_000_000_000;

/** "999,999,999": limits are shown the same way in every message. */
export function formatLimit(value: number): string {
  return value.toLocaleString('en-US');
}
