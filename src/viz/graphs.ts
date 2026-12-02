import type { Composite, SVal, Step, Trace } from '../engine/types';
import { claimedNames } from './claims';
import { changedPaths } from './diff';
import { classifyLinear } from './linear';
import type { Tag } from './lists';
import { indexStep, isComposite, isLinkNode, isTreeNode, resolve } from './values';

/** Names that win over a grid: `adj`, `graph`, `g`... for adjacency lists, `edges` for pair lists. */
export const GRAPH_NAME = /^(adj|adjacency|adjlist|graph|g|neighbou?rs)$/i;
export const EDGES_NAME = /^(edges|prerequisites|prereqs?|connections)$/i;
/** `prerequisites = [[a, b]]` means b -> a */
const REVERSED_NAME = /^(prerequisites|prereqs?)$/i;
const COUNT_NAME = /^(n|numCourses|numNodes|num_nodes|numVertices)$/i;
const VISITED_NAME = /^(visited|seen|vis|marked|done|processed|explored|discovered)$/i;
const ORDER_NAME = /^(order|topo|topoOrder|sorted|result|res)$/i;
const FRONTIER_NAME = /^(queue|q|stack|stk|st|heap|pq|frontier|todo|deque|dq)$/i;
const LABEL_NAME = /^(dist|distance|distances|d|indegree|indeg|inDegree|degree|parent|parents|depth|level|color|colors|comp|component|comps|rank|low|disc|time)$/i;
/** variables that hold "the node being worked on" / "the node it is looking at" */
export const CURRENT_VARS = ['node', 'cur', 'curr', 'current', 'u', 'vertex'];
export const NEXT_VARS = ['v', 'nei', 'neighbor', 'neighbour', 'next', 'nb', 'to', 'child'];
const NODE_VARS = new Set([...CURRENT_VARS, ...NEXT_VARS]);
const COLLECTING = /^(res|result|results|ans|answer|answers|out|output|ret|subsets|combinations|permutations|levels|paths|buckets|groups)$/i;
/** more than this many nodes: no drawing, an adjacency table instead */
export const MAX_NODES = 60;

const isInt = (x: SVal): x is number => typeof x === 'number' && Number.isInteger(x);
const flat = (x: SVal) => !isComposite(x);
const key = (x: SVal): string | null => (isInt(x) || typeof x === 'string' ? String(x) : null);

export type GraphKind = 'adj' | 'map' | 'edges';
export interface GEdge {
  from: string;
  to: string;
  w?: SVal;
}
interface Source {
  name: string;
  kind: GraphKind;
  /** every node this variable names */
  nodes: string[];
  edges: GEdge[];
}

const arrRows = (v: SVal, idx: Map<string, Composite>): SVal[][] | null => {
  if (!isComposite(v) || v.k !== 'arr') return null;
  const rows: SVal[][] = [];
  for (const raw of v.v) {
    const r = resolve(raw, idx);
    if (!isComposite(r) || r.k !== 'arr' || !r.v.every(flat)) return null;
    rows.push(r.v);
  }
  return rows;
};

/** Number of nodes the code was told about (`n`, `numCourses`...) at this step. */
const countHint = (step: Step): number | undefined => {
  for (const [name, v] of Object.entries(step.vars)) if (COUNT_NAME.test(name) && isInt(v) && v > 0 && v <= 10000) return v;
  return undefined;
};

