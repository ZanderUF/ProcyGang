import { create } from 'zustand';
import type { RunResult } from '../../engine';

/** What the flow map is annotated with. 'timeline' replaces the map with a Gantt-style chart. */
export type Overlay = 'queues' | 'utilization' | 'wait' | 'timeline';

export const SPEEDS = [1, 2, 4, 8, 16] as const;
export type Speed = (typeof SPEEDS)[number];

/**
 * State of the single run shown on the flow map. The results panel calls
 * `setSeed` to open a specific run from a batch (for example the median or
 * the worst one).
 *
 * The run view owns `run`: it simulates the active scenario with
 * `seed ?? scenario.seed` and stores the result here together with the id of
 * the scenario it belongs to. Other code may read `run`, `runError`, `t` and
 * `selectedId`, and may call `setT`, `setPlaying`, `select`.
 */
export interface RunState {
  /** Seed of the run being shown. null = use the scenario's own seed. */
  seed: number | null;
  setSeed: (seed: number | null) => void;

  /** Result of the run on the map, or null before the first run or when it failed. */
  run: RunResult | null;
  /** Message of the error thrown by the engine, or null. */
  runError: string | null;
  /** Id of the scenario `run` was simulated from. */
  runScenarioId: string | null;
  /** Called by the run view only. Resets the playhead when `resetPlayhead` is true. */
  setRun: (run: RunResult | null, runError: string | null, scenarioId: string, resetPlayhead: boolean) => void;

  /** Playhead, in working days from project start. */
  t: number;
  setT: (t: number) => void;
  playing: boolean;
  setPlaying: (playing: boolean) => void;
  speed: Speed;
  setSpeed: (speed: Speed) => void;

  overlay: Overlay;
  setOverlay: (overlay: Overlay) => void;

  /** Deliverable selected on the map or timeline. */
  selectedId: string | null;
  select: (id: string | null) => void;
}

export const useRunStore = create<RunState>((set) => ({
  seed: null,
  setSeed: (seed) => set({ seed }),

  run: null,
  runError: null,
  runScenarioId: null,
  setRun: (run, runError, scenarioId, resetPlayhead) =>
    set((state) => ({
      run,
      runError,
      runScenarioId: scenarioId,
      t: resetPlayhead ? 0 : state.t,
      playing: resetPlayhead ? false : state.playing,
    })),

  t: 0,
  setT: (t) => set({ t: Number.isFinite(t) ? Math.max(0, t) : 0 }),
  playing: false,
  setPlaying: (playing) => set({ playing }),
  speed: 1,
  setSpeed: (speed) => set({ speed }),

  overlay: 'queues',
  setOverlay: (overlay) => set({ overlay }),

  selectedId: null,
  select: (selectedId) => set({ selectedId }),
}));
