import { instrument, parseArgs, SyntaxFailure } from './instrument';
import { makeHeapGlobals } from './heap';
import { LIST_GLOBALS, prepareArgs } from './lists';
import type { NodeCtor } from './lists';
import { createSerializer } from './serialize';
import { prepareTreeArgs, TREE_GLOBALS } from './trees';
import type { TreeCtor } from './trees';
import { emptyHints, MAX_STEPS } from './types';
import type { Cond, Frame, HeapOp, Step, Trace, TraceError } from './types';

class StepLimit extends Error {}

/** Short display form of a call argument: "a", 5, [8], {3}. */
export function shortArg(v: unknown): string {
  switch (typeof v) {
    case 'string':
      return JSON.stringify(v.length > 12 ? v.slice(0, 11) + '…' : v);
    case 'function':
      return 'ƒ';
    case 'object':
      if (v === null) return 'null';
      if (Array.isArray(v)) return v.length <= 6 && v.every((x) => x === null || ['number', 'boolean', 'string'].includes(typeof x)) ? `[${v.map((x) => (typeof x === 'string' ? JSON.stringify(x.length > 6 ? x.slice(0, 5) + '…' : x) : String(x))).join(',')}]` : `[${v.length}]`;
      if (v instanceof Map || v instanceof Set) return `${v instanceof Map ? 'Map' : 'Set'}(${v.size})`;
      if ('left' in v && 'right' in v && 'val' in v) {
        const val = (v as { val: unknown }).val;
        if (val === null || typeof val !== 'object') return `⟨${shortArg(val)}⟩`;
      }
      return `{${Object.keys(v).length}}`;
    default:
      return String(v);
  }
}

function createRuntime(maxSteps: number) {
  const ser = createSerializer();
  const steps: Step[] = [];
  const stack: Frame[] = [];
  let calls = 0; // call counter: Frame.id
  let limit = false;
  let quiet = false; // building arguments with the user's own classes must not show up as steps
  let pending: Cond | undefined; // a ternary's result, attached to the next step
  let swaps: HeapOp[] = []; // heap sift swaps since the last step
  const frames = () => stack.slice(-64).map((f) => ({ fn: f.fn, line: f.line, id: f.id, ...(f.args ? { args: f.args } : {}), ...(f.refs ? { refs: f.refs } : {}) }));
  const take = (step: Step) => {
    if (pending) step.cond = pending;
    pending = undefined;
    if (swaps.length) step.heapOps = swaps;
    swaps = [];
    return step;
  };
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
    quietly<T>(fn: () => T): T {
      quiet = true;
      try {
        return fn();
      } finally {
        quiet = false;
      }
    },
    heapSwap(arr: unknown[], i: number, j: number) {
      if (quiet) return;
      swaps.push({ id: ser.idOf(arr), i, j });
      if (swaps.length > 64) swaps.shift();
    },
    t(line: number, thunk: () => Record<string, unknown>) {
      if (quiet) return;
      check();
      if (stack.length) stack[stack.length - 1].line = line;
      steps.push(take({ line, vars: snap(thunk), stack: frames() }));
    },
    c(meta: Omit<Cond, 'value'>, value: unknown, thunk?: () => Record<string, unknown>) {
      if (quiet) return value;
      const cond: Cond = { ...meta, value: ser.value(value) };
      if (!thunk) pending = cond;
      else {
        check();
        if (stack.length) stack[stack.length - 1].line = meta.line;
        pending = undefined;
        steps.push(take({ line: meta.line, vars: snap(thunk), stack: frames(), cond }));
      }
      return value;
    },
    ret(line: number, value: unknown, thunk: () => Record<string, unknown>) {
      if (quiet) return value;
      check();
      if (stack.length) stack[stack.length - 1].line = line;
      steps.push(take({ line, vars: snap(thunk), stack: frames(), ret: ser.value(value) }));
      return value;
    },
    enter(fn: string, line: number, args?: unknown[]) {
      if (quiet) return;
      const refs = args?.map((a) => (typeof a === 'object' && a !== null ? ser.idOf(a) : null));
      stack.push({ fn, line, id: ++calls, args: args?.map(shortArg), ...(refs?.some((r) => r) ? { refs } : {}) });
    },
    exit() {
      if (quiet) return;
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
  const base = { steps: [] as Step[], hints: emptyHints(), params: [] as string[], returned: false, source };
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
    // ListNode / DoublyListNode / TreeNode / MinHeap / MaxHeap are offered as globals unless the code declares its own (a parameter would clash with a `class`)
    const globals: Record<string, unknown> = { ...LIST_GLOBALS, ...TREE_GLOBALS, ...makeHeapGlobals(rt.heapSwap) };
    const globalNames = Object.keys(globals).filter((n) => !inst.declared.includes(n));
    const factory = new Function(
      '__t', '__ret', '__enter', '__exit', '__c', ...globalNames,
      `${inst.code}\n;return [typeof ${inst.fn} === "function" ? ${inst.fn} : undefined, typeof ListNode === "function" ? ListNode : undefined, typeof TreeNode === "function" ? TreeNode : undefined];`,
    );
    const [userFn, NodeClass, TreeClass] = factory(rt.t, rt.ret, rt.enter, rt.exit, rt.c, ...globalNames.map((n) => globals[n])) as [((...a: unknown[]) => unknown) | undefined, NodeCtor | undefined, TreeCtor | undefined];
    if (!userFn) return { ...head, steps: rt.steps, error: { kind: 'nofunction', message: 'Define a function to visualize it.' } };
    const callArgs = rt.quietly(() => {
      const nodeParams = inst.hints.nodeParams ?? [];
      const treed = prepareTreeArgs(args.values, inst.params, inst.hints.treeParams ?? [], nodeParams, TreeClass);
      return prepareArgs(args.names, treed, inst.params, nodeParams, NodeClass);
    });
    const result = userFn(...callArgs);
    return { ...head, steps: rt.steps, returned: true, result: rt.ser.value(result) };
  } catch (e) {
    if (rt.limit || e instanceof StepLimit) {
      return { ...head, steps: rt.steps, error: { kind: 'limit', message: `Step limit reached (${maxSteps} steps). Possible infinite loop.`, line: last() } };
    }
    const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    return { ...head, steps: rt.steps, error: { kind: 'runtime', message: msg, line: errorLine(e, last()) } };
  }
}
