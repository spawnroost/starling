import { useSyncExternalStore } from 'react';
import { api, type Attempt, type Stats, type User } from './api';
import { bindFilesSink, commitTree, getTree, mergeTrees, migrateScratch, reloadTree, resolveProblem, sanitize, setTreeFromServer } from './files';
import { local, type Op, type Tree } from './local';
import { mergeSolutions, mergeSolved, type Entry } from './merge';

const DEBOUNCE_MS = 1500;
const IDLE_SNAPSHOT_MS = 30_000;
const PING_EVERY_MS = 60_000;
const RETRY_MS = 30_000;

export const GUEST_LOCK = 'Sign in to keep history and progress';

export type SyncStatus = 'local' | 'syncing' | 'synced' | 'offline';
export interface SyncState {
  ready: boolean;
  user: User | null;
  status: SyncStatus;
  solved: ReadonlySet<string>;
  stats: Stats | null;
  /** Bumped when a merge replaced local code, so open editors reload it. */
  pullRev: number;
}

let state: SyncState = { ready: false, user: null, status: 'local', solved: new Set(), stats: null, pullRev: 0 };
const listeners = new Set<() => void>();
const patch = (p: Partial<SyncState>) => {
  state = { ...state, ...p };
  listeners.forEach((l) => l());
};

const saveTimers = new Map<string, ReturnType<typeof setTimeout>>();
const idleTimers = new Map<string, ReturnType<typeof setTimeout>>();
const lastSnapshot = new Map<string, string>();
let pendingEdits = 0;
let lastPing = 0;
let flushing = false;
let retry: ReturnType<typeof setTimeout> | undefined;

const entryOf = (slug: string): Entry => {
  const p = resolveProblem(slug);
  return { code: local.code(slug) ?? p.code, args: local.args(slug) ?? p.args, updatedAt: local.stamp(slug) };
};

function enqueue(op: Op) {
  let q = local.queue();
  if (op.t === 'sol') q = q.filter((o) => !(o.t === 'sol' && o.slug === op.slug)); // newest write per slug replaces older ones
  if (op.t === 'tree') q = q.filter((o) => o.t !== 'tree'); // the newest tree replaces older ones
  if (op.t === 'ping') {
    const prev = q.find((o) => o.t === 'ping');
    if (prev && prev.t === 'ping') {
      prev.edits = Math.min(100, prev.edits + op.edits);
      local.setQueue(q);
      return;
    }
  }
  q.push(op);
  local.setQueue(q);
}

async function send(op: Op): Promise<Response> {
  switch (op.t) {
    case 'sol':
      return api(`/api/solutions/${op.slug}`, { method: 'PUT', body: { code: op.code, args: op.args, updatedAt: op.at } });
    case 'solve':
      return api(`/api/solves/${op.slug}`, { method: 'POST', body: { code: op.code, args: op.args } });
    case 'attempt':
      return api(`/api/attempts/${op.slug}`, { method: 'POST', body: { code: op.code, args: op.args, passed: op.passed } });
    case 'ping':
      return api('/api/activity/ping', { method: 'POST', body: { edits: op.edits } });
    case 'tree':
      return api('/api/tree', { method: 'PUT', body: { nodes: op.tree.nodes, updatedAt: op.at } });
    case 'delfile':
      return api(`/api/files/${op.slug}`, { method: 'DELETE' });
  }
}

/** Sends queued writes in order. A network failure or 5xx keeps them for later; other 4xx drops that write. */
export async function flush(): Promise<void> {
  if (flushing || !state.user) return;
  flushing = true;
  try {
    for (;;) {
      const q = local.queue();
      if (!q.length) break;
      let res: Response;
      try {
        res = await send(q[0]);
      } catch {
        return scheduleRetry();
      }
      if (res.status === 401) {
        endSession(true); // session expired: keep this tab's work as guest code
        return;
      }
      if (res.status >= 500 || res.status === 429) return scheduleRetry();
      // Remove only the op we sent (the queue may have been changed meanwhile).
      const cur = local.queue();
      const i = cur.findIndex((o) => JSON.stringify(o) === JSON.stringify(q[0]));
      if (i >= 0) cur.splice(i, 1);
      local.setQueue(cur);
    }
    if (state.status !== 'synced') patch({ status: 'synced' });
  } finally {
    flushing = false;
  }
}

