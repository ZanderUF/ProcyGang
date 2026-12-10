/**
 * Module web worker that runs one Monte Carlo batch off the main thread.
 * Receives { type: 'run', scenario, n, baseSeed }, posts progress, then the
 * run summaries. A { type: 'cancel' } message stops it at the next chunk.
 * Engine errors come back as { type: 'error', message }.
 */
import { errorText, runChunked } from './batchCore';
import type { WorkerRequest, WorkerResponse } from './batchCore';

interface WorkerScope {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: WorkerResponse) => void;
}

const scope = self as unknown as WorkerScope;
let cancelled = false;

scope.onmessage = (event) => {
  const request = event.data;
  if (request.type === 'cancel') {
    cancelled = true;
    return;
  }
  cancelled = false;
  runChunked(request.scenario, request.n, request.baseSeed, {
    budgetMs: 40,
    isCancelled: () => cancelled,
    onProgress: (done, total) => scope.postMessage({ type: 'progress', done, total }),
  }).then(
    (summaries) => scope.postMessage(summaries ? { type: 'done', summaries } : { type: 'cancelled' }),
    (err: unknown) => scope.postMessage({ type: 'error', message: errorText(err) }),
  );
};
