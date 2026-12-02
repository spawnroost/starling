import { describe, expect, it } from 'vitest';
import { runTrace } from '../engine/run';
import type { Trace } from '../engine/types';
import { problems } from '../problems';
import { buildView, pointerColors } from './infer';
import type { SeqView, View } from './infer';
import { advanceKeys, numericArray, sortingPlan } from './sorting';

const example = (slug: string) => {
  const p = problems.find((x) => x.slug === slug)!;
  return runTrace(p.code, p.args);
};
const viewAt = (t: Trace, i: number, viewAs = {}): View => buildView(t, i, pointerColors(t), viewAs);
const seqOf = (v: View, name: string) => v.items.find((i): i is SeqView => i.type === 'seq' && i.name === name);

describe('advanceKeys', () => {
  it('a swap moves two keys', () => {
    expect(advanceKeys([0, 1, 2], [5, 2, 9], [2, 5, 9], 3).keys).toEqual([1, 0, 2]);
  });
  it('nothing changed: same keys', () => {
    expect(advanceKeys([0, 1], [1, 2], [1, 2], 2).keys).toEqual([0, 1]);
  });
  it('a swap through a temp: the bar that is copied moves, the overwritten one comes back', () => {
    const pool = new Map();
    // [5,2] -> [2,2] -> [2,5]
    const a = advanceKeys([0, 1], [5, 2], [2, 2], 2, [2, 5], pool);
    expect(a.keys[0]).toBe(1);
    const b = advanceKeys(a.keys, [2, 2], [2, 5], a.next, undefined, pool);
    expect(b.keys).toEqual([1, 0]);
  });
  it('a shifting insertion keeps every bar moving right', () => {
    const pool = new Map();
    // [1,3,5,8,4] -> [1,3,5,8,8] -> [1,3,5,5,8] -> [1,3,4,5,8]: key 3 (the 8) slides right
    const a = advanceKeys([0, 1, 2, 3, 4], [1, 3, 5, 8, 4], [1, 3, 5, 8, 8], 5, [1, 3, 5, 5, 8], pool);
    expect(a.keys[4]).toBe(3);
    const b = advanceKeys(a.keys, [1, 3, 5, 8, 8], [1, 3, 5, 5, 8], a.next, [1, 3, 4, 5, 8], pool);
    expect(b.keys[3]).toBe(2);
    expect(b.keys[4]).toBe(3);
    const c = advanceKeys(b.keys, [1, 3, 5, 5, 8], [1, 3, 4, 5, 8], b.next, undefined, pool);
    expect(c.keys[2]).toBe(4);
  });
  it('a value nobody had gets a new key', () => {
    expect(advanceKeys([0, 1], [1, 2], [1, 7], 2).keys).toEqual([0, 2]);
  });
});

describe('numericArray', () => {
  it('flat finite numbers, at most 64 items', () => {
    expect(numericArray({ k: 'arr', id: 'a', v: [1, 2] })).toBe(true);
    expect(numericArray({ k: 'arr', id: 'a', v: [1, 'x'] })).toBe(false);
    expect(numericArray({ k: 'arr', id: 'a', v: Array.from({ length: 65 }, () => 1) })).toBe(false);
    expect(numericArray({ k: 'arr', id: 'a', v: [] })).toBe(false);
  });
});

describe('detection', () => {
  it('bubble sort and quick sort arrays are sorting arrays', () => {
    expect([...sortingPlan(example('bubble-sort'))!.names]).toEqual(['arr']);
    expect([...sortingPlan(example('quick-sort'))!.names]).toEqual(['arr']);
  });
  it('an array that is only read, or written without being rearranged, is not', () => {
    expect(sortingPlan(runTrace('function f(a) { let s = 0; for (let i = 0; i < a.length; i++) for (let j = 0; j < i; j++) s += a[j]; return s; }', 'a = [3, 1, 2]'))).toBeNull();
    expect(sortingPlan(runTrace('function f(n) { const dp = [0, 0, 0, 0]; for (let i = 1; i < 4; i++) for (let j = 0; j < i; j++) dp[i] += j + 1; return dp; }', 'n = 3'))).toBeNull();
  });
  it('needs a sort shape: nested loops, recursion, or a function named like sort', () => {
    const swap = (name: string) => `function ${name}(arr) { const t = arr[0]; arr[0] = arr[1]; arr[1] = t; return arr; }`;
    expect(sortingPlan(runTrace(swap('flip'), 'arr = [2, 1]'))).toBeNull();
    expect(sortingPlan(runTrace(swap('mySort'), 'arr = [2, 1]'))).not.toBeNull();
  });
  it('arrays of non-numbers or of other lengths are left alone', () => {
    expect(sortingPlan(runTrace('function sortStrings(arr) { for (let i = 0; i < 2; i++) for (let j = 0; j < 1; j++) { const t = arr[j]; arr[j] = arr[j + 1]; arr[j + 1] = t; } return arr; }', 'arr = ["b", "a", "c"]'))).toBeNull();
  });
});