function scheduleRetry() {
  patch({ status: 'offline' });
  clearTimeout(retry);
  retry = setTimeout(() => void flush(), RETRY_MS);
}

async function fetchStats(): Promise<Stats | null> {
  try {
    const res = await api('/api/stats');
    return res.ok ? ((await res.json()) as Stats) : null;
  } catch {
    return null;
  }
}

/** Tree: the newer `updatedAt` wins (the server wins a tie). After a guest sign-in the two trees are unioned instead, so neither side's files are lost. */
function mergeTree(server: Tree | null, guestJoined: boolean) {
  const mine = getTree();
  if (!server) {
    if (mine.nodes.length || mine.updatedAt) enqueue({ t: 'tree', tree: mine, at: mine.updatedAt });
  } else if (guestJoined) {
    commitTree(mergeTrees(mine.nodes, sanitize(server.nodes)));
  } else if (server.updatedAt >= mine.updatedAt) {
    setTreeFromServer(server);
  } else {
    enqueue({ t: 'tree', tree: mine, at: mine.updatedAt });
  }
}

/** Local -> server merge (per slug, newer wins), then adopt the server's solved set. */
async function merge(guestJoined = false) {
  patch({ status: 'syncing' });
  let res: Response;
  try {
    res = await api('/api/me/progress');
  } catch {
    return scheduleRetry();
  }
  if (!res.ok) return scheduleRetry();
  const data = (await res.json()) as { solutions: (Entry & { slug: string })[]; solves: { slug: string }[]; stats: Stats; tree?: Tree | null };
  const server: Record<string, Entry> = Object.fromEntries(data.solutions.map((s) => [s.slug, { code: s.code, args: s.args, updatedAt: s.updatedAt }]));
  const mine: Record<string, Entry> = Object.fromEntries(local.slugs().map((s) => [s, entryOf(s)]));
  if (data.tree) {
    // The account already has a file tree, so its old `scratch` pad was migrated (maybe on another device): do not bring it back.
    delete server.scratch;
    delete mine.scratch;
  }
  mergeTree(data.tree ?? null, guestJoined);
  const plan = mergeSolutions(mine, server);
  for (const slug of plan.pull) {
    local.setCode(slug, server[slug].code);
    local.setArgs(slug, server[slug].args);
    local.setStamp(slug, server[slug].updatedAt);
  }
  for (const slug of plan.push) enqueue({ t: 'sol', slug, ...mine[slug], at: mine[slug].updatedAt || Date.now() });
  const solved = mergeSolved([...new Set([...local.solved(), ...state.solved])], data.solves.map((s) => s.slug));
  for (const slug of solved.push) enqueue({ t: 'solve', slug, ...entryOf(slug) });
  local.setSolved(solved.all);
  migrateScratch();
  patch({ solved: new Set(solved.all), stats: data.stats, pullRev: plan.pull.length ? state.pullRev + 1 : state.pullRev });
  await flush();
}

async function loadSession() {
  let user: User | null = null;
  try {
    const res = await api('/api/auth/get-session');
    if (res.ok) user = ((await res.json()) as { user?: User } | null)?.user ?? null;
  } catch {
    /* server unreachable: stay local */
  }
  if (user) {
    const guestJoined = adoptGuest();
    reloadTree();
    patch({ user, ready: true, status: 'syncing' });
    await merge(guestJoined);
  } else {
    local.setGuest(true);
    reloadTree();
    migrateScratch();
    patch({ user: null, ready: true, status: 'local' });
  }
}

