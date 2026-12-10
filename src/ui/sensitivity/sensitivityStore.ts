/**
 * State of "What matters most": the ranking of each scenario's inputs by how
 * much they move the score. Rankings are kept by scenario id while the app is
 * open; nothing here is persisted.
 *
 * For other parts of the app (a "high impact" mark on a field, say):
 *
 *   const ranks = useSensitivityStore((s) => s.rankFor(scenario.id));
 *   const mark = ranks?.get(def.path); // { rank: 1, swing: 38 } or undefined
 *
 * `rankFor` returns the same Map until the scenario is ranked again, so the
 * selector does not cause extra renders. It holds only the inputs with a
 * clear effect (rank 1 moves the score most; `swing` is in score points) and
 * is null until the scenario has been ranked. It is still returned after the
 * scenario was edited: use `isRankingStale` to tell.
 */
import { create } from 'zustand';
import type { Scenario } from '../../engine';
import { SENSITIVITY_DEFAULTS, sensitivityRanks, validateScenario } from '../../model';
import type { SensitivityOptions, SensitivityProgress, SensitivityResult } from '../../model';
import { scoringFingerprint, simulationFingerprint } from '../results/logic';
import { useAppStore } from '../store';
import { startRanking } from './sensitivityRunner';
import type { RankHandle } from './sensitivityRunner';

export type SensitivityStatus = 'idle' | 'running' | 'done' | 'error';

export interface InputRank {
  /** 1 = moves the score most. */
  rank: number;
  /** |score with the higher value − score with the lower value|, in score points. */
  swing: number;
}

export interface SensitivityEntry {
  scenarioId: string;
  result: SensitivityResult;
  /** Input path → rank and swing, for the inputs with a clear effect. */
  ranks: Map<string, InputRank>;
  /** Fingerprints of the scenario as it was ranked (see ../results/logic). */
  simulation: string;
  scoring: string;
  durationMs: number;
  usedWorker: boolean;
}

export interface SensitivityState {
  status: SensitivityStatus;
  /** The scenario being ranked, or null. */
  runningId: string | null;
  progress: SensitivityProgress;
  error: string | null;
  /** The scenario the error is about. */
  errorId: string | null;
  /** Scenario id → its latest ranking. */
  entries: Record<string, SensitivityEntry>;

  /** Rank the inputs of a scenario. Does nothing while another ranking runs. */
  run: (scenarioId: string, options?: SensitivityOptions) => void;
  cancel: () => void;
  /** The latest ranking of a scenario by input path, or null if it has none. */
  rankFor: (scenarioId: string) => Map<string, InputRank> | null;
}

const NO_PROGRESS: SensitivityProgress = { phase: 'baseline', done: 0, total: 0 };

let handle: RankHandle | null = null;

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
  return `“${scenario.name}” cannot be ranked until it is fixed in Setup: ${first}${more}`;
}

export const useSensitivityStore = create<SensitivityState>((set, get) => ({
  status: 'idle',
  runningId: null,
  progress: NO_PROGRESS,
  error: null,
  errorId: null,
  entries: {},

  run: (scenarioId, options) => {
    if (get().status === 'running') return;
    const scenario = useAppStore.getState().scenarios.find((s) => s.id === scenarioId);
    if (!scenario) return;
    const problem = blockingProblem(scenario);
    if (problem) {
      set({ status: 'error', error: problem, errorId: scenarioId, runningId: null });
      return;
    }
    const started = performance.now();
    set({ status: 'running', runningId: scenarioId, progress: NO_PROGRESS, error: null, errorId: null });
    handle = startRanking(scenario, { ...SENSITIVITY_DEFAULTS, ...options }, {
      onProgress: (progress) => {
        if (get().status === 'running') set({ progress });
      },
      onDone: (result, info) => {
        handle = null;
        const entry: SensitivityEntry = {
          scenarioId,
          result,
          ranks: sensitivityRanks(result),
          simulation: simulationFingerprint(scenario),
          scoring: scoringFingerprint(scenario),
          durationMs: performance.now() - started,
          usedWorker: info.usedWorker,
        };
        set((state) => ({
          status: 'done',
          runningId: null,
          entries: { ...state.entries, [scenarioId]: entry },
        }));
      },
      onError: (message) => {
        handle = null;
        set({ status: 'error', runningId: null, error: message, errorId: scenarioId });
      },
      onCancelled: () => {
        handle = null;
        set({ status: 'idle', runningId: null, progress: NO_PROGRESS });
      },
    });
  },

  cancel: () => {
    handle?.cancel();
  },

  rankFor: (scenarioId) => get().entries[scenarioId]?.ranks ?? null,
}));

/** True when the scenario has changed (runs or scoring) since it was ranked. */
export function isRankingStale(entry: SensitivityEntry, scenario: Scenario): boolean {
  return entry.simulation !== simulationFingerprint(scenario) || entry.scoring !== scoringFingerprint(scenario);
}
