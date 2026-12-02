import { describe, expect, it } from 'vitest';
import { instrument } from './instrument';
import { DoublyListNode, ListNode, listFromArray, prepareArgs } from './lists';
import type { NodeCtor } from './lists';
import { runTrace } from './run';
import { MAX_ITEMS, createSerializer } from './serialize';
import type { SVal } from './types';

const hintsOf = (src: string) => instrument(src).hints;

describe('hints: ops / popInWhile / nodeParams', () => {
  it('records the array methods called on each variable', () => {
    const h = hintsOf('function f(a){ const s = [], q = [], d = []; s.push(1); s.push(2); s.pop(); q.push(1); q.shift(); d.unshift(1); d.pop(); a.sort(); }');
    expect(h.ops).toEqual({ s: ['push', 'pop'], q: ['push', 'shift'], d: ['unshift', 'pop'] });
  });

  it('popInWhile: pop/shift in a while body or test, not in a for loop or an if', () => {
    const h = hintsOf(`function f(n) {
      const a = [], b = [], c = [], d = [], e = [];
      while (n--) { a.pop(); }
      while (b.shift() !== undefined) { n++; }
      do { c.pop(); } while (n < 0);
      for (let i = 0; i < n; i++) d.pop();
      if (n) e.shift();
    }`);
    expect(h.popInWhile).toEqual({ a: true, b: true, c: true });
  });

  it('nodeParams: params read through .next/.prev, directly or via a simple alias', () => {
    expect(hintsOf('function f(head, other, n) { let cur = head; while (cur.next) cur = cur.next; return other.val + n; }').nodeParams).toEqual(['head']);
    expect(hintsOf('function f(a, b) { const x = a; let y; y = x; y.prev = null; return b.length; }').nodeParams).toEqual(['a']);
    expect(hintsOf('function f(l1, l2) { return l1?.next ?? l2.next; }').nodeParams).toEqual(['l1', 'l2']);
    expect(hintsOf('function f(arr) { return arr[0] + arr.length; }').nodeParams).toEqual([]);
  });

  it('indexedBy: arrays the code reads through a stack element', () => {
    const h = hintsOf('function f(nums, st) { while (st.length && nums[st[st.length - 1]] > 0) { const top = st.pop(); nums[top] = 1; } return nums[st.at(-1)] + nums[st[0]]; }');
    expect(h.indexedBy).toEqual({ st: ['nums'] });
  });
});

describe('serializer: linked lists', () => {
  const chain = (n: number, doubly = false) => {
    const nodes = Array.from({ length: n }, (_, i) => ({ val: i, prev: null as unknown, next: null as unknown }));
    nodes.forEach((x, i) => {
      if (i + 1 < n) x.next = nodes[i + 1];
      if (doubly && i > 0) x.prev = nodes[i - 1];
      if (!doubly) delete (x as { prev?: unknown }).prev;
    });
    return nodes;
  };
  const length = (v: SVal): number => {
    let n = 0;
    for (let cur: SVal = v; cur && typeof cur === 'object' && cur.k === 'obj'; cur = cur.v.next) n++;
    return n;
  };

  it('50-node list serializes fully (next hops do not use depth)', () => {
    const s = createSerializer().value(chain(50)[0]);
    expect(length(s)).toBe(50);
  });

  it('a very long list is cut by the per-chain item cap, not a stack overflow', () => {
    const s = createSerializer().value(chain(5000)[0]);
    expect(length(s)).toBeLessThanOrEqual(MAX_ITEMS + 1);
    let cur: SVal = s;
    while (cur && typeof cur === 'object' && cur.k === 'obj') cur = cur.v.next;
    expect(cur).toEqual({ k: 'trunc' });
  });

  it('a cycle ends in a ref; prev links of a doubly list become refs', () => {
    const [a, b, c] = chain(3);
    (c as { next: unknown }).next = b;
    const s = createSerializer().value(a) as Extract<SVal, { k: 'obj' }>;
    const last = ((s.v.next as { v: Record<string, SVal> }).v.next as { v: Record<string, SVal> }).v.next;
    expect(last).toMatchObject({ k: 'ref' });
    const d = createSerializer().value(chain(4, true)[0]) as { v: Record<string, SVal> };
    expect((d.v.next as { v: Record<string, SVal> }).v.prev).toMatchObject({ k: 'ref' });
    expect(length(d as SVal)).toBe(4);
  });

  it('other nesting still obeys MAX_DEPTH', () => {
    let deep: Record<string, unknown> = { v: 0 };
    for (let i = 0; i < 20; i++) deep = { child: deep };
    expect(JSON.stringify(createSerializer().value(deep))).toContain('"k":"trunc"');
  });
});

