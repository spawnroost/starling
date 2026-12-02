import { describe, expect, it } from 'vitest';
import { runTrace } from '../engine/run';
import type { SVal, Trace } from '../engine/types';
import { problems } from '../problems';
import { explainStep, heapPhrase } from './explain';
import { advanceHeap, buildHeaps, heapChange, heapPlan, heapProperty } from './heaps';
import type { HeapView } from './heaps';
import { buildView, pointerColors } from './infer';
import type { View } from './infer';
import { indexStep } from './values';

const example = (slug: string) => problems.find((p) => p.slug === slug)!;
const runExample = (slug: string) => runTrace(example(slug).code, example(slug).args);
const viewAt = (t: Trace, i: number): View => buildView(t, i, pointerColors(t));
const heapsIn = (v: View) => v.items.filter((i): i is HeapView => i.type === 'heap');
const values = (h: HeapView) => h.items.map((x) => x.v);
const find = (t: Trace, pred: (h: HeapView, i: number) => boolean) => {
  for (let i = 0; i < t.steps.length; i++) {
    const h = heapsIn(viewAt(t, i)).find((x) => pred(x, i));
    if (h) return { h, i };
  }
  return null;
};

describe('heapProperty', () => {
  it('min, max, neither', () => {
    expect(heapProperty([1, 3, 2, 5])).toEqual({ min: true, max: false });
    expect(heapProperty([9, 5, 8, 1])).toEqual({ min: false, max: true });
    expect(heapProperty([2, 9, 1])).toEqual({ min: false, max: false });
    expect(heapProperty([4])).toEqual({ min: true, max: true });
  });
  it('arrays compare by [0] then [1]; non-numbers are not heaps', () => {
    const pair = (a: number, b: number): SVal => ({ k: 'arr', id: `p${a}${b}`, v: [a, b] });
    expect(heapProperty([pair(1, 5), pair(1, 7), pair(2, 0)]).min).toBe(true);
    expect(heapProperty([pair(1, 7), pair(1, 5)]).min).toBe(false);
    expect(heapProperty(['a', 'b'])).toEqual({ min: false, max: false });
  });
});

describe('advanceHeap: following items', () => {
  const advance = (prev: number[], cur: number[], ops: [number, number][], next = 10) =>
    advanceHeap(prev.map((_, i) => i), prev, cur, ops, next);
  it('a push appends a fresh item, then the swaps move it', () => {
    const a = advance([2, 5, 3], [1, 2, 3, 5], [[3, 1], [1, 0]]);
    expect(a.keys).toEqual([10, 0, 2, 1]); // the new item (key 10) is on top, the old top (0) one down, 5 (key 1) went to the end
    expect([...a.fresh]).toEqual([10]);
    expect(a.op).toEqual({ kind: 'push', value: 1 });
    expect(a.swaps).toEqual([[5, 1], [2, 1]]);
  });
  it('a pop removes the old top and the sift moves the rest', () => {
    // [1,3,2,7] -> pop: swap(0,3) removes 1; [7,3,2] sifts: swap(0,2) -> [2,3,7]
    const a = advance([1, 3, 2, 7], [2, 3, 7], [[0, 3], [0, 2]]);
    expect(a.keys).toEqual([2, 1, 3]);
    expect(a.op).toEqual({ kind: 'pop', value: 1 });
    expect(a.swaps).toEqual([[2, 7]]); // the swap that removed the top is not a sift
    expect(a.fresh.size).toBe(0);
  });
  it('popping the only item needs no swap', () => {
    const a = advance([4], [], []);
    expect(a.keys).toEqual([]);
    expect(a.op).toEqual({ kind: 'pop', value: 4 });
  });
  it('falls back to matching by value when the swaps do not explain the change', () => {
    const a = advance([1, 3, 2], [1, 2, 3], []); // a hand-written heap: no recorded swaps
    expect(a.keys).toEqual([0, 2, 1]);
    expect([...a.moved].sort()).toEqual([1, 2]);
    const b = advance([1, 3], [1, 3, 9], []);
    expect(b.keys).toEqual([0, 1, 10]);
    expect([...b.fresh]).toEqual([10]);
  });
  it('a sift with no size change is a "sift" op', () => {
    const a = advance([1, 5, 2], [1, 2, 5], [[1, 2]]);
    expect(a.op).toEqual({ kind: 'sift', value: 2 });
  });
});

