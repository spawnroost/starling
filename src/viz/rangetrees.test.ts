import { describe, expect, it } from 'vitest';
import { runTrace } from '../engine/run';
import type { Trace } from '../engine/types';
import { problems } from '../problems';
import { buildView, pointerColors } from './infer';
import type { View } from './infer';
import { coverage, lowbit, rangePlan, segShape } from './rangetrees';
import type { FenwickView, SegTreeView } from './rangetrees';

const example = (slug: string) => {
  const p = problems.find((x) => x.slug === slug)!;
  return runTrace(p.code, p.args);
};
const viewAt = (t: Trace, i: number): View => buildView(t, i, pointerColors(t));
const segIn = (v: View) => v.items.filter((i): i is SegTreeView => i.type === 'segtree');
const fenIn = (v: View) => v.items.filter((i): i is FenwickView => i.type === 'fenwick');

describe('segShape', () => {
  it('1-indexed: root 1 covers everything, children 2i and 2i+1', () => {
    const s = segShape(1, 0, 4, 20);
    expect(s[0]).toEqual({ i: 1, l: 0, r: 4, kids: [2, 3] });
    expect(s.find((x) => x.i === 2)).toMatchObject({ l: 0, r: 2, kids: [4, 5] });
    expect(s.find((x) => x.i === 3)).toMatchObject({ l: 3, r: 4, kids: [6, 7] });
    expect(s.filter((x) => x.l === x.r)).toHaveLength(5);
    expect(s).toHaveLength(9); // 2n - 1 nodes
  });
  it('0-indexed: root 0, children 2i+1 and 2i+2', () => {
    const s = segShape(0, 0, 3, 20);
    expect(s.map((x) => [x.i, x.l, x.r])).toEqual([[0, 0, 3], [1, 0, 1], [3, 0, 0], [4, 1, 1], [2, 2, 3], [5, 2, 2], [6, 3, 3]]);
  });
  it('nodes past the array length are left out', () => {
    expect(segShape(1, 0, 7, 8).every((x) => x.i < 8)).toBe(true);
  });
});

describe('coverage / lowbit', () => {
  it('fully inside, partly inside, outside', () => {
    expect(coverage(2, 3, 1, 5)).toBe('full');
    expect(coverage(0, 3, 2, 5)).toBe('partial');
    expect(coverage(0, 1, 2, 5)).toBeNull();
  });
  it('lowbit', () => {
    expect([1, 2, 3, 4, 6, 8, 12].map(lowbit)).toEqual([1, 2, 1, 4, 2, 8, 4]);
  });
});

