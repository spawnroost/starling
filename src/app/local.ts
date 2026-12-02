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
const ACCOUNT_KEY = /^dsav\.(?:code\.|args\.|ts\.|tree$|queue$|solved$|recent$)/;

const MAX_RECENT = 10;
let guest = true;

export interface TreeNode {
  id: string;
  kind: 'file' | 'folder';
  name: string;
  parent: string | null;
  createdAt: number;
}
export interface Tree {
  nodes: TreeNode[];
  updatedAt: number;
}

export type Op =
  | { t: 'sol'; slug: string; code: string; args: string; at: number }
  | { t: 'solve'; slug: string; code: string; args: string }
  | { t: 'attempt'; slug: string; code: string; args: string; passed: boolean | null }
  | { t: 'ping'; edits: number }
  | { t: 'tree'; tree: Tree; at: number }
  | { t: 'delfile'; slug: string };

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
  /** Removes a user file's code, args and stamp. */
  clearFile: (slug: string) => {
    del(codeArea(), `dsav.code.${slug}`);
    del(codeArea(), `dsav.args.${slug}`);
    del(codeArea(), `dsav.ts.${slug}`);
  },
  /** The file tree: sessionStorage for guests, localStorage when signed in. Unvalidated; files.ts sanitizes it. */
  tree: (): Tree | null => readTree(codeArea()),
  setTree: (t: Tree) => set(codeArea(), 'dsav.tree', JSON.stringify(t)),
  guestTree: (): Tree | null => readTree('session'),
  /** Sidebar layout ({ open, w }); a UI preference, so it always lives in localStorage. */
  sidebar: () => json<{ open?: boolean; w?: number }>('dsav.sidebar', {}),
  saveSidebar: (v: { open: boolean; w: number }) => set('local', 'dsav.sidebar', JSON.stringify(v)),
  /** When the slug's code/args last changed (ms); 0 if it predates sync. */
  stamp: (slug: string) => Number(get(codeArea(), `dsav.ts.${slug}`) ?? 0) || 0,
  setStamp: (slug: string, at: number) => set(codeArea(), `dsav.ts.${slug}`, String(at)),
  /** Slugs that have saved code or args in the current mode's storage. */
  slugs: (): string[] => slugsIn(codeArea()),
  /** Everything the guest session holds. */
  guestEntries: (): Saved[] => slugsIn('session').map((slug) => ({ slug, code: get('session', `dsav.code.${slug}`), args: get('session', `dsav.args.${slug}`), stamp: Number(get('session', `dsav.ts.${slug}`) ?? 0) || 0 })),
  clearGuest: () => keys('session').filter((k) => ACCOUNT_KEY.test(k)).forEach((k) => del('session', k)),
  /** Removes every account-cached code/args/stamp/queue/solved/recent key; theme and last problem stay. */
  clearAccount: () => keys('local').filter((k) => ACCOUNT_KEY.test(k)).forEach((k) => del('local', k)),
  solved: () => json<string[]>('dsav.solved', []),
  setSolved: (v: string[]) => set('local', 'dsav.solved', JSON.stringify(v)),
  queue: () => json<Op[]>('dsav.queue', []),
  setQueue: (q: Op[]) => (q.length ? set('local', 'dsav.queue', JSON.stringify(q)) : del('local', 'dsav.queue')),
  /** Most recently opened slugs, newest first (max 10). Slugs are account-specific, so this clears with the account. */
  recent: () => {
    const v = json<unknown>('dsav.recent', []);
    return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string').slice(0, MAX_RECENT) : [];
  },
  pushRecent: (slug: string) => set('local', 'dsav.recent', JSON.stringify([slug, ...local.recent().filter((s) => s !== slug)].slice(0, MAX_RECENT))),
  problem: () => get('local', 'dsav.problem'),
  saveProblem: (slug: string) => set('local', 'dsav.problem', slug),
  theme: () => get('local', 'dsav.theme'),
  saveTheme: (t: string) => set('local', 'dsav.theme', t),
};

function readTree(a: Area): Tree | null {
  try {
    const raw = get(a, 'dsav.tree');
    const t = raw ? (JSON.parse(raw) as Partial<Tree> | null) : null;
    return t && Array.isArray(t.nodes) ? { nodes: t.nodes, updatedAt: Number(t.updatedAt) || 0 } : null;
  } catch {
    return null;
  }
}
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
