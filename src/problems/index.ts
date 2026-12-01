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
}

export const SCRATCH: Problem = {
  slug: 'scratch',
  title: 'Scratch',
  description: 'Free scratch pad. Define a function, set its arguments below, and watch it run.',
  args: 'nums = [3, 1, 2], k = 2',
  code: `function maxWindowSum(nums, k) {
  let sum = 0;
  for (let i = 0; i < k; i++) sum += nums[i];
  let best = sum;

  for (let i = k; i < nums.length; i++) {
    sum += nums[i] - nums[i - k];
    best = Math.max(best, sum);
  }
  return best;
}
`,
};

export const problems: Problem[] = Object.values(files).sort((a, b) => a.title.localeCompare(b.title));
export const allProblems: Problem[] = [...problems, SCRATCH];
export const findProblem = (slug: string) => allProblems.find((p) => p.slug === slug) ?? problems[0];
