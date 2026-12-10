/**
 * Starts a ranking in a web worker. If the worker cannot be created or fails
 * to load, it runs on the main thread in short chunks instead, so the page
 * stays usable either way.
 */
import { errorText, rankChunked } from './sensitivityCore';
import type { WorkerRequest, WorkerResponse } from './sensitivityCore';
import type { Scenario } from '../../engine';
import type { SensitivityOptions, SensitivityProgress, SensitivityResult } from '../../model';

export interface RankCallbacks {
  onProgress: (progress: SensitivityProgress) => void;
  onDone: (result: SensitivityResult, info: { usedWorker: boolean }) => void;
  onError: (message: string) => void;
  onCancelled: () => void;
}

export interface RankHandle {
  cancel: () => void;
}

function runOnMainThread(scenario: Scenario, options: SensitivityOptions, cb: RankCallbacks): RankHandle {
  let cancelled = false;
  rankChunked(scenario, options, {
    budgetMs: 12,
    isCancelled: () => cancelled,
    onProgress: cb.onProgress,
  }).then(
    (result) => (result ? cb.onDone(result, { usedWorker: false }) : cb.onCancelled()),
    (err: unknown) => cb.onError(errorText(err)),
  );
  return {
    cancel: () => {
      cancelled = true;
    },
  };
}

function createWorker(): Worker | null {
  try {
    if (typeof Worker === 'undefined') return null;
    return new Worker(new URL('./sensitivityWorker.ts', import.meta.url), { type: 'module' });
  } catch {
    return null;
  }
}

export function startRanking(scenario: Scenario, options: SensitivityOptions, cb: RankCallbacks): RankHandle {
  const worker = createWorker();
  if (!worker) return runOnMainThread(scenario, options, cb);

  let finished = false;
  let heard = false;
  let fallback: RankHandle | null = null;
  const finish = () => {
    finished = true;
    worker.terminate();
  };

  worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
    if (finished) return;
    heard = true;
    const message = event.data;
    switch (message.type) {
      case 'progress':
        cb.onProgress(message.progress);
        break;
      case 'done':
        finish();
        cb.onDone(message.result, { usedWorker: true });
        break;
      case 'cancelled':
        finish();
        cb.onCancelled();
        break;
      case 'error':
        finish();
        cb.onError(message.message);
        break;
    }
  };
  worker.onerror = (event) => {
    if (finished) return;
    event.preventDefault?.();
    finish();
    if (heard) {
      cb.onError(event.message || 'The ranking worker stopped unexpectedly.');
    } else {
      // The worker script never started (blocked, or failed to load): run here instead.
      fallback = runOnMainThread(scenario, options, cb);
    }
  };

  const request: WorkerRequest = { type: 'run', scenario, options };
  try {
    worker.postMessage(request);
  } catch (err) {
    finish();
    cb.onError(errorText(err));
  }

  return {
    cancel: () => {
      if (fallback) {
        fallback.cancel();
        return;
      }
      if (finished) return;
      // Ask politely (the worker stops at its next chunk); the ranking is
      // over for the caller right away either way.
      const cancel: WorkerRequest = { type: 'cancel' };
      try {
        worker.postMessage(cancel);
      } catch {
        // Already gone.
      }
      finished = true;
      setTimeout(() => worker.terminate(), 250);
      cb.onCancelled();
    },
  };
}
