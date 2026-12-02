import type { Composite, Hints, SVal, Step, Trace } from '../engine/types';
import { buildBits } from './bits';
import type { BitsView } from './bits';
import { changedPaths, changedVars, keyStr } from './diff';
import { buildDsu } from './dsu';
import type { DsuView } from './dsu';
import { prevInFrame } from './frames';
import { classifyLinear, linearOp } from './linear';
import type { LinearClass, LinearKind, LinearOp } from './linear';
import { buildGraphs, graphPlan } from './graphs';
import type { GraphView } from './graphs';
import { buildHeaps } from './heaps';
import type { HeapView } from './heaps';
import { buildIntervals } from './intervals';
import type { IntervalsView } from './intervals';
import { buildGrids } from './grids';
import type { GridView } from './grids';
import { buildLists, listPlan } from './lists';
import type { ListView } from './lists';
import { buildRangeTrees } from './rangetrees';
import type { FenwickView, SegTreeView } from './rangetrees';
import { classifyPair } from './roles';
import { buildTries, triePlan } from './tries';
import type { TrieView } from './tries';
import { buildTrees, treePlan } from './trees';
import type { BTreeView } from './trees';
import { barsAt, numericArray, sortingPlan } from './sorting';
import type { BarsInfo } from './sorting';
import { indexStep, isComposite, isTreeNode, nodeLabel, resolve } from './values';
import { genericKinds, orderKinds, resolveChoice, viewAsKey } from './viewas';
import type { GenericKind, ViewAsInfo, ViewAsMap, ViewKind } from './viewas';

export type { ListView } from './lists';
export type { BTreeView } from './trees';
export type { GraphView } from './graphs';
export type { GridView } from './grids';
export type { HeapView } from './heaps';
export type { TrieView } from './tries';
export type { DsuView } from './dsu';
export type { IntervalsView } from './intervals';
export type { BitsView } from './bits';
export type { SegTreeView, FenwickView } from './rangetrees';
export type { ViewAsInfo } from './viewas';

export const POINTER_NAMES = /^(i|j|k|l|r|lo|hi|low|high|mid|left|right|start|end|slow|fast|idx|index)$/;
export const POINTER_COLORS = 6;
/** Pairs (in priority order) whose span is drawn as a window. */
const WINDOW_PAIRS: [string, string][] = [['left', 'right'], ['l', 'r'], ['lo', 'hi'], ['low', 'high'], ['start', 'end'], ['i', 'j'], ['slow', 'fast']];

export interface PointerInfo {
  name: string;
  index: number;
  color: number; // 1..POINTER_COLORS
  /** converging pointers: which way this one is heading ('up' = towards higher indexes) */
  heading?: 'up' | 'down';
  /** one step past either end (-1 or length): drawn on a ghost slot, e.g. after a loop exits */
  out?: boolean;
}
export interface SeqView {
  type: 'seq';
  name: string;
  id: string;
  isString: boolean;
  cells: SVal[]; // primitives (strings are split into chars)
  truncated: boolean;
  pointers: PointerInfo[];
  /** sliding-window box (two pointers that both only move forward) */
  window?: [number, number];
  /** converging pointers: cells outside [lo, hi] are already checked */
  span?: [number, number];
  changed: Set<number>;
  /** cells a derived value (e.g. leftChar = input[left]) was just read from -> pointer colour */
  sourced: Map<number, number>;
  /** drawn as bars (a sort was detected, or "view as bars") */
  bars?: BarsInfo;
  /** the code sorts this array in place: the head offers a bars / cells toggle */
  sorting?: boolean;
}
export interface TableRow {
  key: SVal;
  keyStr: string;
  value: SVal;
  changed: boolean;
}
export interface TableView {
  type: 'table';
  kind: 'map' | 'set' | 'obj';
  name: string;
  id: string;
  rows: TableRow[];
  truncated: boolean;
}
export interface TreeView {
  type: 'tree';
  name: string;
  value: SVal;
}
export interface Chip {
  name: string;
  value: SVal;
  color?: number;
  changed: boolean;
  /** caption for derived values, e.g. "input[left]" */
  from?: string;
}
/** a stack, queue or deque: an array used through push/pop/shift/unshift (see linear.ts) */
export interface LinearView {
  type: 'linear';
  kind: LinearKind;
  name: string;
  id: string;
  cells: SVal[];
  truncated: boolean;
  /** monotonic stack/deque: which way it is sorted (bottom -> top) */
  mono?: 'up' | 'down';
  /** monotonic over indexes: `via[cell]` shown under each slot */
  under?: SVal[];
  via?: string;
  /** what the step just did to it (decides which end animates) */
  op?: LinearOp;
}
export interface View {
  items: (SeqView | LinearView | ListView | BTreeView | GridView | GraphView | HeapView | TrieView | DsuView | IntervalsView | SegTreeView | FenwickView | BitsView | TableView | TreeView)[];
  chips: Chip[];
  /** the "view as…" menu of each card, by variable name */
  viewAs: Record<string, ViewAsInfo>;
  /** pointers that could not be drawn on an array (out of range / no target) */
  loosePointers: string[];
}

