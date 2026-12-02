import * as Babel from '@babel/standalone';
import type { Derived, Hints } from './types';

/* eslint-disable @typescript-eslint/no-explicit-any */
const babel: any = (Babel as any).transform ? Babel : (Babel as any).default;

export interface Instrumented {
  code: string;
  hints: Hints;
  fn?: string;
  params: string[];
  /** names the user's code declares at the top level (a user-defined ListNode replaces the built-in one) */
  declared: string[];
}

export class SyntaxFailure extends Error {
  line?: number;
  constructor(message: string, line?: number) {
    super(message);
    this.line = line;
  }
}

const INDEX_METHODS = new Set(['charAt', 'charCodeAt', 'codePointAt', 'at']);
const ARRAY_OPS = new Set(['push', 'pop', 'shift', 'unshift']);
const LINK_FIELDS = new Set(['next', 'prev']);
const TREE_FIELDS = new Set(['left', 'right']);
// compound statements get no "after" snapshot; their bodies are traced instead
const NO_AFTER = new Set([
  'FunctionDeclaration', 'ClassDeclaration', 'BlockStatement', 'IfStatement', 'ForStatement',
  'WhileStatement', 'DoWhileStatement', 'ForInStatement', 'ForOfStatement', 'TryStatement',
  'SwitchStatement', 'LabeledStatement', 'BreakStatement', 'ContinueStatement', 'ThrowStatement',
  'EmptyStatement', 'ReturnStatement',
]);

function cleanMessage(e: any): { message: string; line?: number } {
  const line: number | undefined = e?.loc?.line;
  const message = String(e?.message ?? e).split('\n')[0].replace(/^unknown: /, '').replace(/\s*\(\d+:\d+\)\s*$/, '');
  return { message, line };
}

/**
 * Rewrite user code so that every statement reports a snapshot through
 * __t(line, () => ({...vars})), loop tests report each iteration, returns report
 * their value through __ret, and functions maintain a call stack via __enter/__exit.
 */
