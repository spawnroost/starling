import type { Composite, SVal, Step, Trace } from '../engine/types';
import type { Tag } from './lists';
import { indexStep, isComposite, resolve } from './values';

/** arrays with these names (any array of [start, end] pairs that is a parameter, too) are drawn as intervals */
export const INTERVAL_NAME = /intervals|meetings|merged|res|result|ans|out|events/i;
const PAIR_NAME = /^(cur|curr|current|last|prev|previous|interval|iv)$/i;
const SWEEP_NAME = /^(end|time|t|x|sweep)$/i;

/** parameters with these names are boards / graphs, even when they happen to be ascending pairs */
const NOT_INTERVALS = /^(grid|board|matrix|mat|g|dp|edges|adj|graph|neighbors|points|cells)$/i;

const num = (x: SVal): x is number => typeof x === 'number' && Number.isFinite(x);

export interface Pair {
  /** id of the [start, end] array (stable while the pair is edited in place) */
  id: string;
  s: number;
  e: number;
}

/** `[[1,3],[2,6]]`: at least one pair, all numeric with start <= end (null otherwise). */
export function pairsOf(v: SVal, idx: Map<string, Composite>): Pair[] | null {
  if (!isComposite(v) || v.k !== 'arr' || !v.v.length) return null;
  const out: Pair[] = [];
  for (const raw of v.v) {
    const p = resolve(raw, idx);
    if (!isComposite(p) || p.k !== 'arr' || p.v.length !== 2 || !num(p.v[0]) || !num(p.v[1]) || p.v[0] > p.v[1]) return null;
    out.push({ id: p.id, s: p.v[0], e: p.v[1] });
  }
  return out;
}

/** A single `[start, end]` value (the `cur` / `last` pair). */
export function pairValue(v: SVal, idx: Map<string, Composite>): Pair | null {
  const p = resolve(v, idx);
  return isComposite(p) && p.k === 'arr' && p.v.length === 2 && num(p.v[0]) && num(p.v[1]) && p.v[0] <= p.v[1] ? { id: p.id, s: p.v[0], e: p.v[1] } : null;
}

/* ---------- trace-wide facts ---------- */

export interface IntervalPlan {
  /** lane variables, in order of first appearance */
  names: string[];
  /** the axis: the smallest start and largest end any lane ever held */
  min: number;
  max: number;
}
const plans = new WeakMap<Trace, IntervalPlan | null>();

/** Interval variables of a trace and one axis for all steps (null when there are none). Cached per trace. */
export function intervalPlan(trace: Trace): IntervalPlan | null {
  if (plans.has(trace)) return plans.get(trace)!;
  const ok = new Map<string, boolean>(); // name -> every non-empty state was a list of pairs
  const seen = new Set<string>();
  const range = new Map<string, [number, number]>();
  for (const step of trace.steps) {
    const idx = indexStep(step);
    for (const [name, raw] of Object.entries(step.vars)) {
      if (!INTERVAL_NAME.test(name) && !(trace.params.includes(name) && !NOT_INTERVALS.test(name))) continue;
      const v = resolve(raw, idx);
      if (!isComposite(v) || v.k !== 'arr' || !v.v.length) continue;
      const ps = pairsOf(v, idx);
      if (!ps) {
        ok.set(name, false);
        continue;
      }
      if (!ok.has(name)) ok.set(name, true);
      if (!seen.has(name)) seen.add(name);
      const r = range.get(name) ?? ([Infinity, -Infinity] as [number, number]);
      for (const p of ps) {
        r[0] = Math.min(r[0], p.s);
        r[1] = Math.max(r[1], p.e);
      }
      range.set(name, r);
    }
  }
  const names = [...seen].filter((n) => ok.get(n));
  let plan: IntervalPlan | null = null;
  if (names.length) {
    const min = Math.min(...names.map((n) => range.get(n)![0]));
    const max = Math.max(...names.map((n) => range.get(n)![1]));
    plan = { names, min, max: max === min ? min + 1 : max };
  }
  plans.set(trace, plan);
  return plan;
}

/* ---------- the view of one step ---------- */

export interface IntervalBar {
  id: string;
  s: number;
  e: number;
  /** stacking row within the lane */
  row: number;
  /** under the pointer / held by `cur`, `last`... */
  active: boolean;
  /** one of two overlapping bars being compared */
  compare: boolean;
  tags: Tag[];
}
export interface IntervalLane {
  name: string;
  rows: number;
  bars: IntervalBar[];
}
export interface IntervalsView {
  type: 'intervals';
  name: string;
  id: string;
  min: number;
  max: number;
  ticks: number[];
  lanes: IntervalLane[];
  sweep?: { name: string; value: number };
}
export interface IntervalsAtStep {
  view: IntervalsView | null;
  tagged: Set<string>;
}

