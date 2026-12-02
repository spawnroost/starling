import { parser } from '@lezer/javascript';
import type { Composite, SVal, Trace } from '../engine/types';
import { dsuChange } from './dsu';
import { prevInFrame } from './frames';
import { heapChange } from './heaps';
import { classifyLinear, linearOp } from './linear';
import type { LinearKind, LinearOp } from './linear';
import { indexStep, isComposite, isTruthy, resolve, shortVal, show } from './values';

/** A piece of the source line: plain text, or a variable replaced by its current value. */
export type Seg = { text: string } | { text: string; name: string; value: SVal; color?: number };
export const isValueSeg = (s: Seg): s is Extract<Seg, { name: string }> => 'name' in s;

export interface Explain {
  line: number;
  segs: Seg[];
  /** what the line came to: a test's value, or a returned value */
  result?: { label: 'cond' | 'ret'; value: SVal };
  /** variables this line changed */
  assigned: { name: string; value: SVal }[];
  /** plain-English hint ("condition false → else") */
  hint?: string;
  /** a call that just returned into this line */
  returnedFrom?: { fn: string; args: string[]; value: SVal };
}

const ASSIGN_AFTER = /^\s*(?:=(?!=)|[-+*/%&|^]=|<<=|>>>?=|\*\*=|\?\?=|&&=|\|\|=|\+\+|--)/;
const UPDATE_BEFORE = /(?:\+\+|--)\s*$/;
const LENGTH_AFTER = /^\.length\b(?!\s*=[^=])/;

/** Identifier tokens of one line of JS (property names and declarations are not VariableName in the grammar). */
export function identifierTokens(line: string): { from: number; to: number; name: string }[] {
  const out: { from: number; to: number; name: string }[] = [];
  parser.parse(line).iterate({
    enter(n) {
      if (n.name === 'VariableName') out.push({ from: n.from, to: n.to, name: line.slice(n.from, n.to) });
    },
  });
  return out;
}

/**
 * Replace the variables of `text` that are visible in `vars` with their values.
 * Assignment targets stay as names; `arr[i]` keeps `arr` (the index is what matters); `arr.length` becomes the length.
 */