describe('heap detection', () => {
  it('the built-in MinHeap is a heap card, not a JSON tree or sequence', () => {
    const t = runExample('kth-largest-element');
    const found = find(t, (h) => h.size === 3);
    expect(found).not.toBeNull();
    const v = viewAt(t, found!.i);
    expect(heapsIn(v).map((h) => h.name)).toEqual(['heap']);
    expect(v.items.some((i) => (i.type === 'tree' || i.type === 'seq' || i.type === 'linear' || i.type === 'table') && i.name === 'heap')).toBe(false);
    expect(heapsIn(v)[0]).toMatchObject({ kind: 'min', size: 3 });
  });
  it('a MaxHeap is a max heap', () => {
    const t = runTrace('function f(a) { const h = new MaxHeap(); for (const x of a) h.push(x); return h.peek(); }', 'a = [3, 9, 4]');
    expect(heapPlan(t)!.vars.get('h')).toMatchObject({ kind: 'max' });
    expect(find(t, (h) => h.size === 3 && values(h)[0] === 9)).not.toBeNull();
  });
  it('an array named heap / pq that satisfies the heap property at every step is a heap', () => {
    const t = runTrace('function f() { const pq = []; pq.push(1); pq.push(4); pq.push(2); return pq; }', '');
    const plan = heapPlan(t);
    expect(plan!.vars.get('pq')).toEqual({ kind: 'min', viaClass: false });
    const i = t.steps.findIndex((s) => (s.vars.pq as { v: SVal[] } | undefined)?.v.length === 3);
    expect(heapsIn(viewAt(t, i))[0]).toMatchObject({ name: 'pq', size: 3 });
    expect(viewAt(t, i).items.some((x) => x.type === 'linear' || x.type === 'seq')).toBe(false);
  });
  it('an array named heap that is not a heap stays an ordinary array', () => {
    const t = runTrace('function f() { const heap = [5, 1, 9]; return heap; }', '');
    expect(heapPlan(t)).toBeNull();
    expect(heapsIn(viewAt(t, t.steps.length - 1))).toHaveLength(0);
  });
  it('other array names are never heaps by shape alone', () => {
    const t = runTrace('function f() { const xs = [1, 2, 3]; return xs; }', '');
    expect(heapPlan(t)).toBeNull();
  });
  it('a hinted user heap class is a heap through its first array field', () => {
    const t = runTrace(`class Pri { constructor() { this.items = []; } add(x) { this.items.push(x); } }
      function f() { const q = new Pri(); q.add(1); q.add(2); return q; }`, '');
    expect(t.hints.heapVars).toEqual([]);
    // a name matching /priority/ is hinted
    const t2 = runTrace(`class PriorityBox { constructor() { this.items = []; } add(x) { this.items.push(x); } }
      function f() { const q = new PriorityBox(); q.add(1); q.add(2); return q; }`, '');
    expect(t2.hints.heapVars).toEqual(['q']);
    expect(heapPlan(t2)!.vars.has('q')).toBe(true);
    expect(find(t2, (h) => h.size === 2)).not.toBeNull();
  });
  it('heap items of Top K Frequent are [count, num] pairs', () => {
    const t = runExample('top-k-frequent-elements');
    const f = find(t, (h) => h.size === 3)!;
    expect(f.h.wide).toBe(true);
    expect(f.h.items[0].top).toBe(true);
    expect(f.h.items.every((x) => typeof x.v === 'object' && x.v !== null)).toBe(true);
  });
});

