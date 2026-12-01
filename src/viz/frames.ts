import type { Step, Trace } from '../engine/types';

/** The step before `index` in the same call frame (skipping calls made in between). undefined at a frame's first step. */
export function prevInFrame(trace: Trace, index: number): Step | undefined {
  const cur = trace.steps[index];
  if (!cur) return undefined;
  for (let j = index - 1; j >= 0; j--) {
    const s = trace.steps[j];
    if (s.stack.length < cur.stack.length) return undefined; // we entered this frame after it
    if (s.stack.length === cur.stack.length) return s.stack.at(-1)?.fn === cur.stack.at(-1)?.fn ? s : undefined;
  }
  return undefined;
}

export interface HelperContext {
  /** the step is inside a helper function called by the entry function (not recursion, not a closure) */
  inHelper: boolean;
  /** step whose variables make the (dimmed) main picture */
  mainIndex: number;
  helper?: string;
}

/**
 * Inside a top-level helper the step's variables are only the helper's locals, so the main picture
 * comes from the entry function's last step. Closures that still see the outer variables, and recursion
 * of the entry function itself, are drawn as they are.
 */
export function helperContext(trace: Trace, index: number): HelperContext {
  const step = trace.steps[index];
  const none = { inHelper: false, mainIndex: index };
  if (!step || step.stack.length < 2) return none;
  const top = step.stack.at(-1)!;
  if (top.fn === trace.fn) return none;
  for (let j = index - 1; j >= 0; j--) {
    const s = trace.steps[j];
    if (s.stack.length === 1 && s.stack[0].fn === trace.fn) {
      if (Object.keys(s.vars).every((k) => k in step.vars)) return none; // closure: outer variables are visible here
      return { inHelper: true, mainIndex: j, helper: top.fn };
    }
  }
  return none;
}
