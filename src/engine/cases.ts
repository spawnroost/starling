/** Test cases for examples: pure comparison plus a single-case runner (used by the worker, and directly in unit tests). */
import { isLinkNode, isTreeNode, listToArray, show, toPlain, treeToArray } from '../viz/values';
import type { SVal } from './types';
import { runTrace } from './run';

export interface TestCase {
  /** call arguments, same syntax as the Input box */
  args: string;
  /** a JS literal, e.g. `[1, 2]`, `true`, `"abc"` */
  expected: string;
  /** compare top-level arrays ignoring order (inner arrays keep theirs) */
  anyOrder?: boolean;
}

export interface TestOutcome {
  pass: boolean;
  /** display form of what the code returned ('' when it did not return) */
  got: string;
  expected: string;
  /** set when the run failed (syntax/runtime/timeout/bad expected value) */
  error?: string;
}

const FLOAT_TOLERANCE = 1e-9;

const eq = (a: unknown, b: unknown): boolean => {
  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a) && Number.isNaN(b)) return true;
    return a === b || (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= FLOAT_TOLERANCE);
  }
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return a === b;
  const arrA = Array.isArray(a);
  if (arrA !== Array.isArray(b)) return false;
  if (arrA) {
    const x = a as unknown[];
    const y = b as unknown[];
    return x.length === y.length && x.every((v, i) => eq(v, y[i]));
  }
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const kx = Object.keys(x);
  return kx.length === Object.keys(y).length && kx.every((k) => k in y && eq(x[k], y[k]));
};

/** A canonical string used only to order elements for `anyOrder`. */
const key = (v: unknown): string => {
  if (v === undefined) return 'u';
  if (v === null || typeof v !== 'object') return typeof v + ':' + String(v);
  if (Array.isArray(v)) return '[' + v.map(key).join(',') + ']';
  const o = v as Record<string, unknown>;
  return '{' + Object.keys(o).sort().map((k) => k + '=' + key(o[k])).join(',') + '}';
};

/**
 * Deep equality for results: numbers (floats within 1e-9), strings, booleans, null/undefined, arrays, nested arrays, plain objects.
 * `anyOrder` ignores the order of a top-level array's elements (inner arrays keep theirs).
 */
export function deepEqual(got: unknown, expected: unknown, opts: { anyOrder?: boolean } = {}): boolean {
  if (opts.anyOrder && Array.isArray(got) && Array.isArray(expected)) {
    if (got.length !== expected.length) return false;
    const byKey = (x: unknown, y: unknown) => (key(x) < key(y) ? -1 : key(x) > key(y) ? 1 : 0);
    const a = [...got].sort(byKey);
    const b = [...expected].sort(byKey);
    return a.every((v, i) => eq(v, b[i]));
  }
  return eq(got, expected);
}

/** A returned value as a plain JS value; a linked list becomes its values, a binary tree its level-order array (a cyclic one can never equal an array). */
export function plainResult(v: SVal): unknown {
  if (isLinkNode(v)) {
    const list = listToArray(v);
    if (list) return list.cycle || list.truncated ? { cycle: list.cycle, truncated: list.truncated, values: list.values.map(toPlain) } : list.values.map(toPlain);
  }
  if (isTreeNode(v)) {
    const tree = treeToArray(v);
    if (tree) return tree.cycle || tree.truncated ? { cycle: tree.cycle, truncated: tree.truncated, values: tree.values.map(toPlain) } : tree.values.map(toPlain);
  }
  return toPlain(v);
}

/** Runs one case: executes the code on `test.args` and compares the return value with `test.expected`. */
export function runCase(code: string, test: TestCase): TestOutcome {
  const base = { expected: test.expected.trim(), got: '' };
  let want: unknown;
  try {
    want = new Function(`return (${test.expected});`)();
  } catch {
    return { ...base, pass: false, error: `Bad expected value: ${test.expected}` };
  }
  const trace = runTrace(code, test.args);
  if (trace.error) return { ...base, pass: false, error: trace.error.message };
  const got = show(trace.result, 200);
  return { ...base, got, pass: deepEqual(plainResult(trace.result), want, { anyOrder: test.anyOrder }) };
}
