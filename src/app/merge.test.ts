import { describe, expect, it } from 'vitest';
import { mergeSolved, mergeSolutions, type Entry } from './merge';

const e = (code: string, updatedAt: number, args = ''): Entry => ({ code, args, updatedAt });

describe('mergeSolutions', () => {
  it('pushes local-only and pulls server-only slugs', () => {
    expect(mergeSolutions({ a: e('x', 1) }, { b: e('y', 1) })).toEqual({ push: ['a'], pull: ['b'] });
  });
  it('newer updatedAt wins when both differ', () => {
    expect(mergeSolutions({ a: e('local', 10) }, { a: e('server', 5) })).toEqual({ push: ['a'], pull: [] });
    expect(mergeSolutions({ a: e('local', 5) }, { a: e('server', 10) })).toEqual({ push: [], pull: ['a'] });
  });
  it('server wins a tie; identical entries do nothing', () => {
    expect(mergeSolutions({ a: e('l', 5) }, { a: e('s', 5) })).toEqual({ push: [], pull: ['a'] });
    expect(mergeSolutions({ a: e('same', 1, 'x = 1') }, { a: e('same', 9, 'x = 1') })).toEqual({ push: [], pull: [] });
  });
  it('treats a changed args line as a difference', () => {
    expect(mergeSolutions({ a: e('c', 9, 'x = 2') }, { a: e('c', 1, 'x = 1') }).push).toEqual(['a']);
  });
  it('unsynced local code (stamp 0) loses to an existing server copy', () => {
    expect(mergeSolutions({ a: e('old', 0) }, { a: e('new', 100) }).pull).toEqual(['a']);
  });
});

describe('mergeSolved', () => {
  it('uploads local-only solves and returns the union', () => {
    const r = mergeSolved(['a', 'b'], ['b', 'c']);
    expect(r.push).toEqual(['a']);
    expect(r.all.sort()).toEqual(['a', 'b', 'c']);
  });
});
