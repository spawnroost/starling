import type { Composite, SVal, Step, Trace } from '../engine/types';
import { indexStep, isComposite, isLinkNode, nodeLabel, resolve } from './values';

type Obj = Extract<Composite, { k: 'obj' }>;
export interface Tag {
  name: string;
  color: number;
}
export interface ListNodeView {
  id: string;
  label: SVal;
  /** how this node relates to the one after it: only `next` ('single'), prev agrees ('both'), prev points elsewhere ('mismatch') */
  link: 'single' | 'both' | 'mismatch';
  /** variables currently pointing at this node */
  tags: Tag[];
  changed: boolean;
}
export interface ListChainView {
  nodes: ListNodeView[];
  /** how the chain finishes: null terminator, back to an earlier node of the same chain, into another chain, or cut off */
  end: 'null' | 'cycle' | 'join' | 'trunc';
  cycleTo?: number;
  join?: SVal;
  /** variables that are null (and have been list pointers) hang off the first null terminator */
  nullTags: Tag[];
}
export interface ListView {
  type: 'list';
  name: string;
  id: string;
  doubly: boolean;
  chains: ListChainView[];
  count: number;
}

export interface ListPlan {
  /** node id -> order of first appearance in the trace (keeps rows stable) */
  order: Map<string, number>;
  /** node id -> card id; nodes that were ever linked together share a card */
  group: Map<string, string>;
  /** variable names that held a list node at some step, in order of first appearance */
  nodeVars: string[];
}

const plans = new WeakMap<Trace, ListPlan | null>();

const targetId = (x: SVal | undefined): string | null => (isComposite(x) && (x.k === 'obj' || x.k === 'ref') ? x.id : null);

/** Trace-wide facts about linked-list nodes (null when the trace has none). Cached per trace. */
export function listPlan(trace: Trace): ListPlan | null {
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
  const nodeVars: string[] = [];
  for (const step of trace.steps) {
    const idx = indexStep(step);
    let any = false;
    for (const node of idx.values()) {
      if (!isLinkNode(node)) continue;
      any = true;
      if (!order.has(node.id)) {
        order.set(node.id, order.size);
        parent.set(node.id, node.id);
      }
    }
    if (!any) continue;
    for (const node of idx.values()) {
      if (!isLinkNode(node)) continue;
      for (const key of ['next', 'prev']) {
        const t = targetId(node.v[key]);
        if (t && order.has(t)) union(node.id, t);
      }
    }
    for (const [name, v] of Object.entries(step.vars)) if (isLinkNode(resolve(v, idx)) && !nodeVars.includes(name)) nodeVars.push(name);
  }
  if (!order.size) {
    plans.set(trace, null);
    return null;
  }
  const first = new Map<string, string>(); // root -> earliest node
  for (const id of order.keys()) {
    const r = find(id);
    if (!first.has(r)) first.set(r, id);
  }
  const group = new Map<string, string>();
  for (const id of order.keys()) group.set(id, `list:${first.get(find(id))}`);
  const plan = { order, group, nodeVars };
  plans.set(trace, plan);
  return plan;
}

export interface ListsAtStep {
  views: ListView[];
  /** variable names drawn as pointer tags (so they are not repeated as chips) */
  tagged: Set<string>;
}

/** The linked-list cards for one step: one per group of linked nodes, each laid out as chains (rows). */
export function buildLists(trace: Trace, step: Step, idx: Map<string, Composite>, changed: Set<string>, colors: Record<string, number>): ListsAtStep {
  const plan = listPlan(trace);
  const out: ListsAtStep = { views: [], tagged: new Set() };
  if (!plan) return out;
  const nodes = new Map<string, Obj>();
  for (const n of idx.values()) if (isLinkNode(n)) nodes.set(n.id, n);
  if (!nodes.size) return out;

  // pointer tags
  const tags = new Map<string, Tag[]>();
  const nullTags: Tag[] = [];
  const firstVar = new Map<string, string>();
  for (const [name, raw] of Object.entries(step.vars)) {
    const v = resolve(raw, idx);
    const tag = { name, color: colors[name] ?? 1 };
    if (isLinkNode(v) && nodes.has(v.id)) {
      (tags.get(v.id) ?? tags.set(v.id, []).get(v.id)!).push(tag);
      out.tagged.add(name);
      const g = plan.group.get(v.id);
      if (g && !firstVar.has(g)) firstVar.set(g, name);
    } else if (v === null && plan.nodeVars.includes(name)) nullTags.push(tag);
  }

  const byGroup = new Map<string, Obj[]>();
  for (const n of nodes.values()) {
    const g = plan.group.get(n.id) ?? `list:${n.id}`;
    (byGroup.get(g) ?? byGroup.set(g, []).get(g)!).push(n);
  }
  const ord = (n: Obj) => plan.order.get(n.id) ?? 0;
  const groups = [...byGroup.entries()].sort((a, b) => Math.min(...a[1].map(ord)) - Math.min(...b[1].map(ord)));

  for (const [gid, members] of groups) {
    members.sort((a, b) => ord(a) - ord(b));
    const memberIds = new Set(members.map((m) => m.id));
    const pointed = new Set<string>();
    for (const m of members) {
      const t = targetId(m.v.next);
      if (t && memberIds.has(t) && t !== m.id) pointed.add(t);
    }
    const doubly = members.some((m) => 'prev' in m.v);
    const where = new Map<string, [number, number]>(); // node id -> [chain, position]
    const chains: ListChainView[] = [];
    const walk = (start: Obj) => {
      const chain: ListChainView = { nodes: [], end: 'null', nullTags: [] };
      const ci = chains.length;
      chains.push(chain);
      let cur: Obj = start;
      for (;;) {
        where.set(cur.id, [ci, chain.nodes.length]);
        const next = cur.v.next;
        const nid = targetId(next);
        const nextNode = nid ? nodes.get(nid) : undefined;
        let link: ListNodeView['link'] = 'single';
        if (nextNode && doubly && 'prev' in nextNode.v) link = targetId(nextNode.v.prev) === cur.id ? 'both' : 'mismatch';
        chain.nodes.push({
          id: cur.id,
          label: nodeLabel(cur),
          link,
          tags: tags.get(cur.id) ?? [],
          changed: ['val', 'value', 'data'].some((k) => changed.has(`${cur.id}:${k}`)),
        });
        if (next === null || next === undefined) break;
        if (!nextNode) {
          chain.end = 'trunc';
          break;
        }
        const at = where.get(nextNode.id);
        if (at) {
          if (at[0] === ci) {
            chain.end = 'cycle';
            chain.cycleTo = at[1];
          } else {
            chain.end = 'join';
            chain.join = nodeLabel(nextNode);
          }
          break;
        }
        cur = nextNode;
      }
    };
    for (const m of members) if (!pointed.has(m.id) && !where.has(m.id)) walk(m);
    // nodes nobody reaches from a head: a pure cycle
    for (const m of members) if (!where.has(m.id)) walk(m);
    chains.sort((a, b) => (plan.order.get(a.nodes[0].id) ?? 0) - (plan.order.get(b.nodes[0].id) ?? 0));
    out.views.push({ type: 'list', name: firstVar.get(gid) ?? 'list', id: gid, doubly, chains, count: members.length });
  }
  const firstNull = out.views.flatMap((v) => v.chains).find((c) => c.end === 'null');
  if (firstNull && nullTags.length) {
    firstNull.nullTags = nullTags;
    nullTags.forEach((t) => out.tagged.add(t.name));
  }
  return out;
}