describe('bars', () => {
  const t = example('bubble-sort');
  it('a detected sort is drawn as bars by default, with a bars / cells toggle in the card', () => {
    const s = seqOf(viewAt(t, 5), 'arr')!;
    expect(s.bars).toBeDefined();
    expect(s.sorting).toBe(true);
  });
  it('the scale covers the whole trace, so heights do not jump', () => {
    const a = seqOf(viewAt(t, 3), 'arr')!.bars!;
    const b = seqOf(viewAt(t, t.steps.length - 1), 'arr')!.bars!;
    expect([a.lo, a.hi]).toEqual([b.lo, b.hi]);
    expect(a.hi).toBe(9);
    expect(a.lo).toBe(0);
  });
  it('a swap exchanges the keys of the two bars', () => {
    const swapAt = t.steps.findIndex((s, k) => k > 0 && JSON.stringify((s.vars.arr as { v: number[] }).v) === '[2,5,9,1,5,6,3]' && JSON.stringify((t.steps[k - 1].vars.arr as { v: number[] }).v) === '[2,2,9,1,5,6,3]');
    expect(swapAt).toBeGreaterThan(0);
    expect(seqOf(viewAt(t, swapAt), 'arr')!.bars!.keys.slice(0, 2)).toEqual([1, 0]);
  });
  it('positions that never change again are settled (the sorted suffix grows, then everything)', () => {
    const settled = (i: number) => seqOf(viewAt(t, i), 'arr')!.bars!.settled.map(Number).join('');
    expect(settled(0)).toBe('0000000');
    expect(settled(t.steps.length - 1)).toBe('1111111');
    const mid = settled(40);
    expect(mid.endsWith('1')).toBe(true);
    expect(mid.startsWith('0')).toBe(true);
  });
  it('quick sort settles each pivot where it ends up', () => {
    const q = example('quick-sort');
    const last = seqOf(viewAt(q, q.steps.length - 1), 'arr')!.bars!;
    expect(last.settled.every(Boolean)).toBe(true);
    const some = q.steps.findIndex((_, i) => { const b = seqOf(viewAt(q, i), 'arr')?.bars?.settled; return !!b && b.some(Boolean) && !b.every(Boolean); });
    expect(some).toBeGreaterThan(0);
  });
  it('negative values hang below a baseline (the range includes 0)', () => {
    const z = runTrace(`function bubbleSort(arr) { for (let i = 0; i < arr.length; i++) for (let j = 0; j + 1 < arr.length - i; j++) if (arr[j] > arr[j + 1]) { const t = arr[j]; arr[j] = arr[j + 1]; arr[j + 1] = t; } return arr; }`, 'arr = [3, -5, 8, -1]');
    const b = seqOf(viewAt(z, 0), 'arr')!.bars!;
    expect([b.lo, b.hi]).toEqual([-5, 8]);
  });
  it('view as cells turns the bars off, view as bars forces them on any numeric array', () => {
    const key = `${t.fn}:arr`;
    expect(seqOf(viewAt(t, 5, { [key]: 'cells' }), 'arr')!.bars).toBeUndefined();
    const nums = example('range-sum-query-mutable');
    expect(seqOf(viewAt(nums, 5), 'nums')!.bars).toBeUndefined();
    expect(seqOf(viewAt(nums, 5, { [`${nums.fn}:nums`]: 'bars' }), 'nums')!.bars).toBeDefined();
  });
});