describe('heap view', () => {
  const t = runExample('kth-largest-element');
  it('items keep their identity across steps and swaps are flagged as moved', () => {
    // push 3, push 2 (sifts above 3)
    const a = find(t, (h) => h.size === 1)!;
    const b = find(t, (h) => h.size === 2)!;
    const first = a.h.items[0].key;
    expect(b.h.items.map((x) => x.key)).toContain(first);
    expect(values(b.h)).toEqual([2, 3]);
    expect(b.h.items.every((x) => x.moved || x.fresh)).toBe(true);
    expect(b.h.items[0].key).not.toBe(first); // 2 is the new item, on top now
    expect(b.h.items.find((x) => x.key === first)!.i).toBe(1);
  });
  it('the top item is tagged, tree and array positions are index aligned', () => {
    const f = find(t, (h) => h.size === 3)!;
    expect(f.h.items.filter((x) => x.top).map((x) => x.i)).toEqual([0]);
    expect(f.h.edges.map((e) => [e.from, e.to])).toEqual([[0, 1], [0, 2]]);
    expect(f.h.items[1].y).toBe(1);
    expect(f.h.items[0].y).toBe(0);
    expect(f.h.slots.length).toBeGreaterThanOrEqual(3);
  });
  it('the layout is made for the largest size the heap reaches, so nodes do not shift as it grows', () => {
    const a = find(t, (h) => h.size === 1)!;
    const b = find(t, (h) => h.size === 3)!;
    expect(a.h.width).toBe(b.h.width);
    expect(a.h.items[0].x).toBe(b.h.items[0].x);
  });
  it('an empty heap is an empty card', () => {
    const s = find(t, (h) => h.size === 0);
    expect(s).not.toBeNull();
    expect(s!.h.items).toEqual([]);
  });
  it('buildHeaps reports the variable as tagged', () => {
    const i = find(t, (h) => h.size === 2)!.i;
    expect([...buildHeaps(t, i, t.steps[i], indexStep(t.steps[i])).tagged]).toEqual(['heap']);
  });
});

describe('explain: heap phrases', () => {
  const t = runExample('kth-largest-element');
  const hints = t.steps.map((_, i) => explainStep(t, i)?.hint ?? '');
  it('push, sift, pop', () => {
    expect(hints).toContain('push 3 into heap');
    expect(hints).toContain('push 2 into heap · sift: swap 3 ↔ 2');
    expect(hints.some((h) => /^pop \d+ \(heap top\)/.test(h))).toBe(true);
  });
  it('heapPhrase wording', () => {
    expect(heapPhrase('push', 5, [])).toBe('push 5 into heap');
    expect(heapPhrase('pop', 1, [])).toBe('pop 1 (heap top)');
    expect(heapPhrase('sift', 3, [[3, 7]])).toBe('sift: swap 3 ↔ 7');
    expect(heapPhrase('pop', 1, [[3, 7], [2, 4]])).toBe('pop 1 (heap top) · sift: 2 swaps');
  });
  it('heapChange finds the variable and the swapped values', () => {
    const i = hints.indexOf('push 2 into heap · sift: swap 3 ↔ 2');
    expect(heapChange(t, i)).toMatchObject({ name: 'heap', kind: 'push', value: 2, swaps: [[3, 2]] });
    expect(heapChange(t, 0)).toBeNull();
  });
});

describe('examples with heaps', () => {
  it('Meeting Rooms II: the heap of end times and the interval bars are both drawn', () => {
    const t = runExample('meeting-rooms-ii');
    const f = find(t, (h) => h.size === 2)!;
    const v = viewAt(t, f.i);
    expect(v.items.some((i) => i.type === 'intervals')).toBe(true);
    expect(values(f.h).sort()).toEqual([10, 30]);
  });
});

describe('chip text', () => {
  it('class instances show their class; heaps show their size', async () => {
    const { shortVal } = await import('./values');
    expect(shortVal({ k: 'obj', id: 'o1', c: 'MinHeap', v: { heap: { k: 'arr', id: 'o2', v: [1, 2] } } })).toBe('MinHeap(2)');
    expect(shortVal({ k: 'obj', id: 'o1', c: 'UnionFind', v: { parent: { k: 'arr', id: 'o2', v: [0] } } })).toBe('UnionFind');
    expect(shortVal({ k: 'obj', id: 'o1', v: { a: 1 } })).toBe('{1}');
  });
});
