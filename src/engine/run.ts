import { instrument, parseArgs, SyntaxFailure } from './instrument';
import { createSerializer } from './serialize';
import { emptyHints, MAX_STEPS } from './types';
import type { Frame, Step, Trace, TraceError } from './types';

class StepLimit extends Error {}

function createRuntime(maxSteps: number) {
  const ser = createSerializer();
  const steps: Step[] = [];
  const stack: Frame[] = [];
  let limit = false;
  const frames = () => stack.slice(-64).map((f) => ({ fn: f.fn, line: f.line }));
  const snap = (thunk: () => Record<string, unknown>) => {
    try {
      return ser.vars(thunk());
    } catch {
      return {};
    }
  };
  const check = () => {
    if (steps.length >= maxSteps) {
      limit = true;
      throw new StepLimit('step limit');
    }
  };
  return {
    ser,
    steps,
    get limit() {
      return limit;
    },
    t(line: number, thunk: () => Record<string, unknown>) {
      check();
      if (stack.length) stack[stack.length - 1].line = line;
      steps.push({ line, vars: snap(thunk), stack: frames() });
    },
    ret(line: number, value: unknown, thunk: () => Record<string, unknown>) {
      check();
      if (stack.length) stack[stack.length - 1].line = line;
      steps.push({ line, vars: snap(thunk), stack: frames(), ret: ser.value(value) });
      return value;
    },
    enter(fn: string, line: number) {
      stack.push({ fn, line });
    },
    exit() {
      stack.pop();
    },
  };
}

function errorLine(e: unknown, fallback?: number): number | undefined {
  const stack = (e as Error)?.stack;
  if (typeof stack === 'string') {
    // `new Function` bodies start at line 3 (two header lines); retainLines keeps source lines
    const m = /<anonymous>:(\d+):\d+/.exec(stack);
    if (m) return Math.max(1, Number(m[1]) - 2);
  }
  return fallback;
}

export function runTrace(source: string, argsSrc: string, maxSteps = MAX_STEPS): Trace {
  const base = { steps: [] as Step[], hints: emptyHints(), params: [] as string[], returned: false };
  let inst;
  try {
    inst = instrument(source);
  } catch (e) {
    const err: TraceError =
      e instanceof SyntaxFailure ? { kind: 'syntax', message: e.message, line: e.line } : { kind: 'syntax', message: String((e as Error)?.message ?? e) };
    return { ...base, error: err };
  }
  const head = { ...base, hints: inst.hints, fn: inst.fn, params: inst.params };
  if (!inst.fn) return { ...head, error: { kind: 'nofunction', message: 'Define a function to visualize it.' } };

  let args;
  try {
    args = parseArgs(argsSrc);
  } catch (e) {
    return { ...head, error: { kind: 'args', message: `Arguments: ${(e as Error).message}` } };
  }

  const rt = createRuntime(maxSteps);
  const last = () => rt.steps[rt.steps.length - 1]?.line;
  try {
    const factory = new Function('__t', '__ret', '__enter', '__exit', `${inst.code}\n;return typeof ${inst.fn} === "function" ? ${inst.fn} : undefined;`);
    const userFn = factory(rt.t, rt.ret, rt.enter, rt.exit) as ((...a: unknown[]) => unknown) | undefined;
    if (!userFn) return { ...head, steps: rt.steps, error: { kind: 'nofunction', message: 'Define a function to visualize it.' } };
    const result = userFn(...args.values);
    return { ...head, steps: rt.steps, returned: true, result: rt.ser.value(result) };
  } catch (e) {
    if (rt.limit || e instanceof StepLimit) {
      return { ...head, steps: rt.steps, error: { kind: 'limit', message: `Step limit reached (${maxSteps} steps). Possible infinite loop.`, line: last() } };
    }
    const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    return { ...head, steps: rt.steps, error: { kind: 'runtime', message: msg, line: errorLine(e, last()) } };
  }
}