/** Switches to account mode and moves this tab's guest code into the account cache (newer stamp wins). Returns true if the guest had a file tree. */
function adoptGuest(): boolean {
  const guest = local.guestEntries();
  const guestTree = local.guestTree();
  local.setGuest(false);
  for (const g of guest) {
    if (g.stamp && g.stamp < local.stamp(g.slug)) continue;
    if (g.code !== null) local.setCode(g.slug, g.code);
    if (g.args !== null) local.setArgs(g.slug, g.args);
    local.setStamp(g.slug, g.stamp || Date.now());
  }
  let joined = false;
  if (guestTree && sanitize(guestTree.nodes).length) {
    // Union by id into the account's cached tree; merge() then reconciles it with the server's.
    const mine = local.tree();
    local.setTree({ nodes: mergeTrees(sanitize(mine?.nodes), sanitize(guestTree.nodes)), updatedAt: Date.now() });
    joined = true;
  }
  local.clearGuest();
  return joined;
}

/** Back to guest mode. `keep` carries this tab's code over (expired session); otherwise it is wiped (sign-out). */
function endSession(keep: boolean) {
  for (const t of [...saveTimers.values(), ...idleTimers.values()]) clearTimeout(t);
  saveTimers.clear();
  idleTimers.clear();
  clearTimeout(retry);
  lastSnapshot.clear();
  pendingEdits = 0;
  const carryTree = keep ? local.tree() : null;
  const carry = keep ? local.slugs().map((slug) => ({ slug, code: local.code(slug), args: local.args(slug), stamp: local.stamp(slug) })) : [];
  local.clearAccount();
  local.clearGuest();
  local.setGuest(true);
  for (const c of carry) {
    if (c.code !== null) local.setCode(c.slug, c.code);
    if (c.args !== null) local.setArgs(c.slug, c.args);
    local.setStamp(c.slug, c.stamp);
  }
  if (carryTree) local.setTree(carryTree);
  reloadTree();
  patch({ user: null, status: 'local', stats: null, solved: new Set(), pullRev: state.pullRev + 1 });
}

let started = false;
export function startSync() {
  if (started) return;
  started = true;
  void loadSession();
  window.addEventListener('online', () => void flush());
  window.addEventListener('pagehide', () => {
    // Persist any write still waiting out its debounce; it is sent on the next visit.
    if (state.user) for (const slug of saveTimers.keys()) queueSolution(slug);
  });
}

/** A user file was deleted: forget its pending writes, then delete its server copy. */
function dropFile(slug: string) {
  clearTimeout(saveTimers.get(slug));
  clearTimeout(idleTimers.get(slug));
  saveTimers.delete(slug);
  idleTimers.delete(slug);
  lastSnapshot.delete(slug);
  local.setQueue(local.queue().filter((o) => !((o.t === 'sol' || o.t === 'attempt') && o.slug === slug)));
  if (!state.user) return;
  enqueue({ t: 'delfile', slug });
  void flush();
}

bindFilesSink({
  tree: (tree) => {
    if (!state.user) return;
    enqueue({ t: 'tree', tree, at: tree.updatedAt });
    void flush();
  },
  delFile: dropFile,
  edit: (slug) => noteEdit(slug),
});

function queueSolution(slug: string) {
  const e = entryOf(slug);
  enqueue({ t: 'sol', slug, code: e.code, args: e.args, at: e.updatedAt || Date.now() });
}

/** Called after every local edit of a problem's code or args. */
export function noteEdit(slug: string) {
  local.setStamp(slug, Date.now());
  if (!state.user) return;

  clearTimeout(saveTimers.get(slug));
  saveTimers.set(
    slug,
    setTimeout(() => {
      saveTimers.delete(slug);
      queueSolution(slug);
      void flush();
    }, DEBOUNCE_MS),
  );

  clearTimeout(idleTimers.get(slug));
  idleTimers.set(
    slug,
    setTimeout(() => {
      idleTimers.delete(slug);
      const e = entryOf(slug);
      if (lastSnapshot.get(slug) === e.code) return;
      lastSnapshot.set(slug, e.code);
      enqueue({ t: 'attempt', slug, code: e.code, args: e.args, passed: null });
      void flush();
    }, IDLE_SNAPSHOT_MS),
  );

  pendingEdits++;
  const now = Date.now();
  if (now - lastPing >= PING_EVERY_MS) {
    lastPing = now;
    enqueue({ t: 'ping', edits: Math.min(pendingEdits, 100) });
    pendingEdits = 0;
  }
}

