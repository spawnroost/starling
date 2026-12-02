import { Check, FileCode, FlaskConical, Search } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Kbd } from '../design';
import { problems } from '../problems';
import { useTree, type TreeNode } from './files';
import { search, type Result, type SearchItem } from './search';
import { store } from './storage';

export const isMac = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform);
/** Tooltip hint for the quick-open shortcut. */
export const QUICK_OPEN_KBD = isMac ? '⌘P' : 'Ctrl+P';
/** True for the quick-open shortcut (⌘P on Mac, Ctrl+P elsewhere). */
export const isQuickOpenKey = (e: KeyboardEvent) => e.key.toLowerCase() === 'p' && !e.shiftKey && !e.altKey && (isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey);

function folderPath(nodes: TreeNode[], n: TreeNode): string {
  const parts: string[] = [];
  for (let p = n.parent ? nodes.find((x) => x.id === n.parent) : undefined; p; p = p.parent ? nodes.find((x) => x.id === p!.parent) : undefined) parts.unshift(p.name);
  return parts.join('/');
}

function buildItems(nodes: TreeNode[]): SearchItem[] {
  const files: SearchItem[] = nodes
    .filter((n) => n.kind === 'file')
    .map((n) => ({ id: n.id, kind: 'file' as const, name: n.name, path: folderPath(nodes, n), code: () => store.code(n.id) }))
    .sort((a, b) => (a.path ?? '').localeCompare(b.path ?? '') || a.name.localeCompare(b.name));
  const examples: SearchItem[] = problems.map((p) => ({ id: p.slug, kind: 'example' as const, name: p.title, tags: p.tags, difficulty: p.difficulty, code: () => store.code(p.slug) ?? p.code }));
  return [...files, ...examples];
}

function Highlight({ text, hits }: { text: string; hits: number[] }) {
  if (!hits.length) return <>{text}</>;
  const on = new Set(hits);
  const out: React.ReactNode[] = [];
  for (let i = 0; i < text.length; ) {
    const mark = on.has(i);
    let j = i;
    while (j < text.length && on.has(j) === mark) j++;
    out.push(mark ? <mark key={i} className="qo__hit">{text.slice(i, j)}</mark> : text.slice(i, j));
    i = j;
  }
  return <>{out}</>;
}

export function QuickOpen({ solved, onOpen, onClose }: { solved: ReadonlySet<string>; onOpen: (slug: string) => void; onClose: () => void }) {
  const { nodes } = useTree();
  const uid = useId();
  const listId = `${uid}-list`;
  const optId = (i: number) => `${uid}-opt-${i}`;
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [recent] = useState(() => store.recent());
  const items = useMemo(() => buildItems(nodes), [nodes]);
  const results = useMemo(() => search(items, query, recent), [items, query, recent]);
  const cur = Math.min(active, Math.max(0, results.length - 1));

  // Focus the field, and give focus back to wherever it was (editor, button) when the palette closes.
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();
    return () => {
      if (prev?.isConnected) prev.focus();
    };
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`#${CSS.escape(optId(cur))}`)?.scrollIntoView({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur, results]);

  const choose = (r: Result | undefined) => {
    if (!r) return;
    onOpen(r.item.id);
    onClose();
  };
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const n = results.length;
    if (e.key === 'ArrowDown' && n) setActive((cur + 1) % n);
    else if (e.key === 'ArrowUp' && n) setActive((cur - 1 + n) % n);
    else if (e.key === 'Enter' && !e.nativeEvent.isComposing) choose(results[cur]);
    else if (e.key === 'Tab') e.preventDefault();
    else return;
    if (e.key !== 'Tab') e.preventDefault();
  };

  return createPortal(
    <div className="overlay qo" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Quick open"
        className="sheet sheet--center qo__sheet"
        onMouseDown={(e) => e.target !== inputRef.current && e.preventDefault()} // keep focus in the field
      >
        <div className="qo__bar">
          <Search aria-hidden className="qo__searchicon" />
          <input
            ref={inputRef}
            className="qo__input"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={results.length ? optId(cur) : undefined}
            aria-label="Search files and examples"
            placeholder="Search files and examples"
            spellCheck={false}
            autoComplete="off"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKey}
          />
          <Kbd>Esc</Kbd>
        </div>
        <div ref={listRef} id={listId} role="listbox" aria-label="Results" className="qo__list">
          {results.map((r, i) => (
            <div
              key={r.item.id}
              id={optId(i)}
              role="option"
              aria-selected={i === cur}
              className={`qo__row${i === cur ? ' qo__row--on' : ''}`}
              onMouseMove={() => i !== cur && setActive(i)}
              onClick={() => choose(r)}
            >
              <div className="qo__main">
                {r.item.kind === 'example' ? <FlaskConical aria-hidden className="qo__icon" /> : <FileCode aria-hidden className="qo__icon" />}
                <span className="qo__name">
                  <Highlight text={r.item.name} hits={r.nameHits} />
                </span>
                {r.sub.text && (
                  <span className="qo__sub">
                    <Highlight text={r.sub.text} hits={r.sub.hits} />
                  </span>
                )}
                {solved.has(r.item.id) && <Check aria-label="Solved" className="sb__solved" />}
                {r.item.difficulty && <span className={`badge badge--${r.item.difficulty.toLowerCase()}`}>{r.item.difficulty}</span>}
              </div>
              {r.snippet && (
                <div className="qo__snip">
                  <span className="qo__ln">{r.snippet.line}</span>
                  <Highlight text={r.snippet.text} hits={r.snippet.hits} />
                </div>
              )}
            </div>
          ))}
          {!results.length && <p className="qo__empty">No matches</p>}
        </div>
        <p role="status" className="qo__sr">{results.length} {results.length === 1 ? 'result' : 'results'}</p>
      </div>
    </div>,
    document.body,
  );
}
