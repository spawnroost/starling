import { describe, expect, it } from 'vitest';
import { instrument } from './instrument';
import { runTrace } from './run';
import { MAX_ITEMS, createSerializer } from './serialize';
import { TreeNode, prepareTreeArgs, treeFromArray } from './trees';
import type { SVal } from './types';

const hintsOf = (src: string) => instrument(src).hints;
const obj = (v: SVal) => v as { k: 'obj'; id: string; v: Record<string, SVal>; c?: string };

describe('treeFromArray: LeetCode level order', () => {
  it('builds [3,9,20,null,null,15,7]', () => {
    const t = treeFromArray([3, 9, 20, null, null, 15, 7]) as TreeNode;
    expect(t.val).toBe(3);
    expect((t.left as TreeNode).val).toBe(9);
    expect((t.left as TreeNode).left).toBeNull();
    expect((t.right as TreeNode).left).toMatchObject({ val: 15 });
    expect((t.right as TreeNode).right).toMatchObject({ val: 7 });
  });
  it('children of missing nodes are not listed; [] and [null] are null', () => {
    const t = treeFromArray([1, null, 2, 3]) as TreeNode;
    expect(t.left).toBeNull();
    expect((t.right as TreeNode).val).toBe(2);
    expect(((t.right as TreeNode).left as TreeNode).val).toBe(3);
    expect(treeFromArray([])).toBeNull();
    expect(treeFromArray([null])).toBeNull();
  });
  it('prepareTreeArgs converts only tree params, and leaves list params alone', () => {
    const [a, b, c] = prepareTreeArgs([[1, 2], [5], [7]], ['root', 'xs', 'head'], ['root', 'head'], ['head']) as unknown[];
    expect(a).toBeInstanceOf(TreeNode);
    expect(b).toEqual([5]);
    expect(c).toEqual([7]);
    expect(prepareTreeArgs([null, []], ['a', 'b'], ['a', 'b'])).toEqual([null, null]);
  });
});

describe('hints.treeParams', () => {
  it('params read through .left / .right, directly or via aliases', () => {
    expect(hintsOf('function f(root, n) { return root.left ? n : root.right; }').treeParams).toEqual(['root']);
    expect(hintsOf('function f(a, b) { let cur = a; cur = cur.left; return b.length; }').treeParams).toEqual(['a']);
    expect(hintsOf('function f(arr) { return arr[0]; }').treeParams).toEqual([]);
  });
  it('through a helper that takes the node, and through a BFS queue', () => {
    expect(hintsOf('function f(root) { function dfs(n) { return n ? dfs(n.left) + dfs(n.right) : 0; } return dfs(root); }').treeParams).toEqual(['root']);
    expect(hintsOf('function f(root) { const q = [root]; while (q.length) { const node = q.shift(); if (node.left) q.push(node.left); } }').treeParams).toEqual(['root']);
  });
  it('left / right on an unrelated param does not make a list head', () => {
    const h = hintsOf('function f(root) { return root.left; }');
    expect(h.nodeParams).toEqual([]);
  });
});

describe('serializer: trees', () => {
  const build = (levels: number): TreeNode => {
    const make = (d: number): TreeNode | null => (d >= levels ? null : new TreeNode(d, make(d + 1), make(d + 1)));
    return make(0)!;
  };
  it('a 7-level, 127-node tree is serialized fully (left / right do not use up depth)', () => {
    const v = obj(createSerializer().value(build(7)));
    let nodes = 0;
    const walk = (x: SVal) => {
      if (typeof x !== 'object' || x === null || x.k !== 'obj') return;
      nodes++;
      walk(x.v.left);
      walk(x.v.right);
    };
    walk(v);
    expect(nodes).toBe(127);
    expect(JSON.stringify(v)).not.toContain('trunc');
    expect(v.c).toBe('TreeNode');
  });
  it('n-ary children arrays do not use up depth per level either', () => {
    const mk = (d: number): unknown => ({ val: d, children: d >= 12 ? [] : [mk(d + 1), { val: -d, children: [] }] });
    expect(JSON.stringify(createSerializer().value(mk(0)))).not.toContain('trunc');
  });
  it('a shared node becomes a ref, and a very long chain is capped by MAX_ITEMS hops', () => {
    const shared = new TreeNode(1);
    const s = obj(createSerializer().value(new TreeNode(0, shared, shared)));
    expect(obj(s.v.left).id).toBe((s.v.right as { id: string }).id);
    expect((s.v.right as { k: string }).k).toBe('ref');
    let chain = new TreeNode(0);
    for (let i = 0; i < MAX_ITEMS + 50; i++) chain = new TreeNode(i, chain, null);
    expect(JSON.stringify(createSerializer().value(chain))).toContain('trunc');
  });
});

