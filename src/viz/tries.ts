import type { Composite, SVal, Step, Trace } from '../engine/types';
import type { Tag } from './lists';
import { layoutRoots, layoutTree } from './trees';
import { indexStep, isComposite, resolve } from './values';

type Obj = Extract<Composite, { k: 'obj' }>;

/** end-of-word flags a trie node may carry */
export const END_KEYS = ['isEnd', 'end', 'isWord', 'word', 'isEndOfWord', 'endOfWord', '$'];
const CURRENT = /^(node|cur|curr|current|p|ptr)$/;
const MAX_NODES = 200;

const isChar = (k: string) => k.length === 1;
const target = (x: SVal | undefined, idx: Map<string, Composite>): Obj | null => {
  const r = x === undefined ? undefined : resolve(x, idx);
  return isComposite(r) && r.k === 'obj' ? r : null;
};
const empty = (x: SVal | undefined) => x === null || x === undefined;

export interface TrieNodeInfo {
  id: string;
  isEnd: boolean;
  /** a stored word (`node.word = "apple"`) */
  word?: string;
  /** children in character order */
  kids: { ch: string; id: string }[];
}

/**
 * Is this object a trie node, and what are its children and end flag?
 * Class style: a `children` object / Map / array of 26 plus an optional flag (`isEnd`, `word`...).
 * Plain style: an object whose keys are all single characters, each holding a child object (`{a: {b: {$: true}}}`); `$` is the end marker.
 * `looseEmpty`: an object with no keys at all counts (a root known to be a trie from other steps).
 */
export function trieNode(v: SVal, idx: Map<string, Composite>, looseEmpty = false): TrieNodeInfo | null {
  if (!isComposite(v) || v.k !== 'obj') return null;
  const o = v.v;
  const flagKey = END_KEYS.find((k) => k in o);
  const flagVal = flagKey ? o[flagKey] : undefined;
  const wordStr = typeof o.word === 'string' && o.word ? o.word : undefined;
  if ('children' in o) {
    const ch = resolve(o.children, idx);
    if (!isComposite(ch)) return null;
    let entries: [string, SVal][] | null = null;
    if (ch.k === 'obj') entries = Object.entries(ch.v);
    else if (ch.k === 'map') entries = ch.v.map(([k, x]) => [k, x] as [string, SVal]);
    else if (ch.k === 'arr' && ch.v.length === 26) entries = ch.v.map((x, i) => [String.fromCharCode(97 + i), x] as [string, SVal]);
    if (!entries) return null;
    if (!entries.every(([k, x]) => typeof k === 'string' && isChar(k) && (empty(x) || !!target(x, idx)))) return null;
    const kids = entries.filter(([, x]) => !empty(x)).map(([k, x]) => ({ ch: k, id: target(x, idx)!.id }));
    if (!kids.length && !flagKey && ch.k !== 'arr') return null;
    return { id: v.id, isEnd: !!flagVal, ...(wordStr ? { word: wordStr } : {}), kids: kids.sort((a, b) => (a.ch < b.ch ? -1 : a.ch > b.ch ? 1 : 0)) };
  }
  if (v.c) return null;
  const keys = Object.keys(o);
  if (!keys.length) return looseEmpty ? { id: v.id, isEnd: false, kids: [] } : null;
  if (!keys.every(isChar)) return null;
  const kids: TrieNodeInfo['kids'] = [];
  let isEnd = false;
  for (const k of keys) {
    const t = target(o[k], idx);
    if (t) kids.push({ ch: k, id: t.id });
    else if (k === '$') isEnd = !!o[k];
    else return null;
  }
  if (!kids.length && !('$' in o)) return null;
  return { id: v.id, isEnd, kids: kids.sort((a, b) => (a.ch < b.ch ? -1 : a.ch > b.ch ? 1 : 0)) };
}

/** The root a variable stands for: itself when it is a trie node, or the `root` field of an object (a Trie class instance). */
function rootOf(v: SVal, idx: Map<string, Composite>, loose: boolean): { node: Obj; instance: boolean } | null {
  if (!isComposite(v) || v.k !== 'obj') return null;
  if (trieNode(v, idx, loose)) return { node: v, instance: false };
  if ('root' in v.v) {
    const r = target(v.v.root, idx);
    if (r && trieNode(r, idx, true)) return { node: r, instance: true };
  }
  return null;
}

/** Every node under a root by id (children before the cap first, breadth-first). */
function collect(root: Obj, idx: Map<string, Composite>): { nodes: Map<string, TrieNodeInfo>; parent: Map<string, string>; edge: Map<string, string>; more: number } {
  const nodes = new Map<string, TrieNodeInfo>();
  const parent = new Map<string, string>();
  const edge = new Map<string, string>();
  const seen = new Set<string>([root.id]);
  let more = 0;
  const queue: Obj[] = [root];
  for (let q = 0; q < queue.length; q++) {
    const n = queue[q];
    const info = trieNode(n, idx, true);
    if (!info) continue;
    if (nodes.size >= MAX_NODES) {
      more++;
      continue;
    }
    nodes.set(n.id, info);
    for (const k of info.kids) {
      const t = idx.get(k.id);
      if (!t || t.k !== 'obj' || seen.has(k.id)) continue;
      seen.add(k.id);
      parent.set(k.id, n.id);
      edge.set(k.id, k.ch);
      queue.push(t);
    }
  }
  return { nodes, parent, edge, more };
}

/* ---------- trace-wide facts ---------- */

interface Cand {
  name: string;
  node: Obj;
  instance: boolean;
  tree: ReturnType<typeof collect>;
}

