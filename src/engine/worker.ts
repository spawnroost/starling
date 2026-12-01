import { runTrace } from './run';

export interface WorkerRequest {
  id: number;
  code: string;
  args: string;
}

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const { id, code, args } = e.data;
  // Ack first: if the worker is still stuck in an earlier run, this never arrives and the client recycles it.
  (self as unknown as Worker).postMessage({ type: 'started', id });
  (self as unknown as Worker).postMessage({ type: 'result', id, trace: runTrace(code, args) });
};
(self as unknown as Worker).postMessage({ type: 'ready' });
