import * as Babel from '@babel/standalone';
import type { Hints } from './types';

/* eslint-disable @typescript-eslint/no-explicit-any */
const babel: any = (Babel as any).transform ? Babel : (Babel as any).default;

export interface Instrumented {
  code: string;
  hints: Hints;
  fn?: string;
  params: string[];
}

export class SyntaxFailure extends Error {
  line?: number;
  constructor(message: string, line?: number) {
    super(message);
    this.line = line;
  }
}

const INDEX_METHODS = new Set(['charAt', 'charCodeAt', 'codePointAt', 'at']);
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
  const hints: Hints = { indexOf: {}, indexOfAll: {} };
  let fn: string | undefined;
  let params: string[] = [];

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

    return {
      visitor: {
        Program: {
          enter(path: any) {
            for (const stmt of path.node.body) {
              if (t.isFunctionDeclaration(stmt) && stmt.id) {
                fn = stmt.id.name;
                params = paramNames(stmt.params);
                break;
              }
              if (t.isVariableDeclaration(stmt)) {
                const d = stmt.declarations[0];
                if (d && t.isIdentifier(d.id) && (t.isFunctionExpression(d.init) || t.isArrowFunctionExpression(d.init))) {
                  fn = d.id.name;
                  params = paramNames(d.init.params);
                  break;
                }
              }
            }
          },
        },
        MemberExpression(path: any) {
          const { object, property, computed } = path.node;
          if (!computed || !t.isIdentifier(object)) return;
          const idx = indexVar(property);
          if (idx) addHint(idx, object.name);
        },
        CallExpression(path: any) {
          const c = path.node.callee;
          if (t.isMemberExpression(c) && !c.computed && t.isIdentifier(c.object) && t.isIdentifier(c.property) && INDEX_METHODS.has(c.property.name)) {
            const idx = indexVar(path.node.arguments[0]);
            if (idx) addHint(idx, c.object.name);
          }
        },
        IfStatement(path: any) {
          blockify(path.node, 'consequent');
          const alt = path.node.alternate;
          if (alt && !t.isBlockStatement(alt) && !t.isIfStatement(alt)) blockify(path.node, 'alternate');
        },
        ForStatement(path: any) {
          const n = path.node;
          blockify(n, 'body');
          const line = (n.test ?? n).loc.start.line;
          const call = snapCall(line, path.scope, n.test ? n.test.start : n.body.start);
          n.test = t.sequenceExpression([call, n.test ?? t.booleanLiteral(true)]);
        },
        WhileStatement(path: any) {
          const n = path.node;
          blockify(n, 'body');
          n.test = t.sequenceExpression([snapCall(n.test.loc.start.line, path.scope, n.test.start), n.test]);
        },
        DoWhileStatement(path: any) {
          const n = path.node;
          blockify(n, 'body');
          n.test = t.sequenceExpression([snapCall(n.test.loc.start.line, path.scope, n.test.start), n.test]);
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
            if (n.async || n.generator || !t.isBlockStatement(n.body) || !n.loc) return;
            const line = n.loc.start.line;
            const inner = t.blockStatement(n.body.body, n.body.directives);
            inner.body.unshift(t.expressionStatement(snapCall(line, path.scope, n.body.start + 1)));
            n.body = t.blockStatement([
              t.expressionStatement(t.callExpression(t.identifier('__enter'), [t.stringLiteral(fnName(path)), t.numericLiteral(line)])),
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
  return { code: out.code, hints, fn, params };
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
