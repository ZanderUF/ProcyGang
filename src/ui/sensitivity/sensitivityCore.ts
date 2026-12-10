/**
 * Drives the ranking (`sensitivitySteps`) in time-sliced chunks, pausing
 * between chunks so the caller's event loop can deliver a cancel message (in
 * the worker) or handle input (on the main thread). Used by both
 * sensitivityWorker.ts and the main-thread fallback.
 */
import { sensitivitySteps } from '../../model';
import type { SensitivityOptions, SensitivityProgress, SensitivityResult } from '../../model';
import type { Scenario } from '../../engine';

export interface ChunkHooks {
  onProgress: (progress: SensitivityProgress) => void;
  /** Checked after every chunk. */
  isCancelled: () => boolean;
  /** Longest a chunk runs before pausing, in milliseconds. */
  budgetMs: number;
}

/** Messages to the worker. */
export type WorkerRequest =
  | { type: 'run'; scenario: Scenario; options: SensitivityOptions }
  | { type: 'cancel' };

/** Messages from the worker. */
export type WorkerResponse =
  | { type: 'progress'; progress: SensitivityProgress }
  | { type: 'done'; result: SensitivityResult }
  | { type: 'cancelled' }
  | { type: 'error'; message: string };

function pause(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export function errorText(err: unknown): string {
  if (err instanceof Error) return err.message;
  return typeof err === 'string' ? err : 'Unknown error';
}

/** Resolves with the ranking, or null if cancelled. Rejects if the engine throws. */
export async function rankChunked(
  scenario: Scenario,
  options: SensitivityOptions,
  hooks: ChunkHooks,
): Promise<SensitivityResult | null> {
  const steps = sensitivitySteps(scenario, options);
  for (;;) {
    if (hooks.isCancelled()) return null;
    const started = performance.now();
    let last: SensitivityProgress | null = null;
    do {
      const step = steps.next();
      if (step.done) {
        if (last) hooks.onProgress(last);
        return step.value;
      }
      last = step.value;
    } while (performance.now() - started < hooks.budgetMs);
    hooks.onProgress(last);
    await pause();
  }
}
