import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TreeNode } from './local';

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

const f = await import('./files');
const { local } = await import('./local');

const node = (id: string, name: string, parent: string | null = null): TreeNode => ({ id, kind: id.startsWith('d-') ? 'folder' : 'file', name, parent, createdAt: 1 });
const A = 'd-aaaaaaaaaa';
const B = 'd-bbbbbbbbbb';
const C = 'd-cccccccccc';
const F1 = 'f-1111111111';
const F2 = 'f-2222222222';

describe('pure tree helpers', () => {
  it('newId follows the id format', () => {
    expect(f.newId('file')).toMatch(/^f-[a-z0-9]{10}$/);
    expect(f.newId('folder')).toMatch(/^d-[a-z0-9]{10}$/);
    expect(f.newId('file')).not.toBe(f.newId('file'));
  });

  it('uniqueName numbers clashes within one folder only', () => {
    const nodes = [node(F1, 'untitled'), node(F2, 'untitled 2'), node(A, 'x'), node('f-3333333333', 'untitled', A)];
    expect(f.uniqueName(nodes, null)).toBe('untitled 3');
    expect(f.uniqueName(nodes, A)).toBe('untitled 2');
    expect(f.uniqueName(nodes, B)).toBe('untitled');
    expect(f.uniqueName(nodes, null, 'untitled', F1)).toBe('untitled'); // ignoring itself
  });

  it('childrenOf lists folders first, then names', () => {
    const nodes = [node(F1, 'b'), node(A, 'z'), node(F2, 'a'), node(B, 'y')];
    expect(f.childrenOf(nodes, null).map((n) => n.id)).toEqual([B, A, F2, F1]);
  });

  it('canMove rejects a folder into itself or a descendant', () => {
    const nodes = [node(A, 'a'), node(B, 'b', A), node(C, 'c', B), node(F1, 'f', C)];
    expect(f.canMove(nodes, A, A)).toBe(false);
    expect(f.canMove(nodes, A, B)).toBe(false);
    expect(f.canMove(nodes, A, C)).toBe(false);
    expect(f.canMove(nodes, C, A)).toBe(true);
    expect(f.canMove(nodes, A, null)).toBe(true);
    expect(f.canMove(nodes, C, F1)).toBe(false); // a file is not a folder
    expect(f.moveNode(nodes, A, C)).toBeNull();
    expect(f.moveNode(nodes, A, null)).toBe(nodes); // already there
    expect(f.moveNode(nodes, F1, null)?.find((n) => n.id === F1)?.parent).toBeNull();
  });

  it('moveNode renames on a clash in the target folder', () => {
    const nodes = [node(A, 'a'), node(F1, 'x'), node(F2, 'x', A)];
    expect(f.moveNode(nodes, F1, A)?.find((n) => n.id === F1)?.name).toBe('x 2');
  });

  it('renameNode trims, ignores empty names and dedupes', () => {
    const nodes = [node(F1, 'one'), node(F2, 'two')];
    expect(f.renameNode(nodes, F1, '   ')).toBe(nodes);
    expect(f.renameNode(nodes, F1, ' one ')).toBe(nodes);
    expect(f.renameNode(nodes, F1, 'two').find((n) => n.id === F1)?.name).toBe('two 2');
    expect(f.renameNode(nodes, F1, 'x'.repeat(300)).find((n) => n.id === F1)?.name).toHaveLength(f.MAX_NAME);
  });

  it('removeNode takes the whole subtree', () => {
    const nodes = [node(A, 'a'), node(B, 'b', A), node(F1, 'f', B), node(F2, 'g')];
    const r = f.removeNode(nodes, A);
    expect(r.nodes.map((n) => n.id)).toEqual([F2]);
    expect(r.removed.map((n) => n.id).sort()).toEqual([A, B, F1].sort());
  });

  it('sanitize drops junk, re-roots orphans and breaks cycles', () => {
    const out = f.sanitize([node(A, 'a', B), node(B, 'b', A), node(F1, 'f', 'd-zzzzzzzzzz'), node(F2, 'file', F1), { id: 'bad' }, null, node(F1, 'dup'), { ...node(C, ' '), name: ' ' }]);
    expect(out.map((n) => n.id).sort()).toEqual([A, B, F1, F2].sort());
    expect(out.find((n) => n.id === F1)?.parent).toBeNull();
    expect(out.find((n) => n.id === F2)?.parent).toBeNull(); // parent is a file
    expect(out.filter((n) => n.parent !== null).length).toBeLessThan(2); // one edge of the A/B cycle is cut
    expect(f.sanitize('nope')).toEqual([]);
  });

  it('mergeTrees unions by id and the base wins', () => {
    const merged = f.mergeTrees([node(F1, 'mine')], [node(F1, 'theirs'), node(F2, 'new')]);
    expect(merged.map((n) => [n.id, n.name])).toEqual([[F1, 'mine'], [F2, 'new']]);
  });
});

