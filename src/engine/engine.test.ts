import { describe, expect, it } from 'vitest';
import { problems } from '../problems';
import { buildView, pointerColors } from '../viz/infer';
import type { SeqView, TableView } from '../viz/infer';
import { changedPaths } from '../viz/diff';
import { toPlain } from '../viz/values';
import { instrument } from './instrument';
import { runTrace } from './run';
import { createSerializer } from './serialize';

const bySlug = (s: string) => problems.find((p) => p.slug === s)!;

/** Pointer names drawn on any sequence across the whole trace. */
function drawnPointers(code: string, args: string) {
  const trace = runTrace(code, args);
  const colors = pointerColors(trace);
  const names = new Set<string>();
  const views = trace.steps.map((_, i) => buildView(trace, i, colors));
  views.forEach((v) => v.items.forEach((it) => it.type === 'seq' && it.pointers.forEach((p) => names.add(p.name))));
  return { trace, views, names, colors };
}

describe('seed problems', () => {
  it('two-sum-ii: trace, result, left/right pointers and a window', () => {
    const p = bySlug('two-sum-ii');
    const { trace, views, names, colors } = drawnPointers(p.code, p.args);
    expect(trace.error).toBeUndefined();
    expect(trace.steps.length).toBeGreaterThan(0);
    expect(toPlain(trace.result)).toEqual([3, 4]);
    expect(names.has('left') && names.has('right')).toBe(true);
    expect(colors.left).not.toBe(colors.right);
    const seq = views[views.length - 2].items.find((i) => i.type === 'seq') as SeqView;
    expect(seq.name).toBe('numbers');
    // left/right close in on each other: no window box, the live range is drawn instead
    expect(seq.window).toBeUndefined();
    expect(seq.span).toBeDefined();
  });

  it('valid-palindrome: i/j pointers over the string', () => {
    const p = bySlug('valid-palindrome');
    const { trace, views, names } = drawnPointers(p.code, p.args);
    expect(trace.error).toBeUndefined();
    expect(trace.steps.length).toBeGreaterThan(0);
    expect(trace.result).toBe(true);
    expect(names.has('i') && names.has('j')).toBe(true);
    const seq = views[5].items.find((i) => i.type === 'seq' && i.name === 's') as SeqView;
    expect(seq.isString).toBe(true);
    expect(seq.cells.length).toBeGreaterThan(10);
  });

  it('longest-substring: right/left pointers and a Map table', () => {
    const p = bySlug('longest-substring-without-repeating');
    const { trace, views, names } = drawnPointers(p.code, p.args);
    expect(trace.error).toBeUndefined();
    expect(trace.steps.length).toBeGreaterThan(0);
    expect(trace.result).toBe(3);
    expect(names.has('right') && names.has('left')).toBe(true);
    const table = views[views.length - 1].items.find((i) => i.type === 'table') as TableView;
    expect(table.kind).toBe('map');
    expect(table.name).toBe('lastSeen');
    expect(table.rows.length).toBe(3);
    // some step flags a changed row (glow)
    expect(views.some((v) => v.items.some((i) => i.type === 'table' && i.rows.some((r) => r.changed)))).toBe(true);
  });
});

describe('instrumenter', () => {
  it('collects static indexOf hints', () => {
    const { hints } = instrument('function f(a, s){ let t = 0; for (let i=0;i<a.length;i++){ t += a[i] + a[i+1]; } return s[t] + s.charAt(i); }');
    expect(hints.indexOf).toMatchObject({ i: 'a', t: 's' });
    expect(hints.indexOfAll.i).toEqual(['a', 's']);
  });

  it('records loop iterations, call stack and return values', () => {
    const t = runTrace('function fact(n){ if (n <= 1) return 1; return n * fact(n - 1); }', 'n = 4');
    expect(t.result).toBe(24);
    expect(Math.max(...t.steps.map((s) => s.stack.length))).toBe(4);
    expect(t.steps.filter((s) => 'ret' in s).length).toBe(4);
  });

  it('snapshots each iteration of an empty loop body', () => {
    const t = runTrace('function f(n){ let i = 0; while (i++ < n) {} return i; }', 'n = 3');
    expect(t.steps.filter((s) => s.line === 1).length).toBeGreaterThanOrEqual(4);
  });

  it('reports syntax errors with a line', () => {
    const t = runTrace('function f(a){\n  let x = ;\n}', 'a = 1');
    expect(t.error?.kind).toBe('syntax');
    expect(t.error?.line).toBe(2);
    expect(t.steps).toHaveLength(0);
  });

  it('keeps partial steps on runtime errors', () => {
    const t = runTrace('function f(a){\n  let x = 1;\n  x.y.z;\n  return x;\n}', 'a = 1');
    expect(t.error?.kind).toBe('runtime');
    expect(t.error?.line).toBe(3);
    expect(t.steps.length).toBeGreaterThan(0);
  });

  it('stops at the step cap', () => {
    const t = runTrace('function f(){ let i = 0; while (true) { i++; } }', '');
    expect(t.error?.kind).toBe('limit');
    expect(t.steps.length).toBe(5000);
  });

  it('reports bad args and missing functions', () => {
    expect(runTrace('function f(a){ return a; }', 'a = [').error?.kind).toBe('args');
    expect(runTrace('let x = 1;', '').error?.kind).toBe('nofunction');
  });
});

describe('serializer', () => {
  it('gives objects stable ids across snapshots', () => {
    const s = createSerializer();
    const arr = [1, 2];
    const a = s.vars({ arr });
    arr.push(3);
    const b = s.vars({ arr, other: [9] });
    expect((a.arr as { id: string }).id).toBe((b.arr as { id: string }).id);
    expect((b.other as { id: string }).id).not.toBe((b.arr as { id: string }).id);
  });

  it('handles map/set/obj, refs, cycles and caps', () => {
    const s = createSerializer();
    const shared = [1];
    const cyc: Record<string, unknown> = {};
    cyc.self = cyc;
    const out = s.vars({ m: new Map([['a', 1]]), st: new Set([1, 2]), o: { k: 1 }, x: shared, y: shared, cyc, f: () => 1, big: Array.from({ length: 300 }, (_, i) => i) });
    expect(out.m).toMatchObject({ k: 'map', v: [['a', 1]] });
    expect(out.st).toMatchObject({ k: 'set', v: [1, 2] });
    expect(out.o).toMatchObject({ k: 'obj', v: { k: 1 } });
    expect(out.y).toMatchObject({ k: 'ref' });
    expect((out.cyc as { v: Record<string, unknown> }).v.self).toMatchObject({ k: 'ref' });
    expect('f' in out).toBe(false);
    const big = out.big as { v: unknown[] };
    expect(big.v.length).toBe(201);
    expect(big.v[200]).toEqual({ k: 'trunc' });
    let deep: unknown = 1;
    for (let i = 0; i < 10; i++) deep = [deep];
    expect(JSON.stringify(s.vars({ deep }))).toContain('"k":"trunc"');
  });
});

describe('diff', () => {
  it('flags changed map keys by object id', () => {
    const s = createSerializer();
    const m = new Map<string, number>([['a', 1]]);
    const before = { line: 1, vars: s.vars({ m }), stack: [] };
    m.set('b', 2);
    m.set('a', 5);
    const after = { line: 2, vars: s.vars({ m }), stack: [] };
    const id = (after.vars.m as { id: string }).id;
    expect(changedPaths(before, after)).toEqual(new Set([`${id}:"a"`, `${id}:"b"`]));
  });
});
