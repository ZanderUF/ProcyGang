/**
 * Runs a batch in time-sliced chunks, pausing between chunks so the caller's
 * event loop can deliver a cancel message (in the worker) or handle input
 * (on the main thread). Used by both batchWorker.ts and the fallback.
 */
// runSimulation (a run without recorded segments) is not exported from the engine index yet, hence the one deep import.
import { runSimulation } from '../../engine/simulate';
import { toSummary } from '../../engine';
import type { RunSummary, Scenario } from '../../engine';

export interface ChunkHooks {
  onProgress: (done: number, total: number) => void;
  /** Checked after every chunk. */
  isCancelled: () => boolean;
  /** Longest a chunk runs before pausing, in milliseconds. */
  budgetMs: number;
}

/** Messages to the worker. */
export type WorkerRequest =
  | { type: 'run'; scenario: Scenario; n: number; baseSeed: number }
  | { type: 'cancel' };

/** Messages from the worker. */
export type WorkerResponse =
  | { type: 'progress'; done: number; total: number }
  | { type: 'done'; summaries: RunSummary[] }
  | { type: 'cancelled' }
  | { type: 'error'; message: string };

function pause(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export function errorText(err: unknown): string {
  if (err instanceof Error) return err.message;
  return typeof err === 'string' ? err : 'Unknown error';
}

/**
 * Run `n` simulations with seeds baseSeed, baseSeed + 1, … Resolves with the
 * summaries, or null if cancelled. Rejects if the engine throws. `baseSeed`
 * must be small enough to count up from (see `batchBaseSeed` in logic.ts).
 */
export async function runChunked(
  scenario: Scenario,
  n: number,
  baseSeed: number,
  hooks: ChunkHooks,
): Promise<RunSummary[] | null> {
  const total = Math.max(0, Math.floor(n));
  const summaries: RunSummary[] = [];
  let i = 0;
  while (i < total) {
    if (hooks.isCancelled()) return null;
    const started = performance.now();
    do {
      // Segments are not recorded: summaries are identical and the run is faster.
      summaries.push(toSummary(runSimulation(scenario, baseSeed + i, false)));
      i++;
    } while (i < total && performance.now() - started < hooks.budgetMs);
    hooks.onProgress(i, total);
    await pause();
  }
  return hooks.isCancelled() ? null : summaries;
}
