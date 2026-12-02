import { describe, expect, it } from 'vitest';
import { runTrace } from '../engine/run';
import type { Trace } from '../engine/types';
import { problems } from '../problems';
import { classifyGraph, forceLayout, graphPlan, MAX_NODES, seeded, visitedNodes } from './graphs';
import type { GraphView } from './graphs';
import { buildView, pointerColors } from './infer';
import type { View } from './infer';
import { indexStep, resolve } from './values';

const prob = (s: string) => problems.find((p) => p.slug === s)!;
const run = (slug: string) => runTrace(prob(slug).code, prob(slug).args);
const viewAt = (t: Trace, i: number) => buildView(t, i, pointerColors(t));
const graphIn = (v: View) => v.items.find((i): i is GraphView => i.type === 'graph');
const graphs = (t: Trace) => t.steps.map((_, i) => graphIn(viewAt(t, i)));
const last = (t: Trace) => t.steps.length - 1;
/** what classifyGraph says about a variable at the last step */
const kindOf = (code: string, args: string, name: string) => {
  const t = runTrace(code, args);
  const s = t.steps[last(t)];
  const idx = indexStep(s);
  const n = Object.entries(s.vars).find(([k, v]) => /^(n|numCourses)$/.test(k) && typeof v === 'number')?.[1] as number | undefined;
  return classifyGraph(t, name, resolve(s.vars[name], idx), idx, n, new Set());
};

describe('graph detection', () => {
  it('a named adjacency list (adj, graph, g) is a graph, even when its rows are equally long', () => {
    expect(kindOf('function f(adj) { const n = adj.length; return n; }', 'adj = [[1,2],[0],[0]]', 'adj')).toBe('adj');
    expect(kindOf('function f(graph) { const n = graph.length; return n; }', 'graph = [[1],[0]]', 'graph')).toBe('adj');
    expect(kindOf('function f(g) { const n = g.length; return n; }', 'g = [[1,2],[0,2],[0,1]]', 'g')).toBe('adj');
  });
  it('an unnamed array of int lists needs to be a ragged parameter whose ints are all valid indexes', () => {
    expect(kindOf('function f(rooms) { const n = rooms.length; return n; }', 'rooms = [[1],[2],[]]', 'rooms')).toBe('adj');
    expect(kindOf('function f(rooms) { const n = rooms.length; return n; }', 'rooms = [[1],[5],[]]', 'rooms')).toBeNull();
    expect(kindOf('function f(x) { const rooms = [[1],[2],[]]; return x; }', 'x = 1', 'rooms')).toBeNull();
  });
  it('grids and result collectors are not adjacency lists', () => {
    expect(kindOf('function f(grid) { const n = grid.length; return n; }', 'grid = [[0,1],[1,0]]', 'grid')).toBeNull();
    expect(kindOf('function f(x) { const res = [[1],[0]]; res.push([0]); return x; }', 'x = 1', 'res')).toBeNull();
    expect(kindOf('function f(x) { const subsets = [[], [1], [1, 2]]; return x; }', 'x = 1', 'subsets')).toBeNull();
  });
  it('a grid-shaped array named like a graph is a graph (names win), a grid stays a grid in the view', () => {
    const t = runTrace('function f(g) { const n = g.length; return n; }', 'g = [[1,0],[0,1]]');
    expect(graphIn(viewAt(t, 1))).toBeDefined();
    expect(viewAt(t, 1).items.some((i) => i.type === 'grid')).toBe(false);
    const u = runTrace('function f(grid) { const n = grid.length; return n; }', 'grid = [[1,0],[0,1]]');
    expect(graphIn(viewAt(u, 1))).toBeUndefined();
    expect(viewAt(u, 1).items.some((i) => i.type === 'grid')).toBe(true);
  });
  it('a Map or object whose values are lists of its own keys is an adjacency map', () => {
    expect(kindOf('function f() { const adj = new Map([[1, [2]], [2, [1, 3]], [3, [2]]]); return adj; }', '', 'adj')).toBe('map');
    expect(kindOf("function f() { const net = { A: ['B'], B: ['A', 'C'], C: ['B'] }; return net; }", '', 'net')).toBe('map');
    // lists of things that are not keys: a lookup table, not a graph
    expect(kindOf("function f() { const groups = new Map([['x', ['a', 'b']]]); return groups; }", '', 'groups')).toBeNull();
  });
  it('edges + n: pairs (or [u, v, w] triples) of valid nodes', () => {
    expect(kindOf('function f(n, edges) { return n; }', 'n = 3, edges = [[0,1],[1,2]]', 'edges')).toBe('edges');
    expect(kindOf('function f(n, edges) { return n; }', 'n = 3, edges = [[0,1,5],[1,2,7]]', 'edges')).toBe('edges');
    expect(kindOf('function f(n, edges) { return n; }', 'n = 2, edges = [[0,1],[1,2]]', 'edges')).toBeNull(); // 2 is not a node
  });
  it('builds nodes (0..n-1, isolated ones too), edges and weights from edges + n', () => {
    const t = runTrace('function f(n, edges) { return n; }', 'n = 5, edges = [[0,1,4],[1,2,9]]');
    const g = graphIn(viewAt(t, 1))!;
    expect(g.nodes.map((x) => x.id)).toEqual(['0', '1', '2', '3', '4']);
    expect(g.edges.map((e) => [e.from, e.to, e.w])).toEqual([['0', '1', 4], ['1', '2', 9]]);
    expect(g.weighted).toBe(true);
    expect(g.directed).toBe(false);
    expect(viewAt(t, 1).items.some((i) => i.type === 'tree')).toBe(false);
  });
  it('edges without n: nodes up to the largest id', () => {
    const t = runTrace('function f(edges) { return edges; }', 'edges = [[0,3]]');
    expect(graphIn(viewAt(t, 1))!.nodes).toHaveLength(4);
  });
  it('an adjacency map draws its keys as nodes', () => {
    const t = runTrace("function f() { const graph = { A: ['B', 'C'], B: ['A'], C: ['A'] }; return graph; }", '');
    const g = graphIn(viewAt(t, 1))!;
    expect(g.nodes.map((x) => x.id)).toEqual(['A', 'B', 'C']);
    expect(g.edges).toHaveLength(2);
  });
  it('a variable shown as a graph is never also a JSON tree, grid or table', () => {
    const t = runTrace('function f(adj) { const n = adj.length; return n; }', 'adj = [[1],[0]]');
    const v = viewAt(t, 1);
    expect(v.items.filter((i) => 'name' in i && i.name === 'adj').map((i) => i.type)).toEqual(['graph']);
  });
});

