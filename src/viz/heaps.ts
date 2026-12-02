import { compareItems } from '../engine/heap';
import type { Composite, SVal, Step, Trace } from '../engine/types';
import { layoutRoots, layoutTree } from './trees';
import { indexStep, isComposite, resolve } from './values';

type Arr = Extract<Composite, { k: 'arr' }>;

/** array variables with these names are heaps when they satisfy the heap property at every non-empty step */
export const HEAP_NAME = /^(heap|pq|minHeap|maxHeap|h)$/i;
const HEAP_CLASS = /^(MinHeap|MaxHeap)$|heap|priority/i;
const FIELDS = ['heap', 'data', 'arr', 'items', 'h'];
const MAX_LAYOUT = 31;

export type HeapKind = 'min' | 'max';

/** The backing array of a heap value: a MinHeap / MaxHeap (or user heap) object's array field, or the array itself. */
export function heapArray(v: SVal, idx: Map<string, Composite>, viaClass: boolean): Arr | null {
  if (!isComposite(v)) return null;
  if (v.k === 'arr') return viaClass ? null : v;
  if (v.k !== 'obj' || !viaClass) return null;
  const arrOf = (x: SVal | undefined): Arr | null => {
    const r = x === undefined ? undefined : resolve(x, idx);
    return isComposite(r) && r.k === 'arr' ? r : null;
  };
  for (const f of FIELDS) {
    const a = arrOf(v.v[f]);
    if (a) return a;
  }
  for (const x of Object.values(v.v)) {
    const a = arrOf(x);
    if (a) return a;
  }
  return null;
}

const items = (a: Arr, idx: Map<string, Composite>): SVal[] => a.v.filter((x) => !(isComposite(x) && x.k === 'trunc')).map((x) => resolve(x, idx));
const comparable = (x: SVal): boolean => typeof x === 'number' || (isComposite(x) && x.k === 'arr' && x.v.length > 0 && x.v.every((y) => typeof y === 'number'));
const plainItem = (x: SVal): unknown => (isComposite(x) && x.k === 'arr' ? x.v : x);

/** Does every parent come before (min) or after (max) its children? Items must be numbers or arrays of numbers. */
export function heapProperty(xs: SVal[]): { min: boolean; max: boolean } {
  let min = true;
  let max = true;
  if (!xs.every(comparable)) return { min: false, max: false };
  for (let i = 1; i < xs.length; i++) {
    const c = compareItems(plainItem(xs[(i - 1) >> 1]), plainItem(xs[i]));
    if (c > 0) min = false;
    if (c < 0) max = false;
  }
  return { min, max };
}

/* ---------- identity of heap items across steps ---------- */

const same = (a: SVal, b: SVal) => JSON.stringify(a) === JSON.stringify(b);

export interface Advance {
  keys: number[];
  next: number;
  /** items that were not in the heap before */
  fresh: Set<number>;
  /** items a sift swap moved */
  moved: Set<number>;
  /** the values of each swapped pair, in order */
  swaps: [SVal, SVal][];
  op: { kind: 'push' | 'pop' | 'sift'; value: SVal } | null;
}

/**
 * Follow each item of a heap from one snapshot to the next. The swaps the engine recorded are replayed on the old
 * item order (a push first appends the new item, a pop removes the old last item right after its first swap);
 * when the replay does not reproduce the new contents (a hand-written heap, several pushes in one step), items are matched by value.
 */