/** Which kind of graph (if any) a variable is, judged at one step. */
export function classifyGraph(trace: Trace, name: string, v: SVal, idx: Map<string, Composite>, n: number | undefined, linearNames: Set<string>): GraphKind | null {
  if (!isComposite(v) || linearNames.has(name)) return null;
  const named = GRAPH_NAME.test(name);
  const isParam = trace.params.includes(name);
  if (v.k === 'arr') {
    const rows = arrRows(v, idx);
    if (!rows || !rows.length) return null;
    if (EDGES_NAME.test(name)) {
      const ok = rows.every((r) => (r.length === 2 || r.length === 3) && isInt(r[0]) && isInt(r[1]) && r[0] >= 0 && r[1] >= 0 && (n === undefined || (r[0] < n && r[1] < n)));
      return ok ? 'edges' : null;
    }
    if (COLLECTING.test(name) || (!named && trace.hints.ops?.[name]?.length)) return null;
    const ints = rows.every((r) => r.every((x) => isInt(x) && x >= 0 && x < rows.length));
    if (!ints) return null;
    if (named) return 'adj';
    // an unnamed array of int lists: an adjacency list only when the caller handed it in and the rows differ in length
    const ragged = rows.some((r) => r.length !== rows[0].length);
    return isParam && ragged && rows.length >= 2 ? 'adj' : null;
  }
  const plainObj = v.k === 'obj' && !isTreeNode(v as SVal) && !isLinkNode(v as SVal);
  if (v.k === 'map' || plainObj) {
    const entries: [SVal, SVal][] = v.k === 'map' ? v.v : Object.entries((v as Extract<Composite, { k: 'obj' }>).v);
    if (!entries.length) return null;
    const keys = new Set<string>();
    for (const [k] of entries) {
      const s = key(k);
      if (s === null) return null;
      keys.add(s);
    }
    let edges = 0;
    for (const [, val] of entries) {
      const row = resolve(val, idx);
      if (!isComposite(row) || row.k !== 'arr' || !row.v.every(flat)) return null;
      for (const x of row.v) {
        const s = key(x);
        if (s === null || (!named && !keys.has(s))) return null;
        edges++;
      }
    }
    return named || edges > 0 ? 'map' : null;
  }
  return null;
}

/** The nodes and edges a classified variable holds at one step. */
export function readGraph(name: string, kind: GraphKind, v: SVal, idx: Map<string, Composite>, n: number | undefined): Source | null {
  if (!isComposite(v)) return null;
  const nodes: string[] = [];
  const edges: GEdge[] = [];
  const reversed = REVERSED_NAME.test(name);
  if (kind === 'adj' || kind === 'edges') {
    const rows = arrRows(v, idx);
    if (!rows) return null;
    if (kind === 'adj') {
      rows.forEach((row, u) => {
        nodes.push(String(u));
        for (const x of row) if (isInt(x)) edges.push({ from: String(u), to: String(x) });
      });
    } else {
      let max = -1;
      let min = Infinity;
      for (const r of rows) {
        if (!isInt(r[0]) || !isInt(r[1])) continue;
        max = Math.max(max, r[0], r[1]);
        min = Math.min(min, r[0], r[1]);
        edges.push(reversed ? { from: String(r[1]), to: String(r[0]) } : { from: String(r[0]), to: String(r[1]), ...(r.length === 3 ? { w: r[2] } : {}) });
      }
      // 1-indexed edges with no `n`: node 0 does not exist
      const from = n === undefined && min >= 1 ? 1 : 0;
      for (let i = from; i < (n ?? max + 1); i++) nodes.push(String(i));
    }
    return { name, kind, nodes, edges };
  }
  if (v.k !== 'map' && v.k !== 'obj') return null;
  const entries: [SVal, SVal][] = v.k === 'map' ? v.v : Object.entries(v.v);
  for (const [k, val] of entries) {
    const from = key(k);
    if (from === null) continue;
    nodes.push(from);
    const row = resolve(val, idx);
    if (!isComposite(row) || row.k !== 'arr') continue;
    for (const x of row.v) {
      const to = key(x);
      if (to !== null) edges.push({ from, to });
    }
  }
  return { name, kind, nodes, edges };
}

/* ---------- deterministic force layout ---------- */

/** Small seeded generator (mulberry32): the layout of a trace never changes between runs. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface GraphLayout {
  /** node -> position in the unit square */
  pos: Map<string, { x: number; y: number }>;
}

/**
 * Fruchterman-Reingold, seeded, 200 iterations. Nodes start on a circle (in the given order, nudged by the seeded
 * generator), so the same graph always lands in the same place. Positions are scaled to fill the unit square.
 */
