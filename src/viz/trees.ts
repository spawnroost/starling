import type { Composite, SVal, Step, Trace } from '../engine/types';
import { classifyLinear } from './linear';
import type { Tag } from './lists';
import { indexStep, isComposite, isLinkNode, isTreeNode, nodeLabel, resolve } from './values';

type Obj = Extract<Composite, { k: 'obj' }>;

/* ---------- tidy layered layout (shared with the recursion tree) ---------- */

export interface LayoutNode {
  id: string;
  /** binary trees: [left, right] (null = no child); n-ary: the children in order */
  kids: (LayoutNode | null)[];
}
export interface Placed {
  /** column, in node slots (fractional for parents centred over their children) */
  x: number;
  /** depth, 0 = root */
  y: number;
}
export interface Layout {
  pos: Map<string, Placed>;
  /** number of columns used */
  width: number;
  /** number of levels */
  depth: number;
}

/**
 * `inorder` (binary trees): x is the in-order index, so left subtrees sit left of their parent and right ones right.
 * `leaves` (n-ary trees, call trees): leaves take consecutive columns, a parent is centred over its first and last child.
 * Several roots are laid side by side. Positions are keyed by node id so a changed tree moves nodes rather than re-creating them.
 */
export function layoutTree(roots: LayoutNode[], mode: 'inorder' | 'leaves'): Layout {
  const pos = new Map<string, Placed>();
  let next = 0;
  let depth = 0;
  const walk = (n: LayoutNode, y: number): number => {
    depth = Math.max(depth, y + 1);
    const kids = n.kids.filter((k): k is LayoutNode => !!k);
    let x: number;
    if (mode === 'inorder') {
      const [first, ...rest] = n.kids;
      if (first) walk(first, y + 1);
      x = next++;
      for (const k of rest) if (k) walk(k, y + 1);
    } else if (!kids.length) x = next++;
    else {
      const xs = kids.map((k) => walk(k, y + 1));
      x = (xs[0] + xs[xs.length - 1]) / 2;
    }
    pos.set(n.id, { x, y });
    return x;
  };
  for (const r of roots) walk(r, 0);
  return { pos, width: Math.max(1, next), depth };
}

/** Build LayoutNodes from an id -> child ids map; a node reachable twice (or a cycle) is drawn once. */
export function layoutRoots(rootIds: string[], kidsOf: (id: string) => (string | null)[]): LayoutNode[] {
  const seen = new Set<string>();
  const make = (id: string): LayoutNode => {
    seen.add(id);
    return { id, kids: kidsOf(id).map((k) => (k && !seen.has(k) ? make(k) : null)) };
  };
  return rootIds.filter((r) => !seen.has(r)).map(make);
}

/* ---------- reading tree nodes out of a snapshot ---------- */

const targetId = (x: SVal | undefined): string | null => (isComposite(x) && (x.k === 'obj' || x.k === 'ref') ? x.id : null);

/** Child ids of a node: [left, right] for binary nodes (null = none), the `children` array otherwise. */
export function kidIds(node: Obj, idx: Map<string, Composite>): { kids: (string | null)[]; nary: boolean } {
  if ('left' in node.v || 'right' in node.v) return { kids: [targetId(node.v.left), targetId(node.v.right)], nary: false };
  const arr = resolve(node.v.children, idx);
  const kids = isComposite(arr) && arr.k === 'arr' ? arr.v.map(targetId).filter((k): k is string => !!k) : [];
  return { kids, nary: true };
}

const isPlainTree = (n: SVal): boolean => isTreeNode(n) && !isLinkNode(n as Obj);

/** Every tree node of a snapshot by id (children that are plain objects without link fields count as leaves). */
export function collectTreeNodes(idx: Map<string, Composite>): Map<string, Obj> {
  const out = new Map<string, Obj>();
  for (const n of idx.values()) if (isPlainTree(n)) out.set((n as Obj).id, n as Obj);
  for (const n of [...out.values()]) {
    for (const k of kidIds(n, idx).kids) {
      const c = k ? idx.get(k) : undefined;
      if (c && c.k === 'obj' && !out.has(c.id) && !isLinkNode(c as Obj)) out.set(c.id, c);
    }
  }
  return out;
}

