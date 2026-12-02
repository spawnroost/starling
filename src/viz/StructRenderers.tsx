import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useId, useState } from 'react';
import type { CSSProperties } from 'react';
import { SPRING } from '../design/motion';
import type { SVal } from '../engine/types';
import type { DsuView, HeapView, IntervalsView, TrieView } from './infer';
import { Glow, Value, ptrVar } from './Renderers';
import { isComposite, show } from './values';
import './viz.css';
import { ViewAsMenu } from './ViewAsMenu';

/** A heap item: numbers as they are, `[d, node]` arrays compactly. */
const itemText = (v: SVal): string => (isComposite(v) && v.k === 'arr' ? `[${v.v.map((x) => show(x, 5)).join(',')}]` : show(v, 8));
const useTransition = () => (useReducedMotion() ? ({ duration: 0.01 } as const) : SPRING);

/* ---------- heap ---------- */
export function HeapCard({ view, stepKey }: { view: HeapView; stepKey: number }) {
  const tr = useTransition();
  const [hover, setHover] = useState<number | null>(null);
  const size = 32;
  const nodeW = view.wide ? 54 : size;
  const px = view.wide ? 62 : 44;
  const py = 56;
  const W = view.width * px;
  const H = (view.depth - 1) * py + size + 4;
  const cx = (x: number) => x * px + px / 2;
  const cy = (y: number) => y * py + size / 2;
  const cw = view.wide ? 54 : 36;
  const pitch = cw + 4;
  return (
    <motion.div layout="position" layoutId={`card:${view.id}`} transition={SPRING} className="card">
      <div className="card__head">
        <span className="card__name">{view.name}</span>
        <span className="card__badge">{view.kind} heap</span>
        <span className="card__meta">size {view.size}</span>
        <ViewAsMenu name={view.name} />
      </div>
      <div className="card__body">
        {view.size === 0 ? (
          <div className="seq__empty">empty</div>
        ) : (
          <div className="tcanvas">
            <div className="tcanvas__inner" style={{ width: W, height: H, '--tsize': `${size}px` } as CSSProperties}>
              <svg className="tedges" width={W} height={H} aria-hidden>
                {view.edges.map((e) => (
                  <line key={e.id} className="tedge" x1={cx(view.slots[e.from].x)} y1={cy(view.slots[e.from].y)} x2={cx(view.slots[e.to].x)} y2={cy(view.slots[e.to].y)} />
                ))}
              </svg>
              <AnimatePresence initial={false}>
                {view.items.map((n) => {
                  const x = cx(n.x) - nodeW / 2;
                  const y = cy(n.y) - size / 2;
                  const cls = ['tnode', 'hnode', n.moved && 'tnode--active', n.fresh && 'tnode--frontier', hover === n.i && 'hnode--hover'].filter(Boolean).join(' ');
                  return (
                    <motion.div key={n.key} className={cls} style={{ width: nodeW }} initial={{ x, y, opacity: 0, scale: 0.6 }} animate={{ x, y, opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }} transition={tr} onMouseEnter={() => setHover(n.i)} onMouseLeave={() => setHover(null)}>
                      <div className="tnode__c">
                        <span className="hnode__t">{itemText(n.v)}</span>
                        {(n.moved || n.fresh) && <Glow stepKey={stepKey} />}
                      </div>
                      {n.top && <span className="hnode__top">top</span>}
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </div>
          </div>
        )}
        {view.size > 0 && (
          <div className="tcanvas hcells__wrap" aria-label={`${view.name} array`}>
            <div className="hcells" style={{ width: view.items.length * pitch, '--hw': `${cw}px` } as CSSProperties}>
              <AnimatePresence initial={false}>
                {view.items.map((n) => (
                  <motion.div key={n.key} className={`hcell${hover === n.i ? ' hcell--hover' : ''}${n.moved ? ' hcell--moved' : ''}${n.fresh ? ' hcell--fresh' : ''}`} initial={{ x: n.i * pitch, opacity: 0 }} animate={{ x: n.i * pitch, opacity: 1 }} exit={{ opacity: 0 }} transition={tr} onMouseEnter={() => setHover(n.i)} onMouseLeave={() => setHover(null)}>
                    <span className="hcell__i">{n.i}</span>
                    <span className="hcell__v">{itemText(n.v)}</span>
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          </div>
        )}
      </div>
    </motion.div>
  );
}

/* ---------- trie ---------- */
export function TrieCard({ view, stepKey }: { view: TrieView; stepKey: number }) {
  const tr = useTransition();
  const size = 30;
  const px = 38;
  const py = 62;
  const W = view.width * px;
  const H = (view.depth - 1) * py + size + 30; // room for a stored word / pointer tags under the lowest level
  const cx = (x: number) => x * px + px / 2;
  const cy = (y: number) => y * py + size / 2;
  const byId = new Map(view.nodes.map((n) => [n.id, n]));
  return (
    <motion.div layout="position" layoutId={`card:${view.id}`} transition={SPRING} className="card">
      <div className="card__head">
        <span className="card__name">{view.name}</span>
        <span className="card__badge">trie</span>
        <span className="card__meta">
          {view.words} {view.words === 1 ? 'word' : 'words'} · {view.nodes.length} nodes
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
                  <motion.line key={e.id} className={`tedge${e.onPath ? ' tedge--path' : ''}`} initial={{ x1: cx(a.x), y1: cy(a.y), x2: cx(b.x), y2: cy(b.y), opacity: 0 }} animate={{ x1: cx(a.x), y1: cy(a.y), x2: cx(b.x), y2: cy(b.y), opacity: 1 }} transition={tr} />
                );
              })}
            </svg>
            <AnimatePresence initial={false}>
              {view.nodes.map((n) => {
                const x = cx(n.x) - size / 2;
                const y = cy(n.y) - size / 2;
                const cls = ['tnode', n.isEnd && 'tnode--end', n.active && 'tnode--active', n.path && 'tnode--path'].filter(Boolean).join(' ');
                return (
                  <motion.div key={n.id} className={cls} initial={{ x, y, opacity: 0, scale: 0.6 }} animate={{ x, y, opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }} transition={tr}>
                    <div className="tnode__c" title={n.isEnd ? 'end of a word' : undefined}>
                      {n.ch === '' ? <span className="v--faint">•</span> : <span className="v--str">{n.ch}</span>}
                      {n.fresh && <Glow stepKey={stepKey} />}
                    </div>
                    {n.word && <span className="trie__word">{n.word}</span>}
                    {n.tags.length > 0 && (
                      <div className="tnode__tags" style={n.word ? { top: 'calc(100% + 15px)' } : undefined}>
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
        {view.more > 0 && <div className="ctree__more">… {view.more} more {view.more === 1 ? 'node' : 'nodes'}</div>}
      </div>
    </motion.div>
  );
}

/* ---------- union-find ---------- */
export function DsuCard({ view, stepKey }: { view: DsuView; stepKey: number }) {
  const tr = useTransition();
  const marker = useId().replace(/:/g, '');
  const size = 30;
  const px = 44;
  const py = 58;
  const W = view.width * px;
  const H = (view.depth - 1) * py + size + 16; // room for rank / size labels
  const cx = (x: number) => x * px + px / 2;
  const cy = (y: number) => y * py + size / 2;
  const byId = new Map(view.nodes.map((n) => [n.id, n]));
  const cw = 34;
  return (
    <motion.div layout="position" layoutId={`card:${view.id}`} transition={SPRING} className="card">
      <div className="card__head">
        <span className="card__name">{view.name}</span>
        <span className="card__badge">union-find</span>
        <span className="card__meta">
          {view.components} {view.components === 1 ? 'component' : 'components'}
        </span>
        <ViewAsMenu name={view.name} />
      </div>
      <div className="card__body">
        <div className="tcanvas">
          <div className="tcanvas__inner" style={{ width: W, height: H, '--tsize': `${size}px` } as CSSProperties}>
            <svg className="tedges" width={W} height={H} aria-hidden>
              <defs>
                <marker id={marker} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                  <path className="gmarker" d="M0 0L8 4L0 8z" />
                </marker>
              </defs>
              {view.edges.map((e) => {
                const a = byId.get(e.from)!;
                const b = byId.get(e.to)!;
                // child -> parent, stopping at the rim of both circles
                const dx = cx(b.x) - cx(a.x);
                const dy = cy(b.y) - cy(a.y);
                const d = Math.hypot(dx, dy) || 1;
                const x1 = cx(a.x) + (dx / d) * (size / 2);
                const y1 = cy(a.y) + (dy / d) * (size / 2);
                const x2 = cx(b.x) - (dx / d) * (size / 2 + 2);
                const y2 = cy(b.y) - (dy / d) * (size / 2 + 2);
                return (
                  <motion.line key={e.id} className={`dedge${e.kind === 'union' ? ' dedge--union' : e.kind === 'compress' ? ' dedge--compress' : ''}`} markerEnd={`url(#${marker})`} initial={{ x1, y1, x2, y2, opacity: 0 }} animate={{ x1, y1, x2, y2, opacity: 1 }} transition={tr} />
                );
              })}
            </svg>
            {view.nodes.map((n) => (
              <motion.div key={n.id} className={`tnode${n.root ? ' tnode--root' : ''}`} initial={false} animate={{ x: cx(n.x) - size / 2, y: cy(n.y) - size / 2 }} transition={tr}>
                <div className="tnode__c">
                  <span className="v--num">{n.id}</span>
                </div>
                {n.label !== undefined && (
                  <div className="gnode__labels" title={view.auxName}>
                    <Value v={n.label} max={4} />
                  </div>
                )}
              </motion.div>
            ))}
          </div>
        </div>
        <div className="tcanvas hcells__wrap" aria-label={`${view.name} array`}>
          <div className="hcells" style={{ width: view.parent.length * (cw + 4), '--hw': `${cw}px` } as CSSProperties}>
            {view.parent.map((c, i) => (
              <div key={i} className={`hcell${c.root ? ' hcell--root' : ''}`} style={{ transform: `translateX(${i * (cw + 4)}px)` }}>
                <span className="hcell__i">{i}</span>
                <span className="hcell__v">
                  <Value v={c.v} max={4} />
                </span>
                {c.changed && <Glow stepKey={stepKey} />}
              </div>
            ))}
          </div>
        </div>
        {view.aux && (
          <div className="dsu__aux">
            {view.auxName}: {view.aux.map((x) => show(x, 4)).join(' ')}
          </div>
        )}
      </div>
    </motion.div>
  );
}

/* ---------- intervals ---------- */
const BAR_H = 22;
const BAR_GAP = 4;

export function IntervalsCard({ view }: { view: IntervalsView }) {
  const tr = useTransition();
  const span = view.max - view.min || 1;
  const pct = (v: number) => ((v - view.min) / span) * 100;
  return (
    <motion.div layout="position" layoutId={`card:${view.id}`} transition={SPRING} className="card">
      <div className="card__head">
        <span className="card__name">{view.lanes.map((l) => l.name).join(' · ')}</span>
        <span className="card__badge">intervals</span>
        <span className="card__meta">{view.lanes.map((l) => l.bars.length).join(' / ')}</span>
        <ViewAsMenu name={view.name} />
      </div>
      <div className="card__body ivl">
        {view.lanes.map((lane) => {
          const h = lane.rows * (BAR_H + BAR_GAP) + 14; // 14: room for pointer tags above the first row
          return (
            <div key={lane.name} className="ivl__lane">
              {view.lanes.length > 1 && <span className="ivl__name">{lane.name}</span>}
              <div className="ivl__track" style={{ height: h }}>
                {view.sweep && <div className="ivl__sweep" style={{ left: `${pct(view.sweep.value)}%` }} title={`${view.sweep.name} = ${view.sweep.value}`} />}
                <AnimatePresence initial={false}>
                  {lane.bars.map((b) => (
                    <motion.div
                      key={b.id}
                      className={`ivl__bar${b.active ? ' ivl__bar--active' : ''}${b.compare ? ' ivl__bar--compare' : ''}`}
                      style={{ height: BAR_H }}
                      initial={{ left: `${pct(b.s)}%`, width: `${pct(b.e) - pct(b.s)}%`, top: 14 + b.row * (BAR_H + BAR_GAP), opacity: 0 }}
                      animate={{ left: `${pct(b.s)}%`, width: `${pct(b.e) - pct(b.s)}%`, top: 14 + b.row * (BAR_H + BAR_GAP), opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={tr}
                    >
                      <span className="ivl__label">
                        [{b.s},{b.e}]
                      </span>
                      {b.tags.length > 0 && (
                        <span className="ivl__tags">
                          {b.tags.map((t) => (
                            <span key={t.name} className="tnode__tag" style={{ '--c': ptrVar(t.color) } as CSSProperties}>
                              {t.name}
                            </span>
                          ))}
                        </span>
                      )}
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>
            </div>
          );
        })}
        <div className="ivl__axis" aria-hidden>
          {view.ticks.map((t) => (
            <span key={t} className="ivl__tick" style={{ left: `${pct(t)}%` }}>
              {t}
            </span>
          ))}
        </div>
      </div>
    </motion.div>
  );
}