export function forceLayout(nodes: string[], edges: [string, string][], iterations = 200): GraphLayout {
  const N = nodes.length;
  const pos = new Map<string, { x: number; y: number }>();
  if (N === 0) return { pos };
  if (N === 1) return { pos: new Map([[nodes[0], { x: 0.5, y: 0.5 }]]) };
  const rnd = seeded(N * 7919 + edges.length * 104729 + 17);
  const at = nodes.map((_, i) => {
    const a = (2 * Math.PI * i) / N;
    return { x: Math.cos(a) + (rnd() - 0.5) * 0.1, y: Math.sin(a) + (rnd() - 0.5) * 0.1 };
  });
  const index = new Map(nodes.map((n, i) => [n, i]));
  const links: [number, number][] = [];
  const seen = new Set<string>();
  for (const [a, b] of edges) {
    const i = index.get(a);
    const j = index.get(b);
    if (i === undefined || j === undefined || i === j) continue;
    const k = i < j ? `${i},${j}` : `${j},${i}`;
    if (!seen.has(k)) {
      seen.add(k);
      links.push([i, j]);
    }
  }
  const k = Math.sqrt(4 / N); // ideal edge length in a box of area ~4
  let temp = 0.4;
  for (let it = 0; it < iterations; it++) {
    const dx = new Array<number>(N).fill(0);
    const dy = new Array<number>(N).fill(0);
    for (let i = 0; i < N; i++)
      for (let j = i + 1; j < N; j++) {
        let ex = at[i].x - at[j].x;
        let ey = at[i].y - at[j].y;
        let d = Math.hypot(ex, ey);
        if (d < 1e-4) {
          ex = rnd() - 0.5;
          ey = rnd() - 0.5;
          d = Math.hypot(ex, ey) || 1e-4;
        }
        const f = (k * k) / d;
        dx[i] += (ex / d) * f;
        dy[i] += (ey / d) * f;
        dx[j] -= (ex / d) * f;
        dy[j] -= (ey / d) * f;
      }
    for (const [i, j] of links) {
      const ex = at[i].x - at[j].x;
      const ey = at[i].y - at[j].y;
      const d = Math.hypot(ex, ey) || 1e-4;
      const f = (d * d) / k;
      dx[i] -= (ex / d) * f;
      dy[i] -= (ey / d) * f;
      dx[j] += (ex / d) * f;
      dy[j] += (ey / d) * f;
    }
    for (let i = 0; i < N; i++) {
      // a light pull to the centre keeps disconnected pieces on the canvas
      dx[i] -= at[i].x * 0.2;
      dy[i] -= at[i].y * 0.2;
      const d = Math.hypot(dx[i], dy[i]) || 1e-4;
      const s = Math.min(d, temp) / d;
      at[i].x += dx[i] * s;
      at[i].y += dy[i] * s;
    }
    temp *= 0.97;
  }
  const xs = at.map((p) => p.x);
  const ys = at.map((p) => p.y);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const [y0, y1] = [Math.min(...ys), Math.max(...ys)];
  const fit = (v: number, lo: number, hi: number) => (hi - lo < 1e-6 ? 0.5 : (v - lo) / (hi - lo));
  nodes.forEach((n, i) => pos.set(n, { x: round(fit(at[i].x, x0, x1)), y: round(fit(at[i].y, y0, y1)) }));
  return { pos };
}
const round = (x: number) => Math.round(x * 1000) / 1000;

/* ---------- trace-wide facts ---------- */

export interface GraphPlan {
  /** variable -> what kind of graph it is */
  kinds: Map<string, GraphKind>;
  /** every node over the whole trace, in order */
  nodes: string[];
  pos: Map<string, { x: number; y: number }>;
  /** the adjacency is not symmetric (judged where it is most complete) */
  directed: boolean;
  /** a variable names (and weights) the card */
  name: string;
  /** names of variables that held a node at some step (u, v, cur...) */
  nodeVars: string[];
  /** more nodes than MAX_NODES: shown as a table */
  tooBig: boolean;
}

const plans = new WeakMap<Trace, GraphPlan | null>();

const ordered = (nodes: Set<string>): string[] => {
  const all = [...nodes];
  return all.every((n) => /^-?\d+$/.test(n)) ? all.sort((a, b) => +a - +b) : all;
};

