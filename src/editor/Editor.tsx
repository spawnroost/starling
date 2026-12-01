import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { javascript } from '@codemirror/lang-javascript';
import { jsCompletions } from './completions';
import { bracketMatching, matchBrackets, HighlightStyle, indentOnInput, syntaxHighlighting } from '@codemirror/language';
import { EditorState, StateEffect, StateField } from '@codemirror/state';
import type { Range } from '@codemirror/state';
import { Decoration, drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers, WidgetType } from '@codemirror/view';
import type { DecorationSet } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { useEffect, useRef } from 'react';
import './editor.css';

export interface EditorError {
  line: number;
  message: string;
}
interface Overlay {
  line: number | null;
  error: EditorError | null;
}
const setOverlay = StateEffect.define<Overlay>();

class ErrorWidget extends WidgetType {
  constructor(readonly message: string) {
    super();
  }
  eq(o: ErrorWidget) {
    return o.message === this.message;
  }
  toDOM() {
    const el = document.createElement('div');
    el.className = 'cm-errline';
    const dot = document.createElement('span');
    dot.className = 'cm-errline__dot';
    const msg = document.createElement('span');
    msg.textContent = this.message;
    el.append(dot, msg);
    return el;
  }
}

const overlayField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(setOverlay)) continue;
      const { line, error } = e.value;
      const doc = tr.state.doc;
      const ranges: Range<Decoration>[] = [];
      if (line && line >= 1 && line <= doc.lines) ranges.push(Decoration.line({ class: 'cm-stepline' }).range(doc.line(line).from));
      if (error && error.line >= 1 && error.line <= doc.lines) {
        const l = doc.line(error.line);
        ranges.push(Decoration.line({ class: 'cm-errtext' }).range(l.from));
        // Anchor the block widget to the start of the NEXT line, not the end of this one: a block widget sitting
        // at the cursor position makes Chrome misread the next keystroke and delete the line break.
        const widget = new ErrorWidget(error.message);
        if (error.line < doc.lines) ranges.push(Decoration.widget({ widget, block: true, side: -1 }).range(doc.line(error.line + 1).from));
        else ranges.push(Decoration.widget({ widget, block: true, side: 1 }).range(l.to));
      }
      deco = Decoration.set(ranges, true);
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// Typing in front of a lone closing bracket (e.g. the function's final `}` after deleting its body)
// would drag the bracket along. Instead, push the bracket onto its own line and indent the new text.
const keepClosingBracketOnOwnLine = EditorView.inputHandler.of((view, from, to, text) => {
  if (from !== to || /^[\s})\]]/.test(text)) return false;
  const { state } = view;
  const line = state.doc.lineAt(from);
  const before = line.text.slice(0, from - line.from);
  const after = line.text.slice(from - line.from);
  if (!/^\s*$/.test(before) || !/^\s*[})\]]/.test(after)) return false;
  const bracketPos = from + after.search(/[})\]]/);
  const match = matchBrackets(state, bracketPos + 1, -1);
  const openLine = match?.end ? state.doc.lineAt(match.end.from) : null;
  const base = openLine ? /^\s*/.exec(openLine.text)![0] : before;
  const inner = base + '  ';
  view.dispatch({
    changes: { from: line.from, to: bracketPos, insert: inner + text + '\n' + base },
    selection: { anchor: line.from + inner.length + text.length },
    userEvent: 'input.type',
  });
  return true;
});

const theme = EditorView.theme({
  '&': { height: '100%', background: 'transparent', color: 'var(--text)', fontSize: '13px' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.7', overflow: 'auto' },
  '.cm-content': { padding: '8px 0 24px', caretColor: 'var(--accent)' },
  '.cm-line': { padding: '0 16px 0 4px' },
  '.cm-gutters': { background: 'transparent', border: 'none', color: 'var(--text-faint)' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 8px 0 16px', minWidth: '36px', fontSize: '12px' },
  '.cm-activeLine': { background: 'var(--bg-hover)' },
  '.cm-activeLineGutter': { background: 'transparent', color: 'var(--text-muted)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
  '.cm-selectionBackground': { background: 'var(--accent-soft) !important' },
  '&.cm-focused .cm-selectionBackground': { background: 'color-mix(in srgb, var(--accent) 28%, transparent) !important' },
  '.cm-tooltip': { background: 'var(--bg-elevated, var(--bg))', border: '1px solid var(--border-strong)', borderRadius: '8px', boxShadow: '0 8px 24px rgb(0 0 0 / 0.35)', overflow: 'hidden' },
  '.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--font-mono)', fontSize: '12.5px', maxHeight: '240px', padding: '4px' },
  '.cm-tooltip-autocomplete > ul > li': { padding: '3px 8px !important', borderRadius: '5px', color: 'var(--text)' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { background: 'var(--accent-soft)', color: 'var(--text)' },
  '.cm-completionDetail': { color: 'var(--text-faint)', fontStyle: 'normal', marginLeft: '12px' },
  '.cm-completionMatchedText': { textDecoration: 'none', color: 'var(--accent)', fontWeight: '600' },
  '.cm-completionIcon': { opacity: '0.6', width: '1.2em' },
  '.cm-matchingBracket': { background: 'var(--accent-soft)', outline: '1px solid var(--border-strong)' },
});

const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.operatorKeyword, t.modifier, t.definitionKeyword], color: 'var(--syn-keyword)' },
  { tag: [t.string, t.regexp, t.special(t.string)], color: 'var(--syn-string)' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--syn-number)' },
  { tag: [t.lineComment, t.blockComment], color: 'var(--syn-comment)', fontStyle: 'italic' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: 'var(--syn-fn)' },
  { tag: t.propertyName, color: 'var(--syn-prop)' },
  { tag: [t.typeName, t.className], color: 'var(--syn-type)' },
  { tag: [t.operator, t.punctuation, t.bracket], color: 'var(--syn-op)' },
]);

interface Props {
  value: string;
  onChange: (v: string) => void;
  activeLine: number | null;
  error: EditorError | null;
}

export function Editor({ value, onChange, activeLine, error }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightActiveLine(),
          history(),
          drawSelection(),
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          javascript(),
          jsCompletions,
          autocompletion({ activateOnTypingDelay: 60, icons: true }),
          syntaxHighlighting(highlight),
          theme,
          overlayField,
          keepClosingBracketOnOwnLine,
          EditorState.tabSize.of(2),
          keymap.of([...closeBracketsKeymap, ...completionKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
          EditorView.updateListener.of((u) => u.docChanged && onChangeRef.current(u.state.doc.toString())),
        ],
      }),
    });
    view.current = v;
    return () => v.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
  }, [value]);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const effects: StateEffect<unknown>[] = [setOverlay.of({ line: activeLine, error })];
    if (activeLine && activeLine <= v.state.doc.lines && !v.hasFocus) effects.push(EditorView.scrollIntoView(v.state.doc.line(activeLine).from, { y: 'nearest', yMargin: 40 }));
    v.dispatch({ effects });
  }, [activeLine, error, value]);

  return <div className="editor" ref={host} />;
}
