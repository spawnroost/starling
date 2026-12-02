import { describe, expect, it } from 'vitest';
import { compareItems, makeHeapGlobals } from './heap';
import { instrument } from './instrument';
import { runTrace } from './run';
import { createSerializer } from './serialize';
import type { SVal } from './types';

const make = () => {
  const swaps: [number, number][] = [];
  const g = makeHeapGlobals((_, i, j) => swaps.push([i, j]));
  return { ...g, swaps };
};
const drain = (h: { isEmpty(): boolean; pop(): unknown }) => {
  const out: unknown[] = [];
  while (!h.isEmpty()) out.push(h.pop());
  return out;
};

describe('compareItems', () => {
  it('numbers, then arrays by [0], [1], ...', () => {
    expect(compareItems(1, 2)).toBeLessThan(0);
    expect(compareItems(2, 2)).toBe(0);
    expect(compareItems([1, 9], [2, 0])).toBeLessThan(0);
    expect(compareItems([2, 5], [2, 3])).toBeGreaterThan(0);
  });
});

describe('MinHeap / MaxHeap globals', () => {
  it('MinHeap pops in ascending order, MaxHeap in descending', () => {
    const { MinHeap, MaxHeap } = make();
    const a = new MinHeap();
    const b = new MaxHeap();
    for (const x of [5, 1, 8, 3, 9, 2]) {
      a.push(x);
      b.push(x);
    }
    expect(a.peek()).toBe(1);
    expect(b.peek()).toBe(9);
    expect(a.size()).toBe(6);
    expect(drain(a)).toEqual([1, 2, 3, 5, 8, 9]);
    expect(drain(b)).toEqual([9, 8, 5, 3, 2, 1]);
    expect(a.isEmpty()).toBe(true);
    expect(a.pop()).toBeUndefined();
    expect(a.peek()).toBeUndefined();
  });
  it('arrays compare by [0] then [1]; a cmp function overrides', () => {
    const { MinHeap } = make();
    const h = new MinHeap();
    for (const x of [[2, 1], [1, 7], [1, 3], [3, 0]]) h.push(x);
    expect(drain(h)).toEqual([[1, 3], [1, 7], [2, 1], [3, 0]]);
    const byLen = new MinHeap((a: unknown, b: unknown) => (a as string).length - (b as string).length);
    for (const w of ['ccc', 'a', 'bb']) byLen.push(w);
    expect(drain(byLen)).toEqual(['a', 'bb', 'ccc']);
  });
  it('every sift swap is reported; a pop reports its swap of the top with the last item first', () => {
    const { MinHeap, swaps } = make();
    const h = new MinHeap();
    h.push(3);
    h.push(2); // 2 sifts above 3
    expect(swaps).toEqual([[1, 0]]);
    swaps.length = 0;
    h.pop();
    expect(swaps).toEqual([[0, 1]]);
  });
  it('the backing array is the only enumerable field, and the class names show up in snapshots', () => {
    const { MinHeap } = make();
    const h = new MinHeap();
    h.push(4);
    const v = createSerializer().value(h) as { k: 'obj'; v: Record<string, SVal>; c?: string };
    expect(v.c).toBe('MinHeap');
    expect(Object.keys(v.v)).toEqual(['heap']);
  });
});

describe('heaps in a run', () => {
  const src = `function f(nums) {
    const heap = new MinHeap();
    for (const x of nums) heap.push(x);
    const top = heap.pop();
    return top;
  }`;
  it('steps carry heapOps for the swaps made since the previous step', () => {
    const t = runTrace(src, 'nums = [5, 3, 1]');
    expect(t.error).toBeUndefined();
    expect(t.result).toBe(1);
    const withOps = t.steps.filter((s) => s.heapOps);
    expect(withOps.length).toBeGreaterThan(0);
    const heapId = (t.steps.find((s) => s.vars.heap)!.vars.heap as unknown as { v: { heap: { id: string } } }).v.heap.id;
    for (const s of withOps) for (const op of s.heapOps!) expect(op.id).toBe(heapId);
    // pushing 3 under 5 swaps once; pushing 1 sifts all the way up
    expect(withOps[0].heapOps).toEqual([{ id: heapId, i: 1, j: 0 }]);
  });
  it('the snapshot is { c: "MinHeap", v: { heap: [...] } }', () => {
    const t = runTrace(src, 'nums = [5, 3, 1]');
    const afterPush = t.steps.filter((s) => s.line === 3 && s.vars.heap).at(-1)!;
    const h = afterPush.vars.heap as unknown as { c?: string; v: { heap: { v: SVal[] } } };
    expect(h.c).toBe('MinHeap');
    expect(h.v.heap.v).toEqual([1, 5, 3]);
  });
  it('a user class named MinHeap wins over the global', () => {
    const t = runTrace(`class MinHeap { constructor() { this.heap = [7]; } size() { return 42; } }
      function f() { const h = new MinHeap(); return h.size(); }`, '');
    expect(t.result).toBe(42);
    expect(t.steps.every((s) => !s.heapOps)).toBe(true);
  });
  it('building a heap quietly (as an argument) records nothing', () => {
    expect(runTrace('function f(a) { return a; }', 'a = 1').steps.every((s) => !s.heapOps)).toBe(true);
  });
  it('caps the swaps kept per step at 64', () => {
    const big = runTrace(`function f() {
      const h = new MinHeap();
      const xs = [];
      for (let i = 0; i < 200; i++) xs.push(200 - i);
      const k = xs.map((x) => h.push(x));
      return h.size();
    }`, '');
    expect(big.error).toBeUndefined();
    expect(big.steps.some((s) => s.heapOps)).toBe(true);
    for (const s of big.steps) expect((s.heapOps ?? []).length).toBeLessThanOrEqual(64);
  });
});

describe('hints.heapVars / hints.fns', () => {
  it('variables assigned a heap, a PriorityQueue or a user class named like one', () => {
    const h = instrument(`class MyHeap {}
      function f() { const a = new MinHeap(); let b; b = new MaxHeap(); const c = new PriorityQueue(); const d = new MyHeap(); const e = new Map(); }`).hints;
    expect(h.heapVars).toEqual(['a', 'b', 'c', 'd']);
  });
  it('lists every declared function and method name', () => {
    const h = instrument(`class UF { find(x) { return x; } union(a, b) {} }
      function solve() { function find(x) { return x; } const go = () => 1; }`).hints;
    expect(h.fns).toEqual(expect.arrayContaining(['find', 'union', 'solve', 'go']));
  });
});

describe('serializer: trie children', () => {
  it('a 9-letter chain of {children:{x: node}} is serialized fully (children entries are hops, not levels)', () => {
    const node = () => ({ children: {} as Record<string, unknown>, isEnd: false });
    const root = node();
    let cur = root;
    for (const ch of 'abcdefghi') {
      const next = node();
      cur.children[ch] = next;
      cur = next;
    }
    let v = createSerializer().value(root) as unknown as { v: { children: { v: Record<string, SVal> } } };
    let depth = 0;
    while (Object.keys(v.v.children.v).length) {
      v = Object.values(v.v.children.v)[0] as unknown as typeof v;
      depth++;
    }
    expect(depth).toBe(9);
  });
});
