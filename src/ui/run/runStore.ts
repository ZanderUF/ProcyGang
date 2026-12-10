import { create } from 'zustand';

/**
 * State of the single run shown on the flow map. The results panel calls
 * `setSeed` to open a specific run from a batch (for example the median or
 * the worst one). Keep `seed` and `setSeed`; add whatever else the run view needs.
 */
export interface RunState {
  /** Seed of the run being shown. null = use the scenario's own seed. */
  seed: number | null;
  setSeed: (seed: number | null) => void;
}

export const useRunStore = create<RunState>((set) => ({
  seed: null,
  setSeed: (seed) => set({ seed }),
}));