export function substitute(text: string, vars: Record<string, SVal>, idx: Map<string, Composite>, colors: Record<string, number> = {}, derivedColor: (name: string) => number | undefined = () => undefined, within?: [number, number]): Seg[] {
  const segs: Seg[] = [];
  let at = 0;
  const push = (to: number) => {
    if (to > at) segs.push({ text: text.slice(at, to) });
    at = to;
  };
  for (const tok of identifierTokens(text)) {
    if (tok.from < at || !(tok.name in vars)) continue;
    if (within && (tok.from < within[0] || tok.to > within[1])) continue;
    const after = text.slice(tok.to);
    if (ASSIGN_AFTER.test(after) || UPDATE_BEFORE.test(text.slice(0, tok.from))) continue;
    let value: SVal = vars[tok.name];
    const resolved = isComposite(value) && value.k === 'ref' ? (idx.get(value.id) ?? value) : value;
    let end = tok.to;
    let shown = text.slice(tok.from, tok.to);
    const len = LENGTH_AFTER.exec(after);
    if (len && (typeof resolved === 'string' || (isComposite(resolved) && resolved.k === 'arr'))) {
      value = typeof resolved === 'string' ? resolved.length : resolved.v.length;
      end = tok.to + len[0].length;
      shown = text.slice(tok.from, end);
    } else if (/^\s*[[.]/.test(after)) continue;
    else value = resolved;
    push(tok.from);
    segs.push({ text: shown, name: shown, value, color: colors[tok.name] ?? derivedColor(tok.name) });
    at = end;
  }
  push(text.length);
  return segs;
}

/** "push 3 onto stack", "pop 5 (stack top)": what a step did to a stack / queue / deque. */
export function linearPhrase(kind: LinearKind, name: string, op: LinearOp, value: string): string {
  const back = kind === 'stack' ? name : `the back of ${name}`;
  switch (op) {
    case 'push':
      return `push ${value} onto ${back}`;
    case 'pop':
      return kind === 'stack' ? `pop ${value} (${name} top)` : `pop ${value} off the back of ${name}`;
    case 'shift':
      return `shift ${value} off the front of ${name}`;
    case 'unshift':
      return `unshift ${value} onto the front of ${name}`;
  }
}

/** "push 5 into heap", "pop 1 (heap top)", "sift: swap 3 ↔ 7": what a step did to a heap. */
export function heapPhrase(kind: 'push' | 'pop' | 'sift', value: SVal, swaps: [SVal, SVal][]): string {
  const v = show(value, 14);
  const sift = swaps.length === 1 ? `sift: swap ${show(swaps[0][0], 8)} ↔ ${show(swaps[0][1], 8)}` : `sift: ${swaps.length} swaps`;
  if (kind === 'sift') return sift;
  const head = kind === 'push' ? `push ${v} into heap` : `pop ${v} (heap top)`;
  return swaps.length ? `${head} · ${sift}` : head;
}

/** "union 3 ∪ 5 (root 5 → 3)", "find(4) compresses path": what a step did to a union-find. */
export function dsuPhrase(change: NonNullable<ReturnType<typeof dsuChange>>): string {
  return change.kind === 'union' ? `union ${change.to} ∪ ${change.root} (root ${change.root} → ${change.to})` : `find(${change.i}) compresses path`;
}

const argsText = (args?: string[]) => (args ? args.join(', ') : '');

export function explainStep(trace: Trace, index: number, colors: Record<string, number> = {}): Explain | null {
  const step = trace.steps[index];
  if (!step) return null;
  const prev = prevInFrame(trace, index);
  const before = trace.steps[index - 1];
  const idx = indexStep(step);
  const raw = trace.source?.split('\n')[step.line - 1] ?? '';
  const trimmed = raw.trimStart();
  // "} else if (x) {" reads better as "else if (x)"
  const closer = /^\}\s*/.exec(trimmed)?.[0].length ?? 0;
  const indent = raw.length - trimmed.length + closer;
  const text = trimmed.slice(closer).replace(/\s*\{\s*$/, '').trimEnd();
  const frame = step.stack.at(-1);
  const entry = !before || step.stack.length > before.stack.length;
  const derivedColor = (name: string) => {
    const d = trace.hints.derived?.[name];
    return d ? colors[d.index] : undefined;
  };

  const out: Explain = { line: step.line, segs: [{ text }], assigned: [] };
  const cond = step.cond;
  const isRet = 'ret' in step;
  // a test reads the variables as they are now; a plain statement's step is taken after it ran, so read the values from before
  const readNow = isRet || (cond && cond.kind !== 'ternary') || !prev;
  const vars = readNow ? step.vars : prev!.vars;
  const within = cond?.range && cond.line === step.line ? ([cond.range[0] - indent, cond.range[1] - indent] as [number, number]) : undefined;

  if (entry) {
    out.hint = before ? `calls ${frame?.fn ?? 'function'}(${argsText(frame?.args)})` : `starts ${frame?.fn ?? 'function'}(${argsText(frame?.args)})`;
    return out;
  }
  out.segs = text ? substitute(text, vars, idx, colors, derivedColor, within) : [];

  if (before && before.stack.length > step.stack.length && 'ret' in before) {
    const f = before.stack.at(-1)!;
    out.returnedFrom = { fn: f.fn, args: f.args ?? [], value: before.ret };
  }

  if (cond) {
    out.result = { label: 'cond', value: cond.value };
    const t = isTruthy(cond.value);
    if (cond.kind === 'if') out.hint = t ? 'condition true → runs the branch' : cond.hasElse ? 'condition false → else' : 'condition false → skips the branch';
    else if (cond.kind === 'loop') out.hint = t ? 'condition true → loop continues' : 'condition false → loop ends';
    else out.hint = t ? 'condition true → first value' : 'condition false → second value';
  }
  if (isRet) {
    out.result = { label: 'ret', value: step.ret };
    const inner = step.stack.length > 1 && frame ? `${frame.fn} returns ` : 'returns ';
    out.hint = inner + shortVal(step.ret, idx, 24);
  }
  if (!cond && !isRet && prev) {
    for (const [name, v] of Object.entries(step.vars)) {
      const old = prev.vars[name];
      if (name in prev.vars && JSON.stringify(old) === JSON.stringify(v)) continue;
      out.assigned.push({ name, value: v });
    }
    out.assigned = out.assigned.slice(0, 3);
  }
  if (!out.hint && !cond && !isRet && prev) {
    const heap = heapChange(trace, index);
    const dsu = heap ? null : dsuChange(trace, index);
    if (heap) out.hint = heapPhrase(heap.kind, heap.value, heap.swaps);
    else if (dsu) out.hint = dsuPhrase(dsu);
  }
  if (!out.hint && !cond && !isRet && prev) {
    const prevIdx = indexStep(prev);
    for (const [name, cls] of Object.entries(classifyLinear(trace))) {
      const a = name in prev.vars ? resolve(prev.vars[name], prevIdx) : undefined;
      const b = resolve(step.vars[name], idx);
      if (!isComposite(a) || a.k !== 'arr' || !isComposite(b) || b.k !== 'arr') continue;
      const change = linearOp(a.v, b.v);
      if (change) {
        out.hint = linearPhrase(cls.kind, name, change.op, shortVal(change.value, idx, 12));
        break;
      }
    }
  }
  if (!out.hint && index === trace.steps.length - 1 && trace.returned && step.stack.length <= 1) out.hint = `function ends → returns ${shortVal(trace.result, undefined, 24)}`;
  return out;
}