/** The tries of one step: variables holding a trie node that is not inside another variable's trie (those are cursors). */
function findRoots(step: Step, idx: Map<string, Composite>, loose: Set<string>): Cand[] {
  const cands: Cand[] = [];
  for (const [name, raw] of Object.entries(step.vars)) {
    const r = rootOf(resolve(raw, idx), idx, loose.has(name));
    if (r) cands.push({ name, ...r, tree: collect(r.node, idx) });
  }
  return cands.filter((c, k) => !cands.some((o) => o.node.id !== c.node.id && o.tree.nodes.has(c.node.id)) && cands.findIndex((o) => o.node.id === c.node.id) === k);
}

export interface TriePlan {
  /** variables that held a trie root (a Trie instance counts) */
  roots: Set<string>;
  /** variables that pointed at a node somewhere inside a trie (cursors) */
  nodeVars: string[];
}
const plans = new WeakMap<Trace, TriePlan | null>();

/** Tries of a trace (null when there are none). Cached per trace. */
export function triePlan(trace: Trace): TriePlan | null {
  if (plans.has(trace)) return plans.get(trace)!;
  const roots = new Set<string>();
  const nodeVars: string[] = [];
  const none = new Set<string>();
  const idxs = trace.steps.map((s) => indexStep(s));
  const ids: Set<string>[] = trace.steps.map((step, i) => {
    const set = new Set<string>();
    for (const c of findRoots(step, idxs[i], none)) {
      roots.add(c.name);
      for (const id of c.tree.nodes.keys()) set.add(id);
    }
    return set;
  });
  if (!roots.size) {
    plans.set(trace, null);
    return null;
  }
  trace.steps.forEach((step, i) => {
    for (const [name, raw] of Object.entries(step.vars)) {
      const v = resolve(raw, idxs[i]);
      if (isComposite(v) && v.k === 'obj' && ids[i].has(v.id) && !roots.has(name) && !nodeVars.includes(name)) nodeVars.push(name);
    }
  });
  const plan: TriePlan = { roots, nodeVars };
  plans.set(trace, plan);
  return plan;
}

/* ---------- the view of one step ---------- */

export interface TrieNodeView {
  id: string;
  /** the letter on the edge into this node ('' for the root) */
  ch: string;
  x: number;
  y: number;
  isEnd: boolean;
  word?: string;
  tags: Tag[];
  /** the node a cursor variable (`node`, `cur`...) is on */
  active: boolean;
  /** between the root and the active node */
  path: boolean;
  /** did not exist at the previous step */
  fresh: boolean;
}
export interface TrieEdgeView {
  id: string;
  from: string;
  to: string;
  onPath: boolean;
}
export interface TrieView {
  type: 'trie';
  name: string;
  id: string;
  nodes: TrieNodeView[];
  edges: TrieEdgeView[];
  width: number;
  depth: number;
  /** nodes beyond the cap */
  more: number;
  words: number;
}
export interface TriesAtStep {
  views: TrieView[];
  tagged: Set<string>;
}

export function buildTries(trace: Trace, stepIndex: number, step: Step, idx: Map<string, Composite>, colors: Record<string, number>): TriesAtStep {
  const out: TriesAtStep = { views: [], tagged: new Set() };
  const plan = triePlan(trace);
  if (!plan) return out;
  const rootsList = findRoots(step, idx, plan.roots);
  const prevIdx = stepIndex > 0 ? indexStep(trace.steps[stepIndex - 1]) : null;
  for (const c of rootsList) {
    out.tagged.add(c.name);
    const { nodes, parent, edge, more } = c.tree;
    // cursors
    const tags = new Map<string, Tag[]>();
    let active: string | null = null;
    for (const [name, raw] of Object.entries(step.vars)) {
      const v = resolve(raw, idx);
      if (!isComposite(v) || v.k !== 'obj' || !nodes.has(v.id)) continue;
      out.tagged.add(name);
      if (name === c.name && !c.instance) continue;
      (tags.get(v.id) ?? tags.set(v.id, []).get(v.id)!).push({ name, color: colors[name] ?? 1 });
      if (!active && CURRENT.test(name)) active = v.id;
    }
    const path = new Set<string>();
    for (let at = active; at; at = parent.get(at) ?? null) path.add(at);
    // nodes that are new since the previous step
    let before: Set<string> | null = null;
    const prevRaw = trace.steps[stepIndex - 1]?.vars[c.name];
    if (prevIdx && prevRaw !== undefined) {
      const pr = rootOf(resolve(prevRaw, prevIdx), prevIdx, true);
      before = pr ? new Set(collect(pr.node, prevIdx).nodes.keys()) : null;
    }
    const layout = layoutTree(layoutRoots([c.node.id], (id) => (nodes.get(id)?.kids ?? []).map((k) => (nodes.has(k.id) ? k.id : null))), 'leaves');
    const views: TrieNodeView[] = [];
    for (const [id, info] of nodes) {
      const p = layout.pos.get(id);
      if (!p) continue;
      views.push({ id, ch: id === c.node.id ? '' : (edge.get(id) ?? ''), x: p.x, y: p.y, isEnd: info.isEnd, ...(info.word ? { word: info.word } : {}), tags: tags.get(id) ?? [], active: id === active, path: path.has(id) && id !== active, fresh: !!before && !before.has(id) });
    }
    const edges: TrieEdgeView[] = [];
    for (const [id, pid] of parent) if (layout.pos.has(id) && layout.pos.has(pid)) edges.push({ id: `${pid}>${id}`, from: pid, to: id, onPath: path.has(id) && path.has(pid) });
    out.views.push({ type: 'trie', name: c.name, id: `trie:${c.node.id}`, nodes: views, edges, width: layout.width, depth: layout.depth, more, words: views.filter((n) => n.isEnd).length });
  }
  return out;
}
