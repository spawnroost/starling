import type { TestCase } from '../engine/cases';

// Every *.json in this folder is a problem: drop a file in and it appears in the picker.
const files = import.meta.glob('./*.json', { eager: true, import: 'default' }) as Record<string, Problem>;

export interface Problem {
  slug: string;
  title: string;
  difficulty?: string;
  tags?: string[];
  description: string;
  args: string;
  code: string;
  /** Cases for "Run tests": `expected` is a JS literal (the return value). */
  tests?: TestCase[];
}

export const problems: Problem[] = Object.values(files).sort((a, b) => a.title.localeCompare(b.title));
export const findProblem = (slug: string) => problems.find((p) => p.slug === slug) ?? problems[0];
export const isExample = (slug: string) => problems.some((p) => p.slug === slug);
