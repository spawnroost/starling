import type { Composite, SVal, Step, Trace } from '../engine/types';
import { layoutRoots, layoutTree } from './trees';
import { indexStep, isComposite, resolve } from './values';

type Arr = Extract<Composite, { k: 'arr' }>;

export const PARENT_NAME = /^(parent|par|p|root|fa)$/i;
const AUX_NAME = /^(rank|size|sz)$/i;
const FIND_NAME = /^find$/i;

const isInt = (x: SVal): x is number => typeof x === 'number' && Number.isInteger(x);
const flatInts = (v: SVal | undefined, idx: Map<string, Composite>): Arr | null => {
  const r = v === undefined ? undefined : resolve(v, idx);
  return isComposite(r) && r.k === 'arr' && r.v.every((x) => !isComposite(x) && (x === undefined || typeof x === 'number')) ? r : null;
};
/** a parent array: every value is an index into the array itself */
export const isParentArray = (a: Arr): boolean => a.v.length > 0 && a.v.every((x) => isInt(x) && x >= 0 && x < a.v.length);

/** A union-find pair of the step: the parent array, plus the rank / size array next to it. */
interface Found {
  name: string;
  parent: Arr;
  /** instance field (`this.parent`) rather than a variable of its own */
  field: boolean;
  aux?: { name: string; arr: Arr };
}

/** The union-find structures visible at one step: variables named like a parent array, or an object with a `parent` field. */
function find(step: Step, idx: Map<string, Composite>, names: Set<string> | null): Found[] {
  const out: Found[] = [];
  for (const [name, raw] of Object.entries(step.vars)) {
    if (names && !names.has(name)) continue;
    const v = resolve(raw, idx);
    if (!isComposite(v)) continue;
    if (v.k === 'arr' && PARENT_NAME.test(name)) {
      const p = flatInts(v, idx);
      if (!p || (!names && !isParentArray(p))) continue;
      let aux: Found['aux'];
      for (const [n2, r2] of Object.entries(step.vars)) {
        const a = AUX_NAME.test(n2) ? flatInts(r2, idx) : null;
        if (a && a.v.length === p.v.length && a.id !== p.id) {
          aux = { name: n2, arr: a };
          break;
        }
      }
      out.push({ name, parent: p, field: false, aux });
    } else if (v.k === 'obj' && !('left' in v.v) && 'parent' in v.v) {
      const p = flatInts(v.v.parent, idx);
      if (!p || (!names && !isParentArray(p))) continue;
      const key = Object.keys(v.v).find((k) => AUX_NAME.test(k) && flatInts(v.v[k], idx)?.v.length === p.v.length);
      out.push({ name, parent: p, field: true, aux: key ? { name: key, arr: flatInts(v.v[key], idx)! } : undefined });
    }
  }
  return out;
}

/* ---------- trace-wide facts ---------- */

export interface ParentChange {
  i: number;
  from: number;
  to: number;
}
export interface DsuPlan {
  /** variables that are union-find structures */
  names: Set<string>;
  /** step -> parent array id -> entries that changed since the array was last seen */
  changes: (Map<string, ParentChange[]> | undefined)[];
}

const plans = new WeakMap<Trace, DsuPlan | null>();

/** Union-find structures of a trace: a parent array plus code that calls a function named `find` (null when there is none). Cached per trace. */
export function dsuPlan(trace: Trace): DsuPlan | null {
  if (plans.has(trace)) return plans.get(trace)!;
  const hasFind = (trace.hints.fns ?? []).some((f) => FIND_NAME.test(f));
  const names = new Set<string>();
  const idxs = trace.steps.map((s) => indexStep(s));
  if (hasFind) trace.steps.forEach((s, i) => find(s, idxs[i], null).forEach((f) => names.add(f.name)));
  if (!names.size) {
    plans.set(trace, null);
    return null;
  }
  const last = new Map<string, SVal[]>();
  const changes: DsuPlan['changes'] = [];
  trace.steps.forEach((s, i) => {
    const here = new Map<string, ParentChange[]>();
    for (const f of find(s, idxs[i], names)) {
      if (here.has(f.parent.id)) continue;
      const before = last.get(f.parent.id);
      const list: ParentChange[] = [];
      if (before) f.parent.v.forEach((x, k) => k < before.length && x !== before[k] && isInt(x) && isInt(before[k]) && list.push({ i: k, from: before[k] as number, to: x }));
      last.set(f.parent.id, f.parent.v);
      here.set(f.parent.id, list);
    }
    changes.push(here.size ? here : undefined);
  });
  const plan: DsuPlan = { names, changes };
  plans.set(trace, plan);
  return plan;
}