describe('tree store', () => {
  const sink = { tree: vi.fn(), delFile: vi.fn(), edit: vi.fn() };
  beforeEach(() => {
    ls.clear();
    ss.clear();
    local.setGuest(true);
    f.reloadTree();
    Object.values(sink).forEach((m) => m.mockReset());
    f.bindFilesSink(sink);
  });

  it('creates files and folders, stores the tree in sessionStorage for guests and tells sync', () => {
    const d = f.createFolder(null);
    const file = f.createFile(d.id);
    expect(f.getTree().nodes.map((n) => n.id)).toEqual([d.id, file.id]);
    expect(file.parent).toBe(d.id);
    expect(JSON.parse(ss.getItem('dsav.tree')!).nodes).toHaveLength(2);
    expect(ls.getItem('dsav.tree')).toBeNull();
    expect(sink.tree).toHaveBeenCalledTimes(2);
    expect(f.resolveProblem(file.id)).toMatchObject({ slug: file.id, title: 'untitled', description: '', code: f.NEW_FILE_TEMPLATE });
  });

  it('delete is recursive, clears local code and queues server deletes', () => {
    const d = f.createFolder(null);
    const a = f.createFile(d.id, { code: 'a', args: '' });
    const b = f.createFile(null, { code: 'b', args: '' });
    expect(local.code(a.id)).toBe('a');
    expect(f.deleteItem(d.id)).toEqual([a.id]);
    expect(f.getTree().nodes.map((n) => n.id)).toEqual([b.id]);
    expect(local.code(a.id)).toBeNull();
    expect(local.code(b.id)).toBe('b');
    expect(sink.delFile).toHaveBeenCalledWith(a.id);
    expect(sink.delFile).toHaveBeenCalledTimes(1);
    expect(f.resolveProblem(a.id).slug).not.toBe(a.id); // falls back to the first example
  });

  it('refuses to move a folder into its own descendant', () => {
    const a = f.createFolder(null);
    const b = f.createFolder(a.id);
    expect(f.moveItem(a.id, b.id)).toBe(false);
    expect(f.moveItem(b.id, null)).toBe(true);
    expect(f.getTree().nodes.find((n) => n.id === b.id)?.parent).toBeNull();
  });

  it('copies an example with its current code and input', () => {
    const slug = f.resolveProblem('').slug;
    local.setCode(slug, 'edited');
    const n = f.copyExample(slug)!;
    expect(local.code(n.id)).toBe('edited');
    expect(sink.edit).toHaveBeenCalledWith(n.id);
    expect(f.copyExample(n.id)).toBeNull(); // only examples can be copied
  });

  it('migrates the old scratch pad into a "Scratch" file once', () => {
    local.setCode('scratch', 'old scratch');
    local.setArgs('scratch', 'a = 1');
    f.migrateScratch();
    const n = f.getTree().nodes.find((x) => x.name === 'Scratch')!;
    expect(local.code(n.id)).toBe('old scratch');
    expect(local.args(n.id)).toBe('a = 1');
    expect(local.code('scratch')).toBeNull();
    f.migrateScratch();
    expect(f.getTree().nodes.filter((x) => x.name.startsWith('Scratch'))).toHaveLength(1);
  });

  it('account mode keeps the tree in localStorage and clearAccount wipes it', () => {
    local.setGuest(false);
    f.reloadTree();
    f.createFile(null);
    expect(ls.getItem('dsav.tree')).not.toBeNull();
    local.clearAccount();
    expect(ls.getItem('dsav.tree')).toBeNull();
  });
});
