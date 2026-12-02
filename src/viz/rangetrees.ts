import type { Composite, Frame, RangeFn, SVal, Step, Trace } from '../engine/types';
import { layoutRoots, layoutTree } from './trees';
import { indexStep, isComposite, resolve } from './values';

type Arr = Extract<Composite, { k: 'arr' }>;

export const SEG_NAME = /^(seg|tree|st|segTree)$/i;
export const FEN_NAME = /^(bit|fenwick|tree|fw)$/i;
/** the most positions a drawn range tree has (a segment tree over 32 items has 63 nodes) */
export const MAX_N = 32;
const QUERY_VARS = /^(ql|qr|qL|qR|qlo|qhi|qleft|qright|queryLeft|queryRight|queryL|queryR)$/;
const UPDATE_PARAM = /^(idx|index|pos|position|val|value|delta|diff|newVal|newValue)$/i;
const POINTER_VAR = /^(i|idx|index|pos|x|p|j|k)$/;
const MAX_LOOKBACK = 800;

const cellish = (x: SVal) => typeof x === 'number' || x === null || x === undefined;
const flatNums = (v: SVal): v is Arr => isComposite(v) && v.k === 'arr' && v.v.length > 0 && v.v.every((x) => typeof x === 'number');
const pow2ceil = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(1, n)));
/** a segment tree array holds 2n (iterative), 4n or twice the next power of two items */
const segLength = (len: number, n: number) => len === 2 * n || len === 4 * n || len === 2 * pow2ceil(n);

/** `lowbit(i)`: the lowest set bit of i */
export const lowbit = (i: number): number => i & -i;

/* ---------- segment tree shape ---------- */

export interface SegShape {
  i: number;
  l: number;
  r: number;
  kids: [number, number] | null;
}

/**
 * The nodes of the standard recursion over [lo, hi]: node i covers [l, r], its children cover [l, mid] and [mid+1, r]
 * (children 2i, 2i+1 when the root is node 1, 2i+1, 2i+2 when it is node 0). Nodes past `limit` (the array length) are left out.
 */
export function segShape(root: 0 | 1, lo: number, hi: number, limit: number): SegShape[] {
  const out: SegShape[] = [];
  const make = (i: number, l: number, r: number) => {
    if (i >= limit || l > r) return;
    const at = out.length;
    out.push({ i, l, r, kids: null });
    if (l === r) return;
    const m = Math.floor((l + r) / 2);
    const a = root === 0 ? 2 * i + 1 : 2 * i;
    make(a, l, m);
    make(a + 1, m + 1, r);
    if (a + 1 < limit) out[at].kids = [a, a + 1];
  };
  make(root, lo, hi);
  return out;
}

/** Does node i cover [l, r] fully inside the query range, only partly, or not at all? */
export const coverage = (l: number, r: number, ql: number, qr: number): 'full' | 'partial' | null => (l >= ql && r <= qr ? 'full' : r < ql || l > qr ? null : 'partial');

/* ---------- trace-wide facts ---------- */

export interface SegPlan {
  kind: 'segment';
  name: string;
  /** items the tree covers */
  n: number;
  root: 0 | 1;
  lo: number;
  hi: number;
  shape: SegShape[];
  fns: RangeFn[];
}
export interface FenPlan {
  kind: 'fenwick';
  name: string;
  n: number;
  /** the array the tree is built over, when one is in scope */
  base?: string;
  /** variables the code takes `i & -i` of: the walking index */
  walkers: string[];
}
export interface RangePlan {
  vars: Map<string, SegPlan | FenPlan>;
}
const plans = new WeakMap<Trace, RangePlan | null>();

const argNum = (f: Frame, i: number): number => {
  const a = f.args?.[i];
  return a === undefined || a.trim() === '' ? NaN : Number(a);
};

/** The root call of the recursion: node 0 or 1 covering exactly n items. */
const roots = new WeakMap<Trace, Map<number, { root: 0 | 1; lo: number; hi: number } | null>>();
function findRoot(trace: Trace, n: number): { root: 0 | 1; lo: number; hi: number } | null {
  let m = roots.get(trace);
  if (!m) roots.set(trace, (m = new Map()));
  if (!m.has(n)) m.set(n, scanRoot(trace, n));
  return m.get(n)!;
}
function scanRoot(trace: Trace, n: number): { root: 0 | 1; lo: number; hi: number } | null {
  const fns = trace.hints.rangeFns ?? [];
  for (const step of trace.steps)
    for (const f of step.stack) {
      const rf = fns.find((x) => x.fn === f.fn);
      if (!rf) continue;
      const node = argNum(f, rf.node);
      const lo = argNum(f, rf.lo);
      const hi = argNum(f, rf.hi);
      if ((node === 0 || node === 1) && Number.isInteger(lo) && Number.isInteger(hi) && hi - lo + 1 === n) return { root: node, lo, hi };
    }
  return null;
}

