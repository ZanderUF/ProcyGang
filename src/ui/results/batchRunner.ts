/**
 * Starts a batch in a web worker. If the worker cannot be created or fails
 * to load, the batch runs on the main thread in short chunks instead, so the
 * page stays usable either way.
 */
import { errorText, runChunked } from './batchCore';
import type { WorkerRequest, WorkerResponse } from './batchCore';
import type { RunSummary, Scenario } from '../../engine/types';

export interface BatchCallbacks {
  onProgress: (done: number, total: number) => void;
  onDone: (summaries: RunSummary[], info: { usedWorker: boolean }) => void;
  onError: (message: string) => void;
  onCancelled: () => void;
}

export interface BatchHandle {
  cancel: () => void;
}

function runOnMainThread(scenario: Scenario, n: number, baseSeed: number, cb: BatchCallbacks): BatchHandle {
  let cancelled = false;
  runChunked(scenario, n, baseSeed, {
    budgetMs: 12,
    isCancelled: () => cancelled,
    onProgress: cb.onProgress,
  }).then(
    (summaries) => (summaries ? cb.onDone(summaries, { usedWorker: false }) : cb.onCancelled()),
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
    return new Worker(new URL('./batchWorker.ts', import.meta.url), { type: 'module' });
  } catch {
    return null;
  }
}

export function startBatch(scenario: Scenario, n: number, baseSeed: number, cb: BatchCallbacks): BatchHandle {
  const worker = createWorker();
  if (!worker) return runOnMainThread(scenario, n, baseSeed, cb);

  let finished = false;
  let heard = false;
  let fallback: BatchHandle | null = null;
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
        cb.onProgress(message.done, message.total);
        break;
      case 'done':
        finish();
        cb.onDone(message.summaries, { usedWorker: true });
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
      cb.onError(event.message || 'The batch worker stopped unexpectedly.');
    } else {
      // The worker script never started (blocked, or failed to load): run here instead.
      fallback = runOnMainThread(scenario, n, baseSeed, cb);
    }
  };

  const request: WorkerRequest = { type: 'run', scenario, n, baseSeed };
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
      // Ask politely (the worker stops at its next chunk and confirms); the
      // batch is over for the caller right away either way.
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
