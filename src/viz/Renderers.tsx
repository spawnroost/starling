import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ChevronRight } from 'lucide-react';
import { Fragment, useState } from 'react';
import type { CSSProperties } from 'react';
import type { SVal } from '../engine/types';
import { FADE, SPRING } from '../design/motion';
import type { Chip, LinearView, ListView, SeqView, TableView, TreeView } from './infer';
import type { LinearOp } from './linear';
import type { ListChainView, Tag } from './lists';
import { isComposite, show } from './values';
import './viz.css';
import { BarsToggle, ViewAsMenu } from './ViewAsMenu';

export const ptrVar = (n: number) => `var(--c-pointer-${n})`;

/** Inline value with syntax-ish colouring. */
export function Value({ v, max = 40 }: { v: SVal; max?: number }) {
  if (typeof v === 'number') return <span className="v--num">{String(v)}</span>;
  if (typeof v === 'string') return <span className="v--str">{show(v, max)}</span>;
  if (typeof v === 'boolean' || v === null) return <span className="v--kw">{String(v)}</span>;
  if (v === undefined) return <span className="v--faint">undefined</span>;
  return <span className="v--comp">{show(v, max)}</span>;
}

export function Glow({ stepKey, color }: { stepKey: number; color?: number }) {
  const reduced = useReducedMotion();
  return <motion.span key={stepKey} className="glow" style={color ? { background: `color-mix(in srgb, ${ptrVar(color)} 55%, transparent)` } : undefined} initial={{ opacity: 0.9 }} animate={{ opacity: 0 }} transition={{ duration: reduced ? 0.01 : 0.9, ease: 'easeOut' }} />;
}