export const isPointerName = (name: string, hints: Hints) => name in hints.indexOf || name in (hints.indexOf2D ?? {}) || POINTER_NAMES.test(name);

/** Stable colour slot per pointer name across the whole trace (order of first appearance). */
export function pointerColors(trace: Trace): Record<string, number> {
  const out: Record<string, number> = {};
  let n = 0;
  for (const step of trace.steps) {
    for (const [name, v] of Object.entries(step.vars)) {
      if (name in out || typeof v !== 'number' || !Number.isInteger(v) || !isPointerName(name, trace.hints)) continue;
      out[name] = (n++ % POINTER_COLORS) + 1;
    }
  }
  // variables that point at linked-list nodes (head, cur, slow...) get colours too
  for (const name of listPlan(trace)?.nodeVars ?? []) if (!(name in out)) out[name] = (n++ % POINTER_COLORS) + 1;
  // ... and so do variables that point at tree nodes (root, node, cur...)
  for (const name of treePlan(trace)?.nodeVars ?? []) if (!(name in out)) out[name] = (n++ % POINTER_COLORS) + 1;
  // ... and the cursors that walk a trie
  for (const name of triePlan(trace)?.nodeVars ?? []) if (!(name in out)) out[name] = (n++ % POINTER_COLORS) + 1;
  // ... and the variables that point at graph nodes (node, u, v, cur...)
  for (const name of graphPlan(trace)?.nodeVars ?? []) if (!(name in out)) out[name] = (n++ % POINTER_COLORS) + 1;
  return out;
}

const flat = (v: SVal): boolean => !isComposite(v);
const seqLength = (v: SVal): number | null => {
  if (typeof v === 'string') return v.length;
  if (isComposite(v) && v.k === 'arr' && v.v.every((x) => flat(x) || (isComposite(x) && x.k === 'trunc'))) return v.v.length;
  return null;
};

export function buildView(trace: Trace, stepIndex: number, colors: Record<string, number> = pointerColors(trace), viewAs: ViewAsMap = {}): View {
  return buildViewAt(trace, stepIndex, prevInFrame(trace, stepIndex), colors, viewAs);
}

const shownKind = (it: View['items'][number]): ViewKind | undefined => {
  switch (it.type) {
    case 'seq':
      return it.bars ? 'bars' : 'cells';
    case 'linear':
      return it.kind;
    case 'heap':
    case 'grid':
    case 'graph':
    case 'intervals':
    case 'bits':
      return it.type;
    case 'table':
      return 'table';
    case 'tree':
      return 'json';
    default:
      return undefined;
  }
};

