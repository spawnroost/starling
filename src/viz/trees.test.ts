import { describe, expect, it } from 'vitest';
import { deepEqual, plainResult, runCase } from '../engine/cases';
import { runTrace } from '../engine/run';
import type { Trace } from '../engine/types';
import { buildView, pointerColors } from './infer';
import type { BTreeView, View } from './infer';
import { buildCalls, isRecursive, recursionPlan, MAX_CALLS } from './recursion';
import { buildTrees, layoutRoots, layoutTree, treePlan } from './trees';
import { indexStep, show, shortVal, toPlain, treeToArray } from './values';

const DEPTH = `function maxDepth(root) {
  if (root === null) return 0;
  const left = maxDepth(root.left);
  const right = maxDepth(root.right);
  return 1 + Math.max(left, right);
}`;
const INVERT = `function invertTree(root) {
  if (root === null) return null;
  const left = invertTree(root.left);
  const right = invertTree(root.right);
  root.left = right;
  root.right = left;
  return root;
}`;
const LEVEL = `function levelOrder(root) {
  if (root === null) return [];
  const result = [];
  const queue = [root];
  while (queue.length > 0) {
    const size = queue.length;
    const level = [];
    for (let i = 0; i < size; i++) {
      const node = queue.shift();
      level.push(node.val);
      if (node.left) queue.push(node.left);
      if (node.right) queue.push(node.right);
    }
    result.push(level);
  }
  return result;
}`;
const FIB_MEMO = `function fibonacci(n) {
  const memo = new Map();
  function fib(k) {
    if (k <= 1) return k;
    if (memo.has(k)) return memo.get(k);
    const value = fib(k - 1) + fib(k - 2);
    memo.set(k, value);
    return value;
  }
  return fib(n);
}`;
const FIB_NAIVE = 'function fib(n) { if (n <= 1) return n; return fib(n - 1) + fib(n - 2); }';

const views = (t: Trace) => {
  const colors = pointerColors(t);
  return t.steps.map((_, i) => buildView(t, i, colors));
};
const treesIn = (v: View) => v.items.filter((i): i is BTreeView => i.type === 'btree');
const labels = (v: BTreeView) => v.nodes.map((n) => n.label);

describe('layoutTree', () => {
  interface N { id: string; kids: (N | null)[] }
  const n = (id: string, ...kids: (N | null)[]): N => ({ id, kids });
  it('in-order x for binary trees; depth is y', () => {
    //      b
    //    a   c      (a has only a right child: its in-order slot is left of it)
    //     \
    //      d
    const tree = n('b', n('a', null, n('d')), n('c'));
    const l = layoutTree([tree], 'inorder');
    const x = (id: string) => l.pos.get(id)!.x;
    expect([x('a'), x('d'), x('b'), x('c')]).toEqual([0, 1, 2, 3]);
    expect(l.pos.get('d')!.y).toBe(2);
    expect(l.width).toBe(4);
    expect(l.depth).toBe(3);
  });
  it('leaf-count x for n-ary trees: parents centred over their children', () => {
    const l = layoutTree([n('r', n('a', n('x'), n('y')), n('b'), n('c'))], 'leaves');
    const x = (id: string) => l.pos.get(id)!.x;
    expect([x('x'), x('y'), x('b'), x('c')]).toEqual([0, 1, 2, 3]);
    expect(x('a')).toBe(0.5);
    expect(x('r')).toBe(1.75); // centred between a (0.5) and c (3)
    expect(l.width).toBe(4);
  });
  it('several roots sit side by side; shared nodes and cycles are drawn once', () => {
    const kids: Record<string, (string | null)[]> = { a: ['b', 'a'], b: [null, null], c: ['b', null] };
    const roots = layoutRoots(['a', 'c'], (id) => kids[id]);
    const l = layoutTree(roots, 'inorder');
    expect(new Set(l.pos.keys())).toEqual(new Set(['a', 'b', 'c']));
    const xs = [...l.pos.values()].map((p) => p.x).sort();
    expect(new Set(xs).size).toBe(3);
  });
});

