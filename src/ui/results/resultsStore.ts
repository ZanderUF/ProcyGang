/**
 * Monte Carlo batch results, per scenario. The runs themselves live in memory
 * for this session; the aggregate of each scenario's last batch is also kept
 * in localStorage (see persist.ts) so scores and the comparison survive a
 * reload.
 *
 * One batch runs at a time. `runAll` queues every variant of the active
 * scenario's family (see `familyOf` in the app store) and runs them one after
 * another; scenarios of other projects are left alone.
 *
 * The store follows the app store: a batch whose scenario is deleted is
 * cancelled, results of deleted scenarios are dropped, and when only the
 * scoring of a scenario changes (scorecard, target day, budget) its batch is
 * re-scored from the stored runs instead of going out of date.
 */
import { create } from 'zustand';
import { aggregateBatch } from '../../engine';
import type { BatchResult, MetricStats, Scenario } from '../../engine';
import { validateScenario } from '../../model';
import { activeFamily, useAppStore } from '../store';
import { startBatch } from './batchRunner';
import type { BatchHandle } from './batchRunner';
import type { PanelMetricKey } from './format';
import {
  allMetricStats,
  batchBaseSeed,
  causeProfile,
  scoringFingerprint,
  shareOnScheduleAndBudget,
  simulationFingerprint,
} from './logic';
import type { CauseProfile } from './logic';
import { loadEntries, saveEntries } from './persist';

export type BatchStatus = 'idle' | 'running' | 'error';

export interface BatchEntry {
  scenarioId: string;
  result: BatchResult;
  /** Stats for every metric the panel offers (a superset of result.stats). */
  stats: Record<string, MetricStats>;
  /** `simulationFingerprint` of the scenario as it was when the batch started. */
  fingerprint: string;
  /** `scoringFingerprint` of the scenario the result was last scored against. */
  scoreFingerprint: string;
  /** Mean per run of what makes structures differ (hand-offs, days by cause, rework, peak load). */
  profile: CauseProfile;
  /** Share of runs (0..1) both on schedule and on budget. */
  both: number;
  /**
   * true when the entry was read back from the last session: `result.summaries`
   * is then empty, so single runs cannot be opened and it cannot be re-scored.
   */
  restored: boolean;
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
  metric: PanelMetricKey | null;
  setBatchSize: (n: number) => void;
  setMetric: (metric: PanelMetricKey | null) => void;

  /** Run a batch of `n` for one scenario. Ignored while another batch is running. */
  runBatch: (scenarioId: string, n: number) => void;
  /** Run a batch of `n` for every variant of the active scenario's family, one after another. */
  runAll: (n: number) => void;
  /** Stop the running batch (and the rest of the queue). Earlier results are kept. */
  cancel: () => void;
}

let handle: BatchHandle | null = null;
/** The queue the running batch belongs to, so it can go on when the running scenario is deleted. */
let current: { ids: string[]; n: number; index: number } | null = null;
/** Incremented on every start and cancel, so callbacks from a superseded batch are ignored. */
let generation = 0;

let resumeQueue: ((ids: string[], n: number, index: number) => void) | null = null;

/** Last session's results, for the scenarios that still exist. */
function restoredEntries(): Record<string, BatchEntry> {
  const saved = loadEntries();
  const ids = new Set(useAppStore.getState().scenarios.map((s) => s.id));
  const out: Record<string, BatchEntry> = {};
  for (const id of Object.keys(saved)) {
    const entry = saved[id];
    if (entry && ids.has(id)) out[id] = entry;
  }
  return out;
}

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
      current = null;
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
      current = null;
      set({ status: 'error', runningId: null, error: problem, errorId: id });
      return;
    }

    const mine = ++generation;
    const fingerprint = simulationFingerprint(scenario);
    // Seeds count up from the base; one too large to count from is replaced (see batchBaseSeed).
    const baseSeed = batchBaseSeed(scenario.seed, n);
    const started = performance.now();
    current = { ids, n, index };
    set({
      status: 'running',
      runningId: id,
      progress: { done: 0, total: n },
      queue: { index, total: ids.length },
      error: null,
      errorId: null,
    });
    handle = startBatch(scenario, n, baseSeed, {
      onProgress: (done, total) => {
        if (mine === generation) set({ progress: { done, total } });
      },
      onDone: (summaries, info) => {
        if (mine !== generation) return;
        try {
          // Scored against the scenario as it is now: its scoring may have been edited while the batch ran.
          const latest = findScenario(id);
          const scored = latest && simulationFingerprint(latest) === fingerprint ? latest : scenario;
          const result = aggregateBatch(scored, summaries, baseSeed);
          const entry: BatchEntry = {
            scenarioId: id,
            result,
            stats: allMetricStats(scored, result),
            fingerprint,
            scoreFingerprint: scoringFingerprint(scored),
            profile: causeProfile(result, scored),
            both: shareOnScheduleAndBudget(scored, summaries),
            restored: false,
            durationMs: performance.now() - started,
            usedWorker: info.usedWorker,
          };
          set({ entries: { ...get().entries, [id]: entry } });
        } catch (err) {
          handle = null;
          current = null;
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
        current = null;
        set({ status: 'error', runningId: null, error: `“${scenario.name}” failed: ${message}`, errorId: id });
      },
      onCancelled: () => {
        if (mine !== generation) return;
        handle = null;
        current = null;
        set({ status: 'idle', runningId: null });
      },
    });
  };
  resumeQueue = runQueue;

  return {
    entries: restoredEntries(),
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
        activeFamily(useAppStore.getState()).map((s) => s.id),
        n,
        0,
      );
    },

    cancel: () => {
      if (get().status !== 'running') return;
      generation++;
      const running = handle;
      handle = null;
      current = null;
      set({ status: 'idle', runningId: null });
      running?.cancel();
    },
  };
});

