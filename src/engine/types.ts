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
}

export interface Step {
  line: number;
  vars: Record<string, SVal>;
  stack: Frame[];
  ret?: SVal;
}

export interface Hints {
  /** index variable -> first array/string it indexes */
  indexOf: Record<string, string>;
  /** index variable -> every array/string it indexes (in source order) */
  indexOfAll: Record<string, string[]>;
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
}

export const MAX_STEPS = 5000;
export const emptyHints = (): Hints => ({ indexOf: {}, indexOfAll: {} });
