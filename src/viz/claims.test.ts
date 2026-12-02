import { describe, expect, it } from 'vitest';
import { runTrace } from '../engine/run';
import { problems } from '../problems';
import { claimedNames } from './claims';

const claimed = (slug: string) => {
  const p = problems.find((x) => x.slug === slug)!;
  return claimedNames(runTrace(p.code, p.args));
};

describe('claimedNames', () => {
  it('range trees and bit variables are claimed', () => {
    expect(claimed('range-sum-query-mutable').has('tree')).toBe(true);
    expect(claimed('range-sum-query-bit').has('bit')).toBe(true);
    expect([...claimed('number-of-1-bits')]).toEqual(expect.arrayContaining(['n', 'mask']));
  });
  it('plain arrays are not', () => {
    expect(claimed('range-sum-query-mutable').has('nums')).toBe(false);
    expect(claimed('bubble-sort').has('arr')).toBe(false);
  });
});
