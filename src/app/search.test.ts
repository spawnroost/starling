import { describe, expect, it } from 'vitest';
import { fuzzyMatch, search, type SearchItem } from './search';

const ex = (id: string, name: string, tags: string[] = [], code = ''): SearchItem => ({ id, kind: 'example', name, tags, difficulty: 'Easy', code: () => code });
const file = (id: string, name: string, path = '', code = ''): SearchItem => ({ id, kind: 'file', name, path, code: () => code });
const names = (r: ReturnType<typeof search>) => r.map((x) => x.item.name);

describe('fuzzyMatch', () => {
  it('is case-insensitive and returns positions', () => {
    expect(fuzzyMatch('TWO', 'two sum')?.positions).toEqual([0, 1, 2]);
    expect(fuzzyMatch('ts', 'two sum')?.positions).toEqual([0, 4]);
  });
  it('returns null without a subsequence', () => {
    expect(fuzzyMatch('zz', 'two sum')).toBeNull();
    expect(fuzzyMatch('', 'abc')).toBeNull();
    expect(fuzzyMatch('abcd', 'abc')).toBeNull();
  });
  it('orders exact > prefix > word-start > contiguous > scattered', () => {
    const s = (t: string) => fuzzyMatch('sum', t)!.score;
    const order = [s('sum'), s('summary'), s('two sum'), s('assume'), s('sxuxxm')];
    expect(order).toEqual([...order].sort((a, b) => b - a));
    expect(new Set(order).size).toBe(5);
  });
  it('matches word starts and camelCase', () => {
    expect(fuzzyMatch('lcs', 'Longest Common Subsequence')!.positions).toEqual([0, 8, 15]);
    expect(fuzzyMatch('bar', 'fooBar')!.positions).toEqual([3, 4, 5]);
  });
  it('prefers tight scattered matches', () => {
    expect(fuzzyMatch('abc', 'axbxc')!.score).toBeGreaterThan(fuzzyMatch('abc', 'axxxxbxxxxc')!.score);
  });
});

describe('search', () => {
  const items = [ex('a', 'Two Sum II', ['array']), ex('b', 'Sum', ['math']), file('f1', 'summary', 'dp/knapsack'), file('f2', 'knap', 'dp'), ex('c', 'Valid Parentheses', ['stack'], 'while (stack.length) {\n  pop();\n}')];
  it('ranks name matches by score, shorter first on ties', () => {
    expect(names(search(items, 'sum'))).toEqual(['Sum', 'summary', 'Two Sum II']);
    const tie = [ex('x', 'abcdef'), ex('y', 'abcd')];
    expect(names(search(tie, 'abc'))).toEqual(['abcd', 'abcdef']);
  });
  it('puts path and tag matches below name matches', () => {
    const r = search([file('p', 'zzz', 'dp/knapsack'), ex('n', 'knapsack problem')], 'knap');
    expect(names(r)).toEqual(['knapsack problem', 'zzz']);
    expect(r[1].tier).toBe('meta');
    expect(r[1].sub).toEqual({ text: 'dp/knapsack', hits: [3, 4, 5, 6] });
    expect(search(items, 'array')[0].sub.text).toBe('array');
  });
  it('searches code for 3+ chars, below name matches, with a snippet', () => {
    const r = search(items, 'pop');
    expect(names(r)).toEqual(['Valid Parentheses']);
    expect(r[0].tier).toBe('content');
    expect(r[0].snippet).toEqual({ line: 2, text: 'pop();', hits: [0, 1, 2] });
    expect(search(items, 'po')).toEqual([]);
    const mixed = search([ex('m', 'x', [], 'stack stuff'), ex('n', 'stack')], 'stack');
    expect(names(mixed)).toEqual(['stack', 'x']);
  });
  it('does not repeat a name match in the content tier', () => {
    expect(search([ex('m', 'stack', [], 'stack')], 'stack')).toHaveLength(1);
  });
  it('lists recents first, then files, then examples, for an empty query', () => {
    const r = search(items, '', ['c', 'gone', 'f2', 'c']);
    expect(names(r)).toEqual(['Valid Parentheses', 'knap', 'summary', 'Two Sum II', 'Sum']);
    expect(r[0].tier).toBe('recent');
    expect(r[2].tier).toBe('all');
  });
  it('caps results at 50', () => {
    const many = Array.from({ length: 80 }, (_, i) => ex(`e${i}`, `item ${i}`));
    expect(search(many, 'item')).toHaveLength(50);
    expect(search(many, '')).toHaveLength(50);
  });
});