describe('runTrace: trees and call frames', () => {
  const DEPTH = 'function maxDepth(root) { if (root === null) return 0; const l = maxDepth(root.left); const r = maxDepth(root.right); return 1 + Math.max(l, r); }';

  it('an array arg for a tree param becomes TreeNodes; the result is a tree node', () => {
    const t = runTrace('function f(root) { return root; }  function g() {}', 'root = [1, 2, 3]');
    expect(t.error).toBeUndefined();
    expect(t.hints.treeParams).toEqual([]); // no .left read: stays an array
    const u = runTrace('function f(root) { root.left.val = 5; return root; }', 'root = [1, 2, 3]');
    expect(u.error).toBeUndefined();
    expect(obj(u.result).c).toBe('TreeNode');
  });

  it('frames get a per-call id: sibling calls at the same depth differ', () => {
    const t = runTrace(DEPTH, 'root = [1, 2, 3]');
    expect(t.error).toBeUndefined();
    expect(t.result).toBe(2);
    const ids = new Set<number>();
    for (const s of t.steps) for (const f of s.stack) ids.add(f.id);
    expect(ids.size).toBe(7); // 1 + 2 children + 4 null calls
    // the two depth-2 calls from the root are different frames
    const atDepth2 = new Set(t.steps.filter((s) => s.stack.length === 2).map((s) => s.stack[1].id));
    expect(atDepth2.size).toBe(2);
    // ids count up in call order
    const firstSeen = t.steps.flatMap((s) => s.stack.map((f) => f.id)).filter((id, i, a) => a.indexOf(id) === i);
    expect(firstSeen).toEqual([...firstSeen].sort((a, b) => a - b));
  });

  it('frames record argument display forms and the ids of object arguments', () => {
    const t = runTrace(DEPTH, 'root = [1, 2]');
    const top = t.steps[0].stack[0];
    expect(top.args).toEqual(['⟨1⟩']);
    expect(top.refs).toHaveLength(1);
    const deep = t.steps.find((s) => s.stack.length === 3)!;
    expect(deep.stack[2].args).toEqual(['null']);
    expect(deep.stack[2].refs).toBeUndefined();
    // the id in refs is the id the snapshot uses for that node
    const snap = obj(t.steps[0].vars.root);
    expect(top.refs![0]).toBe(snap.id);
  });

  it('short arrays show their contents in frame args, long ones their length', () => {
    const t = runTrace('function f(a, b) { return a.length + b.length; }', 'a = [1, 2, 3], b = [1,2,3,4,5,6,7]');
    expect(t.steps[0].stack[0].args).toEqual(['[1,2,3]', '[7]']);
  });

  it('TreeNode is a global usable with new; a TreeNode the code declares itself wins', () => {
    const own = runTrace('class TreeNode { constructor(v) { this.val = v * 10; this.left = null; this.right = null; } }\nfunction f(root) { const n = new TreeNode(2); return n.val + (root ? root.left : 0); }', 'root = [1]');
    expect(own.error).toBeUndefined();
    expect(own.result).toBe(20);
    const builtin = runTrace('function f() { const n = new TreeNode(2, new TreeNode(1), null); return n; }', '');
    expect(builtin.error).toBeUndefined();
    expect(obj(builtin.result).c).toBe('TreeNode');
  });
});