/** Segment trees and Fenwick trees of a trace (null when there are none). Cached per trace. */
export function rangePlan(trace: Trace): RangePlan | null {
  if (plans.has(trace)) return plans.get(trace)!;
  const hints = trace.hints;
  const wantSeg = (hints.rangeFns?.length ?? 0) > 0;
  const wantFen = (hints.lowbit?.length ?? 0) > 0;
  const vars = new Map<string, SegPlan | FenPlan>();
  if (wantSeg || wantFen) {
    for (const step of trace.steps) {
      const idx = indexStep(step);
      const entries = Object.entries(step.vars).map(([k, raw]) => [k, resolve(raw, idx)] as const);
      for (const [name, v] of entries) {
        if (vars.has(name) || !isComposite(v) || v.k !== 'arr' || !v.v.every(cellish)) continue;
        const len = v.v.length;
        const others = entries.filter(([k, x]) => k !== name && flatNums(x) && x.id !== v.id);
        const ints = entries.filter(([, x]) => typeof x === 'number' && Number.isInteger(x) && x > 0);
        if (wantSeg && SEG_NAME.test(name)) {
          const n = [...others.map(([, x]) => (x as Arr).v.length), ...ints.map(([, x]) => x as number)].find((m) => m >= 2 && m <= MAX_N && segLength(len, m));
          const root = n === undefined ? null : findRoot(trace, n);
          if (n !== undefined && root) {
            vars.set(name, { kind: 'segment', name, n, root: root.root, lo: root.lo, hi: root.hi, shape: segShape(root.root, root.lo, root.hi, len), fns: hints.rangeFns! });
            continue;
          }
        }
        if (wantFen && FEN_NAME.test(name) && len >= 2 && len - 1 <= MAX_N) {
          const base = others.find(([, x]) => (x as Arr).v.length === len - 1)?.[0];
          const n = len - 1;
          if (base || ints.some(([, x]) => x === n)) vars.set(name, { kind: 'fenwick', name, n, base, walkers: hints.lowbit! });
        }
      }
    }
  }
  const plan = vars.size ? { vars } : null;
  plans.set(trace, plan);
  return plan;
}

/* ---------- the view of one step ---------- */

export interface SegNodeView {
  i: number;
  l: number;
  r: number;
  value: SVal;
  /** has a value written (not the initial 0 / empty slot) */
  built: boolean;
  x: number;
  y: number;
  /** on the call stack: the query / update path */
  path: boolean;
  /** the node of the innermost call */
  cur: boolean;
  /** how the current query's range covers it (only nodes visited by that query) */
  cover: 'full' | 'partial' | null;
  changed: boolean;
}
export interface SegTreeView {
  type: 'segtree';
  name: string;
  id: string;
  n: number;
  nodes: SegNodeView[];
  edges: { id: string; from: number; to: number }[];
  width: number;
  depth: number;
  query?: [number, number];
}
export interface FenwickView {
  type: 'fenwick';
  name: string;
  id: string;
  n: number;
  /** the array the tree is built over, indexes 1..n */
  base?: SVal[];
  /** tree[1..n] */
  values: SVal[];
  changed: boolean[];
  /** the walking index now, and the indexes it has visited in this call */
  cur?: number;
  walker?: string;
  trail: number[];
  /** bracket level of each index: log2(lowbit) */
  levels: number[];
}
export interface RangeAtStep {
  views: (SegTreeView | FenwickView)[];
  tagged: Set<string>;
}

const rangeFrames = (step: Step, fns: RangeFn[]) => step.stack.filter((f) => fns.some((x) => x.fn === f.fn));

function segQuery(step: Step, fns: RangeFn[]): [number, number] | undefined {
  const frames = rangeFrames(step, fns);
  const f = frames[0];
  const rf = f && fns.find((x) => x.fn === f.fn);
  if (f && rf) {
    const extra = rf.params.map((p, i) => ({ p, v: argNum(f, i) })).filter((_, i) => i !== rf.node && i !== rf.lo && i !== rf.hi);
    if (extra.length && !extra.some((e) => UPDATE_PARAM.test(e.p))) {
      const nums = extra.filter((e) => Number.isFinite(e.v));
      if (nums.length >= 2) return [Math.min(nums[0].v, nums[1].v), Math.max(nums[0].v, nums[1].v)];
    }
  }
  const names = Object.entries(step.vars).filter(([k, x]) => QUERY_VARS.test(k) && typeof x === 'number');
  const lo = names.find(([k]) => /^(ql|qL|qlo|qleft|queryLeft|queryL)$/.test(k));
  const hi = names.find(([k]) => /^(qr|qR|qhi|qright|queryRight|queryR)$/.test(k));
  return lo && hi ? [Math.min(lo[1] as number, hi[1] as number), Math.max(lo[1] as number, hi[1] as number)] : undefined;
}