describe('args -> linked lists', () => {
  const vals = (head: unknown) => {
    const out: unknown[] = [];
    for (let n = head as { val: unknown; next: unknown } | null; n; n = n.next as typeof n) {
      out.push(n.val);
      if (out.length > 20) break;
    }
    return out;
  };

  it('converts array literals for node params; null and [] become null', () => {
    const [a, b, c, d] = prepareArgs(['head', 'x', 'l2', 'l3'], [[1, 2, 3], 5, [], null], ['head', 'x', 'l2', 'l3'], ['head', 'l2', 'l3']);
    expect(vals(a)).toEqual([1, 2, 3]);
    expect(a).toBeInstanceOf(ListNode);
    expect(b).toBe(5);
    expect(c).toBeNull();
    expect(d).toBeNull();
  });

  it('leaves arrays alone for params that are not nodes', () => {
    expect(prepareArgs(['nums'], [[1, 2]], ['nums'], [])).toEqual([[1, 2]]);
  });

  it('pos links the tail to that index and is not passed on', () => {
    const out = prepareArgs(['head', 'pos'], [[3, 2, 0, -4], 1], ['head'], ['head']);
    expect(out).toHaveLength(1);
    const head = out[0] as ListNode;
    const tail = head.next!.next!.next!;
    expect(tail.val).toBe(-4);
    expect(tail.next).toBe(head.next);
  });

  it('pos = -1 means no cycle; a `pos` param of the function is passed as is', () => {
    const none = prepareArgs(['head', 'pos'], [[1, 2], -1], ['head'], ['head']);
    expect(vals(none[0])).toEqual([1, 2]);
    const own = prepareArgs(['head', 'pos'], [[1, 2], 1], ['head', 'pos'], ['head']);
    expect(own).toHaveLength(2);
    expect(vals(own[0])).toEqual([1, 2]);
  });

  it('uses the given constructor (the code\'s own node class)', () => {
    class MyNode {
      constructor(
        public val: unknown,
        public next: unknown = null,
      ) {}
    }
    expect(listFromArray([1], MyNode as unknown as NodeCtor)).toBeInstanceOf(MyNode);
    expect(new DoublyListNode(1).prev).toBeNull();
  });
});

describe('worker globals and traces', () => {
  it('ListNode is available (LeetCode signature) and the head argument is built', () => {
    const t = runTrace('function f(head) { const n = new ListNode(7, head); return head.next ? n : head; }', 'head = [1, 2]');
    expect(t.error).toBeUndefined();
    expect(t.hints.nodeParams).toEqual(['head']);
    const r = t.result as Extract<SVal, { k: 'obj' }>;
    expect(r.c).toBe('ListNode');
    expect(r.v.val).toBe(7);
    expect((r.v.next as Extract<SVal, { k: 'obj' }>).v.val).toBe(1);
  });

  it('DoublyListNode(val, prev, next) is available', () => {
    const t = runTrace('function f() { const a = new DoublyListNode(1); const b = new DoublyListNode(2, a); a.next = b; return a; }', '');
    expect(t.error).toBeUndefined();
    expect((t.result as { c?: string }).c).toBe('DoublyListNode');
  });

  it('the code\'s own ListNode wins, also for the converted arguments, without extra steps', () => {
    const t = runTrace(
      `class ListNode {
        constructor(val) { this.val = val * 10; this.next = null; }
      }
      function f(head) { return head.next ? head : head; }`,
      'head = [1, 2]',
    );
    expect(t.error).toBeUndefined();
    const r = t.result as { v: Record<string, SVal> };
    expect(r.v.val).toBe(10);
    expect(t.steps.every((s) => s.stack.length === 1 && s.stack[0].fn === 'f')).toBe(true);
  });
});
