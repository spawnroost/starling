import { describe, expect, it } from 'vitest';
import { runTrace } from '../engine/run';
import type { Trace } from '../engine/types';
import { bitLength, bitsPlan, isBitValue, toBits } from './bits';
import type { BitsView } from './bits';
import { buildView, pointerColors } from './infer';
import type { View } from './infer';

const viewAt = (t: Trace, i: number): View => buildView(t, i, pointerColors(t));
const bitsIn = (v: View) => v.items.filter((i): i is BitsView => i.type === 'bits');
const str = (r: { bits: number[] }) => r.bits.join('');

describe('toBits', () => {
  it('pads to the width, most significant bit first', () => {
    expect(toBits(5, 8).join('')).toBe('00000101');
    expect(toBits(0, 8).join('')).toBe('00000000');
  });
  it('negative numbers are 32-bit two complement', () => {
    expect(toBits(-1, 32).join('')).toBe('1'.repeat(32));
    expect(toBits(-2, 8).join('')).toBe('11111110');
    expect(toBits(-(2 ** 31), 32).join('')).toBe('1' + '0'.repeat(31));
  });
  it('bit length', () => {
    expect([bitLength(0), bitLength(1), bitLength(255), bitLength(256), bitLength(-3)]).toEqual([1, 1, 8, 9, 32]);
  });
  it('which numbers are bit values', () => {
    expect([isBitValue(5), isBitValue(-1), isBitValue(2 ** 32), isBitValue(1.5), isBitValue('a')]).toEqual([true, true, false, false, false]);
  });
});

const COUNT = `function f(n) {
  let count = 0;
  let mask = 1;
  while (n !== 0) {
    if (n & mask) count++;
    n = n >>> 1;
  }
  return count;
}`;

describe('bits plan', () => {
  const t = runTrace(COUNT, 'n = 13');
  it('operands of bitwise operators that hold integers; plain counters are not bit vars', () => {
    expect(bitsPlan(t)!.vars).toEqual(expect.arrayContaining(['n', 'mask']));
    expect(bitsPlan(t)!.vars).not.toContain('count');
  });
  it('a width between 8 and 32 bits, a mask belongs to the value it is ANDed with', () => {
    expect(bitsPlan(t)!.width).toBe(8);
    expect(bitsPlan(t)!.masks).toEqual({ mask: 'n' });
  });
  it('no bitwise code, no plan', () => {
    expect(bitsPlan(runTrace('function f(n) { return n + 1; }', 'n = 3'))).toBeNull();
  });
  it('a variable that ever holds a non-integer is not a bit variable; neither is an array index', () => {
    expect(bitsPlan(runTrace('function f(a) { let x = 1.5; x = x | 0; return x; }', 'a = 1'))).toBeNull();
    expect(bitsPlan(runTrace('function f(a) { for (let i = 0; i < 2; i++) { const b = a[i] ^ i; } return 1; }', 'a = [1, 2]'))).toBeNull();
  });
  it('the width grows with the longest value, up to 32', () => {
    expect(bitsPlan(runTrace('function f(n) { return n >>> 1; }', 'n = 1000'))!.width).toBe(10);
    expect(bitsPlan(runTrace('function f(n) { return n >>> 1; }', 'n = -5'))!.width).toBe(32);
  });
});

describe('bits view', () => {
  const t = runTrace(COUNT, 'n = 13');
  const at = (pred: (v: Record<string, unknown>) => boolean) => t.steps.findIndex((s) => pred(s.vars));
  it('a row of 0/1 cells with the mask under the value; n is not also a chip', () => {
    const i = at((v) => v.n === 13 && v.mask === 1 && v.count === 0);
    const v = viewAt(t, i);
    const b = bitsIn(v);
    expect(b).toHaveLength(1);
    expect(b[0].rows.map((r) => [r.name, str(r)])).toEqual([['n', '00001101'], ['mask', '00000001']]);
    expect(v.chips.some((c) => c.name === 'n' || c.name === 'mask')).toBe(false);
    expect(v.chips.some((c) => c.name === 'count')).toBe(true);
  });
  it('bits that changed since the previous step flash', () => {
    const i = at((v) => v.n === 6);
    const row = bitsIn(viewAt(t, i))[0].rows[0];
    expect(str(row)).toBe('00000110');
    expect(row.flash.some(Boolean)).toBe(true);
    expect(row.flash.filter(Boolean).length).toBeLessThanOrEqual(8);
  });
  it('the first step flashes nothing', () => {
    const i = at((v) => v.n === 13);
    expect(bitsIn(viewAt(t, i))[0].rows[0].flash.some(Boolean)).toBe(false);
  });
  it('v & (1 << k) draws a `1 << k` row under the value', () => {
    const tt = runTrace('function f(n) { let c = 0; for (let k = 0; k < 4; k++) { if (n & (1 << k)) c++; } return c; }', 'n = 5');
    const i = tt.steps.findIndex((s) => s.vars.k === 2 && s.vars.c === 1);
    const b = bitsIn(viewAt(tt, i))[0];
    expect(b.rows.map((r) => r.label)).toEqual(['n', '1 << k']);
    expect(str(b.rows[1])).toBe('00000100');
  });
  it('negative values show two complement', () => {
    const tt = runTrace('function f(n) { let x = ~n; x = x & 255; return x; }', 'n = 5');
    const i = tt.steps.findIndex((s) => s.vars.x === -6);
    const rows = bitsIn(viewAt(tt, i)).flatMap((b) => b.rows);
    expect(rows.find((r) => r.name === 'x') && str(rows.find((r) => r.name === 'x')!)).toBe('1'.repeat(29) + '010');
  });
});
