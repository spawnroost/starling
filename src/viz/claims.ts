import type { Trace } from '../engine/types';
import { bitsPlan } from './bits';
import { dsuPlan } from './dsu';
import { heapPlan } from './heaps';
import { intervalPlan } from './intervals';
import { rangePlan } from './rangetrees';
import { triePlan } from './tries';

const cache = new WeakMap<Trace, Set<string>>();

/** Variables the heap / trie / union-find / interval / range-tree / bits views draw: graph and grid detection leave them alone. Cached per trace. */
export function claimedNames(trace: Trace): Set<string> {
  let out = cache.get(trace);
  if (out) return out;
  out = new Set<string>();
  cache.set(trace, out);
  for (const n of heapPlan(trace)?.vars.keys() ?? []) out.add(n);
  for (const n of intervalPlan(trace)?.names ?? []) out.add(n);
  for (const n of dsuPlan(trace)?.names ?? []) out.add(n);
  for (const n of rangePlan(trace)?.vars.keys() ?? []) out.add(n);
  for (const n of bitsPlan(trace)?.vars ?? []) out.add(n);
  const tries = triePlan(trace);
  for (const n of tries?.roots ?? []) out.add(n);
  return out;
}