function buildViewAt(trace: Trace, stepIndex: number, prev: Step | undefined, colors: Record<string, number>, viewAs: ViewAsMap): View {
  const step: Step | undefined = trace.steps[stepIndex];
  const view: View = { items: [], chips: [], loosePointers: [], viewAs: {} };
  if (!step) return view;
  const idx = indexStep(step);
  const changed = changedPaths(prev, step);
  const changedPrims = changedVars(prev, step);
  const hints = trace.hints;
  const vars: [string, SVal][] = Object.entries(step.vars).map(([k, v]) => [k, resolve(v, idx)]);

  // heaps, tries, union-find and intervals, then graphs (adjacency lists, edge lists) and grids / DP tables, come first:
  // what they draw is not repeated as a sequence, JSON tree or table
  const heaps = buildHeaps(trace, stepIndex, step, idx);
  const tries = buildTries(trace, stepIndex, step, idx, colors);
  const dsu = buildDsu(trace, stepIndex, step, idx);
  const intervals = buildIntervals(trace, step, idx, colors);
  const ranges = buildRangeTrees(trace, stepIndex, step, idx, changed);
  const bits = buildBits(trace, step, prev);
  const claimed = new Set([...heaps.tagged, ...tries.tagged, ...dsu.tagged, ...intervals.tagged, ...ranges.tagged, ...bits.tagged]);
  const graphs = buildGraphs(trace, stepIndex, step, idx, colors);
  const grids = buildGrids(trace, stepIndex, step, idx, colors, new Set([...graphs.tagged, ...claimed]));

  // "view as…": a stored choice of a generic view (cells, bars, stack, queue, deque, table, JSON) replaces whatever the detectors drew for that variable
  const valueOf = new Map(vars);
  const special = new Map<string, ViewKind>();
  for (const [kind, names] of [['heap', heaps.tagged], ['intervals', intervals.tagged], ['graph', graphs.tagged], ['grid', grids.tagged], ['bits', bits.tagged]] as const) for (const n of names) special.set(n, kind);
  const resolved = new Map<string, ReturnType<typeof resolveChoice>>();
  const forced = new Map<string, GenericKind>();
  for (const [name, v] of vars) {
    const stored = viewAs[viewAsKey(trace.fn, name)];
    if (!stored) continue;
    const r = resolveChoice(stored, genericKinds(v), special.get(name), name);
    resolved.set(name, r);
    if (r.kind) forced.set(name, r.kind);
  }
  if (forced.size) {
    const keep = <T extends { name: string }>(xs: T[]) => xs.filter((x) => !forced.has(x.name));
    heaps.views = keep(heaps.views);
    tries.views = keep(tries.views);
    dsu.views = keep(dsu.views);
    ranges.views = keep(ranges.views);
    grids.views = keep(grids.views);
    if (intervals.view) {
      const lanes = intervals.view.lanes.filter((l) => !forced.has(l.name));
      intervals.view = lanes.length ? { ...intervals.view, name: lanes[0].name, id: `iv:${lanes[0].name}`, lanes } : null;
    }
    if (graphs.view && forced.has(graphs.view.name)) graphs.view = null;
    for (const set of [heaps.tagged, tries.tagged, dsu.tagged, intervals.tagged, ranges.tagged, graphs.tagged, grids.tagged]) for (const n of forced.keys()) set.delete(n);
    claimed.clear();
    for (const set of [heaps.tagged, tries.tagged, dsu.tagged, intervals.tagged, ranges.tagged, bits.tagged]) for (const n of set) claimed.add(n);
  }
  const drawn2D = (name: string) => claimed.has(name) || graphs.tagged.has(name) || grids.tagged.has(name);

  // sequences: flat arrays always; strings only when something indexes them
  const hintTargets = new Set(Object.values(hints.indexOfAll).flat());
  const seqs = new Map<string, SeqView>();
  const linear = classifyLinear(trace);
  const linears: LinearView[] = [];
  const linearNames = new Set<string>();
  const sorts = sortingPlan(trace);
  for (const [name, v] of vars) {
    if (drawn2D(name)) continue;
    const fk = forced.get(name);
    const cls: LinearClass | undefined = fk === 'stack' || fk === 'queue' || fk === 'deque' ? { kind: fk } : fk ? undefined : linear[name];
    if (fk === 'table' || fk === 'json') continue;
    if (cls && isComposite(v) && v.k === 'arr') {
      // a queue / stack of tree nodes shows the nodes' values
      const label = (x: SVal, at: Map<string, Composite>): SVal => {
        const r = resolve(x, at);
        return isTreeNode(r) ? nodeLabel(r) : x;
      };
      const cells = v.v.filter((x) => !(isComposite(x) && x.k === 'trunc')).map((x) => label(x, idx));
      const lv: LinearView = { type: 'linear', kind: cls.kind, name, id: v.id, cells, truncated: cells.length < v.v.length };
      if (cls.mono) {
        lv.mono = cls.mono.dir;
        const src = cls.mono.via ? vars.find(([n]) => n === cls.mono!.via)?.[1] : undefined;
        if (cls.mono.via && isComposite(src) && src.k === 'arr' && cells.every((c) => typeof c === 'number' && c >= 0 && c < src.v.length)) {
          lv.via = cls.mono.via;
          lv.under = cells.map((c) => src.v[c as number]);
        }
      }
      const before = prev?.vars[name];
      const old = before === undefined ? undefined : resolve(before, indexStep(prev));
      if (isComposite(old) && old.k === 'arr') {
        const prevIdx = indexStep(prev);
        lv.op = linearOp(old.v.map((x) => label(x, prevIdx)), v.v.map((x) => label(x, idx)))?.op;
      }
      linears.push(lv);
      linearNames.add(name);
      continue;
    }
    if (typeof v === 'string' ? hintTargets.has(name) && v.length > 0 : seqLength(v) !== null) {
      const isString = typeof v === 'string';
      const comp = isString ? undefined : (v as Extract<Composite, { k: 'arr' }>);
      const cells = isString ? Array.from(v as string) : comp!.v.filter((x) => !(isComposite(x) && x.k === 'trunc'));
      const id = comp ? comp.id : `str:${name}`;
      const ch = new Set<number>();
      if (comp) cells.forEach((_, i) => changed.has(`${comp.id}:${i}`) && ch.add(i));
      else if (prev && prev.vars[name] !== v) cells.forEach((c, i) => typeof prev.vars[name] === 'string' && Array.from(prev.vars[name] as string)[i] !== c && ch.add(i));
      const sv: SeqView = { type: 'seq', name, id, isString, cells, truncated: !!comp && comp.v.length > cells.length, pointers: [], changed: ch, sourced: new Map() };
      // an array the code sorts in place is drawn as bars; "view as" cells / bars overrides
      const sorting = !!comp && !!sorts?.names.has(name) && numericArray(comp);
      if (sorting) sv.sorting = true;
      if (comp && numericArray(comp) && (fk === 'bars' || (!fk && sorting))) sv.bars = barsAt(trace, stepIndex, name, comp);
      seqs.set(name, sv);
    }
  }

  // pointers: integers (hinted or conventionally named) that land inside a sequence
  const drawn = new Set<string>();
  for (const [name, v] of vars) {
    if (typeof v !== 'number' || !Number.isInteger(v) || !isPointerName(name, hints)) continue;
    const candidates = [...(hints.indexOfAll[name] ?? [])];
    if (!(name in hints.indexOf)) candidates.push(...seqs.keys());
    const seqList = candidates.map((c) => seqs.get(c));
    const inside = seqList.find((s) => s && v >= 0 && v < s.cells.length);
    // Just past an end (loop exit, `right = n - 1` walking down to -1): still drawn, on a ghost slot.
    const edge = inside ? undefined : seqList.find((s) => s && !s.truncated && s.cells.length > 0 && (v === -1 || v === s.cells.length));
    const target = inside ?? edge;
    if (target) {
      target.pointers.push({ name, index: v, color: colors[name] ?? 1, ...(edge ? { out: true } : {}) });
      drawn.add(name);
    } else view.loosePointers.push(name);
  }
  for (const s of seqs.values()) {
    const byName = new Map(s.pointers.map((p) => [p.name, p]));
    const pair = WINDOW_PAIRS.find(([a, b]) => byName.has(a) && byName.has(b));
    const two = pair ? [byName.get(pair[0])!, byName.get(pair[1])!] : s.pointers.filter((p) => p.name !== 'mid').slice(0, 2);
    if (two.length !== 2) continue;
    const { role, lo, hi } = classifyPair(trace, two[0].name, two[1].name);
    const clamp = (i: number) => Math.min(Math.max(i, 0), s.cells.length - 1);
    if (role === 'window') s.window = [clamp(Math.min(two[0].index, two[1].index)), clamp(Math.max(two[0].index, two[1].index))];
    else if (role === 'converging') {
      const a = two.find((p) => p.name === lo)!;
      const b = two.find((p) => p.name === hi)!;
      s.span = [a.index, b.index];
      a.heading = 'up';
      b.heading = 'down';
    }
  }
  view.items.push(...seqs.values(), ...linears);

  // heaps, tries, union-find, intervals; grids / DP tables, then the graph
  view.items.push(...heaps.views, ...tries.views, ...dsu.views);
  if (intervals.view) view.items.push(intervals.view);
  view.items.push(...ranges.views, ...bits.views);
  view.items.push(...grids.views);
  if (graphs.view) view.items.push(graphs.view);
  for (const t of graphs.tables)
    view.items.push({ type: 'table', kind: 'map', name: t.name, id: t.id, truncated: false, rows: t.rows.map((r) => ({ key: r.key, keyStr: String(r.key), value: r.value, changed: false })) });

  // linked lists: every object with a next/prev link, grouped into cards; variables holding nodes become tags
  const lists = buildLists(trace, step, idx, changed, colors);
  view.items.push(...lists.views);

  // binary / n-ary trees: every object with left/right (or children), one card per group of linked nodes
  const btrees = buildTrees(trace, stepIndex, step, idx, colors);
  view.items.push(...btrees.views);

  // tables and trees
  const tables: TableView[] = [];
  const trees: TreeView[] = [];
  for (const [name, v] of vars) {
    if (seqs.has(name) || !isComposite(v) || lists.tagged.has(name) || btrees.tagged.has(name) || drawn2D(name) || linearNames.has(name)) continue;
    const fk = forced.get(name);
    if (fk === 'json') trees.push({ type: 'tree', name, value: v });
    else if (fk === 'table' && v.k === 'arr') {
      const rows = v.v.map((x, i) => ({ key: i as SVal, keyStr: String(i), value: x, changed: changed.has(`${v.id}:${i}`) }));
      tables.push({ type: 'table', kind: 'obj', name, id: v.id, truncated: false, rows });
    } else if (v.k === 'map') {
      tables.push({ type: 'table', kind: 'map', name, id: v.id, truncated: false, rows: v.v.map(([k, val]) => ({ key: k, keyStr: keyStr(k), value: val, changed: changed.has(`${v.id}:${keyStr(k)}`) })) });
    } else if (v.k === 'set') {
      tables.push({ type: 'table', kind: 'set', name, id: v.id, truncated: false, rows: v.v.map((m) => ({ key: m, keyStr: keyStr(m), value: undefined, changed: changed.has(`${v.id}:${keyStr(m)}`) })) });
    } else if (v.k === 'obj' && (fk === 'table' || (Object.values(v.v).every((x) => !isComposite(x)) && !looksLikeNode(v.v)))) {
      tables.push({ type: 'table', kind: 'obj', name, id: v.id, truncated: false, rows: Object.entries(v.v).map(([k, val]) => ({ key: k, keyStr: k, value: val, changed: changed.has(`${v.id}:${k}`) })) });
    } else if (v.k === 'ref' || v.k === 'trunc') {
      view.chips.push({ name, value: v, changed: false });
    } else {
      trees.push({ type: 'tree', name, value: v });
    }
  }
  view.items.push(...tables, ...trees);

  // primitives as chips (pointer integers keep their colour)
  for (const [name, v] of vars) {
    if (isComposite(v) || seqs.has(name) || lists.tagged.has(name) || btrees.tagged.has(name) || bits.tagged.has(name)) continue;
    const d = hints.derived?.[name];
    const chip: Chip = { name, value: v, color: drawn.has(name) || colors[name] ? colors[name] : undefined, changed: changedPrims.has(name) };
    const src = d && seqs.get(d.array);
    if (d && src) {
      chip.color = colors[d.index] ?? chip.color;
      chip.from = `${d.array}[${d.expr}]`;
      const at = vars.find(([n]) => n === d.index)?.[1];
      if (chip.changed && typeof at === 'number' && at + d.offset >= 0 && at + d.offset < src.cells.length) src.sourced.set(at + d.offset, colors[d.index] ?? 1);
    }
    view.chips.push(chip);
  }

  // the "view as…" menu of every card
  for (const it of view.items) {
    if (view.viewAs[it.name]) continue;
    const v = valueOf.get(it.name);
    const sp = special.get(it.name);
    const shown = shownKind(it);
    const r = resolved.get(it.name);
    view.viewAs[it.name] = {
      key: viewAsKey(trace.fn, it.name),
      name: it.name,
      choice: r?.choice ?? 'auto',
      ...(shown ? { shown } : {}),
      options: orderKinds([...(v === undefined ? [] : genericKinds(v)), ...(sp ? [sp] : []), ...(shown ? [shown] : [])]),
      ...(r?.note ? { note: r.note } : {}),
    };
  }
  return view;
}

const looksLikeNode = (o: Record<string, SVal>) => 'next' in o || 'left' in o || 'right' in o || 'children' in o;
