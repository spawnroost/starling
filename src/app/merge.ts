/** Pure merge rules for syncing local solutions with the server. */
export interface Entry {
  code: string;
  args: string;
  updatedAt: number;
}

export interface MergePlan {
  /** Slugs whose local version should be sent to the server. */
  push: string[];
  /** Slugs whose server version should replace the local one. */
  pull: string[];
}

/** Per slug: only on one side -> copy it over; both differ -> the newer `updatedAt` wins (the server wins a tie). */
export function mergeSolutions(local: Record<string, Entry>, server: Record<string, Entry>): MergePlan {
  const push: string[] = [];
  const pull: string[] = [];
  for (const slug of new Set([...Object.keys(local), ...Object.keys(server)])) {
    const l = local[slug];
    const s = server[slug];
    if (l && !s) push.push(slug);
    else if (s && !l) pull.push(slug);
    else if (l && s && (l.code !== s.code || l.args !== s.args)) {
      if (l.updatedAt > s.updatedAt) push.push(slug);
      else pull.push(slug);
    }
  }
  return { push, pull };
}

/** Solved problems known only locally go up; the union is what the UI shows. */
export function mergeSolved(local: string[], server: string[]): { push: string[]; all: string[] } {
  const s = new Set(server);
  return { push: local.filter((x) => !s.has(x)), all: [...new Set([...local, ...server])] };
}
