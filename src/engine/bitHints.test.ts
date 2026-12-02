import { describe, expect, it } from 'vitest';
import { instrument } from './instrument';

const hints = (src: string) => instrument(src).hints;

describe('hints.lowbit', () => {
  it('`i & -i` and `i & (-i)` name the variable', () => {
    expect(hints('function f(n) { let i = n; while (i > 0) { i -= i & -i; } return i; }').lowbit).toEqual(['i']);
    expect(hints('function f(n) { let x = n; x += x & (-x); return -x & x; }').lowbit).toEqual(['x']);
  });
  it('other uses of & do not count', () => {
    expect(hints('function f(a, b) { return (a & b) + (a & -b) + (a & 1); }').lowbit).toEqual([]);
  });
});

describe('hints.bitVars', () => {
  it('operands of & | ^ ~ << >> >>> and compound assignments', () => {
    const h = hints('function f(a, b, c, d, e, g, k) { let r = a & b; r = r | c; r ^= d; r = ~e; r <<= 1; r = g >>> 2; r = 1 << k; return r; }');
    expect(h.bitVars).toEqual(expect.arrayContaining(['a', 'b', 'c', 'r', 'd', 'e', 'g']));
  });
  it('a shift count alone is not a bit variable; arithmetic is not either', () => {
    const h = hints('function f(n, k, m) { return (n >> k) + (m + 1); }');
    expect(h.bitVars).toEqual(['n']);
  });
  it('mask and shift tests', () => {
    const h = hints('function f(n, mask, k) { const a = n & mask; const b = n & (1 << k); return a + b; }');
    expect(h.bitMasks).toEqual({ mask: 'n' });
    expect(h.bitShifts).toEqual({ n: 'k' });
  });
});

describe('hints.nestedLoops / recursive / rangeFns', () => {
  it('a loop inside a loop', () => {
    expect(hints('function f(a) { for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) a[j]++; }').nestedLoops).toBe(true);
    expect(hints('function f(a) { for (let i = 0; i < 3; i++) a[i]++; for (let j = 0; j < 3; j++) a[j]--; }').nestedLoops).toBe(false);
    expect(hints('function f(a) { for (let i = 0; i < 3; i++) { const g = () => { for (const x of a) x; }; } }').nestedLoops).toBe(false);
  });
  it('functions that call themselves, also as this.name()', () => {
    const h = hints('class A { go(n) { return n ? this.go(n - 1) : 0; } }\nfunction f(n) { return n ? f(n - 1) : 0; }\nfunction g() { return 1; }');
    expect(h.recursive).toEqual(expect.arrayContaining(['go', 'f']));
    expect(h.recursive).not.toContain('g');
  });
  it('(node, l, r) recursion', () => {
    const h = hints('function f(n) { function build(node, l, r) { if (l === r) return; const m = (l + r) >> 1; build(2 * node, l, m); build(2 * node + 1, m + 1, r); } build(1, 0, n - 1); }');
    expect(h.rangeFns).toEqual([{ fn: 'build', params: ['node', 'l', 'r'], node: 0, lo: 1, hi: 2 }]);
  });
  it('(i, lo, hi) and a query with extra params; a non-recursive function is not one', () => {
    const h = hints('function f() { function q(i, lo, hi, ql, qr) { return q(2 * i, lo, hi, ql, qr); } function w(i, lo, hi) { return 1; } }');
    expect(h.rangeFns).toEqual([{ fn: 'q', params: ['i', 'lo', 'hi', 'ql', 'qr'], node: 0, lo: 1, hi: 2 }]);
  });
});
