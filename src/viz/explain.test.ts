import { describe, expect, it } from 'vitest';
import { mismatchesProblem, starterSignature } from '../app/mismatch';
import { instrument } from '../engine/instrument';
import { runTrace } from '../engine/run';
import { problems } from '../problems';
import { explainStep, isValueSeg, substitute } from './explain';
import { helperContext } from './frames';
import { buildView, pointerColors } from './infer';
import { classifyPair } from './roles';
import { toPlain } from './values';

const PALINDROME = `function valid_palindrome(input) {
  const isChar = (c) => /[a-z0-9]/i.test(c);
  let left = 0;
  let right = input.length - 1;
  while (left < right) {
    if (!isChar(input[left])) { left++; continue; }
    if (!isChar(input[right])) { right--; continue; }
    const leftChar = input[left].toLowerCase();
    const rightChar = input[right].toLowerCase();
    if (leftChar === rightChar) {
      left++;
      right--;
    } else {
      return false;
    }
  }
  return true;
}`;
// helper declared at top level, like the user's real code
const WITH_HELPER = `function isChar(c) {
  return /[a-z0-9]/i.test(c);
}
function valid_palindrome(input) {
  let left = 0;
  let right = input.length - 1;
  while (left < right) {
    if (!isChar(input[left])) {
      left++;
      continue;
    }
    if (!isChar(input[right])) {
      right--;
      continue;
    }
    const leftChar = input[left].toLowerCase();
    const rightChar = input[right].toLowerCase();
    if (leftChar === rightChar) {
      left++;
      right--;
    } else {
      return false;
    }
  }
  return true;
}`;

describe('cond / ret instrumentation', () => {
  it('records the value of if tests, loop tests and return arguments', () => {
    const t = runTrace(WITH_HELPER, 'input = "abcabcbb"');
    expect(t.error).toBeUndefined();
    expect(t.result).toBe(false);
    const last = t.steps.at(-1)!;
    expect(last.ret).toBe(false);
    const ifs = t.steps.filter((s) => s.cond?.kind === 'if' && s.line === 18);
    expect(ifs).toHaveLength(1);
    expect(ifs[0].cond).toMatchObject({ value: false, hasElse: true, line: 18 });
    expect(ifs[0].vars.leftChar).toBe('a');
    expect(ifs[0].vars.rightChar).toBe('b');
    const loops = t.steps.filter((s) => s.cond?.kind === 'loop');
    expect(loops.map((s) => s.cond!.value)).toEqual([true]);
    // the helper's return value is recorded inside the helper frame
    const helperRets = t.steps.filter((s) => 'ret' in s && s.stack.at(-1)?.fn === 'isChar');
    expect(helperRets.map((s) => s.ret)).toEqual([true, true]);
    expect(helperRets[0].stack.at(-1)!.args).toEqual(['"a"']);
  });

  it('records the test expression range on its line', () => {
    const t = runTrace('function f(a) {\n  if (a > 1) return 1;\n  return 0;\n}', 'a = 2');
    const c = t.steps.find((s) => s.cond)!.cond!;
    expect(c).toMatchObject({ line: 2, value: true, kind: 'if', hasElse: false, range: [6, 11] });
  });

  it('attaches a ternary test to the statement that ran it', () => {
    const t = runTrace('function f(a) {\n  const b = a > 1 ? "big" : "small";\n  return b;\n}', 'a = 0');
    const s = t.steps.find((x) => x.cond?.kind === 'ternary')!;
    expect(s.cond!.value).toBe(false);
    expect(s.line).toBe(2);
    expect(s.vars.b).toBe('small');
  });

  it('a false while test ends the loop', () => {
    const t = runTrace('function f(n) {\n  let i = 0;\n  while (i < n) i++;\n  return i;\n}', 'n = 2');
    expect(t.steps.filter((s) => s.cond?.kind === 'loop').map((s) => s.cond!.value)).toEqual([true, true, false]);
  });
});

