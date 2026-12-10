/** Public API of the simulation engine. Pure TypeScript: no DOM, React or Node APIs. */
export * from './types';
export * from './org';
export { createRng } from './rng';
export type { Rng } from './rng';
export { sample, distributionMean, MAX_NOISE_SIGMA } from './distributions';
export { simulate, runSimulation, toSummary, LOAD_WINDOW_DAYS, DEFAULT_GATE_VARIABILITY, DEFAULT_REWORK_EFFORT_FACTOR } from './simulate';
export { snapshotAt } from './snapshot';
export { metricValue, scoreValues, scoreSummary } from './score';
export { runBatch, aggregateBatch, metricStats } from './batch';
export type { BatchOptions } from './batch';
