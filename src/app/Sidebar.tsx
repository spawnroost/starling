import { Check, ChevronRight, FileCode, FilePlus, Folder, FolderOpen, FolderPlus, Pencil, Search, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button, IconButton, Modal } from '../design';
import { problems, type Problem } from '../problems';
import { QUICK_OPEN_KBD } from './QuickOpen';
import { canMove, childrenOf, createFile, createFolder, deleteItem, descendantIds, MAX_NAME, moveItem, renameItem, useTree, type TreeNode } from './files';
import { store } from './storage';

const MIN_W = 160;
const MAX_W = 420;
const DEFAULT_W = 220;
const clampW = (w: number) => Math.min(MAX_W, Math.max(MIN_W, Math.round(w) || DEFAULT_W));

/** Open/closed and width of the sidebar, remembered in localStorage. */
export function useSidebar() {
  const [st, setSt] = useState(() => {
    const s = store.sidebar();
    return { open: s.open ?? true, w: clampW(s.w ?? DEFAULT_W) };
  });
  const update = (n: { open: boolean; w: number }) => {
    setSt(n);
    store.saveSidebar(n);
  };
  return { ...st, toggle: () => update({ ...st, open: !st.open }), resize: (w: number) => update({ ...st, w: clampW(w) }) };
}

const GROUP_PREFIX = 'group:';
/** An example's group in the sidebar: its first tag. */
const groupOf = (p: Problem | undefined) => p?.tags?.[0] ?? 'other';
function groupProblems(list: Problem[]): [string, Problem[]][] {
  const m = new Map<string, Problem[]>();
  for (const p of list) m.set(groupOf(p), [...(m.get(groupOf(p)) ?? []), p]);
  return [...m].sort(([a], [b]) => (a === 'other' ? 1 : b === 'other' ? -1 : a.localeCompare(b)));
}

type MenuState = { x: number; y: number; target: TreeNode | null };

