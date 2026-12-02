import { describe, expect, it } from 'vitest';
import { runTrace } from '../engine/run';
import type { Trace } from '../engine/types';
import { problems } from '../problems';
import { buildGrids, gridRows, isDp1D, movingVars, visitedCells } from './grids';
import type { GridView } from './grids';
import { buildView, pointerColors } from './infer';
import type { View } from './infer';
import { indexStep, resolve } from './values';

const slugCode = (s: string) => problems.find((p) => p.slug === s)!;
const run = (slug: string) => runTrace(slugCode(slug).code, slugCode(slug).args);
const viewAt = (t: Trace, i: number) => buildView(t, i, pointerColors(t));
const gridsIn = (v: View) => v.items.filter((i): i is GridView => i.type === 'grid');
const lastStep = (t: Trace) => t.steps.length - 1;
/** first step where `pred` holds for the grid card */
const find = (t: Trace, pred: (g: GridView, i: number) => boolean) => {
  for (let i = 0; i < t.steps.length; i++) {
    const g = gridsIn(viewAt(t, i)).find((x) => pred(x, i));
    if (g) return { g, i };
  }
  return null;
};

describe('grid detection', () => {
  it('an array of flat, equal rows is a grid card, not a JSON tree', () => {
    const t = runTrace('function f(grid) { const n = grid.length; return n; }', 'grid = [[1,2,3],[4,5,6]]');
    const v = viewAt(t, 1);
    const g = gridsIn(v);
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ name: 'grid', rows: 2, cols: 3, oneD: false, dp: false });
    expect(g[0].cells.map((r) => r.map((c) => c.v))).toEqual([[1, 2, 3], [4, 5, 6]]);
    expect(v.items.some((i) => i.type === 'tree' && i.name === 'grid')).toBe(false);
  });
  it('rows of strings / booleans / null are cells; strings are not split', () => {
    const t = runTrace('function f(b) { const n = b.length; return n; }', 'b = [["ab","c"],[true,null]]');
    expect(gridsIn(viewAt(t, 1))[0].cells[0][0].v).toBe('ab');
  });
  it('an array of strings, ragged rows, nested rows and empty arrays are not grids', () => {
    for (const args of ['a = ["abc","def"]', 'a = [[1,2],[3]]', 'a = [[1,[2]],[3,4]]', 'a = []', 'a = [[],[]]']) {
      const t = runTrace('function f(a) { const n = a.length; return n; }', args);
      expect(gridsIn(viewAt(t, 1)), args).toHaveLength(0);
    }
  });
  it('direction deltas, result collectors and queues of pairs are not grids', () => {
    const t = runTrace(
      `function f(n) {
        const dirs = [[0, 1], [1, 0], [0, -1], [-1, 0]];
        const result = [];
        const queue = [[0, 0], [0, 1]];
        const out = [[1, 2], [3, 4]];
        const pairs = [];
        pairs.push([1, 2]);
        pairs.push([3, 4]);
        return n;
      }`,
      'n = 1',
    );
    expect(gridsIn(viewAt(t, lastStep(t)))).toHaveLength(0);
  });
  it('gridRows resolves refs and rejects non-rectangles', () => {
    const t = runTrace('function f(a) { const b = a; return b; }', 'a = [[1,2],[3,4]]');
    const step = t.steps[t.steps.length - 1];
    const idx = indexStep(step);
    expect(gridRows(resolve(step.vars.b, idx), idx)?.rows).toEqual([[1, 2], [3, 4]]);
    expect(gridRows(step.vars.a, idx)?.ids).toHaveLength(2);
  });
  it('a boolean grid shaped like another grid is its visited layer, not a card', () => {
    const t = runTrace(
      `function f(grid) {
        const rows = grid.length;
        const seen = Array.from({ length: rows }, () => new Array(grid[0].length).fill(false));
        seen[1][0] = true;
        return rows;
      }`,
      'grid = [[1,0],[1,1]]',
    );
    const v = viewAt(t, lastStep(t));
    const g = gridsIn(v);
    expect(g.map((x) => x.name)).toEqual(['grid']);
    expect(g[0].cells[1][0].visited).toBe(true);
    expect(g[0].cells[0][0].visited).toBe(false);
    expect(g[0].visited).toBe(1);
    expect(v.items.some((i) => i.type === 'tree' && i.name === 'seen')).toBe(false);
  });
});