/** What the step did to a union-find: a union (a root got a parent) or a path compression. */
export function dsuChange(trace: Trace, stepIndex: number): { kind: 'union'; root: number; to: number } | { kind: 'compress'; i: number } | null {
  const plan = dsuPlan(trace);
  const here = plan?.changes[stepIndex];
  if (!here) return null;
  const all = [...here.values()].flat();
  const u = all.find((c) => c.from === c.i && c.to !== c.i);
  if (u) return { kind: 'union', root: u.i, to: u.to };
  const c = all.find((x) => x.from !== x.i);
  return c ? { kind: 'compress', i: c.i } : null;
}

/* ---------- the view of one step ---------- */

export interface DsuNodeView {
  id: string;
  x: number;
  y: number;
  root: boolean;
  /** rank / size of a root */
  label?: SVal;
}
export interface DsuEdgeView {
  id: string;
  from: string;
  to: string;
  /** `union`: the root that just got a parent; `compress`: a node that was pointed straight up */
  kind: 'plain' | 'union' | 'compress';
}
export interface DsuView {
  type: 'dsu';
  name: string;
  id: string;
  nodes: DsuNodeView[];
  edges: DsuEdgeView[];
  width: number;
  depth: number;
  /** parent[] cells */
  parent: { v: SVal; changed: boolean; root: boolean }[];
  components: number;
  auxName?: string;
  /** rank / size array contents */
  aux?: SVal[];
}
export interface DsuAtStep {
  views: DsuView[];
  tagged: Set<string>;
}

/** Index 0 of a 1-indexed parent array (`new Array(n + 1)`): a lone root at the end of the trace that nothing ever joined. */
function zeroUnused(trace: Trace, name: string, n: number): boolean {
  for (let k = trace.steps.length - 1; k >= 0; k--) {
    const st = trace.steps[k];
    const ix = indexStep(st);
    const hit = find(st, ix, null).find((f) => f.name === name);
    if (!hit) continue;
    const v = hit.parent.v;
    return v.length === n && n > 1 && v[0] === 0 && !v.some((x, i) => i > 0 && x === 0);
  }
  return false;
}

export function buildDsu(trace: Trace, stepIndex: number, step: Step, idx: Map<string, Composite>): DsuAtStep {
  const out: DsuAtStep = { views: [], tagged: new Set() };
  const plan = dsuPlan(trace);
  if (!plan) return out;
  for (const f of find(step, idx, plan.names)) {
    out.tagged.add(f.name);
    if (f.aux && !f.field) out.tagged.add(f.aux.name);
    const n = f.parent.v.length;
    if (!n) continue;
    const par = f.parent.v.map((x, i) => (isInt(x) && x >= 0 && x < n ? x : i)); // an unset entry counts as a root
    const kids = new Map<number, number[]>();
    par.forEach((p, i) => p !== i && (kids.get(p) ?? kids.set(p, []).get(p)!).push(i));
    const skip0 = zeroUnused(trace, f.name, n);
    const roots = par.map((p, i) => (p === i && !(skip0 && i === 0) ? i : -1)).filter((i) => i >= 0);
    const kidsOf = (id: string) => (kids.get(+id) ?? []).map(String);
    let rootIds = roots.map(String);
    let layout = layoutTree(layoutRoots(rootIds, kidsOf), 'leaves');
    // a parent cycle (a bug in the code) has no root: its nodes still get drawn
    for (let i = skip0 ? 1 : 0; i < n; i++) {
      if (layout.pos.has(String(i))) continue;
      rootIds = [...rootIds, String(i)];
      layout = layoutTree(layoutRoots(rootIds, kidsOf), 'leaves');
    }
    const changed = plan.changes[stepIndex]?.get(f.parent.id) ?? [];
    const changeOf = new Map(changed.map((c) => [c.i, c]));
    const nodes: DsuNodeView[] = [];
    par.forEach((p, i) => {
      const pos = layout.pos.get(String(i));
      if (pos) nodes.push({ id: String(i), x: pos.x, y: pos.y, root: p === i, ...(p === i && f.aux ? { label: f.aux.arr.v[i] } : {}) });
    });
    const edges: DsuEdgeView[] = [];
    par.forEach((p, i) => {
      if (p === i) return;
      const c = changeOf.get(i);
      edges.push({ id: `${i}>`, from: String(i), to: String(p), kind: c ? (c.from === i ? 'union' : 'compress') : 'plain' });
    });
    out.views.push({
      type: 'dsu',
      name: f.name,
      id: f.parent.id,
      nodes,
      edges,
      width: layout.width,
      depth: layout.depth,
      parent: f.parent.v.map((v, i) => ({ v, changed: changeOf.has(i), root: par[i] === i })),
      components: roots.length,
      ...(f.aux ? { auxName: f.aux.name, aux: f.aux.arr.v } : {}),
    });
  }
  return out;
}