describe('treeToArray / values', () => {
  it('level order with trailing nulls trimmed', () => {
    const t = runTrace('function f(root) { root.left; return root; }', 'root = [3, 9, 20, null, null, 15, 7]');
    expect(treeToArray(t.result)!.values).toEqual([3, 9, 20, null, null, 15, 7]);
    const u = runTrace('function f(root) { root.left; return root; }', 'root = [1, null, 2, 3]');
    expect(treeToArray(u.result)!.values).toEqual([1, null, 2, 3]);
    expect(show(u.result)).toBe('[1, null, 2, 3]');
    expect(shortVal(u.result)).toBe('[1,null,2,3]');
  });
  it('a node with only a left child, and a lone node', () => {
    const t = runTrace('function f() { return new TreeNode(1, new TreeNode(2), null); }', '');
    expect(treeToArray(t.result)!.values).toEqual([1, 2]);
    const one = runTrace('function f() { return new TreeNode(7); }', '');
    expect(treeToArray(one.result)!.values).toEqual([7]);
  });
  it('is cycle-safe', () => {
    const t = runTrace('function f() { const a = new TreeNode(1); a.left = a; return a; }', '');
    const r = treeToArray(t.result)!;
    expect(r.cycle).toBe(true);
    expect(r.values).toEqual([1]);
    expect(show(t.result)).toContain('↺');
  });
  it('tree results compare as level-order arrays', () => {
    const t = runTrace(INVERT, 'root = [4, 2, 7, 1, 3, 6, 9]');
    expect(plainResult(t.result)).toEqual([4, 7, 2, 9, 6, 3, 1]);
    expect(deepEqual(plainResult(t.result), [4, 7, 2, 9, 6, 3, 1])).toBe(true);
    expect(runCase(INVERT, { args: 'root = [2, 1, 3]', expected: '[2, 3, 1]' })).toMatchObject({ pass: true, got: '[2, 3, 1]' });
    expect(runCase(INVERT, { args: 'root = []', expected: 'null' })).toMatchObject({ pass: true });
    expect(runCase(INVERT, { args: 'root = [1, 2]', expected: '[1, 2]' }).pass).toBe(false);
  });
});

