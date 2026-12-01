import { ifNotIn, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { javascriptLanguage, scopeCompletionSource } from '@codemirror/lang-javascript';
import { syntaxTree } from '@codemirror/language';

// We can't know a variable's runtime type while typing, so after `x.` offer the methods DSA code uses most
// across Array / String / Map / Set, labelled by where they come from.
const methods: [string, string][] = [
  ...['push', 'pop', 'shift', 'unshift', 'slice', 'splice', 'sort', 'reverse', 'map', 'filter', 'reduce', 'forEach', 'find', 'findIndex', 'some', 'every', 'includes', 'indexOf', 'lastIndexOf', 'join', 'concat', 'fill', 'flat', 'at', 'entries', 'keys', 'values'].map((m) => [m, 'Array'] as [string, string]),
  ...['length'].map((m) => [m, 'Array / String'] as [string, string]),
  ...['charAt', 'charCodeAt', 'substring', 'split', 'toLowerCase', 'toUpperCase', 'trim', 'startsWith', 'endsWith', 'repeat', 'padStart', 'replace', 'localeCompare'].map((m) => [m, 'String'] as [string, string]),
  ...['get', 'set', 'has', 'delete', 'clear', 'size', 'forEach', 'keys', 'values', 'entries'].map((m) => [m, 'Map'] as [string, string]),
  ...['add', 'has', 'delete', 'clear', 'size', 'forEach', 'values'].map((m) => [m, 'Set'] as [string, string]),
];
type Kind = 'Array' | 'String' | 'Map' | 'Set';
function optionsFor(kind: Kind | null): Completion[] {
  const out: Completion[] = [];
  const done = new Set<string>();
  for (const [label] of methods) {
    if (done.has(label)) continue;
    const owners = methods.filter(([l]) => l === label).flatMap(([, d]) => d.split(' / '));
    if (kind && !owners.includes(kind)) continue;
    done.add(label);
    const isProp = label === 'length' || label === 'size';
    out.push({ label, detail: kind ?? [...new Set(owners)].join(' / '), type: isProp ? 'property' : 'method' });
  }
  return out;
}
const byKind = new Map<Kind | null, Completion[]>();
const optsFor = (k: Kind | null) => byKind.get(k) ?? (byKind.set(k, optionsFor(k)), byKind.get(k)!);

// Cheap static guess from the declaration: `x = new Map()`, `x = []`, `x = ''`.
function kindOf(doc: string, name: string): Kind | null {
  const esc = name.replace(/[$]/g, '\\$');
  const m = new RegExp(`\\b${esc}\\s*=\\s*(new\\s+(Map|Set|Array)\\b|\\[|['"\`])`).exec(doc);
  if (!m) return null;
  if (m[2]) return m[2] as Kind;
  return m[1] === '[' ? 'Array' : 'String';
}

function memberSource(ctx: CompletionContext): CompletionResult | null | Promise<CompletionResult | null> {
  const node = syntaxTree(ctx.state).resolveInner(ctx.pos, -1);
  const isMember = node.name === 'PropertyName' || (node.name === '.' && node.parent?.name === 'MemberExpression');
  if (!isMember) return null;
  // (javascript() already completes local variables and keywords.) Globals like Math. / Number. / Object. are handled by scopeCompletionSource.
  const obj = node.parent?.firstChild;
  const objName = obj ? ctx.state.sliceDoc(obj.from, obj.to) : '';
  if (objName in globalThis) return null;
  const word = ctx.matchBefore(/\w*/);
  return { from: word ? word.from : ctx.pos, options: optsFor(kindOf(ctx.state.doc.toString(), objName)), validFor: /^\w*$/ };
}

const noComments = ['LineComment', 'BlockComment', 'String', 'TemplateString'];

export const jsCompletions = [
  javascriptLanguage.data.of({ autocomplete: ifNotIn(noComments, scopeCompletionSource(globalThis)) }),
  javascriptLanguage.data.of({ autocomplete: ifNotIn(noComments, memberSource) }),
];
