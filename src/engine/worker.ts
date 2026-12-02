import { runCase } from './cases';
import type { TestCase } from './cases';
import { runTrace } from './run';

export interface WorkerRequest {
  id: number;
  code: string;
  args: string;
  /** when set, the run is a test case: only the outcome is sent back, not the trace */
  test?: Pick<TestCase, 'expected' | 'anyOrder'>;
}

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const { id, code, args, test } = e.data;
  // Ack first: if the worker is still stuck in an earlier run, this never arrives and the client recycles it.
  (self as unknown as Worker).postMessage({ type: 'started', id });
  const reply = test ? { outcome: runCase(code, { args, ...test }) } : { trace: runTrace(code, args) };
  (self as unknown as Worker).postMessage({ type: 'result', id, ...reply });
};
(self as unknown as Worker).postMessage({ type: 'ready' });