describe('2D pointer hints', () => {
  it('g[r][c] makes r a row and c a column of g', () => {
    const t = runTrace('function f(g) { let s = 0; for (let r = 0; r < 2; r++) for (let c = 0; c < 2; c++) s += g[r][c]; return s; }', 'g = [[1,2],[3,4]]');
    expect(t.hints.indexOf2D).toMatchObject({ r: { grid: 'g', axis: 'row' }, c: { grid: 'g', axis: 'col' } });
  });
  it('g[r + dr][c + dc] and g[r - 1][c] are derived from the base variables', () => {
    const t = runTrace('function f(g, r, c, dr, dc) { return g[r + dr][c + dc] + g[r - 1][c]; }', 'g = [[1,2],[3,4]], r = 1, c = 1, dr = 0, dc = 0');
    expect(t.hints.indexOf2D).toMatchObject({ r: { grid: 'g', axis: 'row' }, c: { grid: 'g', axis: 'col' } });
    expect(t.hints.indexOf2D).not.toHaveProperty('dr');
  });
  it('a row / col pair marks one cell and tags the headers', () => {
    const t = runTrace('function f(g) { for (let r = 0; r < 2; r++) { for (let c = 0; c < 3; c++) { const x = g[r][c]; } } return 0; }', 'g = [[1,2,3],[4,5,6]]');
    const hit = find(t, (g) => g.cells.some((row) => row.some((c) => c.current)));
    expect(hit).not.toBeNull();
    const g = hit!.g;
    const at = g.cells.flatMap((row, r) => row.map((c, k) => (c.current ? [r, k] : null))).filter(Boolean);
    expect(at).toHaveLength(1);
    const [r, c] = at[0] as number[];
    expect(g.rowTags[r].map((x) => x.name)).toEqual(['r']);
    expect(g.colTags[c].map((x) => x.name)).toEqual(['c']);
  });
  it('a pointer that never moves (dp[n] after the loops) is not drawn', () => {
    const t = runTrace('function f(n) { const dp = new Array(n + 1).fill(0); for (let i = 1; i <= n; i++) dp[i] = dp[i - 1] + 1; return dp[n]; }', 'n = 4');
    expect(movingVars(t).has('i')).toBe(true);
    expect(movingVars(t).has('n')).toBe(false);
    const g = gridsIn(viewAt(t, lastStep(t) - 1))[0];
    expect(g.colTags.flat().map((x) => x.name)).not.toContain('n');
  });
});

describe('dependency hints', () => {
  it('records the cells read when a cell is written (2D)', () => {
    const t = run('unique-paths');
    expect(t.hints.deps!.dp).toEqual([[-1, 0], [0, -1]]);
    const lcs = run('longest-common-subsequence');
    expect(lcs.hints.deps!.dp).toEqual(expect.arrayContaining([[-1, -1], [-1, 0], [0, -1]]));
    expect(lcs.hints.deps!.dp).toHaveLength(3);
  });
  it('1D: dp[i] = dp[i-1] + dp[i-2]', () => {
    expect(run('climbing-stairs').hints.deps!.dp).toEqual([[-1], [-2]]);
  });
  it('is recorded per source line, so a base case has none', () => {
    const t = runTrace('function f(n) { const dp = [0, 0, 0]; dp[0] = 1; for (let i = 1; i < 3; i++) { dp[i] = dp[i - 1] + 1; } return dp; }', '');
    const lines = Object.keys(t.hints.depsAt!.dp);
    expect(lines).toHaveLength(1);
    expect(t.hints.depsAt!.dp[Number(lines[0])]).toEqual([[-1]]);
  });
  it('ignores reads of other arrays, other index variables and the cell itself', () => {
    const t = runTrace('function f(a, b) { const dp = [0, 0]; for (let i = 1; i < 2; i++) { for (let j = 0; j < 1; j++) { dp[i] = a[i - 1] + dp[j] + dp[i]; } } return dp; }', 'a = [1, 2], b = 0');
    expect(t.hints.deps!.dp ?? []).toEqual([]);
  });
  it('a 1D array is DP-styled by its name or because it is written from itself', () => {
    const t = runTrace('function f(n) { const memo = [0, 0]; const w = [1, 2]; for (let i = 1; i < 2; i++) w[i] = w[i - 1] + 1; return n; }', 'n = 1');
    expect(isDp1D(t, 'memo')).toBe(true);
    expect(isDp1D(t, 'w')).toBe(true);
    expect(isDp1D(t, 'other')).toBe(false);
  });
});

