import type { Step, Trace } from '../engine/types';

/** The most bits a row shows (two's complement 32-bit) and the fewest. */
export const MAX_BITS = 32;
export const MIN_BITS = 8;

const UINT_MAX = 2 ** 32 - 1;
const INT_MIN = -(2 ** 31);

/** An integer a 32-bit row can show: -2^31 .. 2^32-1. */
export const isBitValue = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= INT_MIN && v <= UINT_MAX;

/** Bits of `v` as 32-bit two's complement, most significant first, `width` of them. */
export function toBits(v: number, width: number): (0 | 1)[] {
  const u = v >>> 0;
  const out: (0 | 1)[] = [];
  for (let i = width - 1; i >= 0; i--) out.push(((u >>> i) & 1) as 0 | 1);
  return out;
}

/** How many bits `v` needs: its length in binary, or all 32 when negative. */
export const bitLength = (v: number): number => (v < 0 ? MAX_BITS : v === 0 ? 1 : Math.floor(Math.log2(v)) + 1);

/* ---------- trace-wide facts ---------- */

export interface BitsPlan {
  /** variables shown as bit rows, in the order the code first uses them as operands */
  vars: string[];
  /** every row of the trace is this wide: the longest value (8..32) */
  width: number;
  /** mask variable -> the variable it is ANDed with (only when both are bit rows) */
  masks: Record<string, string>;
  /** variable -> the shift count `k` of a `v & (1 << k)` test */
  shifts: Record<string, string>;
}
const plans = new WeakMap<Trace, BitsPlan | null>();

/** Bit variables of a trace: operands of bitwise operators that only ever hold 32-bit integers (array indexes do not count). Cached per trace. */
export function bitsPlan(trace: Trace): BitsPlan | null {
  if (plans.has(trace)) return plans.get(trace)!;
  const hints = trace.hints;
  const cand = (hints.bitVars ?? []).filter((n) => !(n in hints.indexOf) && !(n in (hints.indexOf2D ?? {})));
  const ok = new Map<string, boolean>();
  let longest = 0;
  for (const step of trace.steps) {
    for (const name of cand) {
      const v = step.vars[name];
      if (v === undefined) continue;
      if (isBitValue(v)) {
        if (!ok.has(name)) ok.set(name, true);
        longest = Math.max(longest, bitLength(v));
      } else ok.set(name, false);
    }
  }
  const vars = cand.filter((n) => ok.get(n));
  let plan: BitsPlan | null = null;
  if (vars.length) {
    const masks: Record<string, string> = {};
    for (const [m, v] of Object.entries(hints.bitMasks ?? {})) if (vars.includes(m) && vars.includes(v)) masks[m] = v;
    const shifts: Record<string, string> = {};
    for (const [v, k] of Object.entries(hints.bitShifts ?? {})) if (vars.includes(v)) shifts[v] = k;
    plan = { vars, width: Math.min(MAX_BITS, Math.max(MIN_BITS, longest)), masks, shifts };
  }
  plans.set(trace, plan);
  return plan;
}

/* ---------- the view of one step ---------- */

export interface BitRow {
  name: string;
  /** the label shown for the row: a variable name, or `1 << k` */
  label: string;
  value: number;
  bits: (0 | 1)[];
  /** bits that differ from the previous step */
  flash: boolean[];
  role: 'value' | 'mask';
}
export interface BitsView {
  type: 'bits';
  name: string;
  id: string;
  width: number;
  /** the value row first; the masks it is ANDed with aligned under it */
  rows: BitRow[];
}
export interface BitsAtStep {
  views: BitsView[];
  tagged: Set<string>;
}

export function buildBits(trace: Trace, step: Step, prev: Step | undefined): BitsAtStep {
  const out: BitsAtStep = { views: [], tagged: new Set() };
  const plan = bitsPlan(trace);
  if (!plan) return out;
  const w = plan.width;
  const num = (s: Step | undefined, n: string): number | undefined => {
    const v = s?.vars[n];
    return isBitValue(v) ? v : undefined;
  };
  const row = (name: string, label: string, value: number, before: number | undefined, role: BitRow['role']): BitRow => {
    const bits = toBits(value, w);
    const old = before === undefined ? undefined : toBits(before, w);
    return { name, label, value, bits, flash: bits.map((b, i) => !!old && old[i] !== b), role };
  };
  const maskOf = (v: string) => Object.entries(plan.masks).filter(([, x]) => x === v).map(([m]) => m);
  const used = new Set<string>();
  for (const name of plan.vars) {
    if (plan.masks[name] && plan.vars.includes(plan.masks[name]) && num(step, plan.masks[name]) !== undefined) continue; // drawn under its value
    const value = num(step, name);
    if (value === undefined) continue;
    const rows: BitRow[] = [row(name, name, value, num(prev, name), 'value')];
    used.add(name);
    for (const m of maskOf(name)) {
      const mv = num(step, m);
      if (mv === undefined) continue;
      rows.push(row(m, m, mv, num(prev, m), 'mask'));
      used.add(m);
    }
    const k = plan.shifts[name];
    const kv = k === undefined ? undefined : step.vars[k];
    if (typeof kv === 'number' && Number.isInteger(kv) && kv >= 0 && kv < MAX_BITS) {
      const before = prev?.vars[k];
      rows.push(row(`1 << ${k}`, `1 << ${k}`, 2 ** kv | 0, typeof before === 'number' && Number.isInteger(before) && before >= 0 && before < MAX_BITS ? 2 ** before | 0 : undefined, 'mask'));
    }
    out.views.push({ type: 'bits', name, id: `bits:${name}`, width: w, rows });
  }
  for (const n of used) out.tagged.add(n);
  return out;
}
