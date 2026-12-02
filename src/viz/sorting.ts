import type { Composite, SVal, Trace } from '../engine/types';
import { indexStep, isComposite, resolve } from './values';

type Arr = Extract<Composite, { k: 'arr' }>;

/** the most items a bars card draws */
export const MAX_BARS = 64;
const SORT_ARRAY = /^(arr|nums|a)$/;
const SORT_FN = /sort/i;

const isNum = (x: SVal): x is number => typeof x === 'number' && Number.isFinite(x);

/** A flat array of finite numbers, 2..MAX_BARS items (what sorting bars can draw). */
export function numericArray(v: SVal): v is Arr {
  return isComposite(v) && v.k === 'arr' && v.v.length > 0 && v.v.length <= MAX_BARS && v.v.every(isNum);
}

/* ---------- identity of bars across steps ---------- */

/** keys that dropped out of the array (an overwritten value) and may come back: key -> its value and age in states */
export type KeyPool = Map<number, { v: number; age: number }>;
const POOL_STATES = 3;

/**
 * Follow each item of a numeric array from one snapshot to the next: a position that kept its value keeps its key, the
 * rest take the key of the nearest unclaimed item of equal value (a swap moves two keys), and a value nobody had takes a
 * key that was lost a moment ago (the temp of `tmp = a[i]; a[i] = a[j]; a[j] = tmp`), or gets a new one. When a write
 * duplicates a value (`a[i] = a[j]`), the copy that is still there in the next state keeps the key, so the bar moves.
 */
export function advanceKeys(prevKeys: number[], prevVals: number[], cur: number[], nextKey: number, nextVals?: number[], pool: KeyPool = new Map()): { keys: number[]; next: number } {
  const keys = new Array<number>(cur.length).fill(-1);
  const taken = new Set<number>();
  const unchanged = (i: number) => i < prevVals.length && prevVals[i] === cur[i];
  const stays = (i: number) => !nextVals || nextVals[i] === cur[i];
  cur.forEach((x, i) => {
    if (!unchanged(i)) return;
    const rival = stays(i) ? -1 : cur.findIndex((y, j) => j !== i && y === x && !unchanged(j) && stays(j));
    if (rival >= 0) return;
    keys[i] = prevKeys[i];
    taken.add(i);
  });
  let next = nextKey;
  // written positions first: a position that gave its key up to a copy must not take it straight back
  const order = cur.map((_, i) => i).sort((a, b) => Number(unchanged(a)) - Number(unchanged(b)) || a - b);
  for (const i of order) {
    const x = cur[i];
    if (keys[i] >= 0) continue;
    let best = -1;
    for (let j = 0; j < prevVals.length; j++) if (!taken.has(j) && prevVals[j] === x && (best < 0 || Math.abs(j - i) < Math.abs(best - i))) best = j;
    if (best >= 0) {
      taken.add(best);
      keys[i] = prevKeys[best];
      continue;
    }
    const back = [...pool].find(([, e]) => e.v === x);
    if (back) {
      pool.delete(back[0]);
      keys[i] = back[0];
    } else keys[i] = next++;
  }
  for (const e of pool.values()) e.age++;
  for (const [k, e] of pool) if (e.age > POOL_STATES) pool.delete(k);
  const kept = new Set(keys);
  prevKeys.forEach((k, j) => !kept.has(k) && pool.set(k, { v: prevVals[j], age: 0 }));
  return { keys, next };
}

/* ---------- trace-wide facts ---------- */

export interface SortArray {
  id: string;
  /** step index -> bar keys at that step (steps where the array is visible) */
  keys: Map<number, number[]>;
  min: number;
  max: number;
  /** per position: the first step from which it never changes again */
  settledFrom: number[];
  /** the array ends the trace in ascending or descending order */
  sortedAtEnd: boolean;
}
export interface SortPlan {
  /** variable names holding a sorting array */
  names: Set<string>;
  arrays: Map<string, SortArray>;
}
const plans = new WeakMap<Trace, SortPlan | null>();

const sameMultiset = (a: number[], b: number[]) => {
  if (a.length !== b.length) return false;
  const x = [...a].sort((p, q) => p - q);
  const y = [...b].sort((p, q) => p - q);
  return x.every((n, i) => n === y[i]);
};
const ordered = (a: number[]) => a.every((x, i) => i === 0 || a[i - 1] <= x) || a.every((x, i) => i === 0 || a[i - 1] >= x);

/**
 * Arrays the code sorts in place: numbers, written by index across steps (same array, same length), ending up a
 * rearrangement of what they started as, in code that has nested loops or recursion, or inside a function named like `sort`
 * (with the array called arr / nums / a). Cached per trace.
 */