/* ---------- trace-wide facts ---------- */

/** What a node looked like from `step` on (recorded only when it differs from the version before). */
export interface NodeVersion {
  step: number;
  label: SVal;
  kids: (string | null)[];
  nary: boolean;
  sig: string;
}

export interface TreePlan {
  /** node id -> order of first appearance in the trace (keeps roots in a stable order) */
  order: Map<string, number>;
  /** node id -> card id; nodes that were ever linked together share a card */
  group: Map<string, string>;
  /** variable names that held a tree node at some step, in order of first appearance */
  nodeVars: string[];
  /** node id -> its versions over the trace */
  versions: Map<string, NodeVersion[]>;
  /** node id -> the step it was first visited at and its place in the visiting order (1-based) */
  visit: Map<string, { step: number; n: number }>;
  /** cards that hold nodes with a `children` array (laid out as n-ary trees) */
  nary: Set<string>;
}

const plans = new WeakMap<Trace, TreePlan | null>();

/**
 * Trace-wide facts about tree nodes (null when the trace has none). Cached per trace.
 * Visiting: a node is visited when a call is entered with it as an argument, or when it leaves a queue / stack variable.
 */
export function treePlan(trace: Trace): TreePlan | null {
  if (plans.has(trace)) return plans.get(trace)!;
  const order = new Map<string, number>();
  const parent = new Map<string, string>();
  const find = (a: string): string => {
    let r = a;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(a, r);
    return r;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  const versions = new Map<string, NodeVersion[]>();
  const naryIds = new Set<string>();
  const nodeVars: string[] = [];
  const events: { step: number; ids: string[] }[] = [];
  const seenFrames = new Set<number>();
  let held = new Map<string, Set<string>>();
  trace.steps.forEach((step, i) => {
    const idx = indexStep(step);
    const nodes = collectTreeNodes(idx);
    for (const node of nodes.values()) {
      if (!order.has(node.id)) {
        order.set(node.id, order.size);
        parent.set(node.id, node.id);
      }
      const { kids, nary } = kidIds(node, idx);
      if (nary) naryIds.add(node.id);
      const label = nodeLabel(node);
      const sig = JSON.stringify([label, kids]);
      const vs = versions.get(node.id) ?? versions.set(node.id, []).get(node.id)!;
      if (!vs.length || vs[vs.length - 1].sig !== sig) vs.push({ step: i, label, kids, nary, sig });
    }
    for (const node of nodes.values()) for (const k of kidIds(node, idx).kids) if (k && order.has(k)) union(node.id, k);
    for (const [name, raw] of Object.entries(step.vars)) {
      const v = resolve(raw, idx);
      if (isComposite(v) && v.k === 'obj' && nodes.has(v.id) && !nodeVars.includes(name)) nodeVars.push(name);
    }
    // calls entered at this step
    const entered: string[] = [];
    for (const f of step.stack) {
      if (seenFrames.has(f.id)) continue;
      seenFrames.add(f.id);
      for (const r of f.refs ?? []) if (r) entered.push(r);
    }
    if (entered.length) events.push({ step: i, ids: entered });
    // queue / stack variables holding nodes: whatever left since the last step was visited
    const now = new Map<string, Set<string>>();
    const removed: string[] = [];
    for (const [name, raw] of Object.entries(step.vars)) {
      const v = resolve(raw, idx);
      if (!isComposite(v) || v.k !== 'arr') continue;
      const ids = new Set(v.v.map(targetId).filter((x): x is string => !!x && nodes.has(x)));
      const before = held.get(name);
      if (before) for (const id of before) if (!ids.has(id)) removed.push(id);
      now.set(name, ids);
    }
    held = now;
    if (removed.length) events.push({ step: i, ids: removed });
  });
  if (!order.size) {
    plans.set(trace, null);
    return null;
  }
  const visit = new Map<string, { step: number; n: number }>();
  for (const ev of events) for (const id of ev.ids) if (order.has(id) && !visit.has(id)) visit.set(id, { step: ev.step, n: visit.size + 1 });
  const first = new Map<string, string>(); // root -> earliest node
  for (const id of order.keys()) {
    const r = find(id);
    if (!first.has(r)) first.set(r, id);
  }
  const group = new Map<string, string>();
  const nary = new Set<string>();
  for (const id of order.keys()) {
    const g = `tree:${first.get(find(id))}`;
    group.set(id, g);
    if (naryIds.has(id)) nary.add(g);
  }
  const plan: TreePlan = { order, group, nodeVars, versions, visit, nary };
  plans.set(trace, plan);
  return plan;
}

const versionAt = (vs: NodeVersion[] | undefined, step: number): NodeVersion | undefined => {
  if (!vs) return undefined;
  for (let i = vs.length - 1; i >= 0; i--) if (vs[i].step <= step) return vs[i];
  return undefined;
};

/* ---------- the view of one step ---------- */

export interface TreeNodeView {
  id: string;
  label: SVal;
  x: number;
  y: number;
  /** variables currently pointing at this node */
  tags: Tag[];
  /** the node the innermost call is working on */
  active: boolean;
  /** an ancestor call's node (the path from the root to the active node) */
  path: boolean;
  /** held in a queue / stack variable */
  frontier: boolean;
  /** visiting order number once visited */
  visit?: number;
  /** its value or a link changed at this step */
  changed: boolean;
}
export interface TreeEdgeView {
  id: string;
  from: string;
  to: string;
  /** both ends are on the call path (root -> active) */
  onPath: boolean;
}
export interface BTreeView {
  type: 'btree';
  name: string;
  id: string;
  nary: boolean;
  nodes: TreeNodeView[];
  edges: TreeEdgeView[];
  width: number;
  depth: number;
}
export interface TreesAtStep {
  views: BTreeView[];
  /** variable names drawn as pointer tags (so they are not repeated as chips / JSON) */
  tagged: Set<string>;
}

const CURRENT_NAMES = /^(node|cur|curr|current)$/;

/**
 * The tree cards for one step: one per group of linked nodes. Nodes a call has in scope but the current
 * snapshot no longer reaches (an ancestor's node during recursion) come from the last step they were seen in,
 * so the whole tree stays on screen while the recursion goes down it.
 */
export function buildTrees(trace: Trace, stepIndex: number, step: Step, idx: Map<string, Composite>, colors: Record<string, number>): TreesAtStep {
  const plan = treePlan(trace);
  const out: TreesAtStep = { views: [], tagged: new Set() };
  if (!plan) return out;
  const now = collectTreeNodes(idx);
  const seeds = new Set<string>(now.keys());
  for (const f of step.stack) for (const r of f.refs ?? []) if (r && plan.order.has(r)) seeds.add(r);
  if (!seeds.size) return out;

  // everything known at this step, then only what is connected to something in scope
  const known = new Map<string, NodeVersion>();
  for (const [id, vs] of plan.versions) {
    const v = versionAt(vs, stepIndex);
    if (v) known.set(id, v);
  }
  const adj = new Map<string, string[]>();
  const link = (a: string, b: string) => (adj.get(a) ?? adj.set(a, []).get(a)!).push(b);
  for (const [id, v] of known)
    for (const k of v.kids)
      if (k && known.has(k)) {
        link(id, k);
        link(k, id);
      }
  const alive = new Set<string>();
  const todo = [...seeds].filter((s) => known.has(s));
  while (todo.length) {
    const id = todo.pop()!;
    if (alive.has(id)) continue;
    alive.add(id);
    todo.push(...(adj.get(id) ?? []));
  }
  if (!alive.size) return out;

  // call path: the innermost call that has a node is active, every call below it is on the path
  let active: string | null = null;
  const path = new Set<string>();
  for (let k = step.stack.length - 1; k >= 0; k--) {
    const r = (step.stack[k].refs ?? []).find((x): x is string => !!x && alive.has(x));
    if (!r) continue;
    if (!active) active = r;
    else path.add(r);
  }

  // pointer tags, and nodes sitting in queue / stack variables
  const tags = new Map<string, Tag[]>();
  const frontier = new Set<string>();
  const linear = classifyLinear(trace);
  let currentVar: string | null = null;
  for (const [name, raw] of Object.entries(step.vars)) {
    const v = resolve(raw, idx);
    if (isComposite(v) && v.k === 'obj' && now.has(v.id)) {
      (tags.get(v.id) ?? tags.set(v.id, []).get(v.id)!).push({ name, color: colors[name] ?? 1 });
      out.tagged.add(name);
      if (!currentVar && CURRENT_NAMES.test(name)) currentVar = v.id;
    } else if (isComposite(v) && v.k === 'arr' && linear[name]) {
      for (const x of v.v) {
        const id = targetId(x);
        if (id && alive.has(id)) frontier.add(id);
      }
    }
  }
  if (!active && currentVar && alive.has(currentVar)) active = currentVar;
  const spine = new Set(path);
  if (active) spine.add(active);

  const byGroup = new Map<string, string[]>();
  for (const id of alive) {
    const g = plan.group.get(id) ?? `tree:${id}`;
    (byGroup.get(g) ?? byGroup.set(g, []).get(g)!).push(id);
  }
  const ord = (id: string) => plan.order.get(id) ?? 0;
  const groups = [...byGroup.entries()].sort((a, b) => Math.min(...a[1].map(ord)) - Math.min(...b[1].map(ord)));
  const firstVar = new Map<string, string>();
  for (const [name, raw] of Object.entries(step.vars)) {
    const v = resolve(raw, idx);
    const g = isComposite(v) && v.k === 'obj' ? plan.group.get(v.id) : undefined;
    if (g && !firstVar.has(g)) firstVar.set(g, name);
  }

  for (const [gid, ids] of groups) {
    ids.sort((a, b) => ord(a) - ord(b));
    const members = new Set(ids);
    const kidsOf = (id: string) => (known.get(id)?.kids ?? []).map((k) => (k && members.has(k) ? k : null));
    const pointed = new Set<string>();
    for (const id of ids) for (const k of kidsOf(id)) if (k && k !== id) pointed.add(k);
    let rootIds = ids.filter((id) => !pointed.has(id));
    if (!rootIds.length) rootIds = [ids[0]];
    const nary = plan.nary.has(gid);
    const layout = layoutTree(layoutRoots(rootIds, kidsOf), nary ? 'leaves' : 'inorder');
    const nodes: TreeNodeView[] = [];
    const edges: TreeEdgeView[] = [];
    for (const id of ids) {
      const p = layout.pos.get(id);
      const v = known.get(id)!;
      if (!p) continue;
      const vs = plan.versions.get(id)!;
      const visit = plan.visit.get(id);
      nodes.push({
        id,
        label: v.label,
        x: p.x,
        y: p.y,
        tags: tags.get(id) ?? [],
        active: id === active,
        path: path.has(id),
        frontier: frontier.has(id),
        ...(visit && visit.step <= stepIndex ? { visit: visit.n } : {}),
        changed: v.step === stepIndex && vs[0] !== v,
      });
      for (const k of kidsOf(id)) if (k && layout.pos.has(k)) edges.push({ id: `${id}>${k}`, from: id, to: k, onPath: spine.has(id) && spine.has(k) });
    }
    out.views.push({ type: 'btree', name: firstVar.get(gid) ?? 'tree', id: gid, nary, nodes, edges, width: layout.width, depth: layout.depth });
  }
  return out;
}