export function advanceHeap(prevKeys: number[], prevVals: SVal[], cur: SVal[], ops: [number, number][], nextKey: number): Advance {
  const m = cur.length;
  const n = prevKeys.length;
  let next = nextKey;
  const valOf = new Map<number, SVal>(prevKeys.map((k, i) => [k, prevVals[i]]));
  const L: number[] = [...prevKeys];
  const fresh = new Set<number>();
  const moved = new Set<number>();
  const pairs: [number, number][] = [];
  let ok = true;
  for (let a = n; a < m; a++) {
    fresh.add(next);
    L.push(next++);
  }
  for (const [i, j] of ops) {
    if (i < 0 || j < 0 || i >= L.length || j >= L.length) {
      ok = false;
      break;
    }
    [L[i], L[j]] = [L[j], L[i]];
    moved.add(L[i]);
    moved.add(L[j]);
    if (L.length > m && (i === L.length - 1 || j === L.length - 1)) L.pop(); // a pop's first swap only moves the top to the end: not a sift
    else pairs.push([L[i], L[j]]);
  }
  while (L.length > m) L.pop();
  if (ok) for (let i = 0; i < m && ok; i++) if (!fresh.has(L[i]) && !same(valOf.get(L[i]) as SVal, cur[i])) ok = false;
  if (!ok) {
    // match by value, preferring an item that stays where it was
    next = nextKey;
    fresh.clear();
    moved.clear();
    pairs.length = 0;
    const used = new Set<number>();
    const keys: number[] = [];
    for (let i = 0; i < m; i++) {
      let at = i < n && !used.has(i) && same(prevVals[i], cur[i]) ? i : -1;
      if (at < 0) at = prevVals.findIndex((x, p) => !used.has(p) && same(x, cur[i]));
      if (at >= 0) {
        used.add(at);
        keys.push(prevKeys[at]);
        if (at !== i) moved.add(prevKeys[at]);
      } else {
        fresh.add(next);
        keys.push(next++);
      }
    }
    L.length = 0;
    L.push(...keys);
  }
  const final = new Map<number, SVal>(valOf);
  L.forEach((k, i) => fresh.has(k) && final.set(k, cur[i]));
  const swaps = pairs.map(([a, b]) => [final.get(a) as SVal, final.get(b) as SVal] as [SVal, SVal]);
  let op: Advance['op'] = null;
  if (m > n) {
    const k = [...fresh].pop();
    op = { kind: 'push', value: k === undefined ? undefined : final.get(k) };
  } else if (m < n) {
    const gone = prevKeys.filter((k) => !L.includes(k));
    op = { kind: 'pop', value: gone.length ? valOf.get(gone.includes(prevKeys[0]) ? prevKeys[0] : gone[0]) : undefined };
  } else if (swaps.length) op = { kind: 'sift', value: swaps[swaps.length - 1][0] };
  return { keys: L, next, fresh, moved, swaps, op };
}

/* ---------- trace-wide facts ---------- */

export interface HeapStep {
  keys: number[];
  fresh: Set<number>;
  moved: Set<number>;
  swaps: [SVal, SVal][];
  op: Advance['op'];
}
export interface HeapPlan {
  /** variable name -> how it is a heap */
  vars: Map<string, { kind: HeapKind; viaClass: boolean }>;
  /** step -> backing array id -> what happened to it at that step */
  at: (Map<string, HeapStep> | undefined)[];
  /** backing array id -> most items it ever held */
  maxSize: Map<string, number>;
}

const plans = new WeakMap<Trace, HeapPlan | null>();

/** The heaps of a trace (null when there are none). Cached per trace. */
export function heapPlan(trace: Trace): HeapPlan | null {
  if (plans.has(trace)) return plans.get(trace)!;
  const hinted = new Set(trace.hints.heapVars ?? []);
  const vars = new Map<string, { kind: HeapKind; viaClass: boolean }>();
  const flags = new Map<string, { min: boolean; max: boolean; seen: boolean; viaClass: boolean; named: HeapKind | null }>();
  const idxs = trace.steps.map((s) => indexStep(s));
  // pass 1: which variables are heaps, and which way
  trace.steps.forEach((step, i) => {
    for (const [name, raw] of Object.entries(step.vars)) {
      const v = resolve(raw, idxs[i]);
      if (!isComposite(v)) continue;
      const viaClass = v.k === 'obj' && (hinted.has(name) || (!!v.c && HEAP_CLASS.test(v.c)));
      if (!viaClass && !(v.k === 'arr' && HEAP_NAME.test(name))) continue;
      const a = heapArray(v, idxs[i], viaClass);
      if (!a) continue;
      const f = flags.get(name) ?? flags.set(name, { min: true, max: true, seen: false, viaClass, named: null }).get(name)!;
      if (v.k === 'obj' && v.c === 'MinHeap') f.named = 'min';
      if (v.k === 'obj' && v.c === 'MaxHeap') f.named = 'max';
      const xs = items(a, idxs[i]);
      if (!xs.length) continue;
      const p = heapProperty(xs);
      f.seen = true;
      f.min &&= p.min;
      f.max &&= p.max;
    }
  });
  for (const [name, f] of flags) {
    if (f.viaClass) vars.set(name, { kind: f.named ?? (f.min || !f.max ? 'min' : 'max'), viaClass: true });
    else if (f.seen && (f.min || f.max)) vars.set(name, { kind: f.min ? 'min' : 'max', viaClass: false });
  }
  if (!vars.size) {
    plans.set(trace, null);
    return null;
  }
  // pass 2: follow the items
  const at: HeapPlan['at'] = [];
  const maxSize = new Map<string, number>();
  const state = new Map<string, { keys: number[]; vals: SVal[]; next: number }>();
  const pending = new Map<string, [number, number][]>();
  trace.steps.forEach((step, i) => {
    for (const op of step.heapOps ?? []) (pending.get(op.id) ?? pending.set(op.id, []).get(op.id)!).push([op.i, op.j]);
    const here = new Map<string, HeapStep>();
    for (const [name, raw] of Object.entries(step.vars)) {
      const how = vars.get(name);
      if (!how) continue;
      const a = heapArray(resolve(raw, idxs[i]), idxs[i], how.viaClass);
      if (!a || here.has(a.id)) continue;
      const cur = items(a, idxs[i]);
      const old = state.get(a.id) ?? { keys: cur.map((_, k) => k), vals: cur, next: cur.length };
      const first = !state.has(a.id);
      const adv = first ? ({ keys: old.keys, next: old.next, fresh: new Set(), moved: new Set(), swaps: [], op: null } as Advance) : advanceHeap(old.keys, old.vals, cur, pending.get(a.id) ?? [], old.next);
      pending.delete(a.id);
      state.set(a.id, { keys: adv.keys, vals: cur, next: adv.next });
      here.set(a.id, { keys: adv.keys, fresh: adv.fresh, moved: adv.moved, swaps: adv.swaps, op: adv.op });
      maxSize.set(a.id, Math.max(maxSize.get(a.id) ?? 0, cur.length));
    }
    at.push(here.size ? here : undefined);
  });
  const plan: HeapPlan = { vars, at, maxSize };
  plans.set(trace, plan);
  return plan;
}