describe('tree view', () => {
  it('draws one card per tree, nodes laid out in-order, and never as a JSON tree', () => {
    const t = runTrace(DEPTH, 'root = [3, 9, 20, null, null, 15, 7]');
    const vs = views(t);
    expect(t.result).toBe(3);
    const v = vs[0];
    const cards = treesIn(v);
    expect(cards).toHaveLength(1);
    expect(cards[0].nodes).toHaveLength(5);
    expect(cards[0].edges).toHaveLength(4);
    expect(labels(cards[0]).sort()).toEqual([15, 20, 3, 7, 9]);
    const root = cards[0].nodes.find((n) => n.label === 3)!;
    expect(root.y).toBe(0);
    expect(cards[0].nodes.find((n) => n.label === 9)!.x).toBeLessThan(root.x);
    expect(cards[0].nodes.find((n) => n.label === 20)!.x).toBeGreaterThan(root.x);
    for (const view of vs) {
      expect(view.items.some((i) => i.type === 'tree')).toBe(false);
    }
  });

  it('the whole tree stays on screen while the recursion goes down it; active node and call path follow the stack', () => {
    const t = runTrace(DEPTH, 'root = [3, 9, 20, null, null, 15, 7]');
    const vs = views(t);
    // the first step inside the call on the node 15 (depth 3 of the stack): `root` there is the 15 node
    const i = t.steps.findIndex((s) => s.stack.length === 3 && s.stack[2].args?.[0] === '⟨15⟩');
    expect(i).toBeGreaterThan(0);
    const card = treesIn(vs[i])[0];
    expect(card.nodes).toHaveLength(5); // not just the 15 subtree
    const by = (label: number) => card.nodes.find((n) => n.label === label)!;
    expect(by(15).active).toBe(true);
    expect(by(20).path).toBe(true);
    expect(by(3).path).toBe(true);
    expect(by(9).active || by(9).path).toBe(false);
    const edge = (a: number, b: number) => card.edges.find((e) => e.from === by(a).id && e.to === by(b).id)!;
    expect(edge(3, 20).onPath).toBe(true);
    expect(edge(20, 15).onPath).toBe(true);
    expect(edge(3, 9).onPath).toBe(false);
    // `root` is drawn as a tag on the active node
    expect(by(15).tags.map((x) => x.name)).toContain('root');
  });

  it('visited numbers follow the order calls were entered with a node', () => {
    const t = runTrace(DEPTH, 'root = [3, 9, 20, null, null, 15, 7]');
    const vs = views(t);
    const last = treesIn(vs[vs.length - 1])[0];
    const order = [...last.nodes].filter((n) => n.visit !== undefined).sort((a, b) => a.visit! - b.visit!).map((n) => n.label);
    expect(order).toEqual([3, 9, 20, 15, 7]); // pre-order
    // not visited before its call is entered
    const first = treesIn(vs[0])[0];
    expect(first.nodes.filter((n) => n.visit !== undefined).map((n) => n.label)).toEqual([3]);
  });

  it('BFS: a queue of nodes shows node values, marks them frontier, and visits them when they leave it', () => {
    const t = runTrace(LEVEL, 'root = [3, 9, 20, null, null, 15, 7]');
    expect(t.result && toPlain(t.result)).toEqual([[3], [9, 20], [15, 7]]);
    const vs = views(t);
    // right after the first push: queue holds the children of the root
    const i = vs.findIndex((v) => v.items.some((it) => it.type === 'linear' && it.name === 'queue' && it.cells.length === 2));
    expect(i).toBeGreaterThan(-1);
    const q = vs[i].items.find((it) => it.type === 'linear' && it.name === 'queue') as { cells: unknown[] };
    expect(q.cells).toEqual([9, 20]);
    const card = treesIn(vs[i])[0];
    expect(card.nodes.filter((n) => n.frontier).map((n) => n.label).sort()).toEqual([20, 9]);
    expect(card.nodes.find((n) => n.label === 3)!.visit).toBe(1); // already shifted out
    const last = treesIn(vs[vs.length - 1])[0];
    expect([...last.nodes].sort((a, b) => a.visit! - b.visit!).map((n) => n.label)).toEqual([3, 9, 20, 15, 7]);
    for (const v of vs) {
      expect(v.items.some((x) => x.type === 'tree' && ['root', 'node', 'queue'].includes(x.name))).toBe(false);
    }
  });

  it('changed links animate: invert moves nodes (same ids, new positions) and flags them as changed', () => {
    const t = runTrace(INVERT, 'root = [2, 1, 3]');
    const vs = views(t);
    const first = treesIn(vs[0])[0];
    const last = treesIn(vs[vs.length - 1])[0];
    const id = (view: BTreeView, label: number) => view.nodes.find((n) => n.label === label)!;
    expect(id(first, 1).id).toBe(id(last, 1).id);
    expect(id(first, 1).x).toBeLessThan(id(first, 2).x);
    expect(id(last, 1).x).toBeGreaterThan(id(last, 2).x);
    expect(vs.some((v) => treesIn(v).some((c) => c.nodes.some((n) => n.changed)))).toBe(true);
  });

  it('a detached subtree stays in the same card (no card flicker while rewiring)', () => {
    const t = runTrace('function swap(root) { const t = root.left; root.left = root.right; root.right = t; return root; }', 'root = [1, 2, 3]');
    for (const v of views(t)) expect(treesIn(v).length).toBeLessThanOrEqual(1);
  });

  it('plain objects with left/right and an n-ary children array are trees too', () => {
    const t = runTrace('function f() { const root = { val: 1, children: [{ val: 2, children: [] }, { val: 3, children: [{ val: 4, children: [] }] }] }; return root.val; }', '');
    const vs = views(t);
    const card = treesIn(vs[vs.length - 2])[0];
    expect(card.nary).toBe(true);
    expect(card.nodes).toHaveLength(4);
    expect(card.edges).toHaveLength(3);
    const x = (label: number) => card.nodes.find((n) => n.label === label)!.x;
    expect(x(1)).toBeGreaterThan(x(2));
    expect(x(1)).toBeLessThan(x(4));
  });

  it('a 100-node tree is drawn in full', () => {
    const src = 'function f() { let root = null; const make = (d) => (d > 6 ? null : new TreeNode(d, make(d + 1), make(d + 1))); root = make(0); return root; }';
    const t = runTrace(src, '');
    expect(t.error).toBeUndefined();
    const vs = views(t);
    const card = treesIn(vs[vs.length - 1])[0];
    expect(card.nodes.length).toBe(127);
    expect(card.depth).toBe(7);
  });

  it('no trees: plan is null and nothing is drawn', () => {
    const t = runTrace('function f(a) { return a + 1; }', 'a = 1');
    expect(treePlan(t)).toBeNull();
    const step = t.steps[0];
    expect(buildTrees(t, 0, step, indexStep(step), {}).views).toEqual([]);
  });
});