describe('pointer roles', () => {
  const role = (code: string, args: string, a: string, b: string) => classifyPair(runTrace(code, args), a, b).role;
  it('two pointers that only move forward are a window', () => {
    const p = problems.find((x) => x.slug === 'longest-substring-without-repeating')!;
    expect(role(p.code, p.args, 'left', 'right')).toBe('window');
  });
  it('pointers moving toward each other are converging', () => {
    const p = problems.find((x) => x.slug === 'two-sum-ii')!;
    expect(role(p.code, p.args, 'left', 'right')).toBe('converging');
    const q = problems.find((x) => x.slug === 'valid-palindrome')!;
    expect(role(q.code, q.args, 'i', 'j')).toBe('converging');
  });
  it('uses what the code does when the run ends before the pointers move', () => {
    expect(role(PALINDROME, 'input = "abcabcbb"', 'left', 'right')).toBe('converging');
  });
  it('anything else gets no box', () => {
    const code = 'function f(a) {\n  let i = 0;\n  let j = 0;\n  i++; j++; i++; j--;\n  return a[i + j];\n}';
    expect(role(code, 'a = [1,2,3,4]', 'i', 'j')).toBe('other');
  });
  it('drops the window box and marks the live range for converging pointers', () => {
    const t = runTrace(PALINDROME, 'input = "A man, a plan, a canal: Panama"');
    const colors = pointerColors(t);
    const seq = buildView(t, 3, colors).items.find((i) => i.type === 'seq');
    expect(seq && seq.type === 'seq' && seq.window).toBeUndefined();
    const last = t.steps.findIndex((s) => s.vars.left === 1 && s.vars.right === 28);
    const v = buildView(t, last, colors).items.find((i) => i.type === 'seq');
    expect(v && v.type === 'seq' && v.span).toEqual([1, 28]);
    expect(v && v.type === 'seq' && v.pointers.find((p) => p.name === 'left')?.heading).toBe('up');
    expect(v && v.type === 'seq' && v.pointers.find((p) => p.name === 'right')?.heading).toBe('down');
  });
});

describe('derived values', () => {
  it('detects array reads in initialisers and assignments', () => {
    const { hints } = instrument(`function f(input, s) {
  const leftChar = input[left].toLowerCase();
  let c;
  c = s.charAt(i + 1);
  const n = Number(s[j]);
  const k = input.length;
  const plain = arr[0];
}`);
    expect(hints.derived!.leftChar).toEqual({ array: 'input', index: 'left', offset: 0, expr: 'left' });
    expect(hints.derived!.c).toEqual({ array: 's', index: 'i', offset: 1, expr: 'i + 1' });
    expect(hints.derived!.n).toMatchObject({ array: 's', index: 'j' });
    expect(hints.derived!.k).toBeUndefined();
    expect(hints.derived!.plain).toBeUndefined();
  });

  it('draws the chip in the pointer colour, with a caption, and marks the source cell', () => {
    const t = runTrace(PALINDROME, 'input = "abcabcbb"');
    const i = t.steps.findIndex((s) => s.vars.leftChar === 'a' && s.vars.rightChar === undefined);
    const colors = pointerColors(t);
    const view = buildView(t, i, colors);
    const chip = view.chips.find((c) => c.name === 'leftChar')!;
    expect(chip.color).toBe(colors.left);
    expect(chip.from).toBe('input[left]');
    const seq = view.items.find((x) => x.type === 'seq');
    expect(seq && seq.type === 'seq' && seq.sourced.get(0)).toBe(colors.left);
  });
});

