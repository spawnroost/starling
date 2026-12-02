import { useSyncExternalStore } from 'react';
import { findProblem, isExample, type Problem } from '../problems';
import { local, type Tree, type TreeNode } from './local';

export type { Tree, TreeNode };

export const MAX_NAME = 120;
export const FILE_SLUG = /^f-[a-z0-9]{10}$/;
export const isFileSlug = (s: string) => FILE_SLUG.test(s);

export const NEW_FILE_TEMPLATE = `// Write a function, set its input below, and watch it run.
function solve(nums) {
  let total = 0;
  for (const n of nums) total += n;
  return total;
}
`;
export const NEW_FILE_ARGS = 'nums = [3, 1, 2]';

/* ---------- pure tree helpers ---------- */

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** `f-` + 10 random [a-z0-9] for a file, `d-` + 10 for a folder. */
export function newId(kind: TreeNode['kind']): string {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return (kind === 'file' ? 'f-' : 'd-') + [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join('');
}

const NODE_ID = /^[fd]-[a-z0-9]{10}$/;

/** Folders first, then by name. */
export const childrenOf = (nodes: TreeNode[], parent: string | null): TreeNode[] =>
  nodes.filter((n) => n.parent === parent).sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) : a.kind === 'folder' ? -1 : 1));

/** Ids below `id` (not including it). Safe on malformed (cyclic) data. */
export function descendantIds(nodes: TreeNode[], id: string): Set<string> {
  const out = new Set<string>();
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop();
    for (const n of nodes) {
      if (n.parent === cur && !out.has(n.id) && n.id !== id) {
        out.add(n.id);
        stack.push(n.id);
      }
    }
  }
  return out;
}

/** A node may move into a folder (or the root, `null`) unless that folder is itself or one of its descendants. */
export function canMove(nodes: TreeNode[], id: string, to: string | null): boolean {
  const node = nodes.find((n) => n.id === id);
  if (!node) return false;
  if (to === null) return true;
  if (to === id) return false;
  if (nodes.find((n) => n.id === to)?.kind !== 'folder') return false;
  return !descendantIds(nodes, id).has(to);
}

export const cleanName = (raw: string) => raw.trim().slice(0, MAX_NAME).trim();

/** `base`, or `base 2`, `base 3`... so that no sibling in `parent` (other than `ignoreId`) has the same name. */
export function uniqueName(nodes: TreeNode[], parent: string | null, base = 'untitled', ignoreId?: string): string {
  const taken = new Set(nodes.filter((n) => n.parent === parent && n.id !== ignoreId).map((n) => n.name));
  const root = cleanName(base) || 'untitled';
  if (!taken.has(root)) return root;
  for (let i = 2; ; i++) {
    const suffix = ` ${i}`;
    const name = root.slice(0, MAX_NAME - suffix.length) + suffix;
    if (!taken.has(name)) return name;
  }
}

export function addNode(nodes: TreeNode[], kind: TreeNode['kind'], parent: string | null, name?: string, now = Date.now()): { nodes: TreeNode[]; node: TreeNode } {
  const node: TreeNode = { id: newId(kind), kind, name: uniqueName(nodes, parent, name), parent, createdAt: now };
  return { nodes: [...nodes, node], node };
}

/** An empty or whitespace-only name leaves the node as it is. */
export function renameNode(nodes: TreeNode[], id: string, raw: string): TreeNode[] {
  const node = nodes.find((n) => n.id === id);
  const base = cleanName(raw);
  if (!node || !base) return nodes;
  const name = uniqueName(nodes, node.parent, base, id);
  return name === node.name ? nodes : nodes.map((n) => (n.id === id ? { ...n, name } : n));
}

/** Returns the same array when nothing changes and `null` when the move is not allowed. */
export function moveNode(nodes: TreeNode[], id: string, to: string | null): TreeNode[] | null {
  if (!canMove(nodes, id, to)) return null;
  const node = nodes.find((n) => n.id === id);
  if (!node || node.parent === to) return nodes;
  const name = uniqueName(nodes, to, node.name, id);
  return nodes.map((n) => (n.id === id ? { ...n, parent: to, name } : n));
}

/** Removes a node and everything below it. */
export function removeNode(nodes: TreeNode[], id: string): { nodes: TreeNode[]; removed: TreeNode[] } {
  const gone = descendantIds(nodes, id);
  gone.add(id);
  return { nodes: nodes.filter((n) => !gone.has(n.id)), removed: nodes.filter((n) => gone.has(n.id)) };
}

/** Drops malformed nodes and duplicate ids, re-roots orphans and breaks cycles. */
export function sanitize(raw: unknown): TreeNode[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const nodes: TreeNode[] = [];
  for (const r of raw as Partial<TreeNode>[]) {
    if (!r || typeof r.id !== 'string' || !NODE_ID.test(r.id) || seen.has(r.id)) continue;
    const kind = r.id.startsWith('f-') ? 'file' : 'folder';
    const name = typeof r.name === 'string' ? cleanName(r.name) : '';
    if (!name) continue;
    seen.add(r.id);
    nodes.push({ id: r.id, kind, name, parent: typeof r.parent === 'string' ? r.parent : null, createdAt: Number(r.createdAt) || 0 });
  }
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const n of nodes) if (n.parent !== null && byId.get(n.parent)?.kind !== 'folder') n.parent = null;
  for (const n of nodes) {
    const walked = new Set<string>([n.id]);
    for (let cur = n.parent; cur; cur = byId.get(cur)?.parent ?? null) {
      if (walked.has(cur)) {
        n.parent = null;
        break;
      }
      walked.add(cur);
    }
  }
  return nodes;
}