export function Sidebar({ slug, solved, width, revealKey, onResize, onOpen, onSearch }: { slug: string; solved: ReadonlySet<string>; width: number; /** Changes whenever the open file should be revealed, even if it is already the current one. */ revealKey: number; onResize: (w: number) => void; onOpen: (slug: string) => void; onSearch: () => void }) {
  const { nodes } = useTree();
  const [examplesOpen, setExamplesOpen] = useState(true);
  const [closedGroups, setClosedGroups] = useState<ReadonlySet<string>>(() => new Set());
  const [filesOpen, setFilesOpen] = useState(true);
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(() => new Set());
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [confirm, setConfirm] = useState<TreeNode | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | 'root' | null>(null);
  const [focusEx, setFocusEx] = useState<string | null>(null);
  const [focusFile, setFocusFile] = useState<string | null>(null);
  const rootRef = useRef<HTMLElement>(null);

  // Keep the open file visible: expand its ancestors, section and example group whenever it changes or is revealed from quick open.
  useEffect(() => {
    const ids: string[] = [];
    for (let n = nodes.find((x) => x.id === slug); n?.parent; n = nodes.find((x) => x.id === n!.parent)) ids.push(n.parent);
    if (ids.length) setOpenIds((prev) => (ids.every((i) => prev.has(i)) ? prev : new Set([...prev, ...ids])));
    const example = problems.find((p) => p.slug === slug);
    if (example) {
      setExamplesOpen(true);
      setClosedGroups((prev) => {
        const g = groupOf(example);
        if (!prev.has(g)) return prev;
        const next = new Set(prev);
        next.delete(g);
        return next;
      });
    } else if (ids.length || nodes.some((x) => x.id === slug)) setFilesOpen(true);
    if (revealKey) {
      const raf = requestAnimationFrame(() => rootRef.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(slug)}"]`)?.scrollIntoView({ block: 'nearest' }));
      return () => cancelAnimationFrame(raf);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, revealKey]);

  const toggleGroup = (g: string) =>
    setClosedGroups((prev) => {
      const next = new Set(prev);
      if (!next.delete(g)) next.add(g);
      return next;
    });

  const closeMenu = useCallback(() => setMenu(null), []);
  const setOpen = (id: string, on: boolean) =>
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const focusRow = (id: string) => requestAnimationFrame(() => rootRef.current?.querySelector<HTMLElement>(`[data-id="${id}"]`)?.focus());

  const newFile = (parent: string | null) => {
    const node = createFile(parent);
    if (parent) setOpen(parent, true);
    setFilesOpen(true);
    setRenaming(node.id);
    onOpen(node.id);
  };
  const newFolder = (parent: string | null) => {
    const node = createFolder(parent);
    if (parent) setOpen(parent, true);
    setFilesOpen(true);
    setRenaming(node.id);
  };
  const finishRename = (id: string, name: string | null) => {
    if (name !== null) renameItem(id, name);
    setRenaming(null);
    focusRow(id);
  };
  const activate = (n: TreeNode) => (n.kind === 'folder' ? setOpen(n.id, !openIds.has(n.id)) : onOpen(n.id));
  const doDelete = (n: TreeNode) => {
    const removed = deleteItem(n.id);
    setConfirm(null);
    if (removed.includes(slug)) onOpen(problems[0].slug);
  };
  const drop = (to: string | null) => {
    if (drag) {
      if (moveItem(drag, to) && to) setOpen(to, true);
    }
    setDrag(null);
    setOver(null);
  };

  const onTreeKey = (e: KeyboardEvent<HTMLElement>) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('[role="treeitem"]');
    if (!row || e.target !== row) return; // keys typed in the rename input or on a row button are theirs
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="treeitem"]')];
    const i = items.indexOf(row);
    const go = (el: HTMLElement | undefined) => {
      if (!el) return;
      e.preventDefault();
      el.focus();
    };
    const id = row.dataset.id!;
    if (row.dataset.kind === 'group') {
      const g = row.dataset.group!;
      const closed = closedGroups.has(g);
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (closed) toggleGroup(g);
        else go(items[i + 1]?.dataset.parent === id ? items[i + 1] : undefined);
      } else if (e.key === 'ArrowLeft' && !closed) {
        e.preventDefault();
        toggleGroup(g);
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleGroup(g);
      }
      if (['ArrowRight', 'ArrowLeft', 'Enter', ' '].includes(e.key)) return;
    }
    const node = nodes.find((n) => n.id === id);
    const mine = row.dataset.kind !== 'example' && row.dataset.kind !== 'group' && node;
    switch (e.key) {
      case 'ArrowDown': return go(items[i + 1]);
      case 'ArrowUp': return go(items[i - 1]);
      case 'Home': return go(items[0]);
      case 'End': return go(items[items.length - 1]);
      case 'ArrowRight':
        if (mine && node.kind === 'folder') {
          e.preventDefault();
          if (!openIds.has(id)) setOpen(id, true);
          else go(items[i + 1]?.dataset.parent === id ? items[i + 1] : undefined);
        }
        return;
      case 'ArrowLeft':
        if (mine && node.kind === 'folder' && openIds.has(id)) {
          e.preventDefault();
          setOpen(id, false);
        } else go(items.find((el) => el.dataset.id === row.dataset.parent));
        return;
      case 'Enter':
      case ' ':
        e.preventDefault();
        if (mine) activate(node);
        else onOpen(id);
        return;
      case 'F2':
        if (mine) {
          e.preventDefault();
          setRenaming(id);
        }
        return;
      case 'Delete':
        if (mine) {
          e.preventDefault();
          setConfirm(node);
        }
        return;
      case 'ContextMenu':
        if (mine) {
          e.preventDefault();
          const r = row.getBoundingClientRect();
          setMenu({ x: r.left + 24, y: r.bottom, target: node });
        }
        return;
    }
  };

  const row = (n: TreeNode, depth: number): ReactNode => {
    const isFolder = n.kind === 'folder';
    const expanded = isFolder && openIds.has(n.id);
    const kids = isFolder && expanded ? childrenOf(nodes, n.id) : [];
    const dropTarget = isFolder ? n.id : n.parent;
    return (
      <div key={n.id} role="none">
        <div
          role="treeitem"
          aria-level={depth + 1}
          aria-expanded={isFolder ? expanded : undefined}
          aria-selected={n.id === slug}
          tabIndex={fileTab === n.id ? 0 : -1}
          data-id={n.id}
          data-kind={n.kind}
          data-parent={n.parent ?? ''}
          className={`sb__row${n.id === slug ? ' sb__row--sel' : ''}${over === n.id ? ' sb__row--over' : ''}${drag === n.id ? ' sb__row--drag' : ''}`}
          style={{ paddingLeft: 8 + depth * 14 }}
          draggable={renaming !== n.id}
          onFocus={(e) => e.target === e.currentTarget && setFocusFile(n.id)}
          onClick={() => activate(n)}
          onDoubleClick={() => setRenaming(n.id)}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setMenu({ x: e.clientX, y: e.clientY, target: n });
          }}
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', n.id);
            setDrag(n.id);
          }}
          onDragEnd={() => {
            setDrag(null);
            setOver(null);
          }}
          onDragOver={(e) => {
            if (!drag || !canMove(nodes, drag, dropTarget)) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'move';
            setOver(dropTarget ?? 'root');
          }}
          onDrop={(e) => {
            if (!drag) return;
            e.preventDefault();
            e.stopPropagation();
            drop(dropTarget);
          }}
        >
          {isFolder ? <ChevronRight aria-hidden className={`sb__chev${expanded ? ' sb__chev--open' : ''}`} /> : <span className="sb__chev" aria-hidden />}
          {isFolder ? expanded ? <FolderOpen aria-hidden className="sb__icon" /> : <Folder aria-hidden className="sb__icon" /> : <FileCode aria-hidden className="sb__icon" />}
          {renaming === n.id ? (
            <RenameInput initial={n.name} onDone={(name) => finishRename(n.id, name)} />
          ) : (
            <>
              <span className="sb__name">{n.name}</span>
              <span className="sb__acts">
                {isFolder && (
                  <>
                    <RowButton label="New file here" icon={<FilePlus />} onClick={() => newFile(n.id)} />
                    <RowButton label="New folder here" icon={<FolderPlus />} onClick={() => newFolder(n.id)} />
                  </>
                )}
                <RowButton label="Rename" icon={<Pencil />} onClick={() => setRenaming(n.id)} />
                <RowButton label="Delete" icon={<Trash2 />} onClick={() => setConfirm(n)} />
              </span>
            </>
          )}
        </div>
        {kids.length > 0 && <div role="group">{kids.map((k) => row(k, depth + 1))}</div>}
      </div>
    );
  };

  const roots = childrenOf(nodes, null);
  // One Tab stop per tree (roving tabindex): the last focused row if it is still there, else the open one, else the first.
  const visible: string[] = [];
  const walk = (parent: string | null) => {
    for (const n of childrenOf(nodes, parent)) {
      visible.push(n.id);
      if (n.kind === 'folder' && openIds.has(n.id)) walk(n.id);
    }
  };
  walk(null);
  const groups = groupProblems(problems);
  const exVisible = groups.flatMap(([g, list]) => [GROUP_PREFIX + g, ...(closedGroups.has(g) ? [] : list.map((p) => p.slug))]);
  const exTab = focusEx && exVisible.includes(focusEx) ? focusEx : exVisible.includes(slug) ? slug : exVisible[0];
  const fileTab = focusFile && visible.includes(focusFile) ? focusFile : visible.includes(slug) ? slug : visible[0];
  const confirmCount = confirm ? [...descendantIds(nodes, confirm.id)].filter((id) => id.startsWith('f-')).length + (confirm.kind === 'file' ? 1 : 0) : 0;

  return (
    <aside className="sb" ref={rootRef} style={{ width }} aria-label="Files">
      <div className="sb__scroll">
        <section>
          <div className="sb__head">
            <button type="button" className="sb__toggle" aria-expanded={examplesOpen} onClick={() => setExamplesOpen((o) => !o)}>
              <ChevronRight aria-hidden className={`sb__chev${examplesOpen ? ' sb__chev--open' : ''}`} />
              Examples
            </button>
            <IconButton size="sm" label="Search files" kbd={QUICK_OPEN_KBD} icon={<Search />} onClick={onSearch} />
          </div>
          {examplesOpen && (
            <div role="tree" aria-label="Examples" onKeyDown={onTreeKey}>
              {groups.map(([g, list]) => {
                const closed = closedGroups.has(g);
                const gid = GROUP_PREFIX + g;
                return (
                  <div key={g} role="none">
                    <div
                      role="treeitem"
                      aria-level={1}
                      aria-expanded={!closed}
                      tabIndex={exTab === gid ? 0 : -1}
                      data-id={gid}
                      data-kind="group"
                      data-group={g}
                      className="sb__row sb__row--group"
                      onFocus={(e) => e.target === e.currentTarget && setFocusEx(gid)}
                      onClick={() => toggleGroup(g)}
                    >
                      <ChevronRight aria-hidden className={`sb__chev${closed ? '' : ' sb__chev--open'}`} />
                      <span className="sb__name">{g.charAt(0).toUpperCase() + g.slice(1)}</span>
                      <span className="sb__count">{list.filter((p) => solved.has(p.slug)).length}/{list.length}</span>
                    </div>
                    {!closed && (
                      <div role="group">
                        {list.map((p) => (
                          <div
                            key={p.slug}
                            role="treeitem"
                            aria-level={2}
                            aria-selected={p.slug === slug}
                            tabIndex={exTab === p.slug ? 0 : -1}
                            data-id={p.slug}
                            data-parent={gid}
                            data-kind="example"
                            className={`sb__row sb__row--nested${p.slug === slug ? ' sb__row--sel' : ''}`}
                            onFocus={(e) => e.target === e.currentTarget && setFocusEx(p.slug)}
                            onClick={() => onOpen(p.slug)}
                          >
                            <FileCode aria-hidden className="sb__icon" />
                            <span className="sb__name">{p.title}</span>
                            {solved.has(p.slug) && <Check aria-label="Solved" className="sb__solved" />}
                            {p.difficulty && <span className={`badge badge--${p.difficulty.toLowerCase()}`}>{p.difficulty}</span>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
        <section>
          <div className="sb__head">
            <button type="button" className="sb__toggle" aria-expanded={filesOpen} onClick={() => setFilesOpen((o) => !o)}>
              <ChevronRight aria-hidden className={`sb__chev${filesOpen ? ' sb__chev--open' : ''}`} />
              My files
            </button>
            <IconButton size="sm" label="New file" icon={<FilePlus />} onClick={() => newFile(null)} />
            <IconButton size="sm" label="New folder" icon={<FolderPlus />} onClick={() => newFolder(null)} />
          </div>
          {filesOpen && (
            <div
              role="tree"
              aria-label="My files"
              className={`sb__list${over === 'root' ? ' sb__list--over' : ''}`}
              onKeyDown={onTreeKey}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({ x: e.clientX, y: e.clientY, target: null });
              }}
              onDragOver={(e) => {
                if (!drag || !canMove(nodes, drag, null)) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                setOver('root');
              }}
              onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(null)}
              onDrop={(e) => {
                if (!drag) return;
                e.preventDefault();
                drop(null);
              }}
            >
              {roots.map((n) => row(n, 0))}
              {!roots.length && <p className="sb__empty">No files yet. Use the buttons above to create one, or copy an example.</p>}
            </div>
          )}
        </section>
      </div>
      <ResizeHandle width={width} onResize={onResize} />
      {menu && (
        <ContextMenu
          menu={menu}
          onClose={closeMenu}
          onRename={(n) => setRenaming(n.id)}
          onDelete={setConfirm}
          onNewFile={(parent) => newFile(parent)}
          onNewFolder={(parent) => newFolder(parent)}
        />
      )}
      {confirm && (
        <Modal title={confirm.kind === 'folder' ? 'Delete folder?' : 'Delete file?'} onClose={() => setConfirm(null)} width={380}>
          <div className="sb__confirm">
            <p>
              {confirm.kind === 'folder'
                ? `“${confirm.name}” and everything in it (${confirmCount} ${confirmCount === 1 ? 'file' : 'files'}) will be deleted, including their saved code and history.`
                : `“${confirm.name}” will be deleted, including its saved code and history.`}{' '}
              This can't be undone.
            </p>
            <div className="sb__confirm-actions">
              <Button onClick={() => setConfirm(null)}>Cancel</Button>
              <Button variant="primary" className="sb__danger" onClick={() => doDelete(confirm)}>
                Delete
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </aside>
  );
}

function RowButton({ label, icon, onClick }: { label: string; icon: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      className="sb__act"
      tabIndex={-1}
      aria-label={label}
      title={label}
      draggable={false}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {icon}
    </button>
  );
}

/** Inline name editor: Enter saves, Escape cancels, leaving the field saves. */
function RenameInput({ initial, onDone }: { initial: string; onDone: (name: string | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (v: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(v);
  };
  return (
    <input
      ref={ref}
      className="sb__rename"
      defaultValue={initial}
      maxLength={MAX_NAME}
      spellCheck={false}
      autoComplete="off"
      aria-label="Name"
      draggable={false}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') finish(e.currentTarget.value);
        else if (e.key === 'Escape') finish(null);
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
    />
  );
}

function ContextMenu({
  menu,
  onClose,
  onRename,
  onDelete,
  onNewFile,
  onNewFolder,
}: {
  menu: MenuState;
  onClose: () => void;
  onRename: (n: TreeNode) => void;
  onDelete: (n: TreeNode) => void;
  onNewFile: (parent: string | null) => void;
  onNewFolder: (parent: string | null) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const t = menu.target;
  const here = t ? (t.kind === 'folder' ? t.id : t.parent) : null;
  const [pos, setPos] = useState({ left: menu.x, top: menu.y });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setPos({ left: Math.max(4, Math.min(menu.x, window.innerWidth - el.offsetWidth - 4)), top: Math.max(4, Math.min(menu.y, window.innerHeight - el.offsetHeight - 4)) });
    el.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const down = (e: MouseEvent) => !el.contains(e.target as Node) && onClose();
    const key = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('mousedown', down);
    window.addEventListener('keydown', key);
    window.addEventListener('blur', onClose);
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('mousedown', down);
      window.removeEventListener('keydown', key);
      window.removeEventListener('blur', onClose);
      window.removeEventListener('resize', onClose);
    };
  }, [menu, onClose]);

  const act = (fn: () => void) => () => {
    onClose();
    fn();
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown') items[(i + 1) % items.length]?.focus();
    else if (e.key === 'ArrowUp') items[(i - 1 + items.length) % items.length]?.focus();
    else return;
    e.preventDefault();
  };

  return createPortal(
    <div ref={ref} role="menu" aria-label={t ? `Actions for ${t.name}` : 'My files'} className="sb__menu" style={pos} onKeyDown={onKey} onContextMenu={(e) => e.preventDefault()}>
      {t && (
        <button role="menuitem" className="select__item" onClick={act(() => onRename(t))}>
          <Pencil aria-hidden /> Rename
        </button>
      )}
      <button role="menuitem" className="select__item" onClick={act(() => onNewFile(here))}>
        <FilePlus aria-hidden /> New file here
      </button>
      <button role="menuitem" className="select__item" onClick={act(() => onNewFolder(here))}>
        <FolderPlus aria-hidden /> New folder here
      </button>
      {t && (
        <button role="menuitem" className="select__item sb__menu-danger" onClick={act(() => onDelete(t))}>
          <Trash2 aria-hidden /> Delete
        </button>
      )}
    </div>,
    document.body,
  );
}

function ResizeHandle({ width, onResize }: { width: number; onResize: (w: number) => void }) {
  const start = useRef<{ x: number; w: number } | null>(null);
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = { x: e.clientX, w: width };
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => start.current && onResize(start.current.w + e.clientX - start.current.x);
  return (
    <div
      className="sb__resize"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-valuenow={width}
      aria-valuemin={MIN_W}
      aria-valuemax={MAX_W}
      tabIndex={0}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={() => (start.current = null)}
      onPointerCancel={() => (start.current = null)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') onResize(width - 16);
        else if (e.key === 'ArrowRight') onResize(width + 16);
        else return;
        e.preventDefault();
      }}
    />
  );
}