describe('what just ran', () => {
  it('substitutes visible variables with short values', () => {
    const segs = substitute('if (leftChar === rightChar)', { leftChar: 'a', rightChar: 'b' }, new Map());
    expect(segs.map((s) => s.text)).toEqual(['if (', 'leftChar', ' === ', 'rightChar', ')']);
    expect(segs.filter(isValueSeg).map((s) => s.value)).toEqual(['a', 'b']);
  });
  it('keeps assignment targets and member objects, expands .length', () => {
    const vars = { i: 3, nums: { k: 'arr', id: 'o1', v: [1, 2, 3, 4, 5, 6, 7, 8] } as never };
    const segs = substitute('i++; x = nums[i] + nums.length', { ...vars, x: 0 }, new Map());
    const vals = segs.filter(isValueSeg).map((s) => [s.text, s.value]);
    expect(vals).toEqual([['i', 3], ['nums.length', 8]]);
    // `i++` is an assignment target and stays a name; the `i` inside nums[i] is the index
  });

  it('explains the palindrome run on "abcabcbb": the comparison, its result and the branch', () => {
    const t = runTrace(WITH_HELPER, 'input = "abcabcbb"');
    const i = t.steps.findIndex((s) => s.cond?.kind === 'if' && s.line === 18);
    const ex = explainStep(t, i)!;
    expect(ex.segs.map((s) => ('name' in s ? JSON.stringify(s.value) : s.text)).join('')).toBe('if ("a" === "b")');
    expect(ex.result).toEqual({ label: 'cond', value: false });
    expect(ex.hint).toBe('condition false → else');
    const end = explainStep(t, t.steps.length - 1)!;
    expect(end.segs.map((s) => s.text).join('')).toBe('return false;');
    expect(end.hint).toBe('returns false');
  });

  it('describes loop ends and the return of a helper', () => {
    const t = runTrace(WITH_HELPER, 'input = "ab"');
    const loopEnd = t.steps.findIndex((s) => s.cond?.kind === 'loop' && s.cond.value === false);
    // "ab": a vs b mismatch returns false before the loop test fails; use a palindrome instead
    expect(loopEnd).toBe(-1);
    const p = runTrace(WITH_HELPER, 'input = "aa"');
    const end = p.steps.findIndex((s) => s.cond?.kind === 'loop' && s.cond.value === false);
    expect(explainStep(p, end)!.hint).toBe('condition false → loop ends');
    const helperRet = p.steps.findIndex((s) => 'ret' in s && s.stack.at(-1)?.fn === 'isChar');
    expect(explainStep(p, helperRet)!.hint).toBe('isChar returns true');
    const back = explainStep(p, helperRet + 1)!;
    expect(back.returnedFrom).toMatchObject({ fn: 'isChar', value: true });
  });
});

describe('call breadcrumbs', () => {
  it('keeps the main picture while a top-level helper runs', () => {
    const t = runTrace(WITH_HELPER, 'input = "aa"');
    const inHelper = t.steps.findIndex((s) => s.stack.at(-1)?.fn === 'isChar');
    const ctx = helperContext(t, inHelper);
    expect(ctx.inHelper).toBe(true);
    expect(ctx.helper).toBe('isChar');
    expect(t.steps[ctx.mainIndex].stack).toHaveLength(1);
    expect(t.steps[ctx.mainIndex].vars.input).toBe('aa');
    expect(helperContext(t, 0).inHelper).toBe(false);
  });
  it('does not treat recursion of the entry function as a helper', () => {
    const t = runTrace('function fib(n) {\n  if (n < 2) return n;\n  return fib(n - 1) + fib(n - 2);\n}', 'n = 4');
    expect(t.steps.every((_, i) => !helperContext(t, i).inHelper)).toBe(true);
    expect(toPlain(t.result)).toBe(3);
  });
});

describe('problem/code mismatch', () => {
  const p = problems.find((x) => x.slug === 'valid-palindrome')!;
  it('reads the starter signature', () => {
    expect(starterSignature(p.code)).toEqual({ name: 'isPalindrome', count: 1 });
    expect(starterSignature('const f = (a, b) => a + b;')).toEqual({ name: 'f', count: 2 });
  });
  it('flags a different name or parameter count, never scratch', () => {
    expect(mismatchesProblem(p, { fn: 'isPalindrome', params: ['s'] })).toBe(false);
    expect(mismatchesProblem(p, { fn: 'valid_palindrome', params: ['input'] })).toBe(true);
    expect(mismatchesProblem(p, { fn: 'isPalindrome', params: ['s', 'k'] })).toBe(true);
    expect(mismatchesProblem({ slug: 'scratch', code: 'function a() {}' }, { fn: 'zzz', params: [] })).toBe(false);
    expect(mismatchesProblem(p, undefined)).toBe(false);
  });
});
