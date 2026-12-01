const tz = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return 'UTC';
  }
};

/** fetch against our own API (same origin; Vite proxies /api in dev). Throws only on network failure. */
export function api(path: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
  return fetch(path, {
    method: init.method ?? 'GET',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', 'x-timezone': tz() },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

export interface User {
  id: string;
  name: string;
  email: string;
  image?: string | null;
}
export interface Stats {
  solvedTotal: number;
  solvedSlugs: string[];
  byTag: Record<string, { solved: number; total: number }>;
  currentStreak: number;
  longestStreak: number;
  today: string;
  days: { day: string; edits: number; solves: number }[];
}
export interface Attempt {
  id: string;
  code: string;
  args: string;
  passed: boolean | null;
  createdAt: number;
}