describe('recursion view', () => {
  it('detects recursion, not plain helper calls', () => {
    expect(isRecursive(runTrace(FIB_NAIVE, 'n = 4'))).toBe(true);
    expect(isRecursive(runTrace('function f(a) { return g(a); } function g(x) { return x + 1; }', 'a = 1'))).toBe(false);
    expect(recursionPlan(runTrace('function f(a) { return a + 1; }', 'a = 1'))).toBeNull();
  });

  it('builds the call tree from frame ids: sibling calls at the same depth are separate nodes', () => {
    const t = runTrace(FIB_NAIVE, 'n = 4');
    const plan = recursionPlan(t)!;
    // fib(4) makes 9 calls in total
    expect(plan.calls).toHaveLength(9);
    const root = plan.calls[0];
    expect(root.args).toEqual(['4']);
    expect(root.parent).toBeNull();
    expect(root.kids).toHaveLength(2);
    const [a, b] = root.kids.map((id) => plan.calls.find((c) => c.id === id)!);
    expect(a.args).toEqual(['3']);
    expect(b.args).toEqual(['2']);
    expect(a.ret!.value).toBe(2);
    expect(root.ret!.value).toBe(3);
    // the last step: everything has been drawn
    const calls = buildCalls(t, t.steps.length - 1)!;
    expect(calls.nodes).toHaveLength(9);
    expect(calls.edges).toHaveLength(8);
    expect(new Set(calls.nodes.map((n) => `${n.x},${n.y}`)).size).toBe(9);
  });

  it('grows as you scrub: calls not made yet are hidden; the current call and finished ones are flagged', () => {
    const t = runTrace(FIB_NAIVE, 'n = 4');
    expect(buildCalls(t, 0)!.nodes).toHaveLength(1);
    const mid = t.steps.findIndex((s) => s.stack.length === 3 && s.stack[2].args?.[0] === '2');
    const c = buildCalls(t, mid)!;
    expect(c.nodes.length).toBeLessThan(9);
    expect(c.nodes.filter((n) => n.current)).toHaveLength(1);
    expect(c.nodes.find((n) => n.current)!.label).toBe('fib(2)');
    expect(c.stack.map((s) => s.label)).toEqual(['fib(2)', 'fib(3)', 'fib(4)']);
    expect(c.stack[0].current).toBe(true);
    // fib(1) under fib(2) has not been made yet; none of the nodes returned yet
    expect(c.nodes.every((n) => n.ret === undefined)).toBe(true);
    const end = buildCalls(t, t.steps.length - 1)!;
    expect(end.nodes.find((n) => n.label === 'fib(4)')!.ret).toBe(3);
    expect(end.nodes.filter((n) => n.done).length).toBeGreaterThanOrEqual(8);
  });

  it('memo hits: a call that returns at once and repeats the arguments of one that did the work', () => {
    const t = runTrace(FIB_MEMO, 'n = 6');
    expect(t.result).toBe(8);
    const plan = recursionPlan(t)!;
    const memo = plan.calls.filter((c) => c.memo);
    expect(memo.map((c) => c.args[0]).sort()).toEqual(['2', '3', '4']);
    for (const c of memo) expect(c.kids).toEqual([]);
    // shown once it has returned
    const end = buildCalls(t, t.steps.length - 1)!;
    expect(end.nodes.filter((n) => n.memo)).toHaveLength(3);
    const firstMemo = plan.calls.find((c) => c.memo)!;
    expect(buildCalls(t, firstMemo.first)!.nodes.find((n) => n.id === firstMemo.id)!.memo).toBe(false);
    // base cases that merely repeat are not memo hits
    expect(plan.calls.filter((c) => c.args[0] === '1' && c.memo)).toHaveLength(0);
  });

  it('naive recursion has no memo badges', () => {
    const t = runTrace(FIB_NAIVE, 'n = 6');
    expect(recursionPlan(t)!.calls.some((c) => c.memo)).toBe(false);
  });

  it('caps the tree at 300 calls and reports the rest', () => {
    const t = runTrace(FIB_NAIVE, 'n = 15');
    const plan = recursionPlan(t)!;
    expect(plan.calls).toHaveLength(MAX_CALLS);
    expect(plan.hidden).toBeGreaterThan(0);
    const end = buildCalls(t, t.steps.length - 1)!;
    expect(end.nodes).toHaveLength(MAX_CALLS);
    expect(end.more).toBe(plan.hidden);
    expect(buildCalls(t, 0)!.more).toBe(0);
  });

  it('backtracking keeps one tree per call even though they share one array', () => {
    const t = runTrace('function subsets(nums) { const out = []; function bt(i, path) { out.push([...path]); for (let k = i; k < nums.length; k++) { path.push(nums[k]); bt(k + 1, path); path.pop(); } } bt(0, []); return out; }', 'nums = [1, 2, 3]');
    expect(t.result && (toPlain(t.result) as unknown[]).length).toBe(8);
    const plan = recursionPlan(t)!;
    expect(plan.calls.filter((c) => c.fn === 'bt')).toHaveLength(8);
    expect(plan.calls.some((c) => c.memo)).toBe(false);
  });

  it('a trace with a tree and recursion shows both: tree card plus calls', () => {
    const t = runTrace(DEPTH, 'root = [1, 2, 3]');
    const vs = views(t);
    expect(treesIn(vs[0])).toHaveLength(1);
    expect(buildCalls(t, 0)).not.toBeNull();
    expect(treePlan(t)!.visit.size).toBe(3);
  });
});
