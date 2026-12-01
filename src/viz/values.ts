import type { Composite, SVal, Step } from '../engine/types';

export const isComposite = (v: SVal): v is Composite => typeof v === 'object' && v !== null;
export const isPrim = (v: SVal): v is null | undefined | boolean | number | string => !isComposite(v);

/** id -> composite node, for resolving `ref`s within one snapshot. */
export function indexStep(step: Step | undefined): Map<string, Composite> {
  const out = new Map<string, Composite>();
  if (!step) return out;
  const walk = (v: SVal) => {
    if (!isComposite(v)) return;
    if (v.k === 'ref' || v.k === 'trunc') return;
    out.set(v.id, v);
    if (v.k === 'arr' || v.k === 'set') v.v.forEach(walk);
    else if (v.k === 'obj') Object.values(v.v).forEach(walk);
    else if (v.k === 'map')
      v.v.forEach(([a, b]) => {
        walk(a);
        walk(b);
      });
  };
  Object.values(step.vars).forEach(walk);
  if (step.ret !== undefined) walk(step.ret);
  return out;
}

export function resolve(v: SVal, idx: Map<string, Composite>): SVal {
  return isComposite(v) && v.k === 'ref' ? (idx.get(v.id) ?? v) : v;
}

/** Short display form of a primitive or small composite. */
export function show(v: SVal, max = 28): string {
  const s = fmt(v, 0);
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

function fmt(v: SVal, d: number): string {
  if (v === undefined) return 'undefined';
  if (v === null) return 'null';
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v !== 'object') return String(v);
  switch (v.k) {
    case 'arr':
      return d > 1 ? '[…]' : '[' + v.v.map((x) => fmt(x, d + 1)).join(', ') + ']';
    case 'set':
      return d > 1 ? 'Set{…}' : 'Set{' + v.v.map((x) => fmt(x, d + 1)).join(', ') + '}';
    case 'map':
      return d > 1 ? 'Map{…}' : 'Map{' + v.v.map(([a, b]) => `${fmt(a, d + 1)} → ${fmt(b, d + 1)}`).join(', ') + '}';
    case 'obj':
      return d > 1 ? '{…}' : '{' + Object.entries(v.v).map(([a, b]) => `${a}: ${fmt(b, d + 1)}`).join(', ') + '}';
    case 'ref':
      return `↻ ${v.id}`;
    case 'trunc':
      return '…';
  }
}

/** Plain JS value (for tests and comparisons). */
export function toPlain(v: SVal): unknown {
  if (!isComposite(v)) return v;
  switch (v.k) {
    case 'arr':
    case 'set':
      return v.v.map(toPlain);
    case 'map':
      return v.v.map(([a, b]) => [toPlain(a), toPlain(b)]);
    case 'obj':
      return Object.fromEntries(Object.entries(v.v).map(([a, b]) => [a, toPlain(b)]));
    default:
      return undefined;
  }
}

/** Compact form for inline substitution: "abc…", 5, [8], {3}, Map(2). */
export function shortVal(v: SVal, idx?: Map<string, Composite>, maxStr = 10): string {
  const r = idx ? resolve(v, idx) : v;
  if (typeof r === 'string') return JSON.stringify(r.length > maxStr ? r.slice(0, maxStr - 1) + '…' : r);
  if (!isComposite(r)) return r === undefined ? 'undefined' : String(r);
  switch (r.k) {
    case 'arr': {
      const n = r.v.filter((x) => !(isComposite(x) && x.k === 'trunc')).length;
      return r.v.length > n ? `[${n}+]` : `[${n}]`;
    }
    case 'obj':
      return `{${Object.keys(r.v).length}}`;
    case 'map':
      return `Map(${r.v.length})`;
    case 'set':
      return `Set(${r.v.length})`;
    default:
      return '↻';
  }
}

export const isTruthy = (v: SVal): boolean => (isComposite(v) ? true : !!v);