/** Union by id; on a clash `base` wins. Used when a guest session's tree joins an account's. */
export function mergeTrees(base: TreeNode[], extra: TreeNode[]): TreeNode[] {
  const have = new Set(base.map((n) => n.id));
  return sanitize([...base, ...extra.filter((n) => !have.has(n.id))]);
}

/* ---------- store ---------- */

/** What the tree store tells the sync layer (bound by sync.ts, so this file never imports it). */
export interface FilesSink {
  tree: (t: Tree) => void;
  delFile: (slug: string) => void;
  edit: (slug: string) => void;
}
let sink: FilesSink = { tree: () => {}, delFile: () => {}, edit: () => {} };
export const bindFilesSink = (s: FilesSink) => void (sink = s);

const EMPTY: Tree = { nodes: [], updatedAt: 0 };
let current: Tree = EMPTY;
let loaded = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function readLocal(): Tree {
  const t = local.tree();
  return t ? { nodes: sanitize(t.nodes), updatedAt: t.updatedAt } : EMPTY;
}
export function getTree(): Tree {
  if (!loaded) {
    current = readLocal();
    loaded = true;
  }
  return current;
}
/** Re-reads the tree from the current storage area (after switching between guest and account mode). */
export function reloadTree() {
  current = readLocal();
  loaded = true;
  emit();
}
/** Adopts a tree that came from the server: stored as is, nothing is queued. */
export function setTreeFromServer(t: Tree) {
  current = { nodes: sanitize(t.nodes), updatedAt: t.updatedAt };
  loaded = true;
  local.setTree(current);
  emit();
}
/** Stores a locally changed tree and tells sync. */
export function commitTree(nodes: TreeNode[]) {
  current = { nodes, updatedAt: Math.max(Date.now(), getTree().updatedAt + 1) };
  loaded = true;
  local.setTree(current);
  sink.tree(current);
  emit();
}
export const useTree = () => useSyncExternalStore((cb) => (listeners.add(cb), () => void listeners.delete(cb)), getTree);

/* ---------- operations ---------- */

export function createFile(parent: string | null, seed?: { name?: string; code: string; args: string }): TreeNode {
  const { nodes, node } = addNode(getTree().nodes, 'file', parent, seed?.name);
  if (seed) {
    local.setCode(node.id, seed.code);
    local.setArgs(node.id, seed.args);
    sink.edit(node.id);
  }
  commitTree(nodes);
  return node;
}

export function createFolder(parent: string | null): TreeNode {
  const { nodes, node } = addNode(getTree().nodes, 'folder', parent);
  commitTree(nodes);
  return node;
}

export function renameItem(id: string, name: string) {
  const nodes = renameNode(getTree().nodes, id, name);
  if (nodes !== getTree().nodes) commitTree(nodes);
}

/** False when the move is not allowed (a folder into itself or its own descendant). */
export function moveItem(id: string, to: string | null): boolean {
  const nodes = moveNode(getTree().nodes, id, to);
  if (!nodes) return false;
  if (nodes !== getTree().nodes) commitTree(nodes);
  return true;
}

/** Deletes recursively. Local code/args are cleared and each file's server copy is queued for deletion. Returns the removed file slugs. */
export function deleteItem(id: string): string[] {
  const { nodes, removed } = removeNode(getTree().nodes, id);
  if (nodes.length === getTree().nodes.length) return [];
  const slugs = removed.filter((n) => n.kind === 'file').map((n) => n.id);
  commitTree(nodes);
  for (const slug of slugs) {
    local.clearFile(slug);
    sink.delFile(slug);
  }
  return slugs;
}

/** Copies an example (with its current code and input) into a new file at the top of "My files". */
export function copyExample(slug: string): TreeNode | null {
  if (!isExample(slug)) return null;
  const p = findProblem(slug);
  return createFile(null, { name: p.title, code: local.code(slug) ?? p.code, args: local.args(slug) ?? p.args });
}

/** The old free scratch pad becomes a normal file called "Scratch". */
export function migrateScratch() {
  const code = local.code('scratch');
  const args = local.args('scratch');
  if (code === null && args === null) return;
  createFile(null, { name: 'Scratch', code: code ?? NEW_FILE_TEMPLATE, args: args ?? NEW_FILE_ARGS });
  local.clearFile('scratch');
}

/** A built-in example, or a node of the user's tree shaped like one. Unknown slugs fall back to the first example. */
export function resolveProblem(slug: string): Problem {
  if (isFileSlug(slug)) {
    const node = getTree().nodes.find((n) => n.id === slug && n.kind === 'file');
    if (node) return { slug, title: node.name, description: '', args: NEW_FILE_ARGS, code: NEW_FILE_TEMPLATE };
  }
  return findProblem(slug);
}
