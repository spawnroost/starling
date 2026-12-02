import { describe, expect, it } from 'vitest';
import { runTrace } from '../engine/run';
import { createSerializer } from '../engine/serialize';
import type { Trace } from '../engine/types';
import { explainStep, linearPhrase } from './explain';
import { buildView, pointerColors } from './infer';
import type { LinearView, ListView, View } from './infer';
import { classifyLinear, classifyOps, linearOp } from './linear';
import { listPlan } from './lists';
import { listToArray, show, toPlain } from './values';

const VALID_PARENS = `function isValid(s) {
  const stack = [];
  const pairs = { ')': '(', ']': '[', '}': '{' };
  for (const ch of s) {
    if (ch in pairs) {
      if (stack.pop() !== pairs[ch]) return false;
    } else {
      stack.push(ch);
    }
  }
  return stack.length === 0;
}`;
const DAILY_TEMPS = `function dailyTemperatures(temperatures) {
  const res = new Array(temperatures.length).fill(0);
  const stack = [];
  for (let i = 0; i < temperatures.length; i++) {
    while (stack.length && temperatures[i] > temperatures[stack[stack.length - 1]]) {
      const j = stack.pop();
      res[j] = i - j;
    }
    stack.push(i);
  }
  return res;
}`;
const WINDOW_MAX = `function maxSlidingWindow(nums, k) {
  const dq = [];
  const out = [];
  for (let i = 0; i < nums.length; i++) {
    while (dq.length && nums[dq[dq.length - 1]] <= nums[i]) dq.pop();
    dq.push(i);
    if (dq[0] <= i - k) dq.shift();
    if (i >= k - 1) out.push(nums[dq[0]]);
  }
  return out;
}`;
const REVERSE = `function reverseList(head) {
  let prev = null;
  let cur = head;
  while (cur) {
    const next = cur.next;
    cur.next = prev;
    prev = cur;
    cur = next;
  }
  return prev;
}`;
const HAS_CYCLE = `function hasCycle(head) {
  let slow = head;
  let fast = head;
  while (fast && fast.next) {
    slow = slow.next;
    fast = fast.next.next;
    if (slow === fast) return true;
  }
  return false;
}`;

const views = (t: Trace) => {
  const colors = pointerColors(t);
  return t.steps.map((_, i) => buildView(t, i, colors));
};
const linearIn = (v: View, name: string) => v.items.find((i) => i.type === 'linear' && i.name === name) as LinearView | undefined;
const listsIn = (v: View) => v.items.filter((i): i is ListView => i.type === 'list');
const plain = (t: Trace) => toPlain(t.result);

describe('classifyOps', () => {
  it('stack: push+pop, or a stack-ish name', () => {
    expect(classifyOps('x', ['push', 'pop'])).toBe('stack');
    expect(classifyOps('x', ['pop', 'push', 'pop'])).toBe('stack');
    expect(classifyOps('stk', [])).toBe('stack');
    expect(classifyOps('ST', ['push'])).toBe('stack');
  });
  it('queue: push+shift, or a queue-ish name', () => {
    expect(classifyOps('x', ['push', 'shift'])).toBe('queue');
    expect(classifyOps('queue', ['push'])).toBe('queue');
    expect(classifyOps('q', undefined)).toBe('queue');
  });
  it('deque: both ends, or a deque-ish name', () => {
    expect(classifyOps('x', ['push', 'pop', 'shift'])).toBe('deque');
    expect(classifyOps('x', ['unshift', 'pop'])).toBe('deque');
    expect(classifyOps('x', ['unshift', 'shift'])).toBe('deque');
    expect(classifyOps('dq', [])).toBe('deque');
  });
  it('anything else stays a plain sequence', () => {
    expect(classifyOps('res', ['push'])).toBeNull();
    expect(classifyOps('x', ['push', 'unshift'])).toBeNull();
    expect(classifyOps('x', [])).toBeNull();
  });
});

describe('linearOp', () => {
  it('finds the end that changed', () => {
    expect(linearOp([1], [1, 2])).toEqual({ op: 'push', value: 2 });
    expect(linearOp([1, 2], [1])).toEqual({ op: 'pop', value: 2 });
    expect(linearOp([1, 2], [2])).toEqual({ op: 'shift', value: 1 });
    expect(linearOp([2], [1, 2])).toEqual({ op: 'unshift', value: 1 });
    expect(linearOp([1, 2], [1, 2])).toBeNull();
    expect(linearOp([1, 2], [5, 6, 7])).toBeNull();
  });
});

