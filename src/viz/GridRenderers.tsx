import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useId } from 'react';
import type { CSSProperties } from 'react';
import { FADE, SPRING } from '../design/motion';
import type { SVal } from '../engine/types';
import type { GraphView, GridView } from './infer';
import { Glow, Value, ptrVar } from './Renderers';
import { isComposite } from './values';
import './viz.css';
import { ViewAsMenu } from './ViewAsMenu';

/** Short text for a grid cell: booleans as T / F, null as a dot, Infinity as ∞. */
export function cellText(v: SVal): string {
  if (v === true) return 'T';
  if (v === false) return 'F';
  if (v === null) return '·';
  if (v === undefined) return '';
  if (typeof v === 'number') return v === Infinity ? '∞' : v === -Infinity ? '-∞' : String(v);
  if (typeof v === 'string') return v === ' ' ? '␣' : v;
  return isComposite(v) ? '…' : String(v);
}

/* ---------- grid / DP table ---------- */
const GAP = 3;
const ROW_HDR = 46;
const COL_HDR = 34;

export function GridCard({ view, stepKey }: { view: GridView; stepKey: number }) {
  const reduced = useReducedMotion();
  const tr = reduced ? { duration: 0.01 } : SPRING;
  const marker = useId();
  const cell = view.cols > 24 ? 26 : view.cols > 12 ? 30 : 36;
  const pitch = cell + GAP;
  const W = ROW_HDR + view.cols * pitch - GAP;
  const H = COL_HDR + view.rows * pitch - GAP;
  const cx = (c: number) => ROW_HDR + c * pitch + cell / 2;
  const cy = (r: number) => COL_HDR + r * pitch + cell / 2;
  const kind = view.oneD ? 'dp array' : view.dp ? 'dp table' : 'grid';
  return (
    <motion.div layout="position" layoutId={`card:${view.id}`} transition={SPRING} className="card">
      <div className="card__head">
        <span className="card__name">{view.name}</span>
        <span className="card__badge">{kind}</span>
        <span className="card__meta">
          {view.visited !== null ? `${view.visited} visited · ` : ''}
          {view.oneD ? `${view.cols} cells` : `${view.rows}×${view.cols}`}
        </span>
        <ViewAsMenu name={view.name} />
      </div>
      <div className="card__body">
        <div className="grid__scroll">
          <div className="grid__inner" style={{ width: W, height: H, '--gcell': `${cell}px`, '--ghdr': `${ROW_HDR}px`, '--gtop': `${COL_HDR}px` } as CSSProperties}>
            <div className="grid__cols" style={{ gridTemplateColumns: `repeat(${view.cols}, ${cell}px)` }}>
              {view.colTags.map((tags, c) => (
                <div key={c} className={`ghead ghead--col${tags.length ? ' ghead--on' : ''}`} style={tags.length ? ({ '--c': ptrVar(tags[0].color) } as CSSProperties) : undefined}>
                  <span className="ghead__i">{c}</span>
                  {tags.slice(0, 2).map((t) => (
                    <span key={t.name} className="ghead__tag" style={{ '--c': ptrVar(t.color) } as CSSProperties}>
                      {t.name}
                    </span>
                  ))}
                </div>
              ))}
            </div>
            <div className="grid__body">
              {view.cells.map((row, r) => (
                <div key={r} className="grid__row" style={{ gridTemplateColumns: `${ROW_HDR}px repeat(${view.cols}, ${cell}px)` }}>
                  <div className={`ghead ghead--row${view.rowTags[r].length ? ' ghead--on' : ''}`}>
                    <span className="ghead__i">{view.oneD ? '' : r}</span>
                    {view.rowTags[r].slice(0, 2).map((t) => (
                      <span key={t.name} className="ghead__tag" style={{ '--c': ptrVar(t.color) } as CSSProperties}>
                        {t.name}
                      </span>
                    ))}
                  </div>
                  {row.map((c, i) => {
                    const cls = ['gcell', c.visited && 'gcell--visited', c.frontier && 'gcell--frontier', c.current && 'gcell--cur', c.unwritten && 'gcell--blank'].filter(Boolean).join(' ');
                    return (
                      <div key={i} className={cls} style={c.current ? ({ '--ring': ptrVar(c.current) } as CSSProperties) : undefined}>
                        <motion.span key={String(c.v)} className={`gcell__v${typeof c.v === 'string' ? ' gcell__v--str' : ''}`} initial={{ opacity: 0, y: -3 }} animate={{ opacity: 1, y: 0 }} transition={reduced ? { duration: 0.01 } : FADE}>
                          {cellText(c.v)}
                        </motion.span>
                        {c.changed && <Glow stepKey={stepKey} />}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
            {view.arrows.length > 0 && (
              <svg className="grid__arrows" width={W} height={H} aria-hidden>
                <defs>
                  <marker id={marker} viewBox="0 0 8 8" refX="6" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M0 0L8 4L0 8z" fill="currentColor" />
                  </marker>
                </defs>
                <AnimatePresence>
                  {view.arrows.map((a) => {
                    // stop short of the cell centres so the arrowhead is visible
                    const x1 = cx(a.from[1]);
                    const y1 = cy(a.from[0]);
                    const x2 = cx(a.to[1]);
                    const y2 = cy(a.to[0]);
                    const d = Math.hypot(x2 - x1, y2 - y1) || 1;
                    const k = (cell * 0.38) / d;
                    return (
                      <motion.line
                        key={`${a.from}>${a.to}`}
                        className="grid__arrow"
                        markerEnd={`url(#${marker})`}
                        x1={x1 + (x2 - x1) * k}
                        y1={y1 + (y2 - y1) * k}
                        x2={x2 - (x2 - x1) * k}
                        y2={y2 - (y2 - y1) * k}
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={tr}
                      />
                    );
                  })}
                </AnimatePresence>
              </svg>
            )}
          </div>
        </div>
      </div>
    </motion.div>
  );
}

/* ---------- graph ---------- */
export function GraphCard({ view, stepKey }: { view: GraphView; stepKey: number }) {
  const reduced = useReducedMotion();
  const tr = reduced ? { duration: 0.01 } : SPRING;
  const marker = useId();
  const n = view.nodes.length;
  const size = n > 30 ? 22 : 30;
  const W = n > 20 ? 560 : 420;
  const H = n > 20 ? 360 : 260;
  const padX = size / 2 + 22;
  const padY = size / 2 + 26;
  const px = (x: number) => padX + x * (W - 2 * padX);
  const py = (y: number) => padY + y * (H - 2 * padY);
  const byId = new Map(view.nodes.map((v) => [v.id, v]));
  return (
    <motion.div layout="position" layoutId={`card:${view.id}`} transition={SPRING} className="card">
      <div className="card__head">
        <span className="card__name">{view.name}</span>
        <span className="card__badge">{view.directed ? 'directed graph' : 'graph'}</span>
        <span className="card__meta">
          {view.visited > 0 ? `${view.visited} visited · ` : ''}
          {n} nodes · {view.edges.length} edges
        </span>
        <ViewAsMenu name={view.name} />
      </div>
      <div className="card__body">
        <div className="tcanvas">
          <div className="tcanvas__inner" style={{ width: W, height: H, '--tsize': `${size}px` } as CSSProperties}>
            <svg className="tedges" width={W} height={H} aria-hidden>
              {view.directed && (
                <defs>
                  <marker id={marker} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                    <path className="gmarker" d="M0 0L8 4L0 8z" />
                  </marker>
                </defs>
              )}
              <AnimatePresence initial={false}>
                {view.edges.map((e) => {
                  const a = byId.get(e.from);
                  const b = byId.get(e.to);
                  if (!a || !b) return null;
                  let x1 = px(a.x);
                  let y1 = py(a.y);
                  let x2 = px(b.x);
                  let y2 = py(b.y);
                  const d = Math.hypot(x2 - x1, y2 - y1) || 1;
                  const ux = (x2 - x1) / d;
                  const uy = (y2 - y1) / d;
                  // directed edges stop at the rim of the target node; two-way pairs sit side by side
                  const off = e.both ? 4 : 0;
                  x1 += -uy * off;
                  y1 += ux * off;
                  x2 += -uy * off;
                  y2 += ux * off;
                  if (view.directed) {
                    x1 += ux * (size / 2);
                    y1 += uy * (size / 2);
                    x2 -= ux * (size / 2 + 2);
                    y2 -= uy * (size / 2 + 2);
                  }
                  const mx = (x1 + x2) / 2;
                  const my = (y1 + y2) / 2;
                  return (
                    <motion.g key={e.id} className={`gedge${e.active ? ' gedge--active' : ''}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={reduced ? { duration: 0.01 } : FADE}>
                      <line x1={x1} y1={y1} x2={x2} y2={y2} markerEnd={view.directed ? `url(#${marker})` : undefined} />
                      {e.w !== undefined && (
                        <text x={mx - uy * 8} y={my + ux * 8} className="gedge__w" textAnchor="middle" dominantBaseline="middle">
                          {cellText(e.w)}
                        </text>
                      )}
                    </motion.g>
                  );
                })}
              </AnimatePresence>
            </svg>
            {view.nodes.map((v) => {
              const cls = ['tnode', 'gnode', v.active && 'tnode--active', v.frontier && 'tnode--frontier', v.visited && 'tnode--visited'].filter(Boolean).join(' ');
              return (
                <motion.div key={v.id} className={cls} initial={false} animate={{ x: px(v.x) - size / 2, y: py(v.y) - size / 2 }} transition={tr}>
                  <div className="tnode__c">
                    <Value v={/^-?\d+$/.test(v.id) ? Number(v.id) : v.id} max={4} />
                    {v.changed && <Glow stepKey={stepKey} />}
                  </div>
                  {v.tags.length > 0 && (
                    <div className="gnode__tags">
                      {v.tags.map((t) => (
                        <span key={t.name} className="tnode__tag" style={{ '--c': ptrVar(t.color) } as CSSProperties}>
                          {t.name}
                        </span>
                      ))}
                    </div>
                  )}
                  {v.labels.length > 0 && (
                    <div className="gnode__labels">
                      {v.labels.map((l) => (
                        <span key={l.name} title={l.name}>
                          <Value v={l.value} max={6} />
                        </span>
                      ))}
                    </div>
                  )}
                </motion.div>
              );
            })}
          </div>
        </div>
      </div>
    </motion.div>
  );
}
