import type { Composite, SVal, Step } from '../engine/types';
import { indexStep, isComposite } from './values';

/** Stable key for a map key / set member. */
export const keyStr = (v: SVal): string => (isComposite(v) ? (v.k === 'ref' || v.k === 'trunc' ? v.k : v.id) : JSON.stringify(v) ?? 'undefined');

export const cellPath = (id: string, key: string | number) => `${id}:${key}`;

function same(a: SVal, b: SVal): boolean {
  if (!isComposite(a) || !isComposite(b)) return Object.is(a, b);
  if (a.k !== b.k) return false;
  if (a.k === 'ref' || a.k === 'trunc') return a.k === b.k && (a as { id?: string }).id === (b as { id?: string }).id;
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Diff two consecutive snapshots by object id. Returns the set of changed paths
 * `${objectId}:${index|key|memberKey}`. Newly created objects do not flash.
 */
export function changedPaths(prev: Step | undefined, cur: Step | undefined): Set<string> {
  const out = new Set<string>();
  if (!prev || !cur) return out;
  const before = indexStep(prev);
  const after = indexStep(cur);
  for (const [id, node] of after) {
    const old = before.get(id);
    if (!old || old.k !== node.k) continue;
    diffNode(old, node, id, out);
  }
  return out;
}

function diffNode(old: Composite, node: Composite, id: string, out: Set<string>) {
  if (node.k === 'arr' && old.k === 'arr') {
    const n = Math.max(node.v.length, old.v.length);
    for (let i = 0; i < n; i++) if (i >= old.v.length || i >= node.v.length || !same(old.v[i], node.v[i])) out.add(cellPath(id, i));
  } else if (node.k === 'obj' && old.k === 'obj') {
    for (const k of new Set([...Object.keys(node.v), ...Object.keys(old.v)])) if (!(k in old.v) || !(k in node.v) || !same(old.v[k], node.v[k])) out.add(cellPath(id, k));
  } else if (node.k === 'map' && old.k === 'map') {
    const prevMap = new Map(old.v.map(([k, v]) => [keyStr(k), v]));
    const curMap = new Map(node.v.map(([k, v]) => [keyStr(k), v]));
    for (const [k, v] of curMap) if (!prevMap.has(k) || !same(prevMap.get(k)!, v)) out.add(cellPath(id, k));
  } else if (node.k === 'set' && old.k === 'set') {
    const prevSet = new Set(old.v.map(keyStr));
    for (const m of node.v) if (!prevSet.has(keyStr(m))) out.add(cellPath(id, keyStr(m)));
  }
}

/** Names of top-level variables whose primitive value changed. */
export function changedVars(prev: Step | undefined, cur: Step | undefined): Set<string> {
  const out = new Set<string>();
  if (!prev || !cur) return out;
  for (const [k, v] of Object.entries(cur.vars)) if (!isComposite(v) && !Object.is(prev.vars[k], v)) out.add(k);
  return out;
}
