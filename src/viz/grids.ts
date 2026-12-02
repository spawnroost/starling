import type { Composite, SVal, Step, Trace } from '../engine/types';
import { changedPaths } from './diff';
import { classifyLinear } from './linear';
import type { Tag } from './lists';
import { indexStep, isComposite, resolve } from './values';

type Arr = Extract<Composite, { k: 'arr' }>;

/** 1D arrays with these names (or a dependency hint) get the DP styling. */
export const DP_NAME = /^(dp|memo|cache|f)$/i;
/** arrays that collect results (or hold direction deltas) are not grids */
const COLLECTING = /^(res|result|results|ans|answer|answers|out|output|ret|subsets|combinations|permutations|levels|paths|dirs?|directions?|deltas?|offsets|moves)$/i;
const VISITED_NAME = /^(visited|seen|vis|marked|used|done)$/i;
/** the 4 / 8 direction deltas `[[0,1],[1,0],...]` are data, not a board */
const isDeltas = (rows: SVal[][]) => rows.length >= 4 && rows.length <= 8 && rows.every((r) => r.length === 2 && r.every((x) => x === -1 || x === 0 || x === 1));

const flatCell = (x: SVal) => !isComposite(x);
const isInt = (x: SVal): x is number => typeof x === 'number' && Number.isInteger(x);

/** Rows of an array of flat, equally long arrays (at least one row and one column); null otherwise. */
export function gridRows(v: SVal, idx: Map<string, Composite>): { rows: SVal[][]; ids: string[] } | null {
  if (!isComposite(v) || v.k !== 'arr' || !v.v.length) return null;
  const rows: SVal[][] = [];
  const ids: string[] = [];
  for (const raw of v.v) {
    const r = resolve(raw, idx);
    if (!isComposite(r) || r.k !== 'arr' || !r.v.every(flatCell)) return null;
    rows.push(r.v);
    ids.push(r.id);
  }
  if (!rows[0].length || rows.some((r) => r.length !== rows[0].length)) return null;
  return { rows, ids };
}

/** A flat array that is a 1D DP table: by name, or because the code writes it from its own earlier cells. */
export const isDp1D = (trace: Trace, name: string) => DP_NAME.test(name) || !!trace.hints.deps?.[name];

export interface GridCell {
  v: SVal;
  /** written at this step */
  changed: boolean;
  /** visited: in a visited set / boolean grid, or written in place */
  visited: boolean;
  /** inside a queue / stack of [r, c] pairs */
  frontier: boolean;
  /** the cell a row/col pointer pair (or a popped [r, c]) is on: the pointer colour, 0 = none */
  current: number;
  /** DP tables: not written yet (still the initial fill) */
  unwritten: boolean;
}
export interface GridArrow {
  from: [number, number];
  to: [number, number];
}
export interface GridView {
  type: 'grid';
  name: string;
  id: string;
  rows: number;
  cols: number;
  cells: GridCell[][];
  /** a flat array drawn as one row */
  oneD: boolean;
  dp: boolean;
  /** pointer tags on the row / column index headers */
  rowTags: Tag[][];
  colTags: Tag[][];
  /** dependency arrows into the cell written at this step */
  arrows: GridArrow[];
  /** number of visited cells (null when nothing marks visits) */
  visited: number | null;
}
export interface GridsAtStep {
  views: GridView[];
  /** variables drawn as (part of) a grid: not to be repeated as JSON / table / sequence */
  tagged: Set<string>;
}

/* ---------- trace-wide: which cells were ever written ---------- */

interface GridFacts {
  /** first step each cell (r * cols + c) differs from its initial content */
  writes: Map<number, number>;
}
const factsCache = new WeakMap<Trace, Map<string, GridFacts>>();

/** Per grid / DP array (by object id): the step each cell was first written. Cached per trace. */
function gridFacts(trace: Trace): Map<string, GridFacts> {
  let out = factsCache.get(trace);
  if (out) return out;
  out = new Map();
  factsCache.set(trace, out);
  const last = new Map<string, SVal[][]>();
  trace.steps.forEach((step, i) => {
    const idx = indexStep(step);
    for (const [name, raw] of Object.entries(step.vars)) {
      const v = resolve(raw, idx);
      if (!isComposite(v) || v.k !== 'arr') continue;
      const g = gridRows(v, idx);
      let cells: SVal[][] | null = g?.rows ?? null;
      if (!cells && v.v.length && v.v.every(flatCell) && isDp1D(trace, name)) cells = [v.v];
      if (!cells) continue;
      const before = last.get(v.id);
      last.set(v.id, cells);
      const facts = out!.get(v.id) ?? out!.set(v.id, { writes: new Map() }).get(v.id)!;
      if (!before || before.length !== cells.length || before[0].length !== cells[0].length) continue;
      const w = cells[0].length;
      cells.forEach((row, r) =>
        row.forEach((x, c) => {
          if (!Object.is(x, before[r][c]) && !facts.writes.has(r * w + c)) facts.writes.set(r * w + c, i);
        }),
      );
    }
  });
  return out;
}

