import { describe, expect, it } from 'vitest';
import { runTrace } from '../engine/run';
import type { Composite, SVal, Trace } from '../engine/types';
import { problems } from '../problems';
import { buildView, pointerColors } from './infer';
import type { View } from './infer';
import { triePlan, trieNode } from './tries';
import type { TrieView } from './tries';
import { indexStep, isTreeNode } from './values';

const example = (slug: string) => problems.find((p) => p.slug === slug)!;
const viewAt = (t: Trace, i: number): View => buildView(t, i, pointerColors(t));
const triesIn = (v: View) => v.items.filter((i): i is TrieView => i.type === 'trie');
const lastWith = (t: Trace, pred: (v: TrieView) => boolean) => {
  for (let i = t.steps.length - 1; i >= 0; i--) {
    const tv = triesIn(viewAt(t, i)).find(pred);
    if (tv) return { tv, i };
  }
  return null;
};
const obj = (id: string, v: Record<string, SVal>, c?: string): SVal => ({ k: 'obj', id, v, ...(c ? { c } : {}) });
const arr = (id: string, v: SVal[]): SVal => ({ k: 'arr', id, v });
const idxOf = (v: SVal): Map<string, Composite> => indexStep({ line: 1, vars: { v }, stack: [] });

describe('trieNode', () => {
  it('plain nested objects with single-character keys and a $ end marker', () => {
    const leaf = obj('o3', { $: true });
    const mid = obj('o2', { b: leaf });
    const root = obj('o1', { a: mid });
    const idx = idxOf(root);
    expect(trieNode(root, idx)).toMatchObject({ id: 'o1', isEnd: false, kids: [{ ch: 'a', id: 'o2' }] });
    expect(trieNode(leaf, idx)).toMatchObject({ isEnd: true, kids: [] });
  });
  it('class nodes: children object, Map and array of 26', () => {
    const child = obj('o9', { children: obj('o10', {}), isEnd: true });
    const byObj = obj('o1', { children: obj('o2', { c: child, a: child }), isEnd: false });
    expect(trieNode(byObj, idxOf(byObj))!.kids.map((k) => k.ch)).toEqual(['a', 'c']);
    const byMap = obj('o1', { children: { k: 'map', id: 'o2', v: [['x', child]] }, isEnd: false });
    expect(trieNode(byMap, idxOf(byMap))!.kids).toEqual([{ ch: 'x', id: 'o9' }]);
    const slots = Array.from({ length: 26 }, (_, i) => (i === 2 ? child : null));
    const byArr = obj('o1', { children: arr('o2', slots), isEnd: false });
    expect(trieNode(byArr, idxOf(byArr))!.kids).toEqual([{ ch: 'c', id: 'o9' }]);
  });
  it('word flag: a stored word marks the end', () => {
    const n = obj('o1', { children: obj('o2', {}), word: 'cat' });
    expect(trieNode(n, idxOf(n))).toMatchObject({ isEnd: true, word: 'cat' });
  });
  it('not tries: counters, long keys, n-ary tree nodes, empty objects', () => {
    for (const v of [obj('o1', { a: 1, b: 2 }), obj('o1', { ab: obj('o2', {}) }), obj('o1', { val: 1, children: arr('o2', []) }), obj('o1', {}), obj('o1', { a: 'x' })]) expect(trieNode(v, idxOf(v))).toBeNull();
    expect(trieNode(obj('o1', {}), new Map(), true)).toMatchObject({ kids: [] });
  });
  it('a node with a 26-slot children array or an isEnd flag is not an n-ary tree node', () => {
    const slots = arr('o2', Array.from({ length: 26 }, () => null));
    expect(isTreeNode(obj('o1', { children: slots, isEnd: false }))).toBe(false);
    expect(isTreeNode(obj('o1', { children: arr('o3', []), isEnd: true }))).toBe(false);
    expect(isTreeNode(obj('o1', { val: 1, children: arr('o3', []) }))).toBe(true);
  });
});

