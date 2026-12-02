import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import type { CSSProperties } from 'react';
import type { SVal } from '../engine/types';
import { FADE, SPRING } from '../design/motion';
import type { Chip, SeqView, TableView, TreeView } from './infer';
import { isComposite, show } from './values';
import './viz.css';

const ptrVar = (n: number) => `var(--c-pointer-${n})`;

/** Inline value with syntax-ish colouring. */
export function Value({ v, max = 40 }: { v: SVal; max?: number }) {
  if (typeof v === 'number') return <span className="v--num">{String(v)}</span>;
  if (typeof v === 'string') return <span className="v--str">{show(v, max)}</span>;
  if (typeof v === 'boolean' || v === null) return <span className="v--kw">{String(v)}</span>;
  if (v === undefined) return <span className="v--faint">undefined</span>;
  return <span className="v--comp">{show(v, max)}</span>;
}

function Glow({ stepKey, color }: { stepKey: number; color?: number }) {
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
      </div>
      <div className="card__body">
        {n === 0 ? (
          <div className="seq__empty">empty</div>
        ) : (
          <div className="seq__scroll">
            <div className="seq__inner" style={{ '--cell': `${cell}px`, width: (n + before + after) * pitch - GAP } as CSSProperties}>
              {win && <motion.div className="seq__window" initial={false} animate={{ x: (win[0] + before) * pitch, width: (win[1] - win[0]) * pitch + cell + 10 }} transition={SPRING} />}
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

/* ---------- map / set / object table ---------- */
export function TableCard({ view, stepKey }: { view: TableView; stepKey: number }) {
  const label = view.kind === 'map' ? 'Map' : view.kind === 'set' ? 'Set' : 'object';
  return (
    <motion.div layout="position" layoutId={`card:${view.id}`} transition={SPRING} className="card">
      <div className="card__head">
        <span className="card__name">{view.name}</span>
        <span className="card__badge">{label}</span>
        <span className="card__meta">{view.rows.length} {view.kind === 'set' ? 'members' : 'entries'}</span>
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