describe('force layout', () => {
  const nodes = ['0', '1', '2', '3', '4', '5'];
  const edges: [string, string][] = [['0', '1'], ['1', '2'], ['2', '3'], ['3', '4'], ['4', '5'], ['5', '0'], ['0', '3']];
  it('is deterministic: the same graph always gets the same positions', () => {
    const a = forceLayout(nodes, edges);
    const b = forceLayout(nodes, edges);
    expect([...a.pos]).toEqual([...b.pos]);
    expect(seeded(5)()).toBe(seeded(5)());
    expect(seeded(5)()).not.toBe(seeded(6)());
  });
  it('fills the unit square, gives every node its own spot, connected nodes end up nearer than the average pair', () => {
    const { pos } = forceLayout(nodes, edges);
    const pts = nodes.map((n) => pos.get(n)!);
    for (const p of pts) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(1);
      expect(Number.isFinite(p.y)).toBe(true);
    }
    const d = (a: string, b: string) => Math.hypot(pos.get(a)!.x - pos.get(b)!.x, pos.get(a)!.y - pos.get(b)!.y);
    const all: number[] = [];
    for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) all.push(d(String(i), String(j)));
    expect(Math.min(...all)).toBeGreaterThan(0.05);
    const linked = edges.map(([a, b]) => d(a, b));
    expect(linked.reduce((s, x) => s + x) / linked.length).toBeLessThan(all.reduce((s, x) => s + x) / all.length);
  });
  it('handles zero, one and two nodes, and edges to unknown nodes', () => {
    expect(forceLayout([], []).pos.size).toBe(0);
    expect(forceLayout(['a'], []).pos.get('a')).toEqual({ x: 0.5, y: 0.5 });
    expect(forceLayout(['a', 'b'], [['a', 'zzz']]).pos.size).toBe(2);
  });
  it('nodes never move between steps: one layout per trace', () => {
    const t = run('number-of-connected-components');
    const seen = graphs(t).filter(Boolean) as GraphView[];
    expect(seen.length).toBe(t.steps.length);
    const first = seen[0].nodes.map((n) => [n.id, n.x, n.y]);
    for (const g of seen) expect(g.nodes.map((n) => [n.id, n.x, n.y])).toEqual(first);
    expect(graphPlan(t)).toBe(graphPlan(t));
  });
});

describe('directed or not', () => {
  it('Course Schedule is directed (the adjacency is not symmetric), with arrows from prerequisite to course', () => {
    const t = run('course-schedule');
    expect(t.result).toBe(true);
    const g = graphIn(viewAt(t, last(t)))!;
    expect(g.directed).toBe(true);
    expect(g.edges.map((e) => `${e.from}>${e.to}`).sort()).toEqual(['0>1', '0>2', '1>3', '2>3']);
  });
  it('a symmetric adjacency list is undirected, one line per pair, even while it is half built', () => {
    const t = run('number-of-connected-components');
    const gs = graphs(t) as GraphView[];
    expect(gs.every((g) => !g.directed)).toBe(true);
    expect(gs[last(t)].edges).toHaveLength(3);
  });
  it('an asymmetric hand-made adjacency is directed; two-way pairs are flagged for drawing side by side', () => {
    const t = runTrace('function f(g) { return g; }', 'g = [[1],[0,2],[]]');
    const g = graphIn(viewAt(t, 1))!;
    expect(g.directed).toBe(true);
    const e = Object.fromEntries(g.edges.map((x) => [x.id, x.both]));
    expect(e).toEqual({ '0|1': true, '1|0': true, '1|2': false });
  });
});