describe('end to end: stacks, queues, deques', () => {
  it('Valid Parentheses: a plain stack, not monotonic', () => {
    const t = runTrace(VALID_PARENS, 's = "([{}])"');
    expect(t.error).toBeUndefined();
    expect(t.result).toBe(true);
    expect(classifyLinear(t)).toEqual({ stack: { kind: 'stack' } });
    const vs = views(t);
    const sizes = vs.map((v) => linearIn(v, 'stack')?.cells.length).filter((n) => n !== undefined);
    expect(Math.max(...(sizes as number[]))).toBe(3);
    expect(vs.every((v) => !v.items.some((i) => i.type === 'seq' && i.name === 'stack'))).toBe(true);
    expect(vs.some((v) => linearIn(v, 'stack')?.mono)).toBe(false);
  });

  it('Daily Temperatures: monotonic stack of indexes, values shown under each slot', () => {
    const t = runTrace(DAILY_TEMPS, 'temperatures = [73, 74, 75, 71, 69, 72, 76, 73]');
    expect(t.error).toBeUndefined();
    expect(plain(t)).toEqual([1, 1, 4, 2, 1, 1, 0, 0]);
    expect(t.hints.indexedBy!.stack[0]).toBe('temperatures');
    expect(classifyLinear(t).stack).toEqual({ kind: 'stack', mono: { dir: 'down', via: 'temperatures' } });
    const withTwo = views(t)
      .map((v) => linearIn(v, 'stack'))
      .find((s) => s && s.cells.length >= 3)!;
    expect(withTwo.mono).toBe('down');
    expect(withTwo.via).toBe('temperatures');
    expect(withTwo.under).toHaveLength(withTwo.cells.length);
    expect(withTwo.under![0]).toBe(75); // stack = [2, 3, 4] -> temperatures 75, 71, 69
  });

  it('Sliding window maximum: a monotonic deque of indexes', () => {
    const t = runTrace(WINDOW_MAX, 'nums = [1, 3, 1, 2, 0, 5], k = 3');
    expect(t.error).toBeUndefined();
    expect(plain(t)).toEqual([3, 3, 2, 5]);
    expect(classifyLinear(t).dq).toEqual({ kind: 'deque', mono: { dir: 'down', via: 'nums' } });
    expect(classifyLinear(t).out).toBeUndefined();
    const ops = new Set(views(t).map((v) => linearIn(v, 'dq')?.op));
    expect(ops.has('push') && ops.has('pop') && ops.has('shift')).toBe(true);
  });

  it('a stack of plain values that stays sorted is monotonic without an index array', () => {
    const t = runTrace('function f(a) { const stack = []; for (const x of a) { while (stack.length && stack[stack.length - 1] < x) stack.pop(); stack.push(x); } return stack; }', 'a = [5, 3, 4, 1, 2]');
    expect(classifyLinear(t).stack).toEqual({ kind: 'stack', mono: { dir: 'down' } });
  });

  it('a while-pop stack whose contents are not sorted is not monotonic', () => {
    const t = runTrace('function f() { const stack = []; stack.push(3); stack.push(1); stack.push(2); while (stack.length) stack.pop(); return 0; }', '');
    expect(classifyLinear(t).stack).toEqual({ kind: 'stack' });
  });

  it('a queue (push + shift) and its ends', () => {
    const t = runTrace('function f() { const queue = []; queue.push(1); queue.push(2); queue.shift(); return queue; }', '');
    expect(classifyLinear(t).queue).toEqual({ kind: 'queue' });
    const seen = views(t).map((v) => linearIn(v, 'queue')).filter(Boolean);
    expect(seen.at(-1)!.cells).toEqual([2]);
    expect(seen.find((q) => q!.op === 'shift')!.cells).toEqual([2]);
  });
});