describe('segment tree (Range Sum Query - Mutable)', () => {
  const t = example('range-sum-query-mutable');
  it('detects the tree array; it is a segtree card, not a sequence', () => {
    expect([...rangePlan(t)!.vars.keys()]).toEqual(['tree']);
    const v = viewAt(t, 60);
    expect(segIn(v)).toHaveLength(1);
    expect(v.items.some((i) => (i.type === 'seq' || i.type === 'linear') && i.name === 'tree')).toBe(false);
    expect(v.items.some((i) => i.type === 'seq' && i.name === 'nums')).toBe(true);
  });
  it('2n - 1 nodes over 6 items, node 1 covers [0..5]', () => {
    const s = segIn(viewAt(t, 60))[0];
    expect(s.nodes).toHaveLength(11);
    expect(s.nodes.find((n) => n.i === 1)).toMatchObject({ l: 0, r: 5 });
    expect(s.edges).toHaveLength(10);
  });
  it('after the build the root holds the total and every node is built', () => {
    const i = t.steps.findIndex((s) => s.stack.length === 1 && Array.isArray((s.vars.out as { v?: unknown[] })?.v) === false && (s.vars.tree as { v: number[] } | undefined)?.v[1] === 36);
    const s = segIn(viewAt(t, i))[0];
    expect(s.nodes.every((n) => n.built)).toBe(true);
    expect(s.nodes.find((n) => n.i === 1)!.value).toBe(36);
  });
  it('a query lights the stack path, marks the query range, covers fully / partly', () => {
    const i = t.steps.findIndex((s, k) => s.stack.at(-1)?.fn === 'query' && s.stack.length === 4 && t.steps[k - 1]?.stack.length === 4);
    const s = segIn(viewAt(t, i))[0];
    expect(s.query).toEqual([2, 5]);
    expect(s.nodes.filter((n) => n.path).map((n) => n.i)).toEqual(expect.arrayContaining([1, 2, 4]));
    expect(s.nodes.find((n) => n.i === 1)!.cover).toBe('partial');
    expect(s.nodes.filter((n) => n.cur).map((n) => n.i)).toEqual([4]);
  });
  it('a node fully inside the query is green once visited', () => {
    const i = t.steps.findIndex((s) => s.stack.at(-1)?.fn === 'query' && s.vars.ql === 2 && s.vars.qr === 5 && s.vars.l === 3 && s.vars.r === 5);
    const s = segIn(viewAt(t, i))[0];
    expect(s.nodes.find((n) => n.l === 3 && n.r === 5)!.cover).toBe('full');
  });
  it('an update lights the path to the leaf and has no query range', () => {
    const i = t.steps.findIndex((s) => s.stack.at(-1)?.fn === 'update' && s.stack.length === 3);
    const s = segIn(viewAt(t, i))[0];
    expect(s.query).toBeUndefined();
    expect(s.nodes.filter((n) => n.path)).toHaveLength(2);
  });
  it('no recursion with (node, l, r): not a segment tree', () => {
    expect(rangePlan(runTrace('function f(nums) { const tree = new Array(4 * nums.length).fill(0); tree[1] = 2; return tree; }', 'nums = [1, 2, 3]'))).toBeNull();
  });
  it('a 0-indexed tree (root 0, children 2i+1 and 2i+2) is laid out from the observed root call', () => {
    const code = `function f(nums) {
  const n = nums.length;
  const tree = new Array(4 * n).fill(0);
  function build(i, lo, hi) {
    if (lo === hi) { tree[i] = nums[lo]; return; }
    const m = (lo + hi) >> 1;
    build(2 * i + 1, lo, m);
    build(2 * i + 2, m + 1, hi);
    tree[i] = tree[2 * i + 1] + tree[2 * i + 2];
  }
  build(0, 0, n - 1);
  return tree[0];
}`;
    const z = runTrace(code, 'nums = [1, 2, 3, 4]');
    expect(z.result).toBe(10);
    const plan = rangePlan(z)!.vars.get('tree')!;
    expect(plan).toMatchObject({ kind: 'segment', root: 0, n: 4 });
    const s = segIn(viewAt(z, z.steps.length - 1))[0];
    expect(s.nodes.find((n) => n.i === 0)!.value).toBe(10);
    expect(s.nodes.find((n) => n.i === 2)).toMatchObject({ l: 2, r: 3, value: 7 });
  });
  it('more than 32 items: no card (the array stays a sequence)', () => {
    const code = t.source ?? '';
    expect(code).toContain('build');
    const big = runTrace(code, `nums = [${Array.from({ length: 40 }, (_, k) => k).join(', ')}], ops = [["sum", 0, 3]]`);
    expect(rangePlan(big)).toBeNull();
  });
});

describe('Fenwick tree (Range Sum Query - BIT)', () => {
  const t = example('range-sum-query-bit');
  it('detects the bit array (i & -i in the code, length n + 1)', () => {
    expect(t.hints.lowbit).toEqual(['i']);
    expect(rangePlan(t)!.vars.get('bit')).toMatchObject({ kind: 'fenwick', n: 6, base: 'nums' });
  });
  it('a fenwick card replaces the sequence; nums stays one', () => {
    const v = viewAt(t, 40);
    expect(fenIn(v)).toHaveLength(1);
    expect(v.items.some((i) => (i.type === 'seq' || i.type === 'linear') && i.name === 'bit')).toBe(false);
    expect(v.items.some((i) => i.type === 'seq' && i.name === 'nums')).toBe(true);
  });
  it('brackets: index i covers lowbit(i) items ending at i', () => {
    expect(fenIn(viewAt(t, 40))[0].levels).toEqual([0, 1, 0, 2, 0, 1]);
  });
  it('the walking index and the hops taken in this call', () => {
    const i = t.steps.findIndex((s) => s.stack.at(-1)?.fn === 'prefix' && s.vars.sum === 9);
    const f = fenIn(viewAt(t, i))[0];
    expect(f.walker).toBe('i');
    expect(f.cur).toBe(2);
    expect(f.trail).toEqual([3, 2]);
  });
  it('changed entries are marked', () => {
    const i = t.steps.findIndex((s, k) => k > 0 && JSON.stringify(s.vars.bit) !== JSON.stringify(t.steps[k - 1].vars.bit) && s.stack.at(-1)?.fn === 'add');
    expect(fenIn(viewAt(t, i))[0].changed.some(Boolean)).toBe(true);
  });
  it('without i & -i it is not a Fenwick tree', () => {
    const z = runTrace('function f(nums) { const bit = new Array(nums.length + 1).fill(0); bit[1] = 1; return bit; }', 'nums = [1, 2]');
    expect(rangePlan(z)).toBeNull();
  });
});
