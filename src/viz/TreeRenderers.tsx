import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ChevronRight } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { FADE, SPRING } from '../design/motion';
import type { Trace } from '../engine/types';
import type { BTreeView } from './infer';
import { buildCalls } from './recursion';
import type { CallsAtStep } from './recursion';
import { Glow, Value, ptrVar } from './Renderers';
import './viz.css';
import { ViewAsMenu } from './ViewAsMenu';

/* ---------- binary / n-ary tree ---------- */
export function BTreeCard({ view, stepKey }: { view: BTreeView; stepKey: number }) {
  const reduced = useReducedMotion();
  const tr = reduced ? { duration: 0.01 } : SPRING;
  const big = view.nodes.length > 31;
  const size = big ? 24 : 32;
  const px = big ? 30 : 44;
  const py = big ? 54 : 66;
  const W = view.width * px;
  const H = (view.depth - 1) * py + size + 22; // room for pointer tags under the lowest level
  const cx = (x: number) => x * px + px / 2;
  const cy = (y: number) => y * py + size / 2;
  const byId = new Map(view.nodes.map((n) => [n.id, n]));
  const shown = view.nodes.filter((n) => n.visit !== undefined).length;
  return (
    <motion.div layout="position" layoutId={`card:${view.id}`} transition={SPRING} className="card">
      <div className="card__head">
        <span className="card__name">{view.name}</span>
        <span className="card__badge">{view.nary ? 'tree' : 'binary tree'}</span>
        <span className="card__meta">
          {shown > 0 ? `${shown} visited · ` : ''}
          {view.nodes.length} {view.nodes.length === 1 ? 'node' : 'nodes'}
        </span>
        <ViewAsMenu name={view.name} />
      </div>
      <div className="card__body">
        <div className="tcanvas">
          <div className="tcanvas__inner" style={{ width: W, height: H, '--tsize': `${size}px` } as CSSProperties}>
            <svg className="tedges" width={W} height={H} aria-hidden>
              {view.edges.map((e) => {
                const a = byId.get(e.from)!;
                const b = byId.get(e.to)!;
                return (
                  <motion.line
                    key={e.id}
                    className={`tedge${e.onPath ? ' tedge--path' : ''}`}
                    initial={{ x1: cx(a.x), y1: cy(a.y), x2: cx(b.x), y2: cy(b.y), opacity: 0 }}
                    animate={{ x1: cx(a.x), y1: cy(a.y), x2: cx(b.x), y2: cy(b.y), opacity: 1 }}
                    transition={tr}
                  />
                );
              })}
            </svg>
            <AnimatePresence initial={false}>
              {view.nodes.map((n) => {
                const x = cx(n.x) - size / 2;
                const y = cy(n.y) - size / 2;
                const cls = ['tnode', n.active && 'tnode--active', n.path && 'tnode--path', n.frontier && 'tnode--frontier', n.visit !== undefined && 'tnode--visited'].filter(Boolean).join(' ');
                return (
                  <motion.div key={n.id} className={cls} initial={{ x, y, opacity: 0, scale: 0.6 }} animate={{ x, y, opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }} transition={tr}>
                    <div className="tnode__c" title={n.visit !== undefined ? `visited ${n.visit}` : undefined}>
                      <Value v={n.label} max={4} />
                      {n.changed && <Glow stepKey={stepKey} />}
                    </div>
                    {n.visit !== undefined && <span className="tnode__n">{n.visit}</span>}
                    {n.tags.length > 0 && (
                      <div className="tnode__tags">
                        {n.tags.map((t) => (
                          <span key={t.name} className="tnode__tag" style={{ '--c': ptrVar(t.color) } as CSSProperties}>
                            {t.name}
                          </span>
                        ))}
                      </div>
                    )}
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </motion.div>
  );
}

/* ---------- recursion: call stack + call tree ---------- */
const CALL_W = 76;
const CALL_PX = 84;
const CALL_PY = 58;
const CALL_H = 24;

function CallTree({ calls }: { calls: CallsAtStep }) {
  const reduced = useReducedMotion();
  const tr = reduced ? { duration: 0.01 } : SPRING;
  const scroller = useRef<HTMLDivElement>(null);
  const W = calls.width * CALL_PX;
  const H = (calls.depth - 1) * CALL_PY + CALL_H + 16;
  const cx = (x: number) => x * CALL_PX + CALL_PX / 2;
  const cy = (y: number) => y * CALL_PY + CALL_H / 2;
  const byId = new Map(calls.nodes.map((n) => [n.id, n]));
  const cur = calls.nodes.find((n) => n.current);
  // keep the current call in view as the tree grows sideways
  useEffect(() => {
    const el = scroller.current;
    if (!el || !cur) return;
    const left = cx(cur.x) - CALL_PX / 2;
    if (left < el.scrollLeft) el.scrollLeft = left;
    else if (left + CALL_PX > el.scrollLeft + el.clientWidth) el.scrollLeft = left + CALL_PX - el.clientWidth;
  });
  return (
    <div className="ctree" ref={scroller}>
      <div className="tcanvas__inner" style={{ width: W, height: H }}>
        <svg className="tedges" width={W} height={H} aria-hidden>
          {calls.edges.map((e) => {
            const a = byId.get(e.from)!;
            const b = byId.get(e.to)!;
            return (
              <motion.line
                key={e.id}
                className={`tedge${a.onStack || a.current ? (b.onStack || b.current ? ' tedge--path' : '') : ''}`}
                initial={{ x1: cx(a.x), y1: cy(a.y), x2: cx(b.x), y2: cy(b.y), opacity: 0 }}
                animate={{ x1: cx(a.x), y1: cy(a.y), x2: cx(b.x), y2: cy(b.y), opacity: 1 }}
                transition={tr}
              />
            );
          })}
        </svg>
        <AnimatePresence initial={false}>
          {calls.nodes.map((n) => {
            const x = cx(n.x) - CALL_W / 2;
            const y = cy(n.y) - CALL_H / 2;
            const cls = ['cnode', n.current && 'cnode--cur', n.onStack && 'cnode--stack', n.done && !n.current && 'cnode--done', n.memo && 'cnode--memo'].filter(Boolean).join(' ');
            return (
              <motion.div key={n.id} className={cls} initial={{ x, y, opacity: 0, scale: 0.8 }} animate={{ x, y, opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={tr}>
                <div className="cnode__box" title={n.label}>
                  <span className="cnode__label">{n.label}</span>
                  {n.memo && <span className="cnode__memo">memo</span>}
                </div>
                {n.ret !== undefined && (
                  <motion.span key={String(n.ret)} className="cnode__ret" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={FADE}>
                    → <Value v={n.ret} max={10} />
                  </motion.span>
                )}
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
      {calls.more > 0 && <div className="ctree__more">… {calls.more} more {calls.more === 1 ? 'call' : 'calls'}</div>}
    </div>
  );
}

export function CallsPanel({ trace, index }: { trace: Trace; index: number }) {
  const [open, setOpen] = useState(true);
  const reduced = useReducedMotion();
  const calls = useMemo(() => buildCalls(trace, index), [trace, index]);
  if (!calls) return null;
  const row = reduced ? { duration: 0.01 } : FADE;
  return (
    <section className="card calls" aria-label="Calls">
      <div className="card__head">
        <button type="button" className="calls__toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          <ChevronRight />
          <span className="card__name">Calls</span>
        </button>
        <span className="card__badge">recursion</span>
        <span className="card__meta">
          depth {calls.stack.length} · {calls.nodes.length + calls.more} {calls.nodes.length + calls.more === 1 ? 'call' : 'calls'}
        </span>
      </div>
      {open && (
        <div className="card__body calls__body">
          <div className="cstack" aria-label="Call stack">
            <span className="cstack__title">call stack</span>
            <AnimatePresence initial={false}>
              {calls.stack.map((f) => (
                <motion.div key={f.id} layout="position" className={`cstack__row${f.current ? ' cstack__row--cur' : ''}`} initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={row}>
                  {f.label}
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
          <CallTree calls={calls} />
        </div>
      )}
    </section>
  );
}
