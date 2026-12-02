import { describe, expect, it } from 'vitest';
import { runTrace } from '../engine/run';
import type { Composite, SVal, Trace } from '../engine/types';
import { problems } from '../problems';
import { buildView, pointerColors } from './infer';
import type { View } from './infer';
import { axisTicks, intervalPlan, packRows, pairValue, pairsOf } from './intervals';
import type { IntervalsView } from './intervals';
import { indexStep } from './values';

const example = (slug: string) => problems.find((p) => p.slug === slug)!;
const viewAt = (t: Trace, i: number): View => buildView(t, i, pointerColors(t));
const ivIn = (v: View) => v.items.find((i): i is IntervalsView => i.type === 'intervals');
const pair = (id: string, a: SVal, b: SVal): SVal => ({ k: 'arr', id, v: [a, b] });
const list = (id: string, v: SVal[]): SVal => ({ k: 'arr', id, v });
const idxOf = (v: SVal): Map<string, Composite> => indexStep({ line: 1, vars: { v }, stack: [] });

describe('pairsOf / pairValue', () => {
  it('numeric [start, end] pairs with start <= end', () => {
    const v = list('o1', [pair('o2', 1, 3), pair('o3', 2, 2)]);
    expect(pairsOf(v, idxOf(v))).toEqual([{ id: 'o2', s: 1, e: 3 }, { id: 'o3', s: 2, e: 2 }]);
  });
  it('rejects empty lists, wrong lengths, reversed pairs, non-numbers', () => {
    for (const v of [list('o1', []), list('o1', [pair('o2', 3, 1)]), list('o1', [pair('o2', 'a', 'b')]), list('o1', [list('o2', [1, 2, 3])]), list('o1', [1, 2])]) expect(pairsOf(v, idxOf(v))).toBeNull();
  });
  it('a single pair value, and refs resolve', () => {
    const p = pair('o2', 4, 9);
    const holder = list('o1', [p, { k: 'ref', id: 'o2' }]);
    expect(pairsOf(holder, idxOf(holder))!.map((x) => x.id)).toEqual(['o2', 'o2']);
    expect(pairValue(p, idxOf(p))).toEqual({ id: 'o2', s: 4, e: 9 });
    expect(pairValue(list('o3', [1]), new Map())).toBeNull();
  });
});

describe('packRows / axisTicks', () => {
  it('overlapping bars stack, disjoint bars share a row, touching closed intervals overlap', () => {
    expect(packRows([{ s: 1, e: 3 }, { s: 2, e: 6 }, { s: 8, e: 10 }])).toEqual([0, 1, 0]);
    expect(packRows([{ s: 1, e: 4 }, { s: 4, e: 5 }])).toEqual([0, 1]);
    expect(packRows([])).toEqual([]);
  });
  it('whole-number ticks, at most about a dozen', () => {
    expect(axisTicks(0, 4)).toEqual([0, 1, 2, 3, 4]);
    const t = axisTicks(0, 100);
    expect(t.length).toBeLessThanOrEqual(13);
    expect(t[0]).toBe(0);
  });
});

describe('detection', () => {
  it('a name that matches, or any parameter, qualifies; other arrays of pairs do not', () => {
    const a = runTrace('function f(intervals) { return intervals.length; }', 'intervals = [[1, 2], [3, 4]]');
    expect(intervalPlan(a)!.names).toEqual(['intervals']);
    const b = runTrace('function f(xs) { return xs.length; }', 'xs = [[1, 2], [3, 4]]');
    expect(intervalPlan(b)!.names).toEqual(['xs']);
    const c = runTrace('function f() { const pts = [[1, 2], [3, 4]]; return pts.length; }', '');
    expect(intervalPlan(c)).toBeNull();
  });
  it('boards and edge lists passed as parameters stay grids / graphs', () => {
    expect(intervalPlan(runTrace('function f(grid) { return grid.length; }', 'grid = [[1, 2], [3, 4]]'))).toBeNull();
    expect(intervalPlan(runTrace('function f(edges) { return edges.length; }', 'edges = [[0, 1], [1, 2]]'))).toBeNull();
  });
  it('an array that is ever a non-pair is not intervals', () => {
    const t = runTrace('function f() { const res = []; res.push([1, 2]); res.push(5); return res; }', '');
    expect(intervalPlan(t)).toBeNull();
  });
  it('an interval array is drawn as intervals, not as a grid / graph / JSON', () => {
    const t = runTrace('function f(intervals) { const n = intervals.length; return n; }', 'intervals = [[1, 3], [2, 6], [8, 10]]');
    const v = viewAt(t, 1);
    expect(ivIn(v)).toBeDefined();
    expect(v.items.some((i) => (i.type === 'grid' || i.type === 'graph' || i.type === 'tree') && ('name' in i ? i.name === 'intervals' : false))).toBe(false);
    expect(v.items.filter((i) => i.type === 'grid')).toHaveLength(0);
  });
});