/**
 * True when the batch no longer describes the scenario: something that
 * changes the simulated runs was edited since it ran. A change to scoring
 * alone (scorecard, target day, budget) does not count, because the batch is
 * re-scored from its runs; only a batch restored without its runs cannot be,
 * and is out of date then too.
 */
export function isStale(entry: BatchEntry, scenario: Scenario): boolean {
  if (entry.fingerprint !== simulationFingerprint(scenario)) return true;
  return entry.restored && entry.scoreFingerprint !== scoringFingerprint(scenario);
}

/**
 * Re-score every batch whose scenario changed in scoring only, from its
 * stored runs. The runs are not simulated again. Called (shortly) after
 * every scenario edit; exported for tests.
 */
export function rescoreEntries(): void {
  const { entries } = useResultsStore.getState();
  let next: Record<string, BatchEntry> | null = null;
  for (const scenario of useAppStore.getState().scenarios) {
    const entry = entries[scenario.id];
    if (!entry || entry.restored || entry.result.summaries.length === 0) continue;
    if (entry.fingerprint !== simulationFingerprint(scenario)) continue;
    const scoreFingerprint = scoringFingerprint(scenario);
    if (entry.scoreFingerprint === scoreFingerprint) continue;
    try {
      const result = aggregateBatch(scenario, entry.result.summaries, entry.result.baseSeed);
      next ??= { ...entries };
      next[scenario.id] = {
        ...entry,
        result,
        stats: allMetricStats(scenario, result),
        scoreFingerprint,
        both: shareOnScheduleAndBudget(scenario, result.summaries),
      };
    } catch {
      // Left as it was; the next edit tries again.
    }
  }
  if (next) useResultsStore.setState({ entries: next });
}

/**
 * Follow the scenario list: cancel the batch of a scenario that was deleted
 * (the rest of a "run all" queue goes on) and drop the results of scenarios
 * that no longer exist. Exported for tests.
 */
export function dropDeletedScenarios(scenarios: readonly Scenario[]): void {
  const ids = new Set(scenarios.map((s) => s.id));
  const state = useResultsStore.getState();

  const kept: Record<string, BatchEntry> = {};
  let dropped = false;
  for (const id of Object.keys(state.entries)) {
    const entry = state.entries[id];
    if (entry && ids.has(id)) kept[id] = entry;
    else dropped = true;
  }
  if (dropped) useResultsStore.setState({ entries: kept });
  if (state.errorId !== null && !ids.has(state.errorId)) {
    useResultsStore.setState({ status: state.status === 'error' ? 'idle' : state.status, error: null, errorId: null });
  }

  if (state.status === 'running' && state.runningId !== null && !ids.has(state.runningId)) {
    const queue = current;
    const running = handle;
    generation++;
    handle = null;
    current = null;
    useResultsStore.setState({ status: 'idle', runningId: null });
    running?.cancel();
    if (queue && queue.index + 1 < queue.ids.length) resumeQueue?.(queue.ids, queue.n, queue.index + 1);
  }
}

const RESCORE_DELAY_MS = 120;
let rescoreTimer: ReturnType<typeof setTimeout> | null = null;

useAppStore.subscribe((state, prev) => {
  if (state.scenarios === prev.scenarios) return;
  dropDeletedScenarios(state.scenarios);
  // A slider drag edits many times a second; score once it pauses.
  if (rescoreTimer !== null) clearTimeout(rescoreTimer);
  rescoreTimer = setTimeout(() => {
    rescoreTimer = null;
    rescoreEntries();
  }, RESCORE_DELAY_MS);
});

useResultsStore.subscribe((state, prev) => {
  if (state.entries !== prev.entries) saveEntries(state.entries);
});
