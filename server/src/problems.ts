import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface ProblemMeta {
  slug: string;
  tags: string[];
}

/** Reads slug + pattern tags from the frontend's problem JSON files. */
export function loadProblemMeta(dir: string): ProblemMeta[] {
  try {
    return readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as { slug: string; tags?: string[] })
      .map((p) => ({ slug: p.slug, tags: p.tags ?? [] }));
  } catch {
    return [];
  }
}