/** Greedy row packing: each bar goes in the first row whose last bar ended before it starts (closed intervals: touching bars share no row). */
export function packRows(bars: { s: number; e: number }[]): number[] {
  const order = bars.map((_, i) => i).sort((a, b) => bars[a].s - bars[b].s || bars[a].e - bars[b].e || a - b);
  const ends: number[] = [];
  const rows = new Array<number>(bars.length).fill(0);
  for (const i of order) {
    let r = ends.findIndex((end) => end < bars[i].s);
    if (r < 0) r = ends.length;
    ends[r] = bars[i].e;
    rows[i] = r;
  }
  return rows;
}

/** Axis ticks: whole numbers, at most about 12 of them. */
export function axisTicks(min: number, max: number): number[] {
  const span = Math.max(1, Math.ceil(max) - Math.floor(min));
  const stepBy = Math.max(1, Math.ceil(span / 12));
  const out: number[] = [];
  for (let t = Math.floor(min); t <= Math.ceil(max); t += stepBy) out.push(t);
  return out;
}

const overlap = (a: { s: number; e: number }, b: { s: number; e: number }) => Math.max(a.s, b.s) <= Math.min(a.e, b.e);

export function buildIntervals(trace: Trace, step: Step, idx: Map<string, Composite>, colors: Record<string, number>): IntervalsAtStep {
  const out: IntervalsAtStep = { view: null, tagged: new Set() };
  const plan = intervalPlan(trace);
  if (!plan) return out;
  const hints = trace.hints;
  const lanes: IntervalLane[] = [];
  const seenArr = new Set<string>();
  for (const name of plan.names) {
    const raw = step.vars[name];
    if (raw === undefined) continue;
    const v = resolve(raw, idx);
    if (!isComposite(v) || v.k !== 'arr') continue;
    out.tagged.add(name);
    if (seenArr.has(v.id)) continue;
    seenArr.add(v.id);
    const ps = pairsOf(v, idx) ?? [];
    const rows = packRows(ps);
    lanes.push({ name, rows: ps.length ? Math.max(...rows) + 1 : 1, bars: ps.map((p, i) => ({ ...p, row: rows[i], active: false, compare: false, tags: [] })) });
  }
  if (!lanes.length) return out;

  // highlights: the bar a pointer index is on, and the bar a `cur` / `last` pair variable holds
  const hl: IntervalBar[] = [];
  for (const [name, raw] of Object.entries(step.vars)) {
    const v = resolve(raw, idx);
    if (typeof v === 'number' && Number.isInteger(v)) {
      for (const lane of lanes) {
        const target = hints.indexOf[name] === lane.name || (hints.indexOfAll[name] ?? []).includes(lane.name);
        const bar = target ? lane.bars[v] : undefined;
        if (!bar) continue;
        bar.tags.push({ name, color: colors[name] ?? 1 });
        if (!bar.active) hl.push(bar);
        bar.active = true;
      }
    } else if (PAIR_NAME.test(name)) {
      const p = pairValue(v, idx);
      if (!p) continue;
      const bar = lanes.flatMap((l) => l.bars).find((b) => b.id === p.id) ?? lanes.flatMap((l) => l.bars).find((b) => b.s === p.s && b.e === p.e);
      if (!bar) continue;
      out.tagged.add(name);
      bar.tags.push({ name, color: colors[name] ?? 1 });
      if (!bar.active) hl.push(bar);
      bar.active = true;
    }
  }
  // `for (const [start, end] of intervals)`: the bar whose bounds the two vars hold
  if (!hl.length) {
    const sv = Object.entries(step.vars).find(([k, x]) => /^(start|s)$/i.test(k) && num(x));
    const ev = Object.entries(step.vars).find(([k, x]) => /^(end|e)$/i.test(k) && num(x));
    const bar = sv && ev ? lanes[0].bars.find((b) => b.s === sv[1] && b.e === ev[1]) : undefined;
    if (bar) {
      bar.active = true;
      hl.push(bar);
    }
  }
  if (hl.length >= 2 && overlap(hl[0], hl[1])) for (const b of hl.slice(0, 2)) b.compare = true;

  let sweep: IntervalsView['sweep'];
  for (const [name, v] of Object.entries(step.vars)) {
    if (SWEEP_NAME.test(name) && num(v) && v >= plan.min && v <= plan.max) {
      sweep = { name, value: v };
      break;
    }
  }
  out.view = { type: 'intervals', name: lanes[0].name, id: `iv:${lanes[0].name}`, min: plan.min, max: plan.max, ticks: axisTicks(plan.min, plan.max), lanes, ...(sweep ? { sweep } : {}) };
  return out;
}
