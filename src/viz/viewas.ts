import type { SVal } from '../engine/types';
import { isComposite } from './values';

/** The views a variable can be shown as (the "view as…" menu lists the ones valid for its value). */
export const VIEW_KINDS = ['cells', 'bars', 'stack', 'queue', 'deque', 'heap', 'grid', 'graph', 'intervals', 'bits', 'table', 'json'] as const;
export type ViewKind = (typeof VIEW_KINDS)[number];

export const KIND_LABEL: Record<ViewKind, string> = {
  cells: 'Cells',
  bars: 'Bars',
  stack: 'Stack',
  queue: 'Queue',
  deque: 'Deque',
  heap: 'Heap',
  grid: 'Grid',
  graph: 'Graph',
  intervals: 'Intervals',
  bits: 'Bits',
  table: 'Table',
  json: 'JSON',
};

export const STORAGE_KEY = 'starling.viewAs';

/** Kinds that can be forced on any value of the right shape (the others only apply to what the detectors already found). */
export type GenericKind = 'cells' | 'bars' | 'stack' | 'queue' | 'deque' | 'table' | 'json';

const isNumber = (x: SVal) => typeof x === 'number';

/** The generic views valid for a value: arrays of plain values can be cells / bars / stack / queue / deque, any container a table or JSON. */
export function genericKinds(v: SVal, maxBars = 64): GenericKind[] {
  if (!isComposite(v)) return [];
  if (v.k === 'arr') {
    const flat = v.v.every((x) => !isComposite(x));
    const out: GenericKind[] = [];
    if (flat) out.push('cells');
    if (flat && v.v.length > 0 && v.v.length <= maxBars && v.v.every(isNumber)) out.push('bars');
    out.push('stack', 'queue', 'deque', 'table', 'json');
    return out;
  }
  if (v.k === 'map' || v.k === 'set' || v.k === 'obj') return ['table', 'json'];
  return [];
}

export const isGeneric = (k: ViewKind): k is GenericKind => k === 'cells' || k === 'bars' || k === 'stack' || k === 'queue' || k === 'deque' || k === 'table' || k === 'json';

/** What the card head's menu needs for one variable. */
export interface ViewAsInfo {
  /** localStorage key inside the stored map: `<function>:<variable>` */
  key: string;
  name: string;
  /** the stored choice that applies ('auto' when none, or when it is not valid for the value now) */
  choice: ViewKind | 'auto';
  /** the view being shown, when it is one of the listed kinds */
  shown?: ViewKind;
  /** views valid for the value now, in menu order */
  options: ViewKind[];
  /** set when a stored choice does not fit the value now and the automatic view is shown instead */
  note?: string;
}

export const viewAsKey = (fn: string | undefined, name: string) => `${fn ?? ''}:${name}`;

export type ViewAsMap = Record<string, ViewKind>;

const isKind = (x: unknown): x is ViewKind => typeof x === 'string' && (VIEW_KINDS as readonly string[]).includes(x);

/** Read the stored choices; anything malformed is dropped. */
export function parseViewAs(raw: string | null): ViewAsMap {
  if (!raw) return {};
  try {
    const o = JSON.parse(raw) as unknown;
    if (typeof o !== 'object' || o === null || Array.isArray(o)) return {};
    const out: ViewAsMap = {};
    for (const [k, v] of Object.entries(o)) if (isKind(v)) out[k] = v;
    return out;
  } catch {
    return {};
  }
}

/** Put `kinds` in menu order (VIEW_KINDS order, no repeats). */
export const orderKinds = (kinds: Iterable<ViewKind>): ViewKind[] => {
  const set = new Set(kinds);
  return VIEW_KINDS.filter((k) => set.has(k));
};

/**
 * Decide what a stored choice means for a value: `kind` is the generic view to force (undefined = automatic),
 * `choice` what the menu shows as selected, `note` why a stored choice was ignored.
 */
export function resolveChoice(stored: ViewKind | undefined, generic: GenericKind[], special: ViewKind | undefined, name: string): { kind?: GenericKind; choice: ViewKind | 'auto'; note?: string } {
  if (!stored) return { choice: 'auto' };
  if (isGeneric(stored) && generic.includes(stored)) return { kind: stored, choice: stored };
  if (stored === special) return { choice: stored };
  return { choice: 'auto', note: `${KIND_LABEL[stored]} does not fit ${name} now, showing the automatic view` };
}