export function sortingPlan(trace: Trace): SortPlan | null {
  if (plans.has(trace)) return plans.get(trace)!;
  type Seen = { names: Set<string>; states: { step: number; vals: number[] }[]; sortFn: boolean; ok: boolean };
  const seen = new Map<string, Seen>();
  trace.steps.forEach((step, si) => {
    const idx = indexStep(step);
    const inSortFn = step.stack.some((f) => SORT_FN.test(f.fn));
    for (const [name, raw] of Object.entries(step.vars)) {
      const v = resolve(raw, idx);
      if (!isComposite(v) || v.k !== 'arr') continue;
      const s = seen.get(v.id) ?? seen.set(v.id, { names: new Set(), states: [], sortFn: false, ok: true }).get(v.id)!;
      if (!numericArray(v)) {
        s.ok = false;
        continue;
      }
      s.names.add(name);
      if (inSortFn && SORT_ARRAY.test(name)) s.sortFn = true;
      const last = s.states.at(-1);
      if (last?.step === si) continue; // a second name for the same array
      if (last && last.vals.length !== v.v.length) s.ok = false;
      s.states.push({ step: si, vals: v.v as number[] });
    }
  });
  const shape = !!trace.hints.nestedLoops || (trace.hints.recursive?.length ?? 0) > 0;
  const arrays = new Map<string, SortArray>();
  const names = new Set<string>();
  for (const [id, s] of seen) {
    if (!s.ok || s.states.length < 2 || s.states[0].vals.length < 2) continue;
    const first = s.states[0].vals;
    const last = s.states.at(-1)!.vals;
    const written = s.states.some((st, i) => i > 0 && st.vals.some((x, p) => x !== s.states[i - 1].vals[p]));
    if (!written || !(shape || s.sortFn) || !sameMultiset(first, last)) continue;
    // follow the items, find the settled positions and the value range
    const keys = new Map<number, number[]>();
    let cur = first.map((_, i) => i);
    let next = first.length;
    let prev = first;
    const pool: KeyPool = new Map();
    const settledFrom = first.map(() => 0);
    let min = Infinity;
    let max = -Infinity;
    s.states.forEach((st, i) => {
      if (i > 0) {
        const adv = advanceKeys(cur, prev, st.vals, next, s.states[i + 1]?.vals, pool);
        cur = adv.keys;
        next = adv.next;
        st.vals.forEach((x, p) => x !== prev[p] && (settledFrom[p] = st.step));
      }
      keys.set(st.step, cur);
      prev = st.vals;
      for (const x of st.vals) {
        min = Math.min(min, x);
        max = Math.max(max, x);
      }
    });
    arrays.set(id, { id, keys, min, max, settledFrom, sortedAtEnd: ordered(last) });
    for (const n of s.names) names.add(n);
  }
  const plan = arrays.size ? { names, arrays } : null;
  plans.set(trace, plan);
  return plan;
}

/* ---------- bars of one step ---------- */

export interface BarsInfo {
  /** identity of each bar (animation key) */
  keys: number[];
  /** value range of the whole trace (so heights never jump), always including 0 */
  lo: number;
  hi: number;
  /** positions that will not change again for the rest of the trace (only for a detected sort that ends sorted) */
  settled: boolean[];
}

const ranges = new WeakMap<Trace, Map<string, [number, number]>>();
/** The smallest and largest value a variable's numeric array ever held. */
export function valueRange(trace: Trace, name: string): [number, number] {
  let m = ranges.get(trace);
  if (!m) ranges.set(trace, (m = new Map()));
  const hit = m.get(name);
  if (hit) return hit;
  let lo = Infinity;
  let hi = -Infinity;
  for (const step of trace.steps) {
    const v = step.vars[name];
    if (!isComposite(v) || v.k !== 'arr') continue;
    for (const x of v.v) if (isNum(x)) {
      lo = Math.min(lo, x);
      hi = Math.max(hi, x);
    }
  }
  const out: [number, number] = lo <= hi ? [lo, hi] : [0, 1];
  m.set(name, out);
  return out;
}

/** The bars of a numeric array at a step: identity keys, the scale and which positions are settled. */
export function barsAt(trace: Trace, stepIndex: number, name: string, arr: Arr): BarsInfo {
  const plan = sortingPlan(trace);
  const sa = plan?.arrays.get(arr.id);
  const [vlo, vhi] = sa ? [sa.min, sa.max] : valueRange(trace, name);
  const lo = Math.min(0, vlo);
  const hi = Math.max(0, vhi) === lo ? lo + 1 : Math.max(0, vhi);
  const keys = sa?.keys.get(stepIndex);
  return {
    keys: keys && keys.length === arr.v.length ? keys : arr.v.map((_, i) => i),
    lo,
    hi,
    settled: arr.v.map((_, p) => !!sa && sa.sortedAtEnd && stepIndex >= sa.settledFrom[p]),
  };
}
