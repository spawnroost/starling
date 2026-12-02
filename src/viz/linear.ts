import type { Hints, SVal, Trace } from '../engine/types';
import { isComposite } from './values';

export type LinearKind = 'stack' | 'queue' | 'deque';
export type LinearOp = 'push' | 'pop' | 'shift' | 'unshift';
export interface LinearClass {
  kind: LinearKind;
  /** contents are always sorted one way (bottom -> top / front -> back) and elements get popped in a while loop */
  mono?: { dir: 'up' | 'down'; /** the array whose values the (index) elements point at */ via?: string };
}

const STACK_NAME = /^(stack|stk|st)$/i;
const QUEUE_NAME = /^(queue|q)$/i;
const DEQUE_NAME = /^(deque|dq)$/i;

/** What an array variable is used as, from its name and the array methods the code calls on it. */
export function classifyOps(name: string, ops: string[] = []): LinearKind | null {
  const has = (m: string) => ops.includes(m);
  if (DEQUE_NAME.test(name)) return 'deque';
  if (STACK_NAME.test(name)) return 'stack';
  if (QUEUE_NAME.test(name)) return 'queue';
  if ((has('shift') && has('pop')) || (has('unshift') && (has('pop') || has('shift')))) return 'deque';
  if (has('pop') && ops.every((m) => m === 'push' || m === 'pop')) return 'stack';
  if (has('push') && has('shift')) return 'queue';
  return null;
}

const same = (a: SVal, b: SVal) => JSON.stringify(a) === JSON.stringify(b);
const sameList = (a: SVal[], b: SVal[]) => a.length === b.length && a.every((x, i) => same(x, b[i]));

/** Which end of the array changed between two snapshots, and the element that went in or out. */
export function linearOp(prev: SVal[], cur: SVal[]): { op: LinearOp; value: SVal } | null {
  if (cur.length === prev.length + 1) {
    if (sameList(prev, cur.slice(0, -1))) return { op: 'push', value: cur[cur.length - 1] };
    if (sameList(prev, cur.slice(1))) return { op: 'unshift', value: cur[0] };
  } else if (cur.length === prev.length - 1) {
    if (sameList(cur, prev.slice(0, -1))) return { op: 'pop', value: prev[prev.length - 1] };
    if (sameList(cur, prev.slice(1))) return { op: 'shift', value: prev[0] };
  }
  return null;
}

/** Sorted direction of a run of numbers: 'up' / 'down' (equal runs count for both). */
function order(xs: number[]): { up: boolean; down: boolean } {
  let up = true;
  let down = true;
  for (let i = 1; i < xs.length; i++) {
    if (xs[i] < xs[i - 1]) up = false;
    if (xs[i] > xs[i - 1]) down = false;
  }
  return { up, down };
}

const isInt = (x: SVal): x is number => typeof x === 'number' && Number.isInteger(x);
const numbers = (arr: SVal[]): number[] | null => (arr.every((x) => typeof x === 'number') ? (arr as number[]) : null);

/**
 * Monotonic: over the whole run, at every step where it holds 2+ items the contents are sorted the same way.
 * `lists` are the stack's contents per step; `arrays[k][c]` is candidate array c (one the code indexes by the elements) at step k.
 */
function monotonic(lists: SVal[][], arrays: (SVal[] | undefined)[][]): { dir: 'up' | 'down'; via?: number } | null {
  if (!lists.some((l) => l.length >= 2)) return null;
  const verdict = (series: number[][]) => {
    let up = true;
    let down = true;
    let varied = false;
    for (const xs of series) {
      if (xs.length < 2) continue;
      const o = order(xs);
      up &&= o.up;
      down &&= o.down;
      if (xs.some((x) => x !== xs[0])) varied = true;
    }
    return varied && up !== down ? (up ? ('up' as const) : ('down' as const)) : null;
  };
  // elements that are indexes into an array the code reads through them: compare what they point at
  let indexLike = false;
  for (let c = 0; c < (arrays[0]?.length ?? 0); c++) {
    const series: number[][] = [];
    let ok = true;
    for (let k = 0; k < lists.length && ok; k++) {
      const src = arrays[k][c];
      if (!lists[k].length) continue;
      const vals = src && numbers(src);
      if (!vals || !lists[k].every((x) => isInt(x) && x >= 0 && x < vals.length)) ok = false;
      else series.push((lists[k] as number[]).map((x) => vals[x]));
    }
    const dir = ok ? verdict(series) : null;
    if (dir) return { dir, via: c };
    indexLike ||= ok;
  }
  if (indexLike) return null; // they are indexes (ascending by construction) whose values are not sorted: not monotonic
  const raw = lists.map(numbers);
  if (raw.every((r) => r)) {
    const dir = verdict(raw as number[][]);
    if (dir) return { dir };
  }
  return null;
}

const cache = new WeakMap<Trace, Record<string, LinearClass>>();

/** Which array variables of a trace are stacks, queues or deques (and whether they stay monotonic). Cached per trace. */
export function classifyLinear(trace: Trace): Record<string, LinearClass> {
  let out = cache.get(trace);
  if (out) return out;
  out = {};
  cache.set(trace, out);
  const hints: Hints = trace.hints;
  const entry = trace.steps.filter((s) => !trace.fn || !s.stack.length || s.stack[0].fn === trace.fn);
  const names = new Set<string>();
  for (const s of entry) for (const [n, v] of Object.entries(s.vars)) if (isComposite(v) && v.k === 'arr') names.add(n);
  for (const name of names) {
    const kind = classifyOps(name, hints.ops?.[name]);
    if (!kind) continue;
    const cls: LinearClass = { kind };
    if (hints.popInWhile?.[name]) {
      const steps = entry.filter((s) => {
        const v = s.vars[name];
        return isComposite(v) && v.k === 'arr';
      });
      const lists = steps.map((s) => (s.vars[name] as { v: SVal[] }).v.filter((x) => !(isComposite(x) && x.k === 'trunc')));
      const cands = hints.indexedBy?.[name] ?? [];
      const arrays = steps.map((s) =>
        cands.map((c) => {
          const a = s.vars[c];
          return isComposite(a) && a.k === 'arr' ? a.v : undefined;
        }),
      );
      const m = monotonic(lists, arrays);
      if (m) cls.mono = { dir: m.dir, ...(m.via !== undefined ? { via: cands[m.via] } : {}) };
    }
    out[name] = cls;
  }
  return out;
}
