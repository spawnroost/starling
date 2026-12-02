import type { SVal } from './types';

export const MAX_DEPTH = 6;
export const MAX_ITEMS = 200;
const MAX_STR = 2000;
const TRUNC: SVal = { k: 'trunc' };
/** following one of these fields is a hop along a linked list / down a tree: it does not use up depth (see MAX_ITEMS hops per chain) */
const LINK_KEYS = new Set(['next', 'prev', 'left', 'right', 'children']);

/** One serializer per run: a WeakMap gives every object a stable id (o1, o2, ...). */
export function createSerializer() {
  const ids = new WeakMap<object, string>();
  let counter = 0;
  const idOf = (o: object) => {
    let id = ids.get(o);
    if (!id) {
      id = 'o' + ++counter;
      ids.set(o, id);
    }
    return id;
  };

  // returns `undefined` for unserialisable values; callers decide to skip
  function ser(v: unknown, depth: number, seen: Set<object>, hops = 0, linkArr = false): SVal | typeof SKIP {
    switch (typeof v) {
      case 'function':
        return SKIP;
      case 'symbol':
        return String(v.description ? `Symbol(${v.description})` : 'Symbol()');
      case 'bigint':
        return `${v}n`;
      case 'string':
        return v.length > MAX_STR ? v.slice(0, MAX_STR) + '…' : v;
      case 'undefined':
      case 'number':
      case 'boolean':
        return v;
    }
    if (v === null) return null;
    const o = v as object;
    if (o instanceof Date) return o.toISOString();
    if (o instanceof RegExp) return String(o);
    const id = idOf(o);
    if (seen.has(o)) return { k: 'ref', id };
    if (depth > MAX_DEPTH || hops > MAX_ITEMS) return TRUNC;
    seen.add(o);
    // the elements of a `children` array are tree nodes: going down into them is a hop, not a level
    const child = (x: unknown): SVal => {
      const r = linkArr ? ser(x, depth, seen, hops + 1) : ser(x, depth + 1, seen);
      return r === SKIP ? undefined : r;
    };
    if (Array.isArray(o) || (ArrayBuffer.isView(o) && !(o instanceof DataView))) {
      const src = Array.isArray(o) ? o : Array.from(o as unknown as ArrayLike<number>);
      const out: SVal[] = [];
      for (let i = 0; i < src.length && i < MAX_ITEMS; i++) out.push(child(src[i]));
      if (src.length > MAX_ITEMS) out.push(TRUNC);
      return { k: 'arr', id, v: out };
    }
    if (o instanceof Map) {
      const out: [SVal, SVal][] = [];
      let n = 0;
      for (const [k, val] of o) {
        if (n++ >= MAX_ITEMS) {
          out.push([TRUNC, TRUNC]);
          break;
        }
        out.push([child(k), child(val)]);
      }
      return { k: 'map', id, v: out };
    }
    if (o instanceof Set) {
      const out: SVal[] = [];
      let n = 0;
      for (const val of o) {
        if (n++ >= MAX_ITEMS) {
          out.push(TRUNC);
          break;
        }
        out.push(child(val));
      }
      return { k: 'set', id, v: out };
    }
    const out: Record<string, SVal> = {};
    let n = 0;
    const src: Record<string, unknown> = o instanceof Error ? { name: o.name, message: o.message } : (o as Record<string, unknown>);
    for (const key of Object.keys(src)) {
      if (n >= MAX_ITEMS) {
        out['…'] = TRUNC;
        break;
      }
      let val: unknown;
      try {
        val = src[key];
      } catch {
        continue;
      }
      // the entries of a `children` object ({a: node, b: node}: a trie) are hops too
      const link = LINK_KEYS.has(key) || linkArr;
      const r = ser(val, link ? depth : depth + 1, seen, link ? hops + 1 : 0, key === 'children');
      if (r === SKIP) continue;
      out[key] = r;
      n++;
    }
    const ctor = (o as { constructor?: { name?: string } }).constructor?.name;
    const res: SVal = { k: 'obj', id, v: out };
    if (ctor && ctor !== 'Object') res.c = ctor;
    return res;
  }

  return {
    /** The stable id a value gets in snapshots (o1, o2, ...). */
    idOf,
    /** Serialise a single value (e.g. the return value). */
    value(v: unknown): SVal {
      const r = ser(v, 0, new Set());
      return r === SKIP ? undefined : r;
    },
    /** Serialise a variable bag; functions are dropped. Repeated objects become refs. */
    vars(bag: Record<string, unknown>): Record<string, SVal> {
      const seen = new Set<object>();
      const out: Record<string, SVal> = {};
      for (const k of Object.keys(bag)) {
        const r = ser(bag[k], 0, seen);
        if (r !== SKIP) out[k] = r;
      }
      return out;
    },
  };
}

const SKIP = Symbol('skip');
