import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface ProblemMeta {
  slug: string;
  tags: string[];
}

/** Reads slug + pattern tags from the frontend's problem JSON files. Throws if the folder is missing or has no problems. */
export function loadProblemMeta(dir: string): ProblemMeta[] {
  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch (err) {
    throw new Error(`PROBLEMS_DIR "${dir}" cannot be read: ${(err as Error).message}`);
  }
  if (!files.length) throw new Error(`PROBLEMS_DIR "${dir}" contains no .json problem files`);
  return files.map((f) => {
    const p = JSON.parse(readFileSync(join(dir, f), 'utf8')) as { slug?: string; tags?: string[] };
    if (!p.slug) throw new Error(`Problem file ${f} has no slug`);
    return { slug: p.slug, tags: p.tags ?? [] };
  });
}