describe('graph state colours', () => {
  it('current node, visited and frontier (BFS)', () => {
    const t = run('number-of-connected-components');
    const gs = graphs(t) as GraphView[];
    expect(t.result).toBe(2);
    const cur = gs.find((g) => g.nodes.some((n) => n.active))!;
    expect(cur.nodes.filter((n) => n.active)).toHaveLength(1);
    const tagged = cur.nodes.find((n) => n.active)!;
    expect(tagged.tags.length).toBeGreaterThan(0);
    // the queue's contents are the frontier
    const withFrontier = gs.findIndex((g) => g.nodes.some((n) => n.frontier));
    const q = t.steps[withFrontier].vars.queue as { v: number[] };
    expect(gs[withFrontier].nodes.filter((n) => n.frontier).map((n) => Number(n.id)).sort()).toEqual([...q.v].sort());
    // visited flags (a boolean array) mark nodes; at the end all five are
    const end = gs[last(t)];
    expect(end.visited).toBe(5);
    expect(end.nodes.every((n) => n.visited)).toBe(true);
    expect(gs[1].visited).toBe(0);
  });
  it('the edge u -> v being explored is highlighted', () => {
    const t = runTrace(
      `function f(adj) {
        for (let u = 0; u < adj.length; u++) {
          for (const v of adj[u]) {
            const seen = v;
          }
        }
        return 0;
      }`,
      'adj = [[1],[0,2],[1]]',
    );
    const gs = graphs(t) as GraphView[];
    const hot = gs.filter((g) => g.edges.some((e) => e.active));
    expect(hot.length).toBeGreaterThan(0);
    for (const g of hot) expect(g.edges.filter((e) => e.active)).toHaveLength(1);
  });
  it('a recursive DFS marks the call parameter as current', () => {
    const t = runTrace(
      `function f(adj) {
        const seen = new Set();
        function dfs(x) {
          seen.add(x);
          for (const y of adj[x]) if (!seen.has(y)) dfs(y);
        }
        dfs(0);
        return seen.size;
      }`,
      'adj = [[1,2],[0],[0]]',
    );
    const gs = graphs(t) as GraphView[];
    const deep = t.steps.findIndex((s) => s.stack.length === 3);
    expect(gs[deep].nodes.filter((n) => n.active)).toHaveLength(1);
    expect(gs[last(t)].visited).toBe(3);
  });
  it('processed nodes (a topological order list) count as visited, and indegree shows under each node', () => {
    const t = run('course-schedule');
    const end = graphIn(viewAt(t, last(t) - 1))!;
    expect(end.visited).toBe(4);
    expect(end.nodes.every((n) => n.labels.length === 1)).toBe(true);
    const mid = (graphs(t) as GraphView[]).find((g) => g.nodes.some((n) => n.labels.some((l) => l.value === 2)))!;
    expect(mid.nodes.find((n) => n.id === '3')!.labels[0]).toMatchObject({ name: 'indegree', value: 2 });
  });
  it('visitedNodes reads sets, lists, flag arrays and flag maps', () => {
    const nodes = new Set(['0', '1', '2']);
    const idx = new Map();
    expect([...visitedNodes('visited', { k: 'set', id: 'a', v: [0, 2] }, idx, nodes, 3)]).toEqual(['0', '2']);
    expect([...visitedNodes('seen', { k: 'arr', id: 'b', v: [true, false, true] }, idx, nodes, 3)]).toEqual(['0', '2']);
    expect([...visitedNodes('visited', { k: 'arr', id: 'c', v: [2, 1] }, idx, nodes, 3)]).toEqual(['2', '1']);
    expect([...visitedNodes('visited', { k: 'map', id: 'd', v: [[1, true], [2, false]] }, idx, nodes, 3)]).toEqual(['1']);
    expect([...visitedNodes('x', { k: 'arr', id: 'e', v: [1, 2] }, idx, nodes, 3)]).toEqual([]);
  });
});

describe('cap', () => {
  it(`more than ${MAX_NODES} nodes: no drawing, an adjacency table instead`, () => {
    const t = runTrace('function f(n) { const adj = Array.from({ length: n }, (_, i) => (i + 1 < n ? [i + 1] : [])); return adj.length; }', `n = ${MAX_NODES + 5}`);
    const v = viewAt(t, last(t));
    expect(graphIn(v)).toBeUndefined();
    const table = v.items.find((i) => i.type === 'table' && i.name === 'adj');
    expect(table).toBeDefined();
    expect(v.items.some((i) => i.type === 'tree' && i.name === 'adj')).toBe(false);
  });
  it('60 nodes are still drawn', () => {
    const t = runTrace(`function f(n) { const adj = Array.from({ length: n }, (_, i) => (i + 1 < n ? [i + 1] : [])); return adj.length; }`, `n = ${MAX_NODES}`);
    expect(graphIn(viewAt(t, last(t)))!.nodes).toHaveLength(MAX_NODES);
  });
});
