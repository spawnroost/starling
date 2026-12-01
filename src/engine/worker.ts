import { runTrace } from './run';

export interface WorkerRequest {
  id: number;
  code: string;
  args: string;
}

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const { id, code, args } = e.data;
  (self as unknown as Worker).postMessage({ type: 'result', id, trace: runTrace(code, args) });
};
(self as unknown as Worker).postMessage({ type: 'ready' });