describe('DP tables', () => {
  it('unique-paths: cells stay faint until written, and the written one flashes with arrows from its sources', () => {
    const t = run('unique-paths');
    expect(t.result).toBe(10);
    const first = gridsIn(viewAt(t, t.steps.findIndex((s) => 'dp' in s.vars)))[0];
    expect(first).toMatchObject({ dp: true, rows: 3, cols: 4 });
    expect(first.cells.flat().every((c) => c.unwritten)).toBe(true);
    const w = find(t, (g) => g.arrows.length > 0)!;
    expect(w.g.arrows).toHaveLength(2);
    const written = w.g.cells.flatMap((row, r) => row.map((c, k) => (c.changed ? [r, k] : null))).filter(Boolean) as number[][];
    expect(written).toEqual([[1, 1]]);
    expect(w.g.arrows.map((a) => a.from).sort()).toEqual([[0, 1], [1, 0]]);
    expect(w.g.arrows.every((a) => a.to[0] === 1 && a.to[1] === 1)).toBe(true);
    expect(w.g.cells[1][1].unwritten).toBe(false);
    expect(w.g.cells[2][3].unwritten).toBe(true);
    // at the end everything the loops wrote is solid
    const end = gridsIn(viewAt(t, lastStep(t)))[0];
    expect(end.cells[2][3]).toMatchObject({ v: 10, unwritten: false });
    expect(end.arrows).toHaveLength(0);
  });
  it('LCS: a match draws the diagonal, a mismatch the cell above and to the left', () => {
    const t = run('longest-common-subsequence');
    expect(t.result).toBe(3);
    const hits = t.steps.map((_, i) => gridsIn(viewAt(t, i))[0]).filter((g) => g && g.arrows.length > 0);
    const sizes = new Set(hits.map((g) => g.arrows.length));
    expect(sizes).toEqual(new Set([1, 2]));
    expect(hits.find((g) => g.arrows.length === 1)!.arrows[0].from).toEqual(expect.any(Array));
  });
  it('1D dp: one row, DP styling, pointer tag on the column header, never also a sequence card', () => {
    const t = run('climbing-stairs');
    expect(t.result).toBe(13);
    const w = find(t, (g) => g.arrows.length > 0)!;
    expect(w.g).toMatchObject({ oneD: true, dp: true, rows: 1, cols: 7 });
    expect(w.g.arrows).toHaveLength(2);
    expect(w.g.arrows.every((a) => a.from[0] === 0 && a.to[0] === 0)).toBe(true);
    expect(w.g.colTags.flat().map((x) => x.name)).toEqual(['i']);
    const v = viewAt(t, w.i);
    expect(v.items.filter((i) => i.type === 'seq' && i.name === 'dp')).toHaveLength(0);
    expect(w.g.cells[0].filter((c) => c.unwritten).length).toBeGreaterThan(0);
  });
  it('a "dp" that is not an array of rows stays what it was', () => {
    const t = runTrace('function f() { const dp = new Map(); dp.set(1, 2); return dp; }', '');
    expect(gridsIn(viewAt(t, lastStep(t) - 1))).toHaveLength(0);
  });
});

describe('matrix traversal marks', () => {
  it('cells written in place count as visited (flood fill)', () => {
    const t = run('number-of-islands');
    expect(t.result).toBe(3);
    const end = gridsIn(viewAt(t, lastStep(t)))[0];
    expect(end.visited).toBe(end.cells.flat().filter((c) => c.v === '0' && c.visited).length);
    expect(end.visited).toBeGreaterThan(0);
    const early = gridsIn(viewAt(t, 1))[0];
    expect(early.visited).toBe(0);
    // a cell is marked from the step that wrote it on
    const mid = find(t, (g) => g.visited === 2)!;
    expect(mid.g.cells.flat().filter((c) => c.visited)).toHaveLength(2);
  });
  it('flood fill: the recursion pointer (r, c) marks the cell being looked at', () => {
    const t = run('number-of-islands');
    const hit = find(t, (g, i) => t.steps[i].stack.length > 2 && g.cells.some((row) => row.some((c) => c.current)))!;
    expect(hit.g.cells.flat().filter((c) => c.current)).toHaveLength(1);
  });
  it('a Set of "r,c" strings marks cells', () => {
    const t = runTrace(
      `function f(grid) {
        const seen = new Set();
        seen.add('0,1');
        seen.add('1,0');
        seen.add('9,9');
        return seen.size;
      }`,
      'grid = [[1,2],[3,4]]',
    );
    const g = gridsIn(viewAt(t, lastStep(t)))[0];
    expect(g.cells.map((r) => r.map((c) => c.visited))).toEqual([[false, true], [true, false]]);
    expect(g.visited).toBe(2);
    expect(visitedCells([['s', { k: 'set', id: 'x', v: ['1,1', '2,0', 'a'] }]], 2, 2)).toEqual(new Set([3]));
  });
  it('[r, c] pairs in a queue are the frontier', () => {
    const t = run('rotting-oranges');
    expect(t.result).toBe(4);
    const hit = find(t, (g) => g.cells.flat().some((c) => c.frontier))!;
    expect(hit).not.toBeNull();
    const queueAt = t.steps[hit.i].vars.queue as { v: unknown[] };
    expect(hit.g.cells.flat().filter((c) => c.frontier).length).toBe(queueAt.v.length);
    // oranges turned rotten are written in place: visited
    const end = gridsIn(viewAt(t, lastStep(t)))[0];
    expect(end.visited).toBeGreaterThan(0);
  });
  it('a popped [r, c] pair marks its cell as current', () => {
    const t = runTrace(
      `function f(grid) {
        const queue = [[0, 0], [1, 1]];
        const cell = queue.shift();
        return cell;
      }`,
      'grid = [[1,2],[3,4]]',
    );
    const g = gridsIn(viewAt(t, 2))[0];
    expect(g.cells[0][0].current).toBeGreaterThan(0);
    expect(g.cells[1][1].frontier).toBe(true);
  });
  it('buildGrids skips variables another card owns', () => {
    const t = runTrace('function f(graph) { const n = graph.length; return n; }', 'graph = [[1],[0]]');
    const i = 1;
    const step = t.steps[i];
    const out = buildGrids(t, i, step, indexStep(step), pointerColors(t), new Set(['graph']));
    expect(out.views).toHaveLength(0);
  });
});
