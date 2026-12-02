import { describe, expect, it } from 'vitest';
import { runTrace } from '../engine/run';
import type { Trace } from '../engine/types';
import { problems } from '../problems';
import { dsuChange, dsuPlan, isParentArray } from './dsu';
import type { DsuView } from './dsu';
import { explainStep, dsuPhrase } from './explain';
import { buildView, pointerColors } from './infer';
import type { View } from './infer';

const example = (slug: string) => problems.find((p) => p.slug === slug)!;
const viewAt = (t: Trace, i: number): View => buildView(t, i, pointerColors(t));
const dsuIn = (v: View) => v.items.filter((i): i is DsuView => i.type === 'dsu');

const FN = `function f() {
  const parent = [0, 1, 2, 3, 4];
  function find(x) {
    if (parent[x] !== x) parent[x] = find(parent[x]);
    return parent[x];
  }
  parent[1] = 0;
  parent[2] = 1;
  parent[3] = 2;
  const r = find(3);
  parent[4] = r;
  return parent;
}`;

describe('detection', () => {
  const t = runTrace(FN, '');
  it('a parent array of valid indexes plus a function called find', () => {
    expect([...dsuPlan(t)!.names]).toEqual(['parent']);
  });
  it('no find function: not union-find', () => {
    expect(dsuPlan(runTrace(FN.replace(/find/g, 'seek'), ''))).toBeNull();
  });
  it('an array with another name, or with out-of-range values, is not a parent array', () => {
    expect(dsuPlan(runTrace(FN.replace(/parent/g, 'items'), ''))).toBeNull();
    expect(isParentArray({ k: 'arr', id: 'a', v: [0, 5] })).toBe(false);
    expect(isParentArray({ k: 'arr', id: 'a', v: [1, 0] })).toBe(true);
    expect(isParentArray({ k: 'arr', id: 'a', v: [] })).toBe(false);
  });
  it('the parent array is a forest card, not a sequence', () => {
    const v = viewAt(t, t.steps.length - 1);
    expect(dsuIn(v)).toHaveLength(1);
    expect(v.items.some((i) => (i.type === 'seq' || i.type === 'linear') && i.name === 'parent')).toBe(false);
  });
});

describe('forest view', () => {
  const t = runTrace(FN, '');
  const stepWhere = (pred: (p: number[]) => boolean) => t.steps.findIndex((s) => {
    const a = s.vars.parent as { v: number[] } | undefined;
    return !!a && pred(a.v);
  });
  it('initially every node is a root; the head counts components', () => {
    const d = dsuIn(viewAt(t, stepWhere((p) => p.length === 5)))[0];
    expect(d.components).toBe(5);
    expect(d.nodes.every((n) => n.root)).toBe(true);
    expect(d.edges).toHaveLength(0);
  });
  it('a chain 3 -> 2 -> 1 -> 0: roots on top, children below, one edge per non-root', () => {
    const d = dsuIn(viewAt(t, stepWhere((p) => p.join() === '0,0,1,2,4')))[0];
    expect(d.components).toBe(2);
    const y = (id: string) => d.nodes.find((n) => n.id === id)!.y;
    expect([y('0'), y('1'), y('2'), y('3')]).toEqual([0, 1, 2, 3]);
    expect(d.edges.map((e) => `${e.from}>${e.to}`).sort()).toEqual(['1>0', '2>1', '3>2']);
    expect(d.nodes.filter((n) => n.root).map((n) => n.id)).toEqual(['0', '4']);
    expect(d.parent.map((c) => c.v)).toEqual([0, 0, 1, 2, 4]);
    expect(d.depth).toBe(4);
  });
  it('a union marks the new root edge; a path compression marks the node pointed straight up', () => {
    const union = dsuIn(viewAt(t, stepWhere((p) => p.join() === '0,0,2,3,4')))[0];
    expect(union.edges.find((e) => e.from === '1')!.kind).toBe('union');
    expect(union.parent[1].changed).toBe(true);
    const compressed = dsuIn(viewAt(t, stepWhere((p) => p.join() === '0,0,0,2,4')))[0];
    expect(compressed.edges.find((e) => e.from === '2')!.kind).toBe('compress');
  });
  it('compression moves the node up: its position is that of a child of the root', () => {
    const before = dsuIn(viewAt(t, stepWhere((p) => p.join() === '0,0,1,2,4')))[0];
    const after = dsuIn(viewAt(t, stepWhere((p) => p.join() === '0,0,0,0,4')))[0];
    const at = (d: DsuView, id: string) => d.nodes.find((n) => n.id === id)!;
    expect(at(before, '3').y).toBe(3);
    expect(at(after, '3').y).toBe(1);
  });
  it('a parent cycle (a bug) still draws every node', () => {
    const c = runTrace('function f() { const parent = [1, 0, 2]; function find(x) { return parent[x]; } return find(0); }', '');
    const d = dsuIn(viewAt(c, c.steps.length - 1))[0];
    expect(d.nodes).toHaveLength(3);
  });
});

describe('explain: union-find phrases', () => {
  const t = runTrace(FN, '');
  const hints = t.steps.map((_, i) => explainStep(t, i)?.hint ?? '');
  it('union and path compression', () => {
    expect(hints.some((h) => /^union 0 ∪ 1 \(root 1 → 0\)$/.test(h))).toBe(true);
    expect(hints.some((h) => /^find\(\d\) compresses path$/.test(h))).toBe(true);
  });
  it('dsuPhrase wording', () => {
    expect(dsuPhrase({ kind: 'union', root: 5, to: 3 })).toBe('union 3 ∪ 5 (root 5 → 3)');
    expect(dsuPhrase({ kind: 'compress', i: 4 })).toBe('find(4) compresses path');
    expect(dsuChange(t, 0)).toBeNull();
  });
});

describe('Redundant Connection example (class UnionFind)', () => {
  const p = example('redundant-connection');
  const t = runTrace(p.code, p.args);
  it('the instance with parent and rank fields is the card; rank shows under the roots', () => {
    expect(t.error).toBeUndefined();
    let seen: DsuView | null = null;
    for (let i = 0; i < t.steps.length; i++) {
      const d = dsuIn(viewAt(t, i)).find((x) => x.components === 2 && x.name === 'uf');
      if (d) seen = d;
    }
    expect(seen).not.toBeNull();
    expect(seen!.auxName).toBe('rank');
    expect(seen!.nodes.filter((n) => n.root && n.label !== undefined).length).toBe(2);
    const v = viewAt(t, t.steps.length - 1);
    expect(v.items.some((i) => i.type === 'tree' && i.name === 'uf')).toBe(false);
  });
  it('the edges param is still a graph, not a pair of intervals', () => {
    const v = viewAt(t, t.steps.length - 1);
    expect(v.items.some((i) => i.type === 'intervals')).toBe(false);
  });
});

describe('1-indexed parent arrays', () => {
  it('Redundant Connection: unused index 0 is not drawn or counted', () => {
    const p = example('redundant-connection');
    const t = runTrace(p.code, p.args);
    const d = dsuIn(viewAt(t, t.steps.length - 1))[0];
    expect(d.nodes.some((n) => n.id === '0')).toBe(false);
    expect(d.components).toBe(1);
  });
});
