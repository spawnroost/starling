import type { Problem } from '../problems';

/** Name and parameter count of the first function in a problem's starter code. */
export function starterSignature(code: string): { name: string; count: number } | null {
  const decl = /function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(([^)]*)\)/.exec(code);
  const arrow = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\(([^)]*)\)|([A-Za-z_$][\w$]*))\s*=>/.exec(code);
  const pick = [decl, arrow].filter((m): m is RegExpExecArray => !!m).sort((a, b) => a.index - b.index)[0];
  if (!pick) return null;
  const params = pick[2] ?? pick[3] ?? '';
  return { name: pick[1], count: params.split(',').filter((p) => p.trim()).length };
}

/** True when the code's entry function is not the one the selected example starts with. The user's own files never mismatch. */
export function mismatchesProblem(problem: Pick<Problem, 'slug' | 'code'>, entry: { fn?: string; params: string[] } | null | undefined): boolean {
  if (problem.slug === 'scratch' || /^f-/.test(problem.slug) || !entry?.fn) return false;
  const sig = starterSignature(problem.code);
  return !!sig && (sig.name !== entry.fn || sig.count !== entry.params.length);
}