/** Records the result of a "Run tests" run in the attempt history (signed-in only). Call `markSolved` too when it passed. */
export function recordAttempt(slug: string, passed: boolean) {
  if (!state.user) return;
  const e = entryOf(slug);
  enqueue({ t: 'attempt', slug, code: e.code, args: e.args, passed });
  void flush();
}

/** Call when every test case passes. Signed out it only ticks the problem for this page view; uploaded on sign-in. */
export function markSolved(slug: string) {
  const solved = new Set(state.solved);
  solved.add(slug);
  patch({ solved });
  if (!state.user) return; // guests: the tick lasts until the page is closed, nothing is stored
  local.setSolved([...solved]);
  const e = entryOf(slug);
  lastSnapshot.set(slug, e.code);
  enqueue({ t: 'solve', slug, code: e.code, args: e.args });
  void flush().then(async () => patch({ stats: (await fetchStats()) ?? state.stats }));
}

export async function refreshStats() {
  if (!state.user) return;
  await flush();
  const stats = await fetchStats();
  if (stats) patch({ stats });
}

export async function loadAttempts(slug: string): Promise<Attempt[] | null> {
  if (!state.user) return null;
  await flush();
  try {
    const res = await api(`/api/attempts/${slug}`);
    return res.ok ? ((await res.json()) as { attempts: Attempt[] }).attempts : null;
  } catch {
    return null;
  }
}

export interface AuthError {
  field: 'email' | 'password' | 'form';
  message: string;
}
export const MIN_PASSWORD = 8;

const AUTH_ERRORS: Record<string, AuthError> = {
  INVALID_EMAIL_OR_PASSWORD: { field: 'password', message: 'Wrong email or password.' },
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: { field: 'email', message: 'An account with this email already exists. Sign in instead.' },
  USER_ALREADY_EXISTS: { field: 'email', message: 'An account with this email already exists. Sign in instead.' },
  PASSWORD_TOO_SHORT: { field: 'password', message: `Password must be at least ${MIN_PASSWORD} characters.` },
  INVALID_EMAIL: { field: 'email', message: 'Enter a valid email address.' },
};

/** Email + password sign-in / sign-up. Returns an error to show inline, or null on success. */
export async function signInEmail(mode: 'in' | 'up', f: { name: string; email: string; password: string }): Promise<AuthError | null> {
  if (mode === 'up' && f.password.length < MIN_PASSWORD) return AUTH_ERRORS.PASSWORD_TOO_SHORT;
  try {
    const res = await api(mode === 'in' ? '/api/auth/sign-in/email' : '/api/auth/sign-up/email', {
      method: 'POST',
      body: mode === 'in' ? { email: f.email, password: f.password } : { name: f.name.trim() || f.email.split('@')[0], email: f.email, password: f.password },
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { message?: string; code?: string } | null;
      if (res.status === 429) return { field: 'form', message: 'Too many attempts. Try again in a minute.' };
      return AUTH_ERRORS[body?.code ?? ''] ?? { field: 'form', message: body?.message ?? 'Something went wrong. Try again.' };
    }
  } catch {
    return { field: 'form', message: "Can't reach the server. Check your connection." };
  }
  await loadSession();
  return null;
}

export async function signOut() {
  try {
    await api('/api/auth/sign-out', { method: 'POST', body: {} });
  } catch {
    /* ignore */
  }
  endSession(false);
}

export const useSync = () => useSyncExternalStore((cb) => (listeners.add(cb), () => void listeners.delete(cb)), () => state);
