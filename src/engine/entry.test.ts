import { describe, expect, it } from 'vitest';
import { instrument } from './instrument';

const entry = (code: string) => (instrument(code) as { fn?: string }).fn;

describe('entry function', () => {
  it('skips a helper defined first', () => {
    expect(entry('function isChar(c){ return true }\nfunction main(s){ return isChar(s) }')).toBe('main');
  });
  it('handles main defined before its helper', () => {
    expect(entry('function main(s){ return h(s) }\nfunction h(x){ return x }')).toBe('main');
  });
  it('self-recursion does not make a function a helper', () => {
    expect(entry('function fib(n){ return n < 2 ? n : fib(n-1) + fib(n-2) }')).toBe('fib');
  });
  it('arrow helpers', () => {
    expect(entry('const h = (x) => x * 2;\nconst solve = (a) => h(a);')).toBe('solve');
  });
});
