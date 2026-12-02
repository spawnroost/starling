import type { TestCase, TestOutcome } from './cases';
import type { Trace } from './types';

const RUN_TIMEOUT_MS = 1000;
/** A request must be picked up by the worker within this long, else the worker is stuck and gets recycled. */
const START_TIMEOUT_MS = 1000;
/** The worker must report ready (Babel loaded) within this long, else loading is treated as failed. */
const LOAD_TIMEOUT_MS = 20_000;

type Pending = {
  id: number;
  code: string;
  args: string;
  test?: Pick<TestCase, 'expected' | 'anyOrder'>;
  resolve: (r: Result | null) => void;
  retried: boolean;
  startTimer?: ReturnType<typeof setTimeout>;
  runTimer?: ReturnType<typeof setTimeout>;
};

type Result = { trace?: Trace; outcome?: TestOutcome };

const failure = (kind: 'timeout' | 'runtime', message: string): Trace => ({
  steps: [],
  hints: { indexOf: {}, indexOfAll: {} },
  params: [],
  returned: false,
  error: { kind, message },
});

/**
 * Owns the worker. A new request while one is in flight terminates and recreates
 * the worker (older result is dropped); a run longer than 1000 ms is killed too.
 * Timers start once the worker reports ready, so Babel's load time is not counted.
 *
 * Failure handling: a worker that errors or never becomes ready resolves the pending run with an
 * error trace instead of hanging, and is recreated on the next run. A worker left busy by an earlier
 * run (e.g. a microtask loop that outlives its result) never acknowledges the next request: it is
 * terminated and the request is retried once on a fresh worker.
 */
export class TraceClient {
  private worker: Worker | null = null;
  private ready = false;
  private loadTimer?: ReturnType<typeof setTimeout>;
  private pending: Pending | null = null;
  private seq = 0;

  constructor() {
    this.spawn();
  }

  private spawn() {
    this.ready = false;
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    this.worker = w;
    this.loadTimer = setTimeout(() => {
      if (w === this.worker && !this.ready) this.fail('The code engine did not load in time. Check your connection and reload the page.');
    }, LOAD_TIMEOUT_MS);
    w.onerror = (e) => {
      if (w !== this.worker) return;
      this.fail(`The code engine failed${e.message ? `: ${e.message}` : ' to load'}. Reload the page.`);
    };
    w.onmessage = (e) => {
      if (w !== this.worker) return;
      const m = e.data;
      if (m.type === 'ready') {
        this.ready = true;
        clearTimeout(this.loadTimer);
        if (this.pending) this.armStart(this.pending);
      } else if (m.type === 'started') {
        const p = this.pending;
        if (!p || p.id !== m.id) return;
        clearTimeout(p.startTimer);
        this.armRun(p);
      } else if (m.type === 'result') {
        const p = this.pending;
        if (!p || p.id !== m.id) return;
        clearTimeout(p.startTimer);
        clearTimeout(p.runTimer);
        this.pending = null;
        p.resolve({ trace: m.trace as Trace | undefined, outcome: m.outcome as TestOutcome | undefined });
      }
    };
  }

  /** Kills the current worker; a fresh one is created lazily by the next run. */
  private discard() {
    clearTimeout(this.loadTimer);
    this.worker?.terminate();
    this.worker = null;
    this.ready = false;
  }

  private fail(message: string) {
    const p = this.pending;
    this.pending = null;
    if (p) {
      clearTimeout(p.startTimer);
      clearTimeout(p.runTimer);
    }
    this.discard();
    p?.resolve({ trace: failure('runtime', message) });
  }

  private armStart(p: Pending) {
    if (p.startTimer) return;
    p.startTimer = setTimeout(() => {
      if (this.pending !== p) return;
      p.startTimer = undefined;
      this.discard();
      if (p.retried) {
        this.pending = null;
        p.resolve({ trace: failure('timeout', 'The code engine is busy or stuck. Try again.') });
        return;
      }
      p.retried = true;
      this.spawn();
      this.worker!.postMessage({ id: p.id, code: p.code, args: p.args, test: p.test });
    }, START_TIMEOUT_MS);
  }

  private armRun(p: Pending) {
    if (p.runTimer) return;
    p.runTimer = setTimeout(() => {
      if (this.pending !== p) return;
      this.pending = null;
      this.discard();
      p.resolve({ trace: failure('timeout', 'Timed out after 1000 ms (infinite loop?).') });
    }, RUN_TIMEOUT_MS);
  }

  private clear(p: Pending) {
    clearTimeout(p.startTimer);
    clearTimeout(p.runTimer);
  }

  private submit(code: string, args: string, test?: Pick<TestCase, 'expected' | 'anyOrder'>): Promise<Result | null> {
    if (this.pending) {
      this.clear(this.pending);
      this.pending.resolve(null);
      this.pending = null;
      this.discard();
    }
    if (!this.worker) this.spawn();
    return new Promise((resolve) => {
      const p: Pending = { id: ++this.seq, code, args, test, resolve, retried: false };
      this.pending = p;
      this.worker!.postMessage({ id: p.id, code, args, test });
      if (this.ready) this.armStart(p);
    });
  }

  /** Resolves with null when superseded by a newer request. */
  async run(code: string, args: string): Promise<Trace | null> {
    return (await this.submit(code, args))?.trace ?? null;
  }

  /** Runs one test case (the caller awaits each before sending the next). Null when superseded; engine failures come back as an error outcome. */
  async test(code: string, t: TestCase): Promise<TestOutcome | null> {
    const r = await this.submit(code, t.args, { expected: t.expected, anyOrder: t.anyOrder });
    if (!r) return null;
    if (r.outcome) return r.outcome;
    return { pass: false, got: '', expected: t.expected.trim(), error: r.trace?.error?.message ?? 'The code engine returned nothing.' };
  }

  dispose() {
    if (this.pending) {
      this.clear(this.pending);
      this.pending.resolve(null);
    }
    this.pending = null;
    this.discard();
  }
}
