import { beforeEach, describe, expect, it, vi } from 'vitest';

class MemStorage implements Storage {
  private m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  clear = () => this.m.clear();
  getItem = (k: string) => this.m.get(k) ?? null;
  key = (i: number) => [...this.m.keys()][i] ?? null;
  removeItem = (k: string) => void this.m.delete(k);
  setItem = (k: string, v: string) => void this.m.set(k, v);
  [name: string]: unknown;
}

const ls = new MemStorage();
const ss = new MemStorage();
vi.stubGlobal('localStorage', ls);
vi.stubGlobal('sessionStorage', ss);
const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);
vi.stubGlobal('window', { addEventListener: () => {} });

const { local } = await import('./local');
const { store } = await import('./storage');
const sync = await import('./sync');
const files = await import('./files');

beforeEach(() => {
  ls.clear();
  ss.clear();
  fetchMock.mockReset();
  local.setGuest(true);
  files.reloadTree();
});

describe('guest storage', () => {
  it('keeps code and args in sessionStorage only', () => {
    store.saveCode('two-sum', 'let a = 1');
    store.saveArgs('two-sum', 'n = 3');
    expect(ss.getItem('dsav.code.two-sum')).toBe('let a = 1');
    expect(ss.getItem('dsav.args.two-sum')).toBe('n = 3');
    expect([...Array(ls.length)].map((_, i) => ls.key(i)).filter((k) => /^dsav\.(code|args|queue)/.test(k ?? ''))).toEqual([]);
    expect(store.code('two-sum')).toBe('let a = 1');
  });

  it('makes no server calls and queues nothing on edits or solves', () => {
    store.saveCode('two-sum', 'x');
    sync.markSolved('two-sum');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(ls.getItem('dsav.queue')).toBeNull();
    expect(ls.getItem('dsav.solved')).toBeNull();
  });

  it('still keeps theme and last problem in localStorage', () => {
    store.saveTheme('light');
    store.saveProblem('two-sum');
    expect(ls.getItem('dsav.theme')).toBe('light');
    expect(ls.getItem('dsav.problem')).toBe('two-sum');
  });
});

describe('account storage', () => {
  it('signed in, code is cached in localStorage', () => {
    local.setGuest(false);
    local.setCode('a', 'cached');
    expect(ls.getItem('dsav.code.a')).toBe('cached');
    expect(ss.getItem('dsav.code.a')).toBeNull();
  });

  it('clearAccount removes code/args/queue keys but keeps theme and last problem', () => {
    local.setGuest(false);
    local.setCode('a', 'c');
    local.setArgs('a', 'x = 1');
    local.setStamp('a', 5);
    local.setQueue([{ t: 'ping', edits: 1 }]);
    local.setSolved(['a']);
    local.saveTheme('light');
    local.saveProblem('a');
    local.clearAccount();
    expect(local.slugs()).toEqual([]);
    expect(ls.getItem('dsav.queue')).toBeNull();
    expect(ls.getItem('dsav.solved')).toBeNull();
    expect(ls.getItem('dsav.ts.a')).toBeNull();
    expect(ls.getItem('dsav.theme')).toBe('light');
    expect(ls.getItem('dsav.problem')).toBe('a');
  });
});

describe('sign-in / sign-out', () => {
  const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
  const user = { id: 'u', name: 'T', email: 't@t.dev' };

  it('merges the guest session into the account, then clears sessionStorage', async () => {
    store.saveCode('two-sum', 'guest code');
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/auth/sign-in/email') return ok({});
      if (url === '/api/auth/get-session') return ok({ user });
      if (url === '/api/me/progress') return ok({ solutions: [], solves: [], stats: null });
      return ok({});
    });
    expect(await sync.signInEmail('in', { name: '', email: 't@t.dev', password: 'password1' })).toBeNull();
    expect(ls.getItem('dsav.code.two-sum')).toBe('guest code');
    expect(ss.getItem('dsav.code.two-sum')).toBeNull();
    const puts = fetchMock.mock.calls.filter(([u, i]) => String(u).startsWith('/api/solutions/') && i?.method === 'PUT');
    expect(puts).toHaveLength(1);
    await sync.signOut();
  });

  it('carries the guest file tree into the account, pushes it, and queues deletes', async () => {
    const mine = files.createFile(null, { code: 'guest file', args: '' });
    expect(fetchMock).not.toHaveBeenCalled(); // guests make no server calls
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/auth/sign-in/email') return ok({});
      if (url === '/api/auth/get-session') return ok({ user });
      if (url === '/api/me/progress') return ok({ solutions: [], solves: [], stats: null, tree: { nodes: [{ id: 'f-zzzzzzzzzz', kind: 'file', name: 'server file', parent: null, createdAt: 1 }], updatedAt: 5 } });
      return ok({});
    });
    await sync.signInEmail('in', { name: '', email: 't@t.dev', password: 'password1' });
    expect(ss.getItem('dsav.tree')).toBeNull();
    expect(files.getTree().nodes.map((n) => n.id).sort()).toEqual([mine.id, 'f-zzzzzzzzzz'].sort());
    const put = fetchMock.mock.calls.find(([u, i]) => u === '/api/tree' && i?.method === 'PUT');
    expect(JSON.parse(put![1].body).nodes).toHaveLength(2);
    files.deleteItem(mine.id);
    await vi.waitFor(() => expect(fetchMock.mock.calls.some(([u, i]) => u === `/api/files/${mine.id}` && i?.method === 'DELETE')).toBe(true));
    await sync.signOut();
    expect(ls.getItem('dsav.tree')).toBeNull();
    expect(files.getTree().nodes).toEqual([]);
  });

  it('sign-out wipes the account cache from localStorage and resets to starter code', async () => {
    local.setGuest(false);
    local.setCode('two-sum', 'private');
    local.setQueue([{ t: 'ping', edits: 2 }]);
    local.saveTheme('light');
    fetchMock.mockResolvedValue(ok({}));
    await sync.signOut();
    expect(ls.getItem('dsav.code.two-sum')).toBeNull();
    expect(ls.getItem('dsav.queue')).toBeNull();
    expect(ss.getItem('dsav.code.two-sum')).toBeNull();
    expect(store.code('two-sum')).toBeNull(); // Workspace then falls back to the starter code
    expect(ls.getItem('dsav.theme')).toBe('light');
    expect(local.isGuest()).toBe(true);
  });

  it('rejects a short password before calling the server', async () => {
    const err = await sync.signInEmail('up', { name: '', email: 'a@b.c', password: 'short' });
    expect(err?.field).toBe('password');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