/** Graph variables of a trace and one layout for all of its steps (null when there is no graph). Cached per trace. */
export function graphPlan(trace: Trace): GraphPlan | null {
  if (plans.has(trace)) return plans.get(trace)!;
  const linear = classifyLinear(trace);
  const linearNames = new Set(Object.keys(linear));
  const claimed = claimedNames(trace);
  const kinds = new Map<string, GraphKind>();
  const nodes = new Set<string>();
  const undirected = new Set<string>();
  let hasAdj = false;
  let best: { count: number; edges: GEdge[] } | null = null;
  const nodeVars: string[] = [];
  for (const step of trace.steps) {
    const idx = indexStep(step);
    const n = countHint(step);
    let adjEdges: GEdge[] = [];
    for (const [name, raw] of Object.entries(step.vars)) {
      const v = resolve(raw, idx);
      if (claimed.has(name)) continue;
      let kind = kinds.get(name);
      if (!kind && isComposite(v)) {
        const k = classifyGraph(trace, name, v, idx, n, linearNames);
        if (k) kinds.set(name, (kind = k));
      }
      if (!kind) continue;
      const src = readGraph(name, kind, v, idx, n);
      if (!src) continue;
      src.nodes.forEach((x) => nodes.add(x));
      for (const e of src.edges) {
        nodes.add(e.from);
        nodes.add(e.to);
        undirected.add(e.from < e.to ? `${e.from}|${e.to}` : `${e.to}|${e.from}`);
      }
      if (kind !== 'edges') {
        hasAdj = true;
        adjEdges = adjEdges.concat(src.edges);
      }
    }
    if (adjEdges.length && (!best || adjEdges.length >= best.count)) best = { count: adjEdges.length, edges: adjEdges };
  }
  if (!kinds.size || !nodes.size) {
    plans.set(trace, null);
    return null;
  }
  // symmetric where the adjacency has the most edges (an undirected graph is half-built in between)
  let directed = false;
  if (best && best.edges.length) {
    const have = new Set(best.edges.map((e) => `${e.from}|${e.to}`));
    directed = best.edges.some((e) => !have.has(`${e.to}|${e.from}`));
  }
  const reversedOnly = !hasAdj && [...kinds.keys()].some((k) => REVERSED_NAME.test(k));
  const list = ordered(nodes);
  const pairs: [string, string][] = [...undirected].map((p) => p.split('|') as [string, string]);
  const tooBig = list.length > MAX_NODES;
  const layout = tooBig ? { pos: new Map<string, { x: number; y: number }>() } : forceLayout(list, pairs);
  for (const step of trace.steps) {
    const idx = indexStep(step);
    for (const [name, raw] of Object.entries(step.vars)) {
      if (!NODE_VARS.has(name) || nodeVars.includes(name)) continue;
      const k = key(resolve(raw, idx));
      if (k !== null && nodes.has(k)) nodeVars.push(name);
    }
  }
  const primary = [...kinds.entries()].find(([, k]) => k !== 'edges')?.[0] ?? [...kinds.keys()][0];
  const plan: GraphPlan = { kinds, nodes: list, pos: layout.pos, directed: directed || reversedOnly, name: primary, nodeVars, tooBig };
  plans.set(trace, plan);
  return plan;
}

/* ---------- the view of one step ---------- */

export interface GraphNodeView {
  id: string;
  x: number;
  y: number;
  tags: Tag[];
  /** the node being worked on */
  active: boolean;
  /** in a queue / stack / heap */
  frontier: boolean;
  visited: boolean;
  /** small labels under the node: distances, indegrees... */
  labels: { name: string; value: SVal }[];
  /** its label or a neighbour list changed at this step */
  changed: boolean;
}
export interface GraphEdgeView {
  id: string;
  from: string;
  to: string;
  w?: SVal;
  /** the edge `u -> v` being explored */
  active: boolean;
  /** the opposite edge exists too (directed graphs): drawn side by side */
  both: boolean;
}
export interface GraphView {
  type: 'graph';
  name: string;
  id: string;
  directed: boolean;
  weighted: boolean;
  nodes: GraphNodeView[];
  edges: GraphEdgeView[];
  visited: number;
}
export interface GraphTable {
  name: string;
  id: string;
  rows: { key: SVal; value: SVal }[];
}
export interface GraphsAtStep {
  view: GraphView | null;
  /** more than MAX_NODES nodes: the adjacency as a table */
  tables: GraphTable[];
  /** variables drawn as the graph (so not repeated as JSON / grid / table) */
  tagged: Set<string>;
}

