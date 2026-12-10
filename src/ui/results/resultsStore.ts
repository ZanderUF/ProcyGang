/**
 * Monte Carlo batch results, per scenario, for this session only (memory, not
 * localStorage: a batch of 5,000 run summaries is too big to store and cheap
 * to recompute).
 *
 * One batch runs at a time. `runAll` queues every scenario in the app store
 * and runs them one after another.
 */
import { create } from 'zustand';
import { aggregateBatch } from '../../engine/batch';
import type { BatchResult, MetricKey, MetricStats, Scenario } from '../../engine/types';
import { validateScenario } from '../../model';
import { useAppStore } from '../store';
import { startBatch } from './batchRunner';
import type { BatchHandle } from './batchRunner';
import { allMetricStats, scenarioFingerprint } from './logic';

export type BatchStatus = 'idle' | 'running' | 'error';

export interface BatchEntry {
  scenarioId: string;
  result: BatchResult;
  /** Stats for every metric the panel offers (a superset of result.stats). */
  stats: Record<string, MetricStats>;
  /** `scenarioFingerprint` of the scenario as it was when the batch started. */
  fingerprint: string;
  /** Wall-clock time the batch took. */
  durationMs: number;
  /** false when the batch ran on the main thread because no worker was available. */
  usedWorker: boolean;
}

export interface ResultsState {
  /** Scenario id → its latest batch. */
  entries: Record<string, BatchEntry>;
  status: BatchStatus;
  /** Scenario being simulated now. */
  runningId: string | null;
  /** Runs done and requested in the current scenario's batch. */
  progress: { done: number; total: number };
  /** Position in a "run all variants" queue; total is 1 for a single batch. */
  queue: { index: number; total: number };
  error: string | null;
  /** Scenario the error belongs to. */
  errorId: string | null;

  /** Runs per batch chosen in the panel. */
  batchSize: number;
  /** Metric chosen for the distribution; null = the scenario's default. */
  metric: MetricKey | null;
  setBatchSize: (n: number) => void;
  setMetric: (metric: MetricKey | null) => void;

  /** Run a batch of `n` for one scenario. Ignored while another batch is running. */
  runBatch: (scenarioId: string, n: number) => void;
  /** Run a batch of `n` for every scenario in the app, one after another. */
  runAll: (n: number) => void;
  /** Stop the running batch (and the rest of the queue). Earlier results are kept. */
  cancel: () => void;
}

let handle: BatchHandle | null = null;
/** Incremented on every start and cancel, so callbacks from a superseded batch are ignored. */
let generation = 0;

function findScenario(id: string): Scenario | undefined {
  return useAppStore.getState().scenarios.find((s) => s.id === id);
}

function blockingProblem(scenario: Scenario): string | null {
  let errors: string[];
  try {
    errors = validateScenario(scenario)
      .filter((issue) => issue.level === 'error')
      .map((issue) => issue.message);
  } catch (err) {
    errors = [err instanceof Error ? err.message : 'The scenario could not be checked.'];
  }
  const first = errors[0];
  if (first === undefined) return null;
  const more = errors.length > 1 ? ` (and ${errors.length - 1} more)` : '';
  return `“${scenario.name}” cannot run until it is fixed in Setup: ${first}${more}`;
}

export const useResultsStore = create<ResultsState>((set, get) => {
  const runQueue = (ids: string[], n: number, index: number): void => {
    const id = ids[index];
    if (id === undefined) {
      handle = null;
      set({ status: 'idle', runningId: null });
      return;
    }
    const scenario = findScenario(id);
    if (!scenario) {
      // Deleted while the queue was running.
      runQueue(ids, n, index + 1);
      return;
    }
    const problem = blockingProblem(scenario);
    if (problem) {
      handle = null;
      set({ status: 'error', runningId: null, error: problem, errorId: id });
      return;
    }

    const mine = ++generation;
    const fingerprint = scenarioFingerprint(scenario);
    const started = performance.now();
    set({
      status: 'running',
      runningId: id,
      progress: { done: 0, total: n },
      queue: { index, total: ids.length },
      error: null,
      errorId: null,
    });
    handle = startBatch(scenario, n, scenario.seed, {
      onProgress: (done, total) => {
        if (mine === generation) set({ progress: { done, total } });
      },
      onDone: (summaries, info) => {
        if (mine !== generation) return;
        try {
          const result = aggregateBatch(scenario, summaries, scenario.seed);
          const entry: BatchEntry = {
            scenarioId: id,
            result,
            stats: allMetricStats(scenario, result),
            fingerprint,
            durationMs: performance.now() - started,
            usedWorker: info.usedWorker,
          };
          set({ entries: { ...get().entries, [id]: entry } });
        } catch (err) {
          handle = null;
          set({
            status: 'error',
            runningId: null,
            error: err instanceof Error ? err.message : 'The batch could not be summarised.',
            errorId: id,
          });
          return;
        }
        runQueue(ids, n, index + 1);
      },
      onError: (message) => {
        if (mine !== generation) return;
        handle = null;
        set({ status: 'error', runningId: null, error: `“${scenario.name}” failed: ${message}`, errorId: id });
      },
      onCancelled: () => {
        if (mine !== generation) return;
        handle = null;
        set({ status: 'idle', runningId: null });
      },
    });
  };

  return {
    entries: {},
    status: 'idle',
    runningId: null,
    progress: { done: 0, total: 0 },
    queue: { index: 0, total: 0 },
    error: null,
    errorId: null,
    batchSize: 1000,
    metric: null,
    setBatchSize: (batchSize) => set({ batchSize }),
    setMetric: (metric) => set({ metric }),

    runBatch: (scenarioId, n) => {
      if (get().status === 'running') return;
      runQueue([scenarioId], n, 0);
    },

    runAll: (n) => {
      if (get().status === 'running') return;
      runQueue(
        useAppStore.getState().scenarios.map((s) => s.id),
        n,
        0,
      );
    },

    cancel: () => {
      if (get().status !== 'running') return;
      generation++;
      const running = handle;
      handle = null;
      set({ status: 'idle', runningId: null });
      running?.cancel();
    },
  };
});

/** True when the scenario has been edited (in a way that changes results) since its batch ran. */
export function isStale(entry: BatchEntry, scenario: Scenario): boolean {
  return entry.fingerprint !== scenarioFingerprint(scenario);
}