function buildSeg(trace: Trace, stepIndex: number, step: Step, plan: SegPlan, arr: Arr, changed: Set<string>): SegTreeView | null {
  const kidsOf = (id: string) => {
    const s = plan.shape.find((x) => x.i === +id);
    return s?.kids ? [String(s.kids[0]), String(s.kids[1])] : [];
  };
  const layout = layoutTree(layoutRoots([String(plan.root)], kidsOf), 'leaves');
  const query = segQuery(step, plan.fns);
  // the nodes this call and its subcalls have visited so far (the stack, and what already returned)
  const rootFrame = rangeFrames(step, plan.fns)[0];
  const path = new Set<number>();
  const visited = new Set<number>();
  const nodeOf = (f: Frame, live: boolean): number => {
    const rf = plan.fns.find((x) => x.fn === f.fn)!;
    const fromVars = live ? step.vars[rf.params[rf.node]] : undefined;
    return typeof fromVars === 'number' ? fromVars : argNum(f, rf.node);
  };
  const top = step.stack.at(-1);
  for (const f of rangeFrames(step, plan.fns)) {
    const node = nodeOf(f, f === top);
    if (Number.isFinite(node)) {
      path.add(node);
      visited.add(node);
    }
  }
  if (rootFrame)
    for (let j = stepIndex - 1; j >= 0 && j >= stepIndex - MAX_LOOKBACK; j--) {
      const s = trace.steps[j];
      if (!s.stack.some((f) => f.id === rootFrame.id)) break;
      for (const f of rangeFrames(s, plan.fns)) {
        const node = nodeOf(f, false);
        if (Number.isFinite(node)) visited.add(node);
      }
    }
  const curNode = top && plan.fns.some((x) => x.fn === top.fn) ? nodeOf(top, true) : NaN;
  const nodes = plan.shape.map<SegNodeView>((s) => {
    const p = layout.pos.get(String(s.i)) ?? { x: 0, y: 0 };
    const value = arr.v[s.i];
    return {
      i: s.i,
      l: s.l,
      r: s.r,
      value,
      built: value !== 0 && value !== null && value !== undefined,
      x: p.x,
      y: p.y,
      path: path.has(s.i),
      cur: s.i === curNode,
      cover: query && visited.has(s.i) ? coverage(s.l, s.r, query[0], query[1]) : null,
      changed: changed.has(`${arr.id}:${s.i}`),
    };
  });
  const edges = plan.shape.flatMap((s) => (s.kids ? s.kids.map((k, c) => ({ id: `e${s.i}:${c}`, from: s.i, to: k })) : []));
  return { type: 'segtree', name: plan.name, id: `seg:${plan.name}`, n: plan.n, nodes, edges, width: layout.width, depth: layout.depth, ...(query ? { query } : {}) };
}

function buildFen(trace: Trace, stepIndex: number, step: Step, plan: FenPlan, arr: Arr, idx: Map<string, Composite>, changed: Set<string>): FenwickView {
  const n = plan.n;
  const baseRaw = plan.base ? resolve(step.vars[plan.base] ?? null, idx) : null;
  const base = isComposite(baseRaw) && baseRaw.k === 'arr' && baseRaw.v.length === n ? baseRaw.v : undefined;
  const inRange = (x: SVal): x is number => typeof x === 'number' && Number.isInteger(x) && x >= 1 && x <= n;
  const pick = (s: Step): [string, number] | undefined => {
    for (const w of [...plan.walkers, ...Object.keys(s.vars).filter((k) => POINTER_VAR.test(k))]) {
      const v = s.vars[w];
      if (inRange(v)) return [w, v];
    }
    return undefined;
  };
  const here = pick(step);
  const trail: number[] = [];
  const frame = step.stack.at(-1);
  if (here) {
    trail.push(here[1]);
    for (let j = stepIndex - 1; j >= 0 && j >= stepIndex - MAX_LOOKBACK; j--) {
      const s = trace.steps[j];
      if (s.stack.at(-1)?.id !== frame?.id) break;
      const v = s.vars[here[0]];
      if (v === trail[0]) continue;
      // only real hops of the walk (i += i & -i, i -= i & -i): an index before `i++` is not a tree index
      if (inRange(v) && (trail[0] === v + lowbit(v) || trail[0] === v - lowbit(v))) trail.unshift(v);
      else break;
    }
  }
  return {
    type: 'fenwick',
    name: plan.name,
    id: `fen:${plan.name}`,
    n,
    ...(base ? { base } : {}),
    values: arr.v.slice(1, n + 1),
    changed: arr.v.slice(1, n + 1).map((_, k) => changed.has(`${arr.id}:${k + 1}`)),
    ...(here ? { cur: here[1], walker: here[0] } : {}),
    trail,
    levels: arr.v.slice(1, n + 1).map((_, k) => Math.log2(lowbit(k + 1))),
  };
}

export function buildRangeTrees(trace: Trace, stepIndex: number, step: Step, idx: Map<string, Composite>, changed: Set<string>): RangeAtStep {
  const out: RangeAtStep = { views: [], tagged: new Set() };
  const plan = rangePlan(trace);
  if (!plan) return out;
  for (const [name, p] of plan.vars) {
    const raw = step.vars[name];
    const arr = raw === undefined ? null : resolve(raw, idx);
    if (!isComposite(arr) || arr.k !== 'arr') continue;
    const v = p.kind === 'segment' ? buildSeg(trace, stepIndex, step, p, arr, changed) : buildFen(trace, stepIndex, step, p, arr, idx, changed);
    if (!v) continue;
    out.views.push(v);
    out.tagged.add(name);
  }
  return out;
}
