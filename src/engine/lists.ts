/** Linked-list support for user code: LeetCode-style node classes and array -> list argument conversion. */

export class ListNode {
  val: unknown;
  next: ListNode | null;
  constructor(val: unknown = 0, next: ListNode | null = null) {
    this.val = val;
    this.next = next;
  }
}

export class DoublyListNode {
  val: unknown;
  prev: DoublyListNode | null;
  next: DoublyListNode | null;
  constructor(val: unknown = 0, prev: DoublyListNode | null = null, next: DoublyListNode | null = null) {
    this.val = val;
    this.prev = prev;
    this.next = next;
  }
}
// bundlers may rename classes; the name is what the viewer shows
Object.defineProperty(ListNode, 'name', { value: 'ListNode' });
Object.defineProperty(DoublyListNode, 'name', { value: 'DoublyListNode' });

/** Globals offered to user code, unless the code declares one of the same name itself. */
export const LIST_GLOBALS = { ListNode, DoublyListNode } as const;

export type NodeCtor = new (val: unknown) => { next: unknown };

/** `[1,2,3]` -> 1 -> 2 -> 3 (empty -> null). `cycleTo` links the tail back to that index. */
export function listFromArray(arr: unknown[], Ctor: NodeCtor = ListNode as unknown as NodeCtor, cycleTo = -1): unknown {
  let head: { next: unknown } | null = null;
  const nodes: { next: unknown }[] = [];
  for (let i = arr.length - 1; i >= 0; i--) {
    const node = new Ctor(arr[i]);
    node.next = head;
    head = node;
    nodes[i] = node;
  }
  if (cycleTo >= 0 && cycleTo < nodes.length) nodes[nodes.length - 1].next = nodes[cycleTo];
  return head;
}

/**
 * Turn array literals into linked lists for the params the code treats as nodes (`hints.nodeParams`).
 * `null` / `[]` -> null. LeetCode 141 style: `head = [3,2,0,-4], pos = 1` links the tail to index `pos`
 * when the function has no `pos` param (and `pos` is then not passed on).
 */
export function prepareArgs(names: string[], values: unknown[], params: string[], nodeParams: string[], Ctor?: NodeCtor): unknown[] {
  const posAt = params.includes('pos') ? -1 : names.indexOf('pos');
  const pos = posAt >= 0 && typeof values[posAt] === 'number' ? (values[posAt] as number) : -1;
  let cycleUsed = false;
  const out = values.map((v, i) => {
    const isNode = i < params.length && nodeParams.includes(params[i]);
    if (!isNode) return v;
    if (v === null || v === undefined) return null;
    if (!Array.isArray(v)) return v;
    const cyc = !cycleUsed && v.length > 0 ? pos : -1;
    if (cyc >= 0) cycleUsed = true;
    return listFromArray(v, Ctor, cyc);
  });
  return cycleUsed ? out.filter((_, i) => i !== posAt) : out;
}