const movingCache = new WeakMap<Trace, Set<string>>();

/** Integer variables that hold at least two different values over the run: real pointers. `dp[n]` with a fixed `n` is just a lookup. */
export function movingVars(trace: Trace): Set<string> {
  let out = movingCache.get(trace);
  if (out) return out;
  out = new Set();
  movingCache.set(trace, out);
  const first = new Map<string, number>();
  for (const step of trace.steps)
    for (const [name, v] of Object.entries(step.vars)) {
      if (!isInt(v) || out.has(name)) continue;
      if (!first.has(name)) first.set(name, v);
      else if (first.get(name) !== v) out.add(name);
    }
  return out;
}

/* ---------- reading marks out of a step ---------- */

const PAIR_KEY = /^(\d+)[,#:|-](\d+)$/;

/** Cells named by a visited-style variable: a Set of "r,c" strings (or r * cols + c numbers). */
export function visitedCells(vars: [string, SVal][], rowsN: number, colsN: number): Set<number> {
  const out = new Set<number>();
  for (const [name, v] of vars) {
    if (!isComposite(v) || v.k !== 'set') continue;
    for (const m of v.v) {
      if (typeof m === 'string') {
        const p = PAIR_KEY.exec(m);
        if (p && +p[1] < rowsN && +p[2] < colsN) out.add(+p[1] * colsN + +p[2]);
      } else if (isInt(m) && VISITED_NAME.test(name) && m >= 0 && m < rowsN * colsN) out.add(m);
    }
  }
  return out;
}

/** `[r, c]` as a cell, when both are integers inside the grid. */
const pairCell = (v: SVal, rowsN: number, colsN: number): [number, number] | null => {
  if (!isComposite(v) || v.k !== 'arr' || v.v.length !== 2) return null;
  const [r, c] = v.v;
  return isInt(r) && isInt(c) && r >= 0 && r < rowsN && c >= 0 && c < colsN ? [r, c] : null;
};

interface Cand {
  name: string;
  id: string;
  rows: SVal[][];
  rowIds: string[];
  oneD: boolean;
  dp: boolean;
}

/**
 * The grid / DP cards of one step. `skip`: variables already drawn another way (adjacency lists as graphs).
 * Marks: changed cells (against the step before), visited, frontier, pointer pairs, DP dependency arrows.
 */
export function buildGrids(trace: Trace, stepIndex: number, step: Step, idx: Map<string, Composite>, colors: Record<string, number>, skip: Set<string>): GridsAtStep {
  const out: GridsAtStep = { views: [], tagged: new Set() };
  const hints = trace.hints;
  const linear = classifyLinear(trace);
  const vars: [string, SVal][] = Object.entries(step.vars).map(([k, v]) => [k, resolve(v, idx)]);

  const cands: Cand[] = [];
  const seenIds = new Set<string>();
  for (const [name, v] of vars) {
    if (skip.has(name) || !isComposite(v) || v.k !== 'arr' || seenIds.has(v.id)) continue;
    if (linear[name] || COLLECTING.test(name)) continue;
    const g = gridRows(v, idx);
    const collecting = !DP_NAME.test(name) && !!hints.ops?.[name]?.length;
    if (g && !collecting && !isDeltas(g.rows)) {
      seenIds.add(v.id);
      cands.push({ name, id: v.id, rows: g.rows, rowIds: g.ids, oneD: false, dp: DP_NAME.test(name) || !!hints.deps?.[name] });
    } else if (!g && v.v.length && v.v.every(flatCell) && isDp1D(trace, name)) {
      seenIds.add(v.id);
      cands.push({ name, id: v.id, rows: [v.v], rowIds: [v.id], oneD: true, dp: true });
    }
  }
  if (!cands.length) return out;

  // a boolean grid shaped like another grid is its "visited" layer, not a card of its own
  const allBool = (c: Cand) => c.rows.every((r) => r.every((x) => typeof x === 'boolean'));
  const overlays = new Map<string, Cand>();
  for (const c of cands) {
    if (c.oneD || !allBool(c)) continue;
    const host = cands.find((o) => o !== c && !o.oneD && !allBool(o) && o.rows.length === c.rows.length && o.rows[0].length === c.rows[0].length);
    if (host && (VISITED_NAME.test(c.name) || host.name !== c.name)) overlays.set(c.name, c);
  }
  for (const o of overlays.values()) out.tagged.add(o.name);

  const prev = stepIndex > 0 ? trace.steps[stepIndex - 1] : undefined;
  const changed = changedPaths(prev, step);
  const facts = gridFacts(trace);
  const moving = movingVars(trace);

  // queues / stacks of [r, c]: frontier cells; any other [r, c] variable next to them is the cell being worked on
  const pairLists = vars.filter(([n, v]) => linear[n] && isComposite(v) && v.k === 'arr');
  const hasPairs = pairLists.some(([, v]) => (v as Arr).v.some((x) => isComposite(resolve(x, idx)) && (resolve(x, idx) as Arr).k === 'arr' && (resolve(x, idx) as Arr).v.length === 2));

  for (const c of cands) {
    if (overlays.has(c.name)) continue;
    const R = c.rows.length;
    const C = c.rows[0].length;
    const f = facts.get(c.id);
    const w = (r: number, col: number) => f?.writes.get(r * C + col);
    const visited = new Set<number>();
    let marksVisits = false;
    const frontier = new Set<number>();
    const currentAt = new Map<number, number>();
    const rowTags: Tag[][] = Array.from({ length: R }, () => []);
    const colTags: Tag[][] = Array.from({ length: C }, () => []);

    if (!c.oneD && !c.dp) {
      for (const k of visitedCells(vars, R, C)) {
        visited.add(k);
        marksVisits = true;
      }
      for (const o of overlays.values())
        if (o.rows.length === R && o.rows[0].length === C) {
          marksVisits = true;
          o.rows.forEach((row, r) => row.forEach((x, col) => x === true && visited.add(r * C + col)));
        }
      // cells changed in place (a '1' flooded to '0', a 2 for a rotten orange)
      if (f?.writes.size) {
        marksVisits = true;
        for (const [k, s] of f.writes) if (s <= stepIndex) visited.add(k);
      }
      if (hasPairs) {
        for (const [name, v] of vars) {
          if (linear[name] && isComposite(v) && v.k === 'arr') {
            for (const x of v.v) {
              const p = pairCell(resolve(x, idx), R, C);
              if (p) frontier.add(p[0] * C + p[1]);
            }
          } else if (!COLLECTING.test(name) && !seenIds.has((v as { id?: string }).id ?? '')) {
            const p = pairCell(v, R, C);
            if (p && !(name in (hints.indexOf2D ?? {}))) currentAt.set(p[0] * C + p[1], colors[name] ?? 1);
          }
        }
      }
    }

    // pointers: row / col variables of this grid; a pair (in order of first use) marks a cell
    if (c.oneD) {
      for (const [name, v] of vars) {
        if (!isInt(v) || !moving.has(name) || !(hints.indexOfAll[name] ?? []).includes(c.name) || v < 0 || v >= C) continue;
        colTags[v].push({ name, color: colors[name] ?? 1 });
        if (!currentAt.has(v)) currentAt.set(v, colors[name] ?? 1);
      }
    } else {
      const rowVars: [string, number][] = [];
      const colVars: [string, number][] = [];
      for (const [name, info] of Object.entries(hints.indexOf2D ?? {})) {
        if (info.grid !== c.name || !moving.has(name)) continue;
        const val = vars.find(([n]) => n === name)?.[1];
        const row = info.axis === 'row';
        if (!isInt(val) || val < 0 || val >= (row ? R : C)) continue;
        (row ? rowVars : colVars).push([name, val]);
        (row ? rowTags : colTags)[val].push({ name, color: colors[name] ?? 1 });
      }
      // pair rows with columns in the order the code mentions them: (r, c), (nr, nc)
      const allRows = Object.entries(hints.indexOf2D ?? {}).filter(([, i]) => i.grid === c.name && i.axis === 'row').map(([n]) => n);
      const allCols = Object.entries(hints.indexOf2D ?? {}).filter(([, i]) => i.grid === c.name && i.axis === 'col').map(([n]) => n);
      allRows.forEach((rn, k) => {
        const cn = allCols[k];
        const rv = rowVars.find(([n]) => n === rn);
        const cv = colVars.find(([n]) => n === cn);
        if (rv && cv) currentAt.set(rv[1] * C + cv[1], colors[rn] ?? 1);
      });
    }

    // changed cells and DP arrows
    const wrote: [number, number][] = [];
    const cells: GridCell[][] = c.rows.map((row, r) =>
      row.map((v, col) => {
        const ch = changed.has(`${c.rowIds[r]}:${col}`);
        if (ch) wrote.push([r, col]);
        const first = w(r, col);
        return {
          v,
          changed: ch,
          visited: visited.has(r * C + col),
          frontier: frontier.has(r * C + col),
          current: currentAt.get(r * C + col) ?? 0,
          unwritten: c.dp && (first === undefined || first > stepIndex),
        };
      }),
    );
    const arrows: GridArrow[] = [];
    const offsets = hints.depsAt?.[c.name]?.[step.line];
    if (c.dp && offsets && wrote.length > 0 && wrote.length <= 2) {
      for (const [r, col] of wrote)
        for (const off of offsets) {
          const sr = c.oneD ? 0 : r + off[0];
          const sc = c.oneD ? col + off[0] : col + off[1];
          if (sr >= 0 && sr < R && sc >= 0 && sc < C && !(sr === r && sc === col)) arrows.push({ from: [sr, sc], to: [r, col] });
        }
    }
    out.tagged.add(c.name);
    out.views.push({ type: 'grid', name: c.name, id: c.id, rows: R, cols: C, cells, oneD: c.oneD, dp: c.dp, rowTags, colTags, arrows, visited: marksVisits ? visited.size : null });
  }
  return out;
}