describe('explain: push / pop / shift / unshift', () => {
  it('phrases the change', () => {
    expect(linearPhrase('stack', 'stack', 'push', '3')).toBe('push 3 onto stack');
    expect(linearPhrase('stack', 'st', 'pop', '5')).toBe('pop 5 (st top)');
    expect(linearPhrase('queue', 'queue', 'push', '3')).toBe('push 3 onto the back of queue');
    expect(linearPhrase('deque', 'dq', 'shift', '1')).toBe('shift 1 off the front of dq');
    expect(linearPhrase('deque', 'dq', 'unshift', '1')).toBe('unshift 1 onto the front of dq');
    expect(linearPhrase('deque', 'dq', 'pop', '2')).toBe('pop 2 off the back of dq');
  });

  it('shows up on the step that did it', () => {
    const t = runTrace('function f() {\n  const stack = [];\n  stack.push(3);\n  stack.push(5);\n  const top = stack.pop();\n  return top;\n}', '');
    const hints = t.steps.map((_, i) => explainStep(t, i)?.hint);
    expect(hints).toContain('push 3 onto stack');
    expect(hints).toContain('push 5 onto stack');
    expect(hints).toContain('pop 5 (stack top)');
  });

  it('leaves unclassified arrays and conditions alone', () => {
    const t = runTrace('function f() {\n  const res = [];\n  res.push(1);\n  return res;\n}', '');
    expect(t.steps.every((_, i) => !explainStep(t, i)?.hint?.startsWith('push'))).toBe(true);
  });
});

describe('listToArray', () => {
  const chain = (n: number, cycleTo = -1) => {
    const nodes = Array.from({ length: n }, (_, i) => ({ val: i + 1, next: null as unknown }));
    nodes.forEach((x, i) => i + 1 < n && (x.next = nodes[i + 1]));
    if (cycleTo >= 0) nodes[n - 1].next = nodes[cycleTo];
    return createSerializer().value(nodes[0]);
  };
  it('reads values along next', () => {
    expect(listToArray(chain(4))).toEqual({ values: [1, 2, 3, 4], cycle: false, truncated: false });
  });
  it('a cyclic list prints with the loop mark', () => {
    expect(show(chain(3, 0))).toBe('[1, 2, 3]↺');
    expect(show(chain(3))).toBe('[1, 2, 3]');
  });
  it('flags a cycle instead of looping forever', () => {
    expect(listToArray(chain(4, 1))).toEqual({ values: [1, 2, 3, 4], cycle: true, truncated: false });
    expect(listToArray(chain(1, 0))).toEqual({ values: [1], cycle: true, truncated: false });
  });
  it('is null for anything that is not a list node', () => {
    expect(listToArray(5)).toBeNull();
    expect(listToArray(createSerializer().value({ val: 1, left: null, right: null, next: null }))).toBeNull();
    expect(listToArray(createSerializer().value({ next: 5 }))).toBeNull();
    expect(listToArray(createSerializer().value([1, 2]))).toBeNull();
  });
  it('shows a returned list as [1, 2, 3]', () => {
    const t = runTrace('function f() { return new ListNode(1, new ListNode(2, new ListNode(3))); }', '');
    expect(listToArray(t.result)!.values).toEqual([1, 2, 3]);
    const e = explainStep(t, t.steps.length - 1)!;
    expect(e.hint).toContain('[1,2,3]');
  });
});