describe('Merge Intervals example', () => {
  const p = example('merge-intervals');
  const t = runTrace(p.code, p.args);
  const last = t.steps.length - 1;
  it('two lanes on one axis that covers every step', () => {
    expect(t.error).toBeUndefined();
    const plan = intervalPlan(t)!;
    expect(plan.names).toEqual(expect.arrayContaining(['intervals', 'merged']));
    expect([plan.min, plan.max]).toEqual([1, 20]);
    const iv = ivIn(viewAt(t, last - 1))!;
    expect(iv.lanes.map((l) => l.name)).toEqual(['intervals', 'merged']);
    expect([iv.min, iv.max]).toEqual([1, 20]);
    const early = ivIn(viewAt(t, t.steps.findIndex((s) => s.vars.intervals)))!;
    expect([early.min, early.max]).toEqual([1, 20]);
  });
  it('merged result bars are final at the end', () => {
    const iv = ivIn(viewAt(t, last - 1))!;
    const merged = iv.lanes.find((l) => l.name === 'merged')!;
    expect(merged.bars.map((b) => [b.s, b.e])).toEqual([[1, 6], [8, 10], [15, 20]]);
    expect(merged.rows).toBe(1);
  });
  it('the pointer index and the `last` pair are highlighted and tagged; they are not repeated as cards', () => {
    let seen: IntervalsView | null = null;
    for (let i = 0; i < t.steps.length; i++) {
      const v = viewAt(t, i);
      const iv = ivIn(v);
      if (iv && iv.lanes.some((l) => l.bars.some((b) => b.tags.some((x) => x.name === 'last'))) && iv.lanes.some((l) => l.bars.some((b) => b.tags.some((x) => x.name === 'i')))) {
        seen = iv;
        expect(v.items.some((x) => x.type === 'seq' && x.name === 'last')).toBe(false);
        break;
      }
    }
    expect(seen).not.toBeNull();
    const inLane = (n: string) => seen!.lanes.find((l) => l.name === n)!.bars.filter((b) => b.active);
    expect(inLane('intervals').length).toBe(1);
    expect(inLane('merged').length).toBe(1);
  });
  it('two overlapping highlighted bars are tinted compare', () => {
    let compared = 0;
    for (let i = 0; i < t.steps.length; i++) {
      const iv = ivIn(viewAt(t, i));
      if (iv) compared += iv.lanes.flatMap((l) => l.bars).filter((b) => b.compare).length;
    }
    expect(compared).toBeGreaterThan(0);
  });
});

describe('Meeting Rooms II: sweep line', () => {
  const p = example('meeting-rooms-ii');
  const t = runTrace(p.code, p.args);
  it('a numeric var named end draws the vertical sweep line', () => {
    let sweep: number | undefined;
    for (let i = 0; i < t.steps.length && sweep === undefined; i++) sweep = ivIn(viewAt(t, i))?.sweep?.value;
    expect(sweep).toBeDefined();
    expect(sweep).toBeGreaterThanOrEqual(0);
  });
});

describe('destructured loop pair', () => {
  it('for (const [start, end] of intervals) highlights the bar it holds', () => {
    const t = runTrace(`function f(intervals) {\n  let n = 0;\n  for (const [start, end] of intervals) {\n    n++;\n  }\n  return n;\n}`, 'intervals = [[1, 3], [5, 8]]');
    const i = t.steps.findIndex((s) => s.vars.start === 5 && s.vars.end === 8);
    const bar = ivIn(viewAt(t, i))!.lanes[0].bars.find((b) => b.active);
    expect(bar && [bar.s, bar.e]).toEqual([5, 8]);
  });
});
