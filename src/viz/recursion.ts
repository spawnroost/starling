import type { SVal, Trace } from '../engine/types';
import { layoutRoots, layoutTree } from './trees';

/** Calls drawn in the recursion tree; the rest are summarised as "N more". */
export const MAX_CALLS = 300;

/** One call, found by its frame id over the whole trace. */
export interface CallRec {
  id: number;
  fn: string;
  args: string[];
  /** frame id of the caller (null for a root call) */
  parent: number | null;
  kids: number[];
  /** first and last step the call is on the stack */
  first: number;
  last: number;
  /** the step that returned, and what it returned */
  ret?: { step: number; value: SVal };
  /** returns without calling anything, and an earlier call with the same arguments did the work: a memo / cache hit */
  memo: boolean;
}

export interface RecursionPlan {
  calls: CallRec[];
  /** calls past MAX_CALLS */
  hidden: number;
}

const plans = new WeakMap<Trace, RecursionPlan | null>();

/** `fn(a, b)` */
export const callLabel = (fn: string, args: string[] = []) => `${fn}(${args.join(', ')})`;

/** True when the same function is on the stack twice at some step. */
export function isRecursive(trace: Trace): boolean {
  return trace.steps.some((s) => {
    const seen = new Set<string>();
    return s.stack.some((f) => f.fn !== '(anonymous)' && (seen.has(f.fn) || !seen.add(f.fn)));
  });
}

/** The call tree of a recursive trace (null when nothing recurs). Cached per trace. */
export function recursionPlan(trace: Trace): RecursionPlan | null {
  if (plans.has(trace)) return plans.get(trace)!;
  if (!isRecursive(trace)) {
    plans.set(trace, null);
    return null;
  }
  const byId = new Map<number, CallRec>();
  const keys = new Map<number, string>();
  trace.steps.forEach((s, i) => {
    s.stack.forEach((f, d) => {
      let c = byId.get(f.id);
      if (!c) {
        const parent = d > 0 ? s.stack[d - 1].id : null;
        c = { id: f.id, fn: f.fn, args: f.args ?? [], parent, kids: [], first: i, last: i, memo: false };
        byId.set(f.id, c);
        // arguments that are objects are compared by identity, the rest by their short form
        keys.set(f.id, `${f.fn}\u0001${(f.args ?? []).map((a, k) => f.refs?.[k] ?? a).join('\u0001')}`);
        if (parent !== null) byId.get(parent)?.kids.push(f.id);
      }
      c.last = i;
    });
    const top = s.stack.at(-1);
    if (top && s.ret !== undefined) byId.get(top.id)!.ret = { step: i, value: s.ret };
  });
  const calls = [...byId.values()].sort((a, b) => a.id - b.id);
  // memo hits: a leaf call whose arguments an earlier call (that did make calls) already had
  const worked = new Set<string>();
  for (const c of calls) {
    const k = keys.get(c.id)!;
    if (c.kids.length) worked.add(k);
    else if (worked.has(k)) c.memo = true;
  }
  const plan = { calls: calls.slice(0, MAX_CALLS), hidden: Math.max(0, calls.length - MAX_CALLS) };
  plans.set(trace, plan);
  return plan;
}

export interface CallNodeView {
  id: number;
  label: string;
  x: number;
  y: number;
  /** the innermost call of this step */
  current: boolean;
  /** on the call stack right now (an ancestor of the current call) */
  onStack: boolean;
  /** returned already (or is gone) */
  done: boolean;
  ret?: SVal;
  memo: boolean;
}
export interface CallsAtStep {
  /** the call stack, innermost first */
  stack: { id: number; label: string; current: boolean }[];
  nodes: CallNodeView[];
  edges: { id: string; from: number; to: number }[];
  width: number;
  depth: number;
  /** calls beyond the cap that are not drawn */
  more: number;
}

/** The call stack and the recursion tree as far as it has grown at `stepIndex`. */
export function buildCalls(trace: Trace, stepIndex: number): CallsAtStep | null {
  const plan = recursionPlan(trace);
  const step = trace.steps[stepIndex];
  if (!plan || !step) return null;
  const visible = plan.calls.filter((c) => c.first <= stepIndex);
  const ids = new Set(visible.map((c) => c.id));
  const byId = new Map(visible.map((c) => [c.id, c]));
  const roots = visible.filter((c) => c.parent === null || !ids.has(c.parent)).map((c) => String(c.id));
  const layout = layoutTree(layoutRoots(roots, (id) => byId.get(Number(id))!.kids.filter((k) => ids.has(k)).map(String)), 'leaves');
  const current = step.stack.at(-1)?.id;
  const onStack = new Set(step.stack.map((f) => f.id));
  const nodes: CallNodeView[] = [];
  const edges: CallsAtStep['edges'] = [];
  for (const c of visible) {
    const p = layout.pos.get(String(c.id));
    if (!p) continue;
    const done = (c.ret ? stepIndex >= c.ret.step : false) || stepIndex > c.last;
    const returned = c.ret && stepIndex >= c.ret.step;
    nodes.push({
      id: c.id,
      label: callLabel(c.fn, c.args),
      x: p.x,
      y: p.y,
      current: c.id === current,
      onStack: onStack.has(c.id) && c.id !== current,
      done,
      ...(returned ? { ret: c.ret!.value } : {}),
      memo: c.memo && !!(returned || stepIndex > c.last),
    });
    if (c.parent !== null && ids.has(c.parent)) edges.push({ id: `${c.parent}>${c.id}`, from: c.parent, to: c.id });
  }
  return {
    stack: step.stack.map((f, i) => ({ id: f.id, label: callLabel(f.fn, f.args), current: i === step.stack.length - 1 })).reverse(),
    nodes,
    edges,
    width: layout.width,
    depth: layout.depth,
    more: visible.length === plan.calls.length ? plan.hidden : 0,
  };
}
