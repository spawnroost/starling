/** Binary-tree support for user code: a LeetCode-style TreeNode class and level-order array -> tree argument conversion. */

export class TreeNode {
  val: unknown;
  left: TreeNode | null;
  right: TreeNode | null;
  constructor(val: unknown = 0, left: TreeNode | null = null, right: TreeNode | null = null) {
    this.val = val;
    this.left = left;
    this.right = right;
  }
}
// bundlers may rename classes; the name is what the viewer shows
Object.defineProperty(TreeNode, 'name', { value: 'TreeNode' });

/** Globals offered to user code, unless the code declares one of the same name itself. */
export const TREE_GLOBALS = { TreeNode } as const;

export type TreeCtor = new (val: unknown) => { left: unknown; right: unknown };

/** LeetCode level-order: `[3,9,20,null,null,15,7]` (null / undefined = no node; children of missing nodes are not listed). `[]` -> null. */
export function treeFromArray(arr: unknown[], Ctor: TreeCtor = TreeNode as unknown as TreeCtor): unknown {
  if (!arr.length || arr[0] === null || arr[0] === undefined) return null;
  const root = new Ctor(arr[0]);
  const queue = [root];
  let at = 1;
  for (let q = 0; q < queue.length && at < arr.length; q++) {
    const node = queue[q];
    for (const side of ['left', 'right'] as const) {
      if (at >= arr.length) break;
      const v = arr[at++];
      if (v === null || v === undefined) continue;
      const child = new Ctor(v);
      node[side] = child;
      queue.push(child);
    }
  }
  return root;
}

/**
 * Turn array literals into trees for the params the code treats as tree roots (`hints.treeParams`).
 * `null` / `[]` -> null. Params that are linked-list heads (`listParams`) are left for the list conversion.
 */
export function prepareTreeArgs(values: unknown[], params: string[], treeParams: string[], listParams: string[] = [], Ctor?: TreeCtor): unknown[] {
  return values.map((v, i) => {
    const p = i < params.length ? params[i] : undefined;
    if (p === undefined || !treeParams.includes(p) || listParams.includes(p)) return v;
    if (v === null || v === undefined) return null;
    return Array.isArray(v) ? treeFromArray(v, Ctor) : v;
  });
}