describe('Implement Trie example', () => {
  const p = example('implement-trie');
  const t = runTrace(p.code, p.args);
  it('runs and builds a trie card, never also a JSON tree / table / sequence', () => {
    expect(t.error).toBeUndefined();
    expect(triePlan(t)!.roots.has('root')).toBe(true);
    const f = lastWith(t, (v) => v.nodes.length > 5)!;
    const v = viewAt(t, f.i);
    expect(triesIn(v)).toHaveLength(1);
    expect(v.items.some((i) => (i.type === 'tree' || i.type === 'table' || i.type === 'seq') && ['root', 'node'].includes(i.name))).toBe(false);
    expect(v.chips.some((c) => c.name === 'root' || c.name === 'node')).toBe(false);
  });
  it('the trie of "apple": root bullet, a chain of letters, the last node ends a word', () => {
    let f: { tv: TrieView } | null = null;
    for (let i = 0; i < t.steps.length && !f; i++) {
      const tv = triesIn(viewAt(t, i)).find((x) => x.nodes.length === 6 && x.words === 1);
      if (tv) f = { tv };
    }
    expect(f).not.toBeNull();
    const byDepth = [...f!.tv.nodes].sort((a, b) => a.y - b.y);
    expect(byDepth.map((n) => n.ch).join('')).toBe('apple');
    expect(byDepth[0].ch).toBe('');
    expect(f!.tv.nodes.filter((n) => n.isEnd).map((n) => n.ch)).toEqual(['e']);
  });
  it('the cursor is a pointer tag; the path root -> cursor and the cursor node light up', () => {
    // walking down "app" while searching: node is on the second p
    let found: TrieView | null = null;
    for (let i = 0; i < t.steps.length && !found; i++) {
      const tv = triesIn(viewAt(t, i)).find((x) => x.nodes.some((n) => n.active && n.ch === 'p' && n.y === 2));
      if (tv) found = tv;
    }
    expect(found).not.toBeNull();
    const active = found!.nodes.find((n) => n.active)!;
    expect(active.tags.map((x) => x.name)).toContain('node');
    expect(found!.nodes.filter((n) => n.path).map((n) => n.ch).sort()).toEqual(['', 'a'].sort());
    expect(found!.edges.filter((e) => e.onPath)).toHaveLength(2);
  });
  it('nodes created at this step are marked fresh (and only those)', () => {
    let fresh = 0;
    for (let i = 1; i < t.steps.length; i++) {
      const tv = triesIn(viewAt(t, i))[0];
      if (tv) fresh += tv.nodes.filter((n) => n.fresh).length;
    }
    expect(fresh).toBeGreaterThanOrEqual(5);
    const first = triesIn(viewAt(t, t.steps.findIndex((s) => s.vars.root && Object.keys((s.vars.root as { v: object }).v).length > 0)))[0];
    expect(first.nodes.filter((n) => n.fresh).length).toBeLessThanOrEqual(1);
  });
  it('an empty root object that later becomes a trie is a trie from the start', () => {
    const i = t.steps.findIndex((s) => s.vars.root && Object.keys((s.vars.root as { v: object }).v).length === 0);
    expect(i).toBeGreaterThanOrEqual(0);
    const tv = triesIn(viewAt(t, i))[0];
    expect(tv.nodes).toHaveLength(1);
    expect(tv.nodes[0].ch).toBe('');
  });
});

describe('class-style tries', () => {
  const src = `class TrieNode { constructor() { this.children = {}; this.isEnd = false; } }
    class Trie {
      constructor() { this.root = new TrieNode(); }
      insert(w) { let n = this.root; for (const c of w) { if (!n.children[c]) n.children[c] = new TrieNode(); n = n.children[c]; } n.isEnd = true; }
    }
    function run(words) { const trie = new Trie(); for (const w of words) trie.insert(w); return trie.root.isEnd; }`;
  const t = runTrace(src, 'words = ["to", "tea", "ten"]');
  it('a Trie instance with a root field is drawn as the trie', () => {
    expect(t.error).toBeUndefined();
    const f = lastWith(t, (v) => v.nodes.length > 4)!;
    expect(f.tv.name).toBe('trie');
    expect(f.tv.words).toBe(3);
    expect(f.tv.nodes).toHaveLength(6); // root, t, o, e, a, n
    const v = viewAt(t, f.i);
    expect(v.items.some((i) => i.type === 'tree' && i.name === 'trie')).toBe(false);
  });
  it('does not show up as an n-ary tree', () => {
    const f = lastWith(t, (v) => v.nodes.length > 4)!;
    expect(viewAt(t, f.i).items.some((i) => i.type === 'btree')).toBe(false);
  });
});

describe('caps', () => {
  it('more than 200 nodes: the rest is counted, not drawn', () => {
    const t = runTrace(`function f() {
      const root = {};
      for (let a = 0; a < 26; a++) for (let b = 0; b < 12; b++) { const x = String.fromCharCode(97 + a); const y = String.fromCharCode(97 + b); if (!root[x]) root[x] = {}; root[x][y] = { $: true }; }
      return root;
    }`, '');
    const i = t.steps.length - 1;
    const tv = triesIn(viewAt(t, t.steps.findIndex((s) => s.ret !== undefined) >= 0 ? t.steps.findIndex((s) => s.ret !== undefined) : i))[0];
    expect(tv.nodes.length).toBeLessThanOrEqual(200);
    expect(tv.more).toBeGreaterThan(0);
  });
});
