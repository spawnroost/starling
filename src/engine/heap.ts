/** Heap support for user code: MinHeap / MaxHeap globals whose sift swaps are reported, so the viewer can animate them. */

type Cmp = (a: unknown, b: unknown) => number;

/** Numbers compare directly; arrays compare by `[0]`, then `[1]`, and so on. */
export function compareItems(a: unknown, b: unknown): number {
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const c = compareItems(a[i], b[i]);
      if (c) return c;
    }
    return 0;
  }
  return (a as number) < (b as number) ? -1 : (a as number) > (b as number) ? 1 : 0;
}

/**
 * `onSwap(backingArray, i, j)` is called for every swap a sift makes (the run collects them per step).
 * A given `cmp(a, b)` decides which item is nearer the top: negative means `a` first.
 */
export function makeHeapGlobals(onSwap: (arr: unknown[], i: number, j: number) => void) {
  class Heap {
    heap: unknown[] = [];
    constructor(cmp: Cmp | undefined, sign: number) {
      Object.defineProperty(this, 'cmp', { value: typeof cmp === 'function' ? cmp : (a: unknown, b: unknown) => sign * compareItems(a, b), enumerable: false });
    }
    private before(a: unknown, b: unknown): boolean {
      return (this as unknown as { cmp: Cmp }).cmp(a, b) < 0;
    }
    __heapSwap(i: number, j: number) {
      const a = this.heap;
      [a[i], a[j]] = [a[j], a[i]];
      onSwap(a, i, j);
    }
    push(x: unknown): number {
      const a = this.heap;
      a.push(x);
      let i = a.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (!this.before(a[i], a[p])) break;
        this.__heapSwap(i, p);
        i = p;
      }
      return a.length;
    }
    pop(): unknown {
      const a = this.heap;
      if (!a.length) return undefined;
      if (a.length > 1) this.__heapSwap(0, a.length - 1);
      const top = a.pop();
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && this.before(a[l], a[m])) m = l;
        if (r < a.length && this.before(a[r], a[m])) m = r;
        if (m === i) break;
        this.__heapSwap(i, m);
        i = m;
      }
      return top;
    }
    peek(): unknown {
      return this.heap[0];
    }
    size(): number {
      return this.heap.length;
    }
    isEmpty(): boolean {
      return this.heap.length === 0;
    }
  }
  class MinHeap extends Heap {
    constructor(cmp?: Cmp) {
      super(cmp, 1);
    }
  }
  class MaxHeap extends Heap {
    constructor(cmp?: Cmp) {
      super(cmp, -1);
    }
  }
  // bundlers may rename classes; the name is what the viewer shows
  Object.defineProperty(MinHeap, 'name', { value: 'MinHeap' });
  Object.defineProperty(MaxHeap, 'name', { value: 'MaxHeap' });
  return { MinHeap, MaxHeap };
}
