import { describe, expect, it } from 'vitest';
import { problems } from '../problems';
import { deepEqual, plainResult, runCase } from './cases';
import { runTrace } from './run';

describe('deepEqual', () => {
  it('compares primitives', () => {
    expect(deepEqual(3, 3)).toBe(true);
    expect(deepEqual(3, 4)).toBe(false);
    expect(deepEqual('a', 'a')).toBe(true);
    expect(deepEqual('1', 1)).toBe(false);
    expect(deepEqual(true, true)).toBe(true);
    expect(deepEqual(null, undefined)).toBe(false);
    expect(deepEqual(null, null)).toBe(true);
    expect(deepEqual(NaN, NaN)).toBe(true);
  });
  it('tolerates float rounding only', () => {
    expect(deepEqual(0.1 + 0.2, 0.3)).toBe(true);
    expect(deepEqual(0.3, 0.31)).toBe(false);
  });
  it('compares arrays and nested arrays', () => {
    expect(deepEqual([1, [2, 3]], [1, [2, 3]])).toBe(true);
    expect(deepEqual([1, [2, 3]], [1, [3, 2]])).toBe(false);
    expect(deepEqual([1, 2], [1, 2, 3])).toBe(false);
    expect(deepEqual([], [])).toBe(true);
    expect(deepEqual([], {})).toBe(false);
  });
  it('compares objects regardless of key order', () => {
    expect(deepEqual({ a: 1, b: [2] }, { b: [2], a: 1 })).toBe(true);
    expect(deepEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(deepEqual({ a: 1 }, { b: 1 })).toBe(false);
  });
  it('anyOrder sorts top-level arrays but keeps inner order', () => {
    expect(deepEqual([3, 1, 2], [1, 2, 3], { anyOrder: true })).toBe(true);
    expect(deepEqual([3, 1, 2], [1, 2, 3])).toBe(false);
    expect(deepEqual([[2, 1], [4, 3]], [[4, 3], [2, 1]], { anyOrder: true })).toBe(true);
    expect(deepEqual([[1, 2]], [[2, 1]], { anyOrder: true })).toBe(false);
    expect(deepEqual([1, 1, 2], [1, 2, 2], { anyOrder: true })).toBe(false);
    expect(deepEqual([1], [1, 1], { anyOrder: true })).toBe(false);
    expect(deepEqual(5, 5, { anyOrder: true })).toBe(true);
  });
});

describe('runCase', () => {
  const add = 'function add(a, b) { return a + b; }';
  it('passes and fails with the shown value', () => {
    expect(runCase(add, { args: 'a = 1, b = 2', expected: '3' })).toMatchObject({ pass: true, got: '3' });
    expect(runCase(add, { args: 'a = 1, b = 2', expected: '4' })).toMatchObject({ pass: false, got: '3', expected: '4' });
  });
  it('reports runtime, args and bad-expected errors', () => {
    expect(runCase('function f(a) { return a.x.y; }', { args: 'a = {}', expected: '1' }).error).toMatch(/TypeError/);
    expect(runCase(add, { args: 'a = ', expected: '1' }).error).toMatch(/Arguments/);
    expect(runCase(add, { args: 'a = 1, b = 2', expected: '[' }).error).toMatch(/Bad expected/);
  });
  it('honours anyOrder', () => {
    const f = 'function f() { return [3, 1, 2]; }';
    expect(runCase(f, { args: '', expected: '[1, 2, 3]' }).pass).toBe(false);
    expect(runCase(f, { args: '', expected: '[1, 2, 3]', anyOrder: true }).pass).toBe(true);
  });
  it('compares returned linked lists as arrays', () => {
    const f = 'function f(head) { return head.next; }';
    expect(runCase(f, { args: 'head = [1, 2, 3]', expected: '[2, 3]' })).toMatchObject({ pass: true, got: '[2, 3]' });
    expect(runCase(f, { args: 'head = [1, 2, 3]', expected: '[3]' }).pass).toBe(false);
  });
  it('a cyclic list never equals an array', () => {
    const t = runTrace('function f(head) { const n = head.next; return head; }', 'head = [1, 2], pos = 0');
    expect(deepEqual(plainResult(t.result), [1, 2])).toBe(false);
  });
});

describe('every example passes its own tests', () => {
  it('has tests for every example', () => {
    for (const p of problems) expect(p.tests?.length ?? 0, p.slug).toBeGreaterThanOrEqual(3);
  });
  for (const p of problems) {
    it(p.slug, () => {
      for (const t of p.tests ?? []) {
        const r = runCase(p.code, t);
        expect(r, `${p.slug}: ${t.args}`).toMatchObject({ pass: true });
      }
    });
  }
});