describe('end to end: linked lists', () => {
  it('Reverse Linked List: one chain, then two chains while relinking, then one reversed chain', () => {
    const t = runTrace(REVERSE, 'head = [1, 2, 3, 4, 5]');
    expect(t.error).toBeUndefined();
    expect(t.hints.nodeParams).toEqual(['head']);
    expect(listToArray(t.result)!.values).toEqual([5, 4, 3, 2, 1]);
    const vs = views(t);
    const counts = vs.map((v) => listsIn(v).flatMap((l) => l.chains).length);
    expect(counts[0]).toBeLessThanOrEqual(1);
    expect(Math.max(...counts)).toBe(2);
    // never a second card, never a generic tree/table for these nodes
    expect(vs.every((v) => listsIn(v).length <= 1)).toBe(true);
    expect(vs.every((v) => v.items.every((i) => i.type !== 'tree' && i.type !== 'table'))).toBe(true);
    // the first snapshot inside the loop: a single chain 1..5 with head/cur/prev tagged
    const first = vs.find((v) => listsIn(v)[0]?.chains[0].nodes.some((n) => n.tags.some((x) => x.name === 'cur')))!;
    const l = listsIn(first)[0];
    expect(l.chains).toHaveLength(1);
    expect(l.chains[0].nodes.map((n) => n.label)).toEqual([1, 2, 3, 4, 5]);
    expect(l.chains[0].end).toBe('null');
    const tagNames = [...l.chains[0].nodes.flatMap((n) => n.tags.map((x) => x.name)), ...l.chains[0].nullTags.map((x) => x.name)];
    expect(tagNames).toContain('head');
    expect(tagNames).toContain('cur');
    expect(tagNames).toContain('prev'); // prev = null hangs off the null terminator
    // vars holding nodes are tags, not chips
    expect(first.chips.some((c) => ['head', 'cur', 'prev', 'next'].includes(c.name))).toBe(false);
    // the card is the same card at every step
    const ids = new Set(vs.flatMap((v) => listsIn(v).map((x) => x.id)));
    expect(ids.size).toBe(1);
    // the two-chain state: reversed prefix in one row, rest in the other
    const two = vs.map((v) => listsIn(v)[0]).find((x) => x && x.chains.length === 2)!;
    const rows = two.chains.map((c) => c.nodes.map((n) => n.label));
    expect(rows.flat().sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it('Linked List Cycle: the tail links back (cycleTo), slow and fast are tagged', () => {
    const t = runTrace(HAS_CYCLE, 'head = [3, 2, 0, -4], pos = 1');
    expect(t.error).toBeUndefined();
    expect(t.result).toBe(true);
    const vs = views(t);
    const l = listsIn(vs[vs.length - 2])[0];
    expect(l.chains).toHaveLength(1);
    expect(l.chains[0].end).toBe('cycle');
    expect(l.chains[0].cycleTo).toBe(1);
    expect(l.chains[0].nodes.map((n) => n.label)).toEqual([3, 2, 0, -4]);
    const tagged = l.chains[0].nodes.flatMap((n) => n.tags.map((x) => x.name));
    expect(tagged).toEqual(expect.arrayContaining(['slow', 'fast']));
    const colors = pointerColors(t);
    expect(colors.slow).not.toBe(colors.fast);
  });

  it('no pos: an acyclic list ends in null; fast/slow walk off the end', () => {
    const t = runTrace(HAS_CYCLE, 'head = [1, 2, 3, 4, 5]');
    expect(t.result).toBe(false);
    const vs = views(t);
    expect(listsIn(vs[vs.length - 2])[0].chains[0].end).toBe('null');
  });

  it('two chains start apart and share one card (merge shape)', () => {
    const t = runTrace(
      `function merge(l1, l2) {
        const dummy = new ListNode();
        let tail = dummy;
        while (l1 && l2) {
          if (l1.val <= l2.val) { tail.next = l1; l1 = l1.next; } else { tail.next = l2; l2 = l2.next; }
          tail = tail.next;
        }
        tail.next = l1 || l2;
        return dummy.next;
      }`,
      'l1 = [1, 3, 5], l2 = [2, 4, 6]',
    );
    expect(t.hints.nodeParams).toEqual(['l1', 'l2']);
    expect(listToArray(t.result)!.values).toEqual([1, 2, 3, 4, 5, 6]);
    const vs = views(t);
    expect(Math.max(...vs.map((v) => listsIn(v).length))).toBe(1);
    expect(listsIn(vs[0]).length).toBeLessThanOrEqual(1);
  });

  it('doubly linked: both-way links, and a dashed mismatch while prev is unset', () => {
    const t = runTrace(
      `function build() {
        const a = new DoublyListNode(1);
        const b = new DoublyListNode(2);
        const c = new DoublyListNode(3);
        a.next = b;
        b.prev = a;
        b.next = c;
        c.prev = b;
        return a;
      }`,
      '',
    );
    expect(t.error).toBeUndefined();
    const vs = views(t);
    const last = listsIn(vs[vs.length - 2])[0];
    expect(last.doubly).toBe(true);
    expect(last.chains[0].nodes.map((n) => n.link)).toEqual(['both', 'both', 'single']);
    // between `a.next = b` and `b.prev = a`: b.prev is still null -> disagrees
    const mid = vs.map((v) => listsIn(v)[0]).find((l) => l && l.chains[0]?.nodes[0]?.link === 'mismatch');
    expect(mid).toBeDefined();
  });

  it('plain objects with a next field are lists too; a tree node is not', () => {
    const t = runTrace('function f() { const a = { val: 1, next: null }; const b = { val: 2, next: null }; a.next = b; const t = { val: 9, left: null, right: null }; return a; }', '');
    const vs = views(t);
    const last = vs[vs.length - 2];
    expect(listsIn(last)[0].chains[0].nodes.map((n) => n.label)).toEqual([1, 2]);
    // ... it is drawn as a tree card, not as a JSON tree
    expect(last.items.some((i) => i.type === 'btree')).toBe(true);
    expect(last.items.some((i) => i.type === 'tree' && i.name === 't')).toBe(false);
  });

  it('listPlan is null for traces without nodes', () => {
    expect(listPlan(runTrace('function f(a) { return a + 1; }', 'a = 1'))).toBeNull();
  });
});
