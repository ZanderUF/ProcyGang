import { create } from 'zustand';
import type { RunResult } from '../../engine';
import { useAppStore } from '../store';

/** What the flow map is annotated with. 'timeline' replaces the map with a Gantt-style chart. */
export type Overlay = 'queues' | 'utilization' | 'wait' | 'defects' | 'timeline';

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
 *
 * `seed` belongs to the active scenario: it goes back to null whenever
 * another scenario becomes active (see the subscription at the end of this
 * file), so a run opened from one variant's batch never carries over.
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
  /** Choosing 'utilization' also opens the team roster. */
  setOverlay: (overlay: Overlay) => void;

  /** Whether the team roster above the map shows a card per person (true) or one line (false). */
  rosterOpen: boolean;
  setRosterOpen: (open: boolean) => void;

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
  setOverlay: (overlay) => set((state) => ({ overlay, rosterOpen: overlay === 'utilization' ? true : state.rosterOpen })),

  rosterOpen: false,
  setRosterOpen: (rosterOpen) => set({ rosterOpen }),

  selectedId: null,
  select: (selectedId) => set({ selectedId }),
}));

// A seed override is a choice about one scenario (typed in, or opened from
// that scenario's batch). Drop it when another scenario becomes active, also
// while the run view is not mounted.
useAppStore.subscribe((state, prev) => {
  if (state.activeId !== prev.activeId && useRunStore.getState().seed !== null) {
    useRunStore.setState({ seed: null });
  }
});
