import { describe, expect, it } from 'vitest';
import { runTrace } from '../engine/run';
import { problems } from '../problems';
import { buildView, pointerColors } from './infer';
import type { View } from './infer';
import { genericKinds, orderKinds, parseViewAs, resolveChoice, viewAsKey } from './viewas';

const arr = (v: unknown[]) => ({ k: 'arr' as const, id: 'a', v: v as never[] });
const example = (slug: string) => {
  const p = problems.find((x) => x.slug === slug)!;
  return runTrace(p.code, p.args);
};

describe('genericKinds', () => {
  it('flat numeric arrays: cells, bars, stack, queue, deque, table, JSON', () => {
    expect(genericKinds(arr([1, 2, 3]))).toEqual(['cells', 'bars', 'stack', 'queue', 'deque', 'table', 'json']);
  });
  it('flat arrays of text have no bars; nested arrays have no cells', () => {
    expect(genericKinds(arr(['a', 'b']))).toEqual(['cells', 'stack', 'queue', 'deque', 'table', 'json']);
    expect(genericKinds(arr([arr([1]), arr([2])]))).toEqual(['stack', 'queue', 'deque', 'table', 'json']);
  });
  it('more than 64 items: no bars', () => {
    expect(genericKinds(arr(Array.from({ length: 65 }, (_, i) => i)))).not.toContain('bars');
  });
  it('maps, sets and objects: table or JSON; plain values: none', () => {
    expect(genericKinds({ k: 'map', id: 'm', v: [] })).toEqual(['table', 'json']);
    expect(genericKinds({ k: 'obj', id: 'o', v: {} })).toEqual(['table', 'json']);
    expect(genericKinds(5)).toEqual([]);
    expect(genericKinds('abc')).toEqual([]);
  });
});

describe('stored choices', () => {
  it('parse: malformed json, wrong shapes and unknown kinds are dropped', () => {
    expect(parseViewAs(null)).toEqual({});
    expect(parseViewAs('{oops')).toEqual({});
    expect(parseViewAs('[1]')).toEqual({});
    expect(parseViewAs('{"f:a":"bars","f:b":"nope","f:c":3}')).toEqual({ 'f:a': 'bars' });
  });
  it('key is function + variable', () => {
    expect(viewAsKey('twoSum', 'nums')).toBe('twoSum:nums');
    expect(viewAsKey(undefined, 'x')).toBe(':x');
  });
  it('menu order', () => {
    expect(orderKinds(['json', 'bars', 'cells'])).toEqual(['cells', 'bars', 'json']);
  });
  it('resolveChoice: a valid generic choice is forced, the automatic special view is a no-op, anything else is a note', () => {
    const generic = genericKinds(arr([1, 2]));
    expect(resolveChoice(undefined, generic, undefined, 'a')).toEqual({ choice: 'auto' });
    expect(resolveChoice('bars', generic, undefined, 'a')).toEqual({ kind: 'bars', choice: 'bars' });
    expect(resolveChoice('heap', generic, 'heap', 'a')).toEqual({ choice: 'heap' });
    const bad = resolveChoice('heap', generic, undefined, 'a');
    expect(bad.kind).toBeUndefined();
    expect(bad.choice).toBe('auto');
    expect(bad.note).toMatch(/Heap/);
  });
});

describe('buildView with view as', () => {
  const t = example('kth-largest-element');
  const i = t.steps.findIndex((s) => (s.vars.heap as { v?: { v: unknown[] } } | undefined)?.v && ((s.vars.heap as { v: { heap?: { v: unknown[] } } }).v.heap?.v.length ?? 0) > 1);
  const types = (v: View, name: string) => v.items.filter((x) => 'name' in x && x.name === name).map((x) => x.type);
  const view = (viewAs = {}) => buildView(t, i, pointerColors(t), viewAs);

  it('every card has a menu entry: options valid for its value, auto selected', () => {
    const v = view();
    for (const it of v.items) expect(v.viewAs[it.name], it.name).toBeDefined();
    expect(v.viewAs.nums.options).toEqual(['cells', 'bars', 'stack', 'queue', 'deque', 'table', 'json']);
    expect(v.viewAs.nums.choice).toBe('auto');
    expect(v.viewAs.nums.key).toBe(`${t.fn}:nums`);
  });
  it('an automatic special view is listed as an option of its variable', () => {
    const v = view();
    expect(types(v, 'heap')).toEqual(['heap']);
    expect(v.viewAs.heap.options).toContain('heap');
    expect(v.viewAs.heap.shown).toBe('heap');
  });
  it('forcing a generic view replaces the heap card with that view', () => {
    const v = view({ [`${t.fn}:heap`]: 'json' });
    expect(types(v, 'heap')).toEqual(['tree']);
    expect(v.viewAs.heap.choice).toBe('json');
  });
  it('forcing cells / stack / table on an array', () => {
    expect(types(view({ [`${t.fn}:nums`]: 'stack' }), 'nums')).toEqual(['linear']);
    const tab = view({ [`${t.fn}:nums`]: 'table' });
    expect(types(tab, 'nums')).toEqual(['table']);
    expect((tab.items.find((x) => x.type === 'table' && x.name === 'nums') as { rows: unknown[] }).rows).toHaveLength(6);
  });
  it('choosing the automatic special view again changes nothing', () => {
    expect(types(view({ [`${t.fn}:heap`]: 'heap' }), 'heap')).toEqual(['heap']);
  });
  it('a choice that does not fit the value falls back to auto with a note', () => {
    const v = view({ [`${t.fn}:nums`]: 'intervals', [`${t.fn}:k`]: 'bars' });
    expect(types(v, 'nums')).toEqual(['seq']);
    expect(v.viewAs.nums.choice).toBe('auto');
    expect(v.viewAs.nums.note).toMatch(/Intervals/);
  });
  it('a choice stored for another function is not applied', () => {
    expect(types(view({ 'other:nums': 'json' }), 'nums')).toEqual(['seq']);
  });
  it('a forced-away interval lane or grid does not come back as another detected view', () => {
    const m = example('merge-intervals');
    const j = m.steps.findIndex((s) => s.vars.merged);
    const v = buildView(m, j, pointerColors(m), { [`${m.fn}:intervals`]: 'json' });
    expect(v.items.filter((x) => x.type === 'tree' && x.name === 'intervals')).toHaveLength(1);
    expect(v.items.some((x) => x.type === 'grid' && x.name === 'intervals')).toBe(false);
    expect(v.items.some((x) => x.type === 'intervals')).toBe(true); // the merged lane is still drawn
  });
});
