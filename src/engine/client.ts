import type { Trace } from './types';

const TIMEOUT_MS = 1000;
type Pending = { id: number; resolve: (t: Trace | null) => void; timer?: ReturnType<typeof setTimeout> };

/**
 * Owns the worker. A new request while one is in flight terminates and recreates
 * the worker (older result is dropped); a run longer than 1000 ms is killed too.
 * The timer starts once the worker reports ready, so Babel's load time is not counted.
 */
export class TraceClient {
  private worker!: Worker;
  private ready = false;
  private pending: Pending | null = null;
  private seq = 0;

  constructor() {
    this.spawn();
  }

  private spawn() {
    this.ready = false;
    this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    const w = this.worker;
    w.onmessage = (e) => {
      if (w !== this.worker) return;
      const m = e.data;
      if (m.type === 'ready') {
        this.ready = true;
        this.startTimer();
      } else if (m.type === 'result') {
        const p = this.pending;
        if (!p || p.id !== m.id) return;
        clearTimeout(p.timer);
        this.pending = null;
        p.resolve(m.trace as Trace);
      }
    };
  }

  private startTimer() {
    const p = this.pending;
    if (!p || p.timer) return;
    p.timer = setTimeout(() => {
      if (this.pending !== p) return;
      this.pending = null;
      this.restart();
      p.resolve({
        steps: [],
        hints: { indexOf: {}, indexOfAll: {} },
        params: [],
        returned: false,
        error: { kind: 'timeout', message: 'Timed out after 1000 ms (infinite loop?).' },
      });
    }, TIMEOUT_MS);
  }

  private restart() {
    this.worker.terminate();
    this.spawn();
  }

  /** Resolves with null when superseded by a newer request. */
  run(code: string, args: string): Promise<Trace | null> {
    if (this.pending) {
      clearTimeout(this.pending.timer);
      this.pending.resolve(null);
      this.pending = null;
      this.restart();
    }
    return new Promise((resolve) => {
      const id = ++this.seq;
      this.pending = { id, resolve };
      this.worker.postMessage({ id, code, args });
      if (this.ready) this.startTimer();
    });
  }

  dispose() {
    clearTimeout(this.pending?.timer);
    this.worker.terminate();
  }
}
