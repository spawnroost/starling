// Language-neutral trace format (plain JSON-compatible snapshots).
export type SVal =
  | null
  | undefined
  | boolean
  | number
  | string
  | { k: 'arr'; id: string; v: SVal[]; c?: string }
  | { k: 'obj'; id: string; v: Record<string, SVal>; c?: string }
  | { k: 'map'; id: string; v: [SVal, SVal][] }
  | { k: 'set'; id: string; v: SVal[] }
  | { k: 'ref'; id: string }
  | { k: 'trunc' };

export type Composite = Exclude<SVal, null | undefined | boolean | number | string>;

export interface Frame {
  fn: string;
  line: number;
  /** short display forms of the call's arguments ("a", 5, [8], {3}) */
  args?: string[];
  /** which call this is: a per-run counter, so sibling calls at the same depth stay distinguishable */
  id: number;
  /** object ids (as in the snapshots) of the call's arguments, null for primitives; only present when some argument is an object */
  refs?: (string | null)[];
}

/** A test that was just evaluated (if / loop / ternary): which line, and what it came to. */
export interface Cond {
  line: number;
  value: SVal;
  kind: 'if' | 'loop' | 'ternary';
  /** if-statements: whether an else branch exists */
  hasElse?: boolean;
  /** [from, to) columns of the test expression within its line (single-line tests only) */
  range?: [number, number];
}

/** One sift swap made by the built-in MinHeap / MaxHeap: the backing array's id and the two indexes. */
export interface HeapOp {
  id: string;
  i: number;
  j: number;
}

export interface Step {
  line: number;
  vars: Record<string, SVal>;
  stack: Frame[];
  ret?: SVal;
  cond?: Cond;
  /** swaps the built-in heaps made since the previous step (at most 64, oldest dropped) */
  heapOps?: HeapOp[];
}

/** `leftChar = input[left].toLowerCase()`: a variable whose value is read out of an array/string cell. */
export interface Derived {
  array: string;
  /** the index variable (pointer) */
  index: string;
  /** constant added to the index variable (`arr[i + 1]` -> 1) */
  offset: number;
  /** source text of the index expression, for captions */
  expr: string;
}

export interface Hints {
  /** index variable -> first array/string it indexes */
  indexOf: Record<string, string>;
  /** index variable -> every array/string it indexes (in source order) */
  indexOfAll: Record<string, string[]>;
  /** variables derived from array cells (see Derived) */
  derived?: Record<string, Derived>;
  /** which directions each variable is stepped in by the code (`i++`, `j -= 1`) */
  moves?: Record<string, { up: boolean; down: boolean }>;
  /** array methods the code calls on each variable (`push`, `pop`, `shift`, `unshift`), in source order */
  ops?: Record<string, string[]>;
  /** variables whose `pop()` / `shift()` sits inside a while loop (body or test): the monotonic-stack shape */
  popInWhile?: Record<string, boolean>;
  /** entry-function params the code reads `.next` / `.prev` on (directly or through a simple alias like `cur = head`) */
  nodeParams?: string[];
  /** stack/queue variable -> arrays the code indexes by its elements (`nums[stack[stack.length - 1]]`, `temps[st.at(-1)]`) */
  indexedBy?: Record<string, string[]>;
  /** entry-function params the code reads `.left` / `.right` on (same alias rule as nodeParams): binary-tree roots */
  treeParams?: string[];
  /** index variable -> the grid it is a row / column of (`g[r][c]`, also `g[r + dr][c + dc]` -> r, c) */
  indexOf2D?: Record<string, { grid: string; axis: 'row' | 'col' }>;
  /** array -> offsets of the cells read when a cell `X[i][j]` (or `X[i]`) is written: `dp[i-1][j]` -> [-1, 0] */
  deps?: Record<string, number[][]>;
  /** the same, per source line of the assignment (so a base-case write draws no arrows) */
  depsAt?: Record<string, Record<number, number[][]>>;
  /** variables assigned `new MinHeap/MaxHeap/PriorityQueue(...)`, or an instance of a user class named like a heap / priority queue */
  heapVars?: string[];
  /** names of every function / method the code declares (`find`, `union`...) */
  fns?: string[];
  /** variables the lowest set bit is taken of: `i & -i` / `i & (-i)` gives ['i'] (Fenwick trees) */
  lowbit?: string[];
  /** variables used as operands of `& | ^ ~ << >> >>>` and their compound assignments (a shift count alone does not count) */
  bitVars?: string[];
  /** mask variable -> the variable it is ANDed with (`n & mask`; the mask is the one named like a mask) */
  bitMasks?: Record<string, string>;
  /** variable -> the shift count `k` of a `v & (1 << k)` test */
  bitShifts?: Record<string, string>;
  /** the code has a loop inside another loop (same function) */
  nestedLoops?: boolean;
  /** names of the functions that call themselves (directly, or as `this.name(...)`) */
  recursive?: string[];
  /** recursive functions with (node, lo, hi)-like params: the segment-tree recursion; params are positions */
  rangeFns?: RangeFn[];
}

/** A recursive function whose params look like (node, l, r) / (i, lo, hi). */
export interface RangeFn {
  fn: string;
  params: string[];
  /** param positions of the node index and the two range bounds */
  node: number;
  lo: number;
  hi: number;
}

export type ErrorKind = 'syntax' | 'runtime' | 'limit' | 'timeout' | 'args' | 'nofunction';

export interface TraceError {
  kind: ErrorKind;
  message: string;
  line?: number;
}

export interface Trace {
  steps: Step[];
  hints: Hints;
  fn?: string;
  params: string[];
  returned: boolean;
  result?: SVal;
  error?: TraceError;
  /** the source this trace was made from (so the "what just ran" line matches the steps) */
  source?: string;
}

export const MAX_STEPS = 5000;
export const emptyHints = (): Hints => ({ indexOf: {}, indexOfAll: {}, derived: {}, moves: {}, ops: {}, popInWhile: {}, nodeParams: [], indexedBy: {}, treeParams: [], indexOf2D: {}, deps: {}, depsAt: {}, heapVars: [], fns: [], lowbit: [], bitVars: [], bitMasks: {}, bitShifts: {}, nestedLoops: false, recursive: [], rangeFns: [] });
