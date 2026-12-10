/**
 * Module web worker that ranks a scenario's inputs off the main thread.
 * Receives { type: 'run', scenario, options }, posts progress, then the
 * result. A { type: 'cancel' } message stops it at the next chunk. Engine
 * errors come back as { type: 'error', message }.
 */
import { errorText, rankChunked } from './sensitivityCore';
import type { WorkerRequest, WorkerResponse } from './sensitivityCore';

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
  rankChunked(request.scenario, request.options, {
    budgetMs: 40,
    isCancelled: () => cancelled,
    onProgress: (progress) => scope.postMessage({ type: 'progress', progress }),
  }).then(
    (result) => scope.postMessage(result ? { type: 'done', result } : { type: 'cancelled' }),
    (err: unknown) => scope.postMessage({ type: 'error', message: errorText(err) }),
  );
};