const frameNode = (step: Step, nodes: Set<string>): string | null => {
  if (step.stack.length < 2) return null;
  const f = step.stack[step.stack.length - 1];
  for (const a of f.args ?? []) {
    const s = /^"(.*)"$/.exec(a)?.[1] ?? a;
    if (nodes.has(s)) return s;
  }
  return null;
};

const flagged = (v: SVal): boolean => v === true || (isInt(v) && v === 1);
const flagLike = (v: SVal): boolean => v === true || v === false || v === null || v === undefined || v === 0 || v === 1;

/** Nodes marked by a visited-style variable (Set / list of nodes / flag array / Map or object of flags). */
export function visitedNodes(name: string, v: SVal, idx: Map<string, Composite>, nodes: Set<string>, count: number): Set<string> {
  const out = new Set<string>();
  const add = (x: SVal) => {
    const k = key(x);
    if (k !== null && nodes.has(k)) out.add(k);
  };
  if (!isComposite(v)) return out;
  if (v.k === 'set') v.v.forEach(add);
  else if (v.k === 'arr') {
    const vals = v.v.map((x) => resolve(x, idx));
    if (vals.length === count && vals.some((x) => typeof x === 'boolean' || x === 0) && vals.every(flagLike)) vals.forEach((x, i) => flagged(x) && out.add(String(i)));
    else if (VISITED_NAME.test(name) || ORDER_NAME.test(name)) vals.forEach(add);
  } else if (v.k === 'map') for (const [k, x] of v.v) flagged(x) || x === 'visited' ? add(k) : undefined;
  else if (v.k === 'obj') for (const [k, x] of Object.entries(v.v)) if (flagged(x) && nodes.has(k)) out.add(k);
  return out;
}

/**
 * The graph card of one step: nodes at their fixed layout positions, the edges present now, and colours for
 * the current node, the frontier (queue / stack / heap), visited nodes and the edge being explored.
 */
