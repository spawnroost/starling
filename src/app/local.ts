/**
 * Raw browser storage layer. Signed out ("guest"), code/args/stamps live in sessionStorage so they
 * survive a refresh but not a closed tab. Signed in, they are cached in localStorage (and synced).
 * Queue, solved set, theme and last problem always use localStorage.
 */
type Area = 'local' | 'session';
const area = (a: Area): Storage => (a === 'local' ? localStorage : sessionStorage);
const get = (a: Area, k: string) => {
  try {
    return area(a).getItem(k);
  } catch {
    return null;
  }
};
const set = (a: Area, k: string, v: string) => {
  try {
    area(a).setItem(k, v);
  } catch {
    /* storage unavailable or full */
  }
};
const del = (a: Area, k: string) => {
  try {
    area(a).removeItem(k);
  } catch {
    /* ignore */
  }
};
const keys = (a: Area): string[] => {
  const out: string[] = [];
  try {
    const st = area(a);
    for (let i = 0; i < st.length; i++) out.push(st.key(i) ?? '');
  } catch {
    /* ignore */
  }
  return out;
};

const json = <T,>(k: string, fallback: T): T => {
  try {
    const v = get('local', k);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
};

const SLUG_KEY = /^dsav\.(?:code|args)\.(.+)$/;
const ACCOUNT_KEY = /^dsav\.(?:code\.|args\.|ts\.|queue$|solved$)/;

let guest = true;

export type Op =
  | { t: 'sol'; slug: string; code: string; args: string; at: number }
  | { t: 'solve'; slug: string; code: string; args: string }
  | { t: 'attempt'; slug: string; code: string; args: string; passed: boolean | null }
  | { t: 'ping'; edits: number };

export interface Saved {
  slug: string;
  code: string | null;
  args: string | null;
  stamp: number;
}

export const local = {
  /** Guest mode keeps code/args in sessionStorage; account mode in localStorage. */
  setGuest: (g: boolean) => void (guest = g),
  isGuest: () => guest,
  code: (slug: string) => get(codeArea(), `dsav.code.${slug}`),
  args: (slug: string) => get(codeArea(), `dsav.args.${slug}`),
  setCode: (slug: string, v: string) => set(codeArea(), `dsav.code.${slug}`, v),
  setArgs: (slug: string, v: string) => set(codeArea(), `dsav.args.${slug}`, v),
  clearCode: (slug: string) => del(codeArea(), `dsav.code.${slug}`),
  clearArgs: (slug: string) => del(codeArea(), `dsav.args.${slug}`),
  /** When the slug's code/args last changed (ms); 0 if it predates sync. */
  stamp: (slug: string) => Number(get(codeArea(), `dsav.ts.${slug}`) ?? 0) || 0,
  setStamp: (slug: string, at: number) => set(codeArea(), `dsav.ts.${slug}`, String(at)),
  /** Slugs that have saved code or args in the current mode's storage. */
  slugs: (): string[] => slugsIn(codeArea()),
  /** Everything the guest session holds. */
  guestEntries: (): Saved[] => slugsIn('session').map((slug) => ({ slug, code: get('session', `dsav.code.${slug}`), args: get('session', `dsav.args.${slug}`), stamp: Number(get('session', `dsav.ts.${slug}`) ?? 0) || 0 })),
  clearGuest: () => keys('session').filter((k) => ACCOUNT_KEY.test(k)).forEach((k) => del('session', k)),
  /** Removes every account-cached code/args/stamp/queue/solved key; theme and last problem stay. */
  clearAccount: () => keys('local').filter((k) => ACCOUNT_KEY.test(k)).forEach((k) => del('local', k)),
  solved: () => json<string[]>('dsav.solved', []),
  setSolved: (v: string[]) => set('local', 'dsav.solved', JSON.stringify(v)),
  queue: () => json<Op[]>('dsav.queue', []),
  setQueue: (q: Op[]) => (q.length ? set('local', 'dsav.queue', JSON.stringify(q)) : del('local', 'dsav.queue')),
  problem: () => get('local', 'dsav.problem'),
  saveProblem: (slug: string) => set('local', 'dsav.problem', slug),
  theme: () => get('local', 'dsav.theme'),
  saveTheme: (t: string) => set('local', 'dsav.theme', t),
};

function codeArea(): Area {
  return guest ? 'session' : 'local';
}
function slugsIn(a: Area): string[] {
  const out = new Set<string>();
  for (const k of keys(a)) {
    const m = SLUG_KEY.exec(k);
    if (m) out.add(m[1]);
  }
  return [...out];
}
