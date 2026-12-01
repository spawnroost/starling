/** Pure date/streak helpers. Days are 'YYYY-MM-DD' strings in the user's own timezone. */

export function validTimezone(tz: string | undefined | null): string {
  if (!tz) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tz });
    return tz;
  } catch {
    return 'UTC';
  }
}

/** The calendar day of an instant, as seen in `tz`. */
export function dayIn(tz: string, at: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: validTimezone(tz), year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

const toUtc = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};
const DAY = 86_400_000;

export function addDays(day: string, n: number): string {
  return new Date(toUtc(day) + n * DAY).toISOString().slice(0, 10);
}

export interface Streaks {
  current: number;
  longest: number;
}

/**
 * `days` are the active days (any order, duplicates ok); `today` is the user's current day.
 * The current streak is still alive if today has no activity yet but yesterday does.
 */
export function computeStreaks(days: string[], today: string): Streaks {
  const set = new Set(days);
  if (set.size === 0) return { current: 0, longest: 0 };
  const sorted = [...set].sort();
  let longest = 1;
  let run = 1;
  for (let i = 1; i < sorted.length; i++) {
    run = toUtc(sorted[i]) - toUtc(sorted[i - 1]) === DAY ? run + 1 : 1;
    if (run > longest) longest = run;
  }
  let cursor = set.has(today) ? today : addDays(today, -1);
  let current = 0;
  while (set.has(cursor)) {
    current++;
    cursor = addDays(cursor, -1);
  }
  return { current, longest };
}