export function instrument(source: string): Instrumented {
  const hints: Hints = { indexOf: {}, indexOfAll: {}, derived: {}, moves: {}, ops: {}, popInWhile: {}, nodeParams: [], indexedBy: {}, treeParams: [], indexOf2D: {}, deps: {}, depsAt: {}, heapVars: [], fns: [], lowbit: [], bitVars: [], bitMasks: {}, bitShifts: {}, nestedLoops: false, recursive: [], rangeFns: [] };
  let fn: string | undefined;
  let params: string[] = [];
  let declared: string[] = [];
  const linkReads = new Set<string>(); // identifiers `.next` / `.prev` is read or written on
  const treeReads = new Set<string>(); // identifiers `.left` / `.right` is read or written on
  const fnParams = new Map<string, string[]>(); // every named function -> its param names
  const calls: [string, (string | null)[]][] = []; // `dfs(root, 0)` -> ['dfs', ['root', null]]
  const aliases: [string, string][] = []; // `cur = head` -> ['cur', 'head']
  const takenFrom = new Map<string, string>(); // `top = stack.at(-1)` -> top: stack

  const plugin = ({ types: t }: any) => {
    const addHint = (idx: string, arr: string) => {
      hints.indexOf[idx] ??= arr;
      const all = (hints.indexOfAll[idx] ??= []);
      if (!all.includes(arr)) all.push(arr);
    };
    const indexVar = (n: any): string | null => {
      if (!n) return null;
      if (t.isIdentifier(n)) return n.name;
      if (t.isBinaryExpression(n) && (n.operator === '+' || n.operator === '-')) {
        if (t.isIdentifier(n.left) && t.isNumericLiteral(n.right)) return n.left.name;
        if (n.operator === '+' && t.isNumericLiteral(n.left) && t.isIdentifier(n.right)) return n.right.name;
      }
      return null;
    };

    const indexOffset = (n: any): number => {
      if (t.isBinaryExpression(n) && t.isNumericLiteral(n.right) && t.isIdentifier(n.left)) return n.operator === '-' ? -n.right.value : n.right.value;
      if (t.isBinaryExpression(n) && n.operator === '+' && t.isNumericLiteral(n.left)) return n.left.value;
      return 0;
    };
    /** a grid index: `r`, `r + 1`, or `r + dr` (the base variable is the pointer, the other part a step) */
    const indexVar2D = (n: any): string | null => {
      const v = indexVar(n);
      if (v) return v;
      if (t.isBinaryExpression(n) && (n.operator === '+' || n.operator === '-') && t.isIdentifier(n.left)) return n.left.name;
      return null;
    };
    /** `X[i][j]` / `X[i]` -> X and its index expressions (outermost last); null when not such a chain on a plain identifier */
    const indexChain = (n: any): { root: string; idxs: any[] } | null => {
      const idxs: any[] = [];
      let cur = n;
      while (t.isMemberExpression(cur) && cur.computed) {
        idxs.unshift(cur.property);
        cur = cur.object;
      }
      return t.isIdentifier(cur) && idxs.length ? { root: cur.name, idxs } : null;
    };
    /** `dp[i][j] = f(dp[i-1][j], dp[i][j-1])`: the cells of the same array read relative to the one written */
    const recordDeps = (path: any) => {
      const left = indexChain(path.node.left);
      if (!left || left.idxs.length > 2) return;
      const vars = left.idxs.map((x: any) => indexVar(x));
      if (vars.some((v: string | null) => !v)) return;
      const lefts = left.idxs.map(indexOffset);
      const found: number[][] = [];
      path.get('right').traverse({
        MemberExpression(p: any) {
          const c = indexChain(p.node);
          if (!c || c.root !== left.root || c.idxs.length !== left.idxs.length) return;
          const off = c.idxs.map((x: any, k: number) => (indexVar(x) === vars[k] ? indexOffset(x) - lefts[k] : null));
          if (off.some((o: number | null) => o === null) || off.every((o: number | null) => o === 0)) return;
          if (!found.some((f) => f.join() === off.join())) found.push(off as number[]);
        },
      });
      if (!found.length) return;
      const all = (hints.deps![left.root] ??= []);
      for (const f of found) if (!all.some((a) => a.join() === f.join())) all.push(f);
      const line = path.getStatementParent()?.node.loc?.start.line;
      if (typeof line === 'number') {
        const at = ((hints.depsAt![left.root] ??= {})[line] ??= []);
        for (const f of found) if (!at.some((a) => a.join() === f.join())) at.push(f);
      }
    };
    const text = (n: any) => source.slice(n.start, n.end);
    /** `arr[i]`, `arr[i].toLowerCase()`, `s.charAt(i)`, `Number(s[i])`: where does the value come from? */
    const derivedOf = (init: any): Derived | null => {
      let n = init;
      for (let guard = 0; n && guard < 8; guard++) {
        if (t.isParenthesizedExpression(n) || t.isTSNonNullExpression?.(n)) n = n.expression;
        else if (t.isMemberExpression(n) && n.computed && t.isIdentifier(n.object)) {
          const idx = indexVar(n.property);
          return idx ? { array: n.object.name, index: idx, offset: indexOffset(n.property), expr: text(n.property) } : null;
        } else if (t.isMemberExpression(n)) n = n.object;
        else if (t.isCallExpression(n) && t.isMemberExpression(n.callee)) {
          const c = n.callee;
          if (t.isIdentifier(c.object) && !c.computed && t.isIdentifier(c.property) && INDEX_METHODS.has(c.property.name)) {
            const idx = indexVar(n.arguments[0]);
            return idx ? { array: c.object.name, index: idx, offset: indexOffset(n.arguments[0]), expr: text(n.arguments[0]) } : null;
          }
          n = c.object;
        } else if (t.isCallExpression(n) && t.isIdentifier(n.callee) && ['Number', 'String', 'parseInt', 'parseFloat', 'Boolean'].includes(n.callee.name)) n = n.arguments[0];
        else return null;
      }
      return null;
    };
    const addDerived = (name: string, init: any) => {
      if (name in hints.derived!) return;
      const d = derivedOf(init);
      if (d) hints.derived![name] = d;
    };
    const addMove = (name: string, dir: 'up' | 'down') => {
      const m = (hints.moves![name] ??= { up: false, down: false });
      m[dir] = true;
    };
    const condMeta = (kind: string, test: any, extra: Record<string, unknown> = {}) => {
      const line = test.loc.start.line;
      const meta: Record<string, unknown> = { line, kind, ...extra };
      if (test.loc.end.line === line) meta.range = [test.loc.start.column, test.loc.end.column];
      return t.valueToNode(meta);
    };
    /** __c(meta, test, thunk?): evaluates to the test's value and reports it as a step (thunk) or with the next step. */
    const condCall = (kind: string, test: any, scope: any, withStep: boolean, extra?: Record<string, unknown>) =>
      t.callExpression(t.identifier('__c'), [condMeta(kind, test, extra), test, ...(withStep ? [thunk(scope, test.start)] : [])]);

    const visibleNames = (scope: any, pos: number): string[] => {
      const all = scope.getAllBindings();
      const out: string[] = [];
      for (const name of Object.keys(all)) {
        if (name.startsWith('__')) continue;
        const b = all[name];
        if (b.kind === 'hoisted' || b.kind === 'module' || b.kind === 'local') continue;
        if ((b.kind === 'let' || b.kind === 'const') && typeof b.identifier.start === 'number' && b.identifier.start >= pos) continue;
        out.push(name);
      }
      // declaration order (params first) keeps the variable list stable
      return out.sort((a, b) => (all[a].identifier.start ?? 0) - (all[b].identifier.start ?? 0));
    };
    const thunk = (scope: any, pos: number) =>
      t.arrowFunctionExpression(
        [],
        t.objectExpression(visibleNames(scope, pos).map((n) => t.objectProperty(t.stringLiteral(n), t.identifier(n)))),
      );
    const snapCall = (line: number, scope: any, pos: number) =>
      t.callExpression(t.identifier('__t'), [t.numericLiteral(line), thunk(scope, pos)]);

    const fnName = (path: any): string => {
      const n = path.node;
      if (n.id?.name) return n.id.name;
      if (n.key?.name) return n.key.name;
      const p = path.parent;
      if (t.isVariableDeclarator(p) && t.isIdentifier(p.id)) return p.id.name;
      if (t.isAssignmentExpression(p) && t.isIdentifier(p.left)) return p.left.name;
      if (t.isObjectProperty(p) && t.isIdentifier(p.key)) return p.key.name;
      return '(anonymous)';
    };
    const paramNames = (ps: any[]) =>
      ps.map((p) => (t.isIdentifier(p) ? p.name : t.isAssignmentPattern(p) && t.isIdentifier(p.left) ? p.left.name : t.isRestElement(p) && t.isIdentifier(p.argument) ? p.argument.name : '_'));

    const blockify = (node: any, key: string) => {
      if (node[key] && !t.isBlockStatement(node[key])) node[key] = t.blockStatement([node[key]]);
    };

    /** the variable a stack/queue-ish read comes from: `stack[stack.length - 1]`, `st.at(-1)`, `dq.pop()`, or an alias of one */
    const linearSource = (n: any): string | null => {
      if (!n) return null;
      if (t.isIdentifier(n)) return takenFrom.get(n.name) ?? null;
      if (t.isMemberExpression(n) && n.computed && t.isIdentifier(n.object)) return n.object.name;
      if (t.isCallExpression(n) && t.isMemberExpression(n.callee) && !n.callee.computed && t.isIdentifier(n.callee.object) && t.isIdentifier(n.callee.property) && ['at', 'pop', 'shift'].includes(n.callee.property.name))
        return n.callee.object.name;
      return null;
    };
    const noteAlias = (name: string, value: any) => {
      if (t.isIdentifier(value)) aliases.push([name, value.name]);
      // `queue = [root]` and `node = queue.shift()` pass nodes through a container
      if (t.isArrayExpression(value)) for (const e of value.elements) if (t.isIdentifier(e)) aliases.push([name, e.name]);
      const src = linearSource(value);
      if (src && !t.isIdentifier(value)) {
        takenFrom.set(name, src);
        if (t.isCallExpression(value)) aliases.push([name, src]);
      }
    };
    /** `heap = new MinHeap()` / `pq = new PriorityQueue(...)` / `h = new MyHeap()` */
    const noteHeapVar = (name: string, value: any) => {
      if (t.isNewExpression(value) && t.isIdentifier(value.callee) && /^(MinHeap|MaxHeap|PriorityQueue)$|heap|priority/i.test(value.callee.name) && !hints.heapVars!.includes(name)) hints.heapVars!.push(name);
    };
    /** bitwise operators: which variables are bit operands, `i & -i`, `n & mask`, `n & (1 << k)` */
    const BIT_OPS = new Set(['&', '|', '^', '<<', '>>', '>>>']);
    const bitOperand = (name: string) => !hints.bitVars!.includes(name) && hints.bitVars!.push(name);
    const noteBinary = (n: any) => {
      if (!BIT_OPS.has(n.operator)) return;
      const shift = n.operator.length >= 2 && n.operator[0] === n.operator[1] && n.operator !== '&&';
      if (t.isIdentifier(n.left)) bitOperand(n.left.name);
      if (t.isIdentifier(n.right) && !shift) bitOperand(n.right.name);
      if (n.operator !== '&') return;
      const negOf = (x: any) => (t.isUnaryExpression(x, { operator: '-' }) && t.isIdentifier(x.argument) ? x.argument.name : null);
      for (const [a, b] of [[n.left, n.right], [n.right, n.left]]) {
        const v = negOf(b);
        if (v && t.isIdentifier(a) && a.name === v && !hints.lowbit!.includes(v)) hints.lowbit!.push(v);
      }
      const one = (x: any) => (t.isBinaryExpression(x, { operator: '<<' }) && t.isNumericLiteral(x.left, { value: 1 }) && t.isIdentifier(x.right) ? x.right.name : null);
      for (const [a, b] of [[n.left, n.right], [n.right, n.left]]) {
        const k = one(b);
        if (k && t.isIdentifier(a)) hints.bitShifts![a.name] ??= k;
      }
      if (t.isIdentifier(n.left) && t.isIdentifier(n.right)) {
        const mask = /mask/i.test(n.right.name) ? n.right.name : /mask/i.test(n.left.name) ? n.left.name : null;
        if (mask) hints.bitMasks![mask] ??= mask === n.right.name ? n.left.name : n.right.name;
      }
    };
    const noteLinkRead = (n: any) => {
      if (n.computed || !t.isIdentifier(n.object) || !t.isIdentifier(n.property)) return;
      if (LINK_FIELDS.has(n.property.name)) linkReads.add(n.object.name);
      else if (TREE_FIELDS.has(n.property.name)) treeReads.add(n.object.name);
    };

    return {
      visitor: {
        Program: {
          enter(path: any) {
            declared = Object.keys(path.scope.bindings);
            // Entry point = a top-level function that no other function calls (helpers like isChar() are
            // called by the main one). Ties keep source order, so a lone function still works as before.
            const cands: { name: string; params: string[] }[] = [];
            for (const stmt of path.node.body) {
              if (t.isFunctionDeclaration(stmt) && stmt.id) cands.push({ name: stmt.id.name, params: paramNames(stmt.params) });
              else if (t.isVariableDeclaration(stmt)) {
                for (const d of stmt.declarations) {
                  if (t.isIdentifier(d.id) && (t.isFunctionExpression(d.init) || t.isArrowFunctionExpression(d.init)))
                    cands.push({ name: d.id.name, params: paramNames(d.init.params) });
                }
              }
            }
            const names = new Set(cands.map((c) => c.name));
            const calledByOthers = new Set<string>();
            path.traverse({
              CallExpression(p: any) {
                const callee = p.node.callee;
                if (!t.isIdentifier(callee) || !names.has(callee.name)) return;
                // Which top-level function is this call inside? Self-recursion doesn't make it a helper.
                const top = p.findParent((q: any) => q.parentPath?.isProgram());
                let owner: string | undefined;
                if (t.isFunctionDeclaration(top?.node)) owner = top.node.id?.name;
                else if (t.isVariableDeclaration(top?.node)) {
                  const decl = p.findParent((q: any) => q.isVariableDeclarator() && q.parentPath === top);
                  owner = decl && t.isIdentifier(decl.node.id) ? decl.node.id.name : undefined;
                }
                if (owner !== callee.name) calledByOthers.add(callee.name);
              },
            });
            const pick = cands.find((c) => !calledByOthers.has(c.name)) ?? cands[0];
            if (pick) {
              fn = pick.name;
              params = pick.params;
            }
          },
        },
        VariableDeclarator(path: any) {
          const { id, init } = path.node;
          if (t.isIdentifier(id) && init) {
            addDerived(id.name, init);
            noteAlias(id.name, init);
            noteHeapVar(id.name, init);
          }
        },
        BinaryExpression(path: any) {
          noteBinary(path.node);
        },
        UnaryExpression(path: any) {
          const { operator, argument } = path.node;
          if (operator === '~' && t.isIdentifier(argument)) bitOperand(argument.name);
        },
        Loop(path: any) {
          const up = path.findParent((p: any) => p.isLoop() || p.isFunction());
          if (up && up.isLoop()) hints.nestedLoops = true;
        },
        AssignmentExpression(path: any) {
          const { left, right, operator } = path.node;
          if (/^(&|\||\^|<<|>>|>>>)=$/.test(operator) && t.isIdentifier(left)) {
            bitOperand(left.name);
            if (t.isIdentifier(right) && !operator.startsWith('<<') && !operator.startsWith('>>')) bitOperand(right.name);
          }
          if (t.isMemberExpression(left) && left.computed) recordDeps(path);
          if (!t.isIdentifier(left)) return;
          if (operator === '=') {
            addDerived(left.name, right);
            noteAlias(left.name, right);
            noteHeapVar(left.name, right);
            if (t.isBinaryExpression(right) && (right.operator === '+' || right.operator === '-') && (t.isNumericLiteral(right.right) || t.isNumericLiteral(right.left)))
              addMove(left.name, right.operator === '+' ? 'up' : 'down');
          } else if (operator === '+=') addMove(left.name, 'up');
          else if (operator === '-=') addMove(left.name, 'down');
        },
        UpdateExpression(path: any) {
          const { argument, operator } = path.node;
          if (t.isIdentifier(argument)) addMove(argument.name, operator === '++' ? 'up' : 'down');
        },
        ConditionalExpression(path: any) {
          const n = path.node;
          if (!n.test.loc || !path.getFunctionParent()) return;
          n.test = condCall('ternary', n.test, path.scope, false);
        },
        MemberExpression(path: any) {
          noteLinkRead(path.node);
          const { object, property, computed } = path.node;
          // `g[r][c]`: r indexes the rows of g, c its columns
          if (computed && t.isMemberExpression(object) && object.computed && t.isIdentifier(object.object)) {
            const grid = object.object.name;
            const rv = indexVar2D(object.property);
            const cv = indexVar2D(property);
            if (rv) hints.indexOf2D![rv] ??= { grid, axis: 'row' };
            if (cv) hints.indexOf2D![cv] ??= { grid, axis: 'col' };
          }
          if (!computed || !t.isIdentifier(object)) return;
          const idx = indexVar(property);
          if (idx) addHint(idx, object.name);
          const src = linearSource(property);
          if (src && src !== object.name) {
            const all = (hints.indexedBy![src] ??= []);
            if (!all.includes(object.name)) all.push(object.name);
          }
        },
        OptionalMemberExpression(path: any) {
          noteLinkRead(path.node);
        },
        CallExpression(path: any) {
          const c = path.node.callee;
          // `queue.push(root)`: the container now holds whatever is pushed
          if (t.isMemberExpression(c) && !c.computed && t.isIdentifier(c.object) && t.isIdentifier(c.property) && (c.property.name === 'push' || c.property.name === 'unshift'))
            for (const a of path.node.arguments) if (t.isIdentifier(a)) aliases.push([c.object.name, a.name]);
          if (t.isIdentifier(c)) calls.push([c.name, path.node.arguments.map((a: any) => (t.isIdentifier(a) ? a.name : null))]);
          if (t.isMemberExpression(c) && !c.computed && t.isIdentifier(c.object) && t.isIdentifier(c.property)) {
            const method = c.property.name;
            if (INDEX_METHODS.has(method)) {
              const idx = indexVar(path.node.arguments[0]);
              if (idx) addHint(idx, c.object.name);
            }
            if (ARRAY_OPS.has(method)) {
              const ops = (hints.ops![c.object.name] ??= []);
              if (!ops.includes(method)) ops.push(method);
              if ((method === 'pop' || method === 'shift') && path.findParent((p: any) => p.isWhileStatement() || p.isDoWhileStatement())) hints.popInWhile![c.object.name] = true;
            }
          }
        },
        IfStatement(path: any) {
          const test = path.node.test;
          if (test.loc && path.getFunctionParent()) path.node.test = condCall('if', test, path.scope, true, { hasElse: !!path.node.alternate });
          blockify(path.node, 'consequent');
          const alt = path.node.alternate;
          if (alt && !t.isBlockStatement(alt) && !t.isIfStatement(alt)) blockify(path.node, 'alternate');
        },
        ForStatement(path: any) {
          const n = path.node;
          blockify(n, 'body');
          if (n.test) n.test = condCall('loop', n.test, path.scope, true);
          else n.test = t.sequenceExpression([snapCall(n.loc.start.line, path.scope, n.body.start), t.booleanLiteral(true)]);
        },
        WhileStatement(path: any) {
          const n = path.node;
          blockify(n, 'body');
          n.test = condCall('loop', n.test, path.scope, true);
        },
        DoWhileStatement(path: any) {
          const n = path.node;
          blockify(n, 'body');
          n.test = condCall('loop', n.test, path.scope, true);
        },
        'ForInStatement|ForOfStatement'(path: any) {
          const n = path.node;
          blockify(n, 'body');
          n.body.body.unshift(t.expressionStatement(snapCall(n.loc.start.line, path.scope, n.body.start + 1)));
        },
        Function: {
          enter(path: any) {
            const n = path.node;
            if (t.isArrowFunctionExpression(n) && !t.isBlockStatement(n.body)) {
              const loc = n.body.loc;
              path.ensureBlock();
              if (loc && n.body.body[0]) n.body.body[0].loc = loc;
            }
          },
          exit(path: any) {
            const n = path.node;
            const named = fnName(path);
            if (named !== '(anonymous)' && !fnParams.has(named)) fnParams.set(named, paramNames(n.params));
            if (named !== '(anonymous)' && !hints.recursive!.includes(named)) {
              let self = false;
              path.traverse({
                CallExpression(p: any) {
                  const c = p.node.callee;
                  if ((t.isIdentifier(c) && c.name === named) || (t.isMemberExpression(c) && !c.computed && t.isThisExpression(c.object) && t.isIdentifier(c.property) && c.property.name === named)) self = true;
                },
              });
              if (self) {
                hints.recursive!.push(named);
                const ps = paramNames(n.params);
                const at = (re: RegExp, not: number[] = []) => ps.findIndex((x, i) => re.test(x) && !not.includes(i));
                const node = at(/^(node|idx|index|i|p|pos|o|k|treeIdx|ni|cur)$/i);
                const lo = at(/^(l|lo|left|start|s|tl|lb|from|nl)$/i, [node]);
                const hi = at(/^(r|hi|right|end|e|tr|rb|to|nr)$/i, [node, lo]);
                if (node >= 0 && lo >= 0 && hi >= 0) hints.rangeFns!.push({ fn: named, params: ps, node, lo, hi });
              }
            }
            if (n.async || n.generator || !t.isBlockStatement(n.body) || !n.loc) return;
            const line = n.loc.start.line;
            const inner = t.blockStatement(n.body.body, n.body.directives);
            inner.body.unshift(t.expressionStatement(snapCall(line, path.scope, n.body.start + 1)));
            n.body = t.blockStatement([
              t.expressionStatement(t.callExpression(t.identifier('__enter'), [
                t.stringLiteral(fnName(path)),
                t.numericLiteral(line),
                t.arrayExpression(paramNames(n.params).map((p) => (p === '_' ? t.identifier('undefined') : t.identifier(p)))),
              ])),
              t.tryStatement(inner, null, t.blockStatement([t.expressionStatement(t.callExpression(t.identifier('__exit'), []))])),
            ]);
          },
        },
        Statement(path: any) {
          const n = path.node;
          if (!n.loc) return; // synthesized by us
          const parent = path.parentPath;
          if (!parent.isBlockStatement() && !parent.isSwitchCase()) return;
          if (!path.getFunctionParent()) return; // top-level statements are not traced
          const line = n.loc.start.line;
          if (t.isReturnStatement(n)) {
            const call = t.callExpression(t.identifier('__ret'), [
              t.numericLiteral(line),
              n.argument ?? t.identifier('undefined'),
              thunk(path.scope, n.start),
            ]);
            path.replaceWith(t.returnStatement(call));
            return;
          }
          if (NO_AFTER.has(n.type)) return;
          path.insertAfter(t.expressionStatement(snapCall(line, path.scope, n.end)));
        },
      },
    };
  };

  let out: any;
  try {
    out = babel.transform(source, {
      plugins: [plugin],
      sourceType: 'script',
      retainLines: true,
      comments: false,
      configFile: false,
      babelrc: false,
      sourceMaps: false,
    });
  } catch (e) {
    const { message, line } = cleanMessage(e);
    throw new SyntaxFailure(message, line);
  }
  // passing a value on (`dfs(root, 0)`) counts as an alias of the callee's param (`root` is what `node.left` is read on in `dfs(node, depth)`)
  for (const [callee, argNames] of calls) {
    const ps = fnParams.get(callee);
    if (ps) argNames.forEach((a, i) => a && ps[i] && ps[i] !== '_' && aliases.push([ps[i], a]));
  }
  // params the code treats as linked-list nodes / tree roots, following `cur = head` aliases to a fixpoint
  const closure = (seed: Set<string>) => {
    const reads = new Set(seed);
    for (let grew = true; grew; ) {
      grew = false;
      for (const [a, b] of aliases) if (reads.has(a) && !reads.has(b)) grew = !!reads.add(b);
    }
    return params.filter((p) => reads.has(p));
  };
  hints.fns = [...fnParams.keys()];
  hints.nodeParams = closure(linkReads);
  hints.treeParams = closure(treeReads);
  return { code: out.code, hints, fn, params, declared };
}

/** Parse the args bar ("numbers = [2,7], target = 9") into names and values. */
export function parseArgs(src: string): { names: string[]; values: unknown[] } {
  const text = src.trim();
  if (!text) return { names: [], values: [] };
  try {
    const ast = babel.transform(`let ${text};`, { ast: true, code: false, configFile: false, babelrc: false }).ast;
    const decl = ast.program.body[0];
    const names: string[] = decl.declarations.map((d: any) => {
      if (d.id.type !== 'Identifier' || !d.init) throw new Error('not simple');
      return d.id.name;
    });
    const values = new Function(`let ${text}; return [${names.join(',')}];`)() as unknown[];
    return { names, values };
  } catch {
    // fall back to a bare literal list: [2,7,11], 9
    const values = new Function(`return [${text}];`)() as unknown[];
    return { names: values.map((_, i) => `arg${i + 1}`), values };
  }
}