export function buildGraphs(trace: Trace, stepIndex: number, step: Step, idx: Map<string, Composite>, colors: Record<string, number>): GraphsAtStep {
  const out: GraphsAtStep = { view: null, tables: [], tagged: new Set() };
  const plan = graphPlan(trace);
  if (!plan) return out;
  const n = countHint(step);
  const nodeSet = new Set(plan.nodes);
  const linear = classifyLinear(trace);
  const vars: [string, SVal][] = Object.entries(step.vars).map(([k, v]) => [k, resolve(v, idx)]);
  const hasAdj = [...plan.kinds.values()].some((k) => k !== 'edges');

  // edges now: adjacency variables win; an edge list is drawn only when nothing builds an adjacency from it
  const edges: GEdge[] = [];
  const adjOf = new Map<string, string[]>();
  for (const [name, v] of vars) {
    const kind = plan.kinds.get(name);
    if (!kind) continue;
    out.tagged.add(name);
    const src = readGraph(name, kind, v, idx, n);
    if (!src) continue;
    if (kind === 'edges' && hasAdj) continue;
    for (const e of src.edges) {
      edges.push(e);
      (adjOf.get(e.from) ?? adjOf.set(e.from, []).get(e.from)!).push(e.to);
    }
  }
  if (plan.tooBig) {
    for (const [name, v] of vars) {
      const kind = plan.kinds.get(name);
      if (!kind || kind === 'edges') continue;
      const src = readGraph(name, kind, v, idx, n);
      if (src) out.tables.push({ name, id: isComposite(v) && 'id' in v ? v.id : `graph:${name}`, rows: src.nodes.map((u) => ({ key: isInt(+u) && /^-?\d+$/.test(u) ? +u : u, value: src.edges.filter((e) => e.from === u).map((e) => e.to).join(', ') })) });
    }
    return out;
  }

  // who is where
  const tags = new Map<string, Tag[]>();
  const held = new Map<string, string>();
  for (const [name, v] of vars) {
    if (!NODE_VARS.has(name)) continue;
    const k = key(v);
    if (k === null || !nodeSet.has(k)) continue;
    held.set(name, k);
    (tags.get(k) ?? tags.set(k, []).get(k)!).push({ name, color: colors[name] ?? 1 });
  }
  const cur = CURRENT_VARS.find((x) => held.has(x));
  const nxt = NEXT_VARS.find((x) => held.has(x) && x !== cur);
  const active: string | null = cur ? held.get(cur)! : nxt ? held.get(nxt)! : frameNode(step, nodeSet);
  const edgeTo = cur && nxt ? held.get(nxt)! : null;
  const edgeFrom = cur && nxt ? held.get(cur)! : null;

  const frontier = new Set<string>();
  const visited = new Set<string>();
  const labelArrays: { name: string; values: SVal[] }[] = [];
  for (const [name, v] of vars) {
    if (plan.kinds.has(name) || !isComposite(v)) continue;
    if (v.k === 'arr' && (linear[name] || FRONTIER_NAME.test(name))) {
      for (const raw of v.v) {
        const x = resolve(raw, idx);
        const first = isComposite(x) && x.k === 'arr' ? x.v.find((y) => key(y) !== null && nodeSet.has(key(y)!)) : x;
        const k = key(first as SVal);
        if (k !== null && nodeSet.has(k)) frontier.add(k);
      }
      continue;
    }
    if (VISITED_NAME.test(name) || ORDER_NAME.test(name)) for (const k of visitedNodes(name, v, idx, nodeSet, plan.nodes.length)) visited.add(k);
    else if (LABEL_NAME.test(name) && labelArrays.length < 2) {
      if (v.k === 'arr' && v.v.length === plan.nodes.length && v.v.every(flat)) labelArrays.push({ name, values: v.v });
    }
  }

  const prev = stepIndex > 0 ? trace.steps[stepIndex - 1] : undefined;
  const changed = changedPaths(prev, step);
  const changedIds = new Set<string>();
  for (const [name, v] of vars) if (isComposite(v) && 'id' in v) for (const p of changed) if (p.startsWith(`${v.id}:`) && labelArrays.some((l) => l.name === name)) changedIds.add(p.slice(v.id.length + 1));

  const nodeViews: GraphNodeView[] = plan.nodes.map((id, i) => {
    const p = plan.pos.get(id) ?? { x: 0.5, y: 0.5 };
    return {
      id,
      x: p.x,
      y: p.y,
      tags: tags.get(id) ?? [],
      active: id === active,
      frontier: frontier.has(id),
      visited: visited.has(id),
      labels: labelArrays.map((l) => ({ name: l.name, value: l.values[i] })).filter((l) => l.value !== undefined && l.value !== null),
      changed: changedIds.has(String(i)),
    };
  });

  // undirected: one line per pair; directed: one arrow per edge, side by side when both directions exist
  const seen = new Set<string>();
  const have = new Set(edges.map((e) => `${e.from}|${e.to}`));
  const edgeViews: GraphEdgeView[] = [];
  for (const e of edges) {
    if (e.from === e.to) continue;
    const k = plan.directed ? `${e.from}|${e.to}` : e.from < e.to ? `${e.from}|${e.to}` : `${e.to}|${e.from}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const act = edgeFrom !== null && edgeTo !== null && ((e.from === edgeFrom && e.to === edgeTo) || (!plan.directed && e.from === edgeTo && e.to === edgeFrom));
    edgeViews.push({ id: k, from: e.from, to: e.to, ...(e.w !== undefined ? { w: e.w } : {}), active: act, both: plan.directed && have.has(`${e.to}|${e.from}`) });
  }
  out.view = {
    type: 'graph',
    name: plan.name,
    id: `graph:${plan.name}`,
    directed: plan.directed,
    weighted: edgeViews.some((e) => e.w !== undefined),
    nodes: nodeViews,
    edges: edgeViews,
    visited: nodeViews.filter((x) => x.visited).length,
  };
  return out;
}