/* ---------- array / string cells with pointers ---------- */
const GAP = 4;
export function SeqCard({ view, stepKey }: { view: SeqView; stepKey: number }) {
  const n = view.cells.length;
  const cell = n > 60 ? 28 : n > 24 ? 34 : 40;
  const pitch = cell + GAP;
  const lanes = new Map<number, number>();
  const placed = view.pointers.map((p) => {
    const lane = lanes.get(p.index) ?? 0;
    lanes.set(p.index, lane + 1);
    return { ...p, lane };
  });
  const laneCount = Math.max(1, ...lanes.values());
  const ringAt = new Map<number, number>();
  view.pointers.forEach((p) => !ringAt.has(p.index) && ringAt.set(p.index, p.color));
  const win = view.window;
  const span = view.span;
  // Ghost slots for pointers one step past either end.
  const before = view.pointers.some((p) => p.index < 0) ? 1 : 0;
  const after = view.pointers.some((p) => p.index >= n) ? 1 : 0;
  const ghost = (side: string) => <div key={`ghost-${side}`} className="cell cell--ghost" title="out of range" aria-label="out of range" />;
  return (
    <motion.div layout="position" layoutId={`card:${view.id}`} transition={SPRING} className="card">
      <div className="card__head">
        <span className="card__name">{view.name}</span>
        <span className="card__badge">{view.isString ? 'string' : 'array'}</span>
        <span className="card__meta">{n} {view.isString ? 'chars' : 'items'}</span>
        {(view.sorting || view.bars) && <BarsToggle name={view.name} bars={!!view.bars} />}
        <ViewAsMenu name={view.name} />
      </div>
      <div className="card__body">
        {n === 0 ? (
          <div className="seq__empty">empty</div>
        ) : (
          <div className="seq__scroll">
            <div className="seq__inner" style={{ '--cell': `${cell}px`, width: (n + before + after) * pitch - GAP } as CSSProperties}>
              {win && <motion.div className="seq__window" initial={false} animate={{ x: (win[0] + before) * pitch, width: (win[1] - win[0]) * pitch + cell + 10 }} transition={SPRING} />}
              {view.bars ? (
                <BarsRow view={view} bars={view.bars} cell={cell} pitch={pitch} before={before} after={after} ringAt={ringAt} stepKey={stepKey} />
              ) : (
              <div className="seq__cells">
                {before > 0 && ghost('before')}
                {view.cells.map((c, i) => {
                  const ring = ringAt.get(i);
                  const inWin = win && i >= win[0] && i <= win[1];
                  const done = span && (i < span[0] || i > span[1]);
                  const src = view.sourced.get(i);
                  return (
                    <div key={i} className={`cell${inWin ? ' cell--in-window' : ''}${done ? ' cell--done' : ''}${ring ? ' cell--ptr' : ''}`} style={ring ? ({ '--ring': ptrVar(ring) } as CSSProperties) : undefined}>
                      <motion.span key={String(c)} className={`cell__v ${typeof c === 'string' ? 'cell__v--str' : 'cell__v--num'}`} initial={{ opacity: 0, y: -3 }} animate={{ opacity: 1, y: 0 }} transition={FADE}>
                        {typeof c === 'string' ? (c === ' ' ? '␣' : c) : String(c)}
                      </motion.span>
                      {view.changed.has(i) && <Glow stepKey={stepKey} />}
                      {src !== undefined && !view.changed.has(i) && <Glow stepKey={stepKey} color={src} />}
                    </div>
                  );
                })}
                {after > 0 && ghost('after')}
              </div>
              )}
              <div className="seq__idx">
                {before > 0 && <span className="seq__idx--ghost">-1</span>}
                {view.cells.map((_, i) => (
                  <span key={i}>{i}</span>
                ))}
                {after > 0 && <span className="seq__idx--ghost">{n}</span>}
              </div>
              <div className="seq__ptrs" style={{ height: laneCount * 28 + 4 }}>
                {placed.map((p) => (
                  <motion.div key={p.name} className={`ptr${p.out ? ' ptr--out' : ''}`} style={{ '--c': ptrVar(p.color) } as CSSProperties} initial={false} animate={{ x: (p.index + before) * pitch, y: p.lane * 28 }} transition={SPRING}>
                    <span className="ptr__arrow" />
                    <span className="ptr__label">
                      {p.heading === 'down' && <span className="ptr__dir" aria-label="moving left">‹</span>}
                      {p.name}
                      {p.heading === 'up' && <span className="ptr__dir" aria-label="moving right">›</span>}
                    </span>
                  </motion.div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </motion.div>
  );
}

/* ---------- bars: a numeric array drawn as heights (sorting) ---------- */
const BARS_H = 120;
const BARS_PAD = 14;
function BarsRow({ view, bars, cell, pitch, before, after, ringAt, stepKey }: { view: SeqView; bars: NonNullable<SeqView['bars']>; cell: number; pitch: number; before: number; after: number; ringAt: Map<number, number>; stepKey: number }) {
  const reduced = useReducedMotion();
  const tr = reduced ? { duration: 0.01 } : SPRING;
  const span = bars.hi - bars.lo || 1;
  const zero = BARS_PAD + (bars.hi / span) * BARS_H;
  const width = (view.cells.length + before + after) * pitch - GAP;
  return (
    <div className="seq__bars" style={{ height: BARS_H + 2 * BARS_PAD, width }} role="img" aria-label={`${view.name} as bars`}>
      <div className="seq__baseline" style={{ top: zero }} />
      <AnimatePresence initial={false}>
        {view.cells.map((c, i) => {
          const v = typeof c === 'number' ? c : 0;
          const h = Math.max(2, (Math.abs(v) / span) * BARS_H);
          const top = v >= 0 ? zero - h : zero;
          const ring = ringAt.get(i);
          const x = (i + before) * pitch;
          const cls = ['bar', ring && 'bar--ptr', bars.settled[i] && 'bar--done', v < 0 && 'bar--neg'].filter(Boolean).join(' ');
          return (
            <motion.div key={bars.keys[i]} className={cls} style={{ width: cell, ...(ring ? ({ '--ring': ptrVar(ring) } as CSSProperties) : {}) }} initial={{ x, top, height: h, opacity: 0 }} animate={{ x, top, height: h, opacity: 1 }} exit={{ opacity: 0 }} transition={tr}>
              <span className="bar__v">{String(v)}</span>
              {view.changed.has(i) && <Glow stepKey={stepKey} />}
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}

/* ---------- stack / queue / deque ---------- */
/** value + how many equal values came before it: stays the same when the slots around it shift (shift/unshift) */
function slotKeys(cells: SVal[]): string[] {
  const seen = new Map<string, number>();
  return cells.map((c) => {
    const k = show(c, 60);
    const n = seen.get(k) ?? 0;
    seen.set(k, n + 1);
    return `${k}#${n}`;
  });
}

const SLIDE = 16;
export function LinearCard({ view }: { view: LinearView }) {
  const reduced = useReducedMotion();
  const vertical = view.kind === 'stack';
  const n = view.cells.length;
  const keys = slotKeys(view.cells);
  // the stack grows upwards: top of the stack first
  const at = vertical ? view.cells.map((_, i) => n - 1 - i) : view.cells.map((_, i) => i);
  const tr = reduced ? { duration: 0.01 } : SPRING;
  const variants = {
    enter: (op?: LinearOp) => (reduced ? { opacity: 0 } : { opacity: 0, ...(vertical ? { y: -SLIDE } : { x: op === 'unshift' ? -SLIDE : SLIDE }) }),
    center: { opacity: 1, x: 0, y: 0 },
    exit: (op?: LinearOp) => (reduced ? { opacity: 0 } : { opacity: 0, ...(vertical ? { y: -SLIDE * 0.75 } : { x: op === 'shift' ? -SLIDE : SLIDE }) }),
  };
  const tagsAt = (i: number): string[] => {
    if (vertical) return i === n - 1 ? ['top'] : [];
    return [...(i === 0 ? ['front'] : []), ...(i === n - 1 ? ['back'] : [])];
  };
  return (
    <motion.div layout="position" layoutId={`card:${view.id}`} transition={SPRING} className="card">
      <div className="card__head">
        <span className="card__name">{view.name}</span>
        <span className="card__badge">{view.kind}</span>
        {view.mono && (
          <span className="card__badge card__badge--mono" title={view.via ? `its values (${view.via}[…]) stay sorted` : 'its contents stay sorted'}>
            monotonic {view.mono === 'up' ? '↑' : '↓'}
          </span>
        )}
        <span className="card__meta">{n}{view.truncated ? '+' : ''} {n === 1 ? 'item' : 'items'}</span>
        <ViewAsMenu name={view.name} />
      </div>
      <div className="card__body">
        <div className={`lin lin--${vertical ? 'v' : 'h'}`}>
          <div className="lin__slots">
            <AnimatePresence initial={false} mode="popLayout" custom={view.op}>
              {view.cells.map((c, i) => {
                const j = at[i];
                const tags = tagsAt(j);
                return (
                  <motion.div key={keys[j]} layout="position" custom={view.op} variants={variants} initial="enter" animate="center" exit="exit" transition={tr} className="lin__slot">
                    <div className={`lin__cell${tags.length ? ' lin__cell--end' : ''}`}>
                      <Value v={c} max={18} />
                    </div>
                    {view.under && (
                      <span className="lin__under" title={`${view.via}[${show(c, 12)}]`}>
                        <Value v={view.under[j]} max={10} />
                      </span>
                    )}
                    {tags.map((t) => (
                      <span key={t} className="lin__tag">
                        {t}
                      </span>
                    ))}
                  </motion.div>
                );
              })}
            </AnimatePresence>
            {n === 0 && <div className="seq__empty">empty</div>}
            {view.truncated && <span className="seq__more">…</span>}
          </div>
        </div>
      </div>
    </motion.div>
  );
}

/* ---------- linked list ---------- */
const LinkArrow = ({ kind, w }: { kind: 'single' | 'both' | 'mismatch'; w: number }) => (
  <svg className={`llink llink--${kind}`} width={w} height={18} viewBox={`0 0 ${w} 18`} aria-hidden>
    <path d={`M${kind === 'both' ? 5 : 1} ${kind === 'mismatch' ? 6 : 9}H${w - 5}`} />
    <path className="llink__head" d={`M${w - 7} ${kind === 'mismatch' ? 2 : 5}L${w - 2} ${kind === 'mismatch' ? 6 : 9}L${w - 7} ${kind === 'mismatch' ? 10 : 13}`} />
    {kind === 'both' && <path className="llink__head" d="M7 5L2 9L7 13" />}
    {kind === 'mismatch' && (
      <>
        <path className="llink__off" d={`M${w - 4} 13H5`} />
        <path className="llink__off llink__head" d="M8 10L4 13L8 16" />
      </>
    )}
  </svg>
);

function Tags({ tags }: { tags: Tag[] }) {
  if (!tags.length) return null;
  return (
    <div className="lnode__tags">
      {tags.map((t) => (
        <div key={t.name} className="ptr ptr--static" style={{ '--c': ptrVar(t.color) } as CSSProperties}>
          <span className="ptr__arrow" />
          <span className="ptr__label">{t.name}</span>
        </div>
      ))}
    </div>
  );
}

function ChainRow({ chain, view, ci, stepKey, box, link }: { chain: ListChainView; view: ListView; ci: number; stepKey: number; box: number; link: number }) {
  const reduced = useReducedMotion();
  const tr = reduced ? { duration: 0.01 } : SPRING;
  const pitch = box + link;
  const n = chain.nodes.length;
  const cyc = chain.end === 'cycle' && chain.cycleTo !== undefined;
  const mid = (i: number) => i * pitch + box / 2;
  const arrow = `lhead-${view.id.replace(/[^a-z0-9]/gi, '-')}-${ci}`;
  const x1 = mid(n - 1) + (chain.cycleTo === n - 1 ? 9 : 0);
  const x2 = mid(chain.cycleTo ?? 0) - (chain.cycleTo === n - 1 ? 9 : 0);
  return (
    <div className={`lrow${cyc ? ' lrow--cycle' : ''}`} style={{ '--lbox': `${box}px`, '--llink': `${link}px` } as CSSProperties}>
      {cyc && (
        <svg className="lrow__loop" width={Math.max(x1, x2) + 12} height={24} aria-label={`links back to node ${show(chain.nodes[chain.cycleTo!].label, 8)}`}>
          <defs>
            <marker id={arrow} viewBox="0 0 8 8" refX="4" refY="4" markerWidth="7" markerHeight="7" orient="auto">
              <path d="M0 0L8 4L0 8z" fill="currentColor" />
            </marker>
          </defs>
          <path d={`M${x1} 23C${x1} -3 ${x2} -3 ${x2} 20`} markerEnd={`url(#${arrow})`} />
        </svg>
      )}
      <div className="lrow__nodes">
        {chain.nodes.map((nd, i) => (
          <Fragment key={nd.id}>
            <motion.div layout="position" layoutId={`node:${nd.id}`} transition={tr} className="lnode">
              <div className="lnode__box" title={`node ${show(nd.label, 20)}`}>
                <Value v={nd.label} max={6} />
                {nd.changed && <Glow stepKey={stepKey} />}
              </div>
              <Tags tags={nd.tags} />
            </motion.div>
            {(i < n - 1 || chain.end !== 'cycle') && <LinkArrow kind={nd.link} w={link} />}
          </Fragment>
        ))}
        {chain.end === 'null' && (
          <div className="lnode">
            <div className="lnode__box lnode__box--null">null</div>
            <Tags tags={chain.nullTags} />
          </div>
        )}
        {chain.end === 'join' && (
          <div className="lnode" title="continues into another chain">
            <div className="lnode__box lnode__box--null">
              → <Value v={chain.join} max={5} />
            </div>
          </div>
        )}
        {chain.end === 'trunc' && <div className="lnode lnode--more">…</div>}
      </div>
    </div>
  );
}

export function ListCard({ view, stepKey }: { view: ListView; stepKey: number }) {
  const big = view.count > 14;
  const box = big ? 34 : 44;
  const link = big ? 22 : 30;
  return (
    <motion.div layout="position" layoutId={`card:${view.id}`} transition={SPRING} className="card">
      <div className="card__head">
        <span className="card__name">{view.name}</span>
        <span className="card__badge">{view.doubly ? 'doubly linked list' : 'linked list'}</span>
        <span className="card__meta">{view.count} {view.count === 1 ? 'node' : 'nodes'}</span>
        <ViewAsMenu name={view.name} />
      </div>
      <div className="card__body">
        <div className="list">
          {view.chains.map((c) => (
            <ChainRow key={c.nodes[0].id} chain={c} view={view} ci={view.chains.indexOf(c)} stepKey={stepKey} box={box} link={link} />
          ))}
        </div>
      </div>
    </motion.div>
  );
}

/* ---------- map / set / object table ---------- */
export function TableCard({ view, stepKey }: { view: TableView; stepKey: number }) {
  const label = view.kind === 'map' ? 'Map' : view.kind === 'set' ? 'Set' : 'object';
  return (
    <motion.div layout="position" layoutId={`card:${view.id}`} transition={SPRING} className="card">
      <div className="card__head">
        <span className="card__name">{view.name}</span>
        <span className="card__badge">{label}</span>
        <span className="card__meta">{view.rows.length} {view.kind === 'set' ? 'members' : 'entries'}</span>
        <ViewAsMenu name={view.name} />
      </div>
      <div className="table">
        {view.rows.length === 0 && <div className="table__empty">empty</div>}
        <AnimatePresence initial={false}>
          {view.rows.map((r) => (
            <motion.div
              key={r.keyStr}
              layout
              layoutId={`${view.id}:${r.keyStr}`}
              className={`trow${view.kind === 'set' ? ' trow--set' : ''}`}
              initial={{ opacity: 0, x: -8 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 8 }}
              transition={SPRING}
            >
              <div className="trow__k">
                <Value v={r.key} />
              </div>
              {view.kind !== 'set' && (
                <div className="trow__v">
                  <motion.span key={show(r.value, 200)} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={FADE}>
                    <Value v={r.value} max={60} />
                  </motion.span>
                </div>
              )}
              {r.changed && <Glow stepKey={stepKey} />}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </motion.div>
  );
}

/* ---------- JSON tree fallback ---------- */
function JsonNode({ k, v, depth }: { k?: string; v: SVal; depth: number }) {
  const [open, setOpen] = useState(depth < 2);
  const keyEl = k !== undefined && <span className="json__key">{k}:</span>;
  if (!isComposite(v) || v.k === 'ref' || v.k === 'trunc') {
    return (
      <div className="json__row">
        <span className="json__spacer" />
        {keyEl}
        <Value v={v} max={80} />
      </div>
    );
  }
  const entries: [string, SVal][] =
    v.k === 'arr' || v.k === 'set' ? v.v.map((x, i) => [String(i), x]) : v.k === 'map' ? v.v.map(([a, b]) => [show(a, 24), b]) : Object.entries(v.v);
  const kind = v.k === 'arr' ? `Array(${entries.length})` : v.k === 'set' ? `Set(${entries.length})` : v.k === 'map' ? `Map(${entries.length})` : (v.c ?? 'Object');
  return (
    <div>
      <div className="json__row">
        <button className="json__toggle" aria-expanded={open} aria-label={open ? 'Collapse' : 'Expand'} onClick={() => setOpen(!open)}>
          <ChevronRight />
        </button>
        {keyEl}
        <span className="json__sum">{kind}</span>
        {!open && <span className="json__sum">{show(v, 36)}</span>}
      </div>
      {open && (
        <div className="json__kids">
          {entries.map(([ek, ev]) => (
            <JsonNode key={ek} k={ek} v={ev} depth={depth + 1} />
          ))}
        </div>
      )}
    </div>
  );
}

export function TreeCard({ view }: { view: TreeView }) {
  return (
    <motion.div layout="position" layoutId={`card:json:${view.name}`} transition={SPRING} className="card">
      <div className="card__head">
        <span className="card__name">{view.name}</span>
        <span className="card__badge">value</span>
        <ViewAsMenu name={view.name} />
      </div>
      <div className="json">
        <JsonNode v={view.value} depth={0} />
      </div>
    </motion.div>
  );
}

/* ---------- primitives ---------- */
export function Chips({ chips, stepKey }: { chips: Chip[]; stepKey: number }) {
  if (!chips.length) return null;
  return (
    <div className="chips">
      {chips.map((c) => (
        <motion.div key={c.name} layout="position" transition={SPRING} className={`chip${c.color ? ' chip--ptr' : ''}`} style={c.color ? ({ '--c': ptrVar(c.color) } as CSSProperties) : undefined}>
          {c.color && <span className="chip__dot" />}
          <span className="chip__name">{c.name}</span>
          <Value v={c.value} max={32} />
          {c.from && <span className="chip__from">← {c.from}</span>}
          {c.changed && <Glow stepKey={stepKey} />}
        </motion.div>
      ))}
    </div>
  );
}