/** What the step did to a heap (for the explain line): the variable, the change and the swaps a sift made. */
export function heapChange(trace: Trace, stepIndex: number): { name: string; kind: 'push' | 'pop' | 'sift'; value: SVal; swaps: [SVal, SVal][] } | null {
  const plan = heapPlan(trace);
  const step = trace.steps[stepIndex];
  const here = plan?.at[stepIndex];
  if (!plan || !step || !here) return null;
  const idx = indexStep(step);
  for (const [name, raw] of Object.entries(step.vars)) {
    const how = plan.vars.get(name);
    const a = how && heapArray(resolve(raw, idx), idx, how.viaClass);
    const info = a && here.get(a.id);
    if (info?.op) return { name, kind: info.op.kind, value: info.op.value, swaps: info.swaps };
  }
  return null;
}

/* ---------- the view of one step ---------- */

export interface HeapItemView {
  /** identity across steps (animation key) */
  key: number;
  v: SVal;
  /** index in the backing array */
  i: number;
  x: number;
  y: number;
  top: boolean;
  /** pushed at this step */
  fresh: boolean;
  /** swapped by a sift at this step */
  moved: boolean;
}
export interface HeapView {
  type: 'heap';
  name: string;
  id: string;
  kind: HeapKind;
  size: number;
  items: HeapItemView[];
  /** parent index -> child index (positions are fixed, items move along them) */
  edges: { id: string; from: number; to: number }[];
  /** layout slots of the tree (from the largest the heap gets, so it does not jump as it grows) */
  slots: { x: number; y: number }[];
  width: number;
  depth: number;
  /** any item is an array: nodes are drawn wider */
  wide: boolean;
}
export interface HeapsAtStep {
  views: HeapView[];
  tagged: Set<string>;
}

export function buildHeaps(trace: Trace, stepIndex: number, step: Step, idx: Map<string, Composite>): HeapsAtStep {
  const out: HeapsAtStep = { views: [], tagged: new Set() };
  const plan = heapPlan(trace);
  const here = plan?.at[stepIndex];
  if (!plan || !here) return out;
  const done = new Set<string>();
  for (const [name, raw] of Object.entries(step.vars)) {
    const how = plan.vars.get(name);
    if (!how) continue;
    const a = heapArray(resolve(raw, idx), idx, how.viaClass);
    const info = a && here.get(a.id);
    if (!a || !info) continue;
    out.tagged.add(name);
    if (done.has(a.id)) continue;
    done.add(a.id);
    const xs = items(a, idx);
    const cap = Math.max(xs.length, Math.min(plan.maxSize.get(a.id) ?? 0, MAX_LAYOUT), 1);
    const kidsOf = (id: string) => [2 * +id + 1, 2 * +id + 2].filter((k) => k < cap).map(String);
    const layout = layoutTree(layoutRoots(['0'], kidsOf), 'inorder');
    const slots = Array.from({ length: cap }, (_, i) => layout.pos.get(String(i)) ?? { x: 0, y: 0 });
    out.views.push({
      type: 'heap',
      name,
      id: a.id,
      kind: how.kind,
      size: xs.length,
      items: xs.map((v, i) => ({ key: info.keys[i], v, i, x: slots[i].x, y: slots[i].y, top: i === 0, fresh: info.fresh.has(info.keys[i]), moved: info.moved.has(info.keys[i]) })),
      edges: xs.map((_, i) => ({ id: `e${i}`, from: (i - 1) >> 1, to: i })).filter((e) => e.to > 0),
      slots,
      width: layout.width,
      depth: layout.depth,
      wide: xs.some((x) => isComposite(x)),
    });
  }
  return out;
}
