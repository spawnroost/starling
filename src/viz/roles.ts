import type { Trace } from '../engine/types';

/**
 * How two pointers on the same sequence relate over the whole run:
 *  - window: both only move forward (sliding window)
 *  - converging: the lower one only moves up, the upper one only moves down (two-pointer / binary search)
 *  - other: anything else, which gets no box
 */
export type PairRole = 'window' | 'converging' | 'other';
export interface PairInfo {
  role: PairRole;
  /** the pointer that is the lower bound (converging) or window start */
  lo: string;
  hi: string;
}

const cache = new WeakMap<Trace, Map<string, PairInfo>>();

interface Dirs {
  up: boolean;
  down: boolean;
}

/** Directions a variable moved in, from the trace; falls back to what the code does (`i++`, `j--`) when it never moved. */
function directions(trace: Trace, name: string): Dirs {
  const d: Dirs = { up: false, down: false };
  let last: number | undefined;
  for (const s of trace.steps) {
    // only the entry function's frames: helpers may reuse the same names
    if (trace.fn && s.stack.length && s.stack[0].fn !== trace.fn) continue;
    const v = s.vars[name];
    if (typeof v !== 'number' || !Number.isInteger(v)) continue;
    if (last !== undefined && v !== last) v > last ? (d.up = true) : (d.down = true);
    last = v;
  }
  const st = trace.hints.moves?.[name];
  if (st) {
    d.up ||= st.up;
    d.down ||= st.down;
  }
  return d;
}

function classifyOrdered(trace: Trace, a: string, b: string): PairRole {
  const da = directions(trace, a);
  const db = directions(trace, b);
  if (!da.down && !db.down && (da.up || db.up)) return 'window';
  if (da.up && !da.down && db.down && !db.up) return 'converging';
  return 'other';
}

/** Classify pointers `a` and `b` (either order). Cached per trace. */
export function classifyPair(trace: Trace, a: string, b: string): PairInfo {
  let m = cache.get(trace);
  if (!m) cache.set(trace, (m = new Map()));
  const key = `${a}|${b}`;
  let info = m.get(key);
  if (!info) {
    const fwd = classifyOrdered(trace, a, b);
    if (fwd !== 'other') info = { role: fwd, lo: a, hi: b };
    else {
      const back = classifyOrdered(trace, b, a);
      info = back === 'converging' ? { role: back, lo: b, hi: a } : { role: 'other', lo: a, hi: b };
    }
    m.set(key, info);
  }
  return info;
}
