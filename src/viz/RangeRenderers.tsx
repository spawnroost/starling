import { motion, useReducedMotion } from 'framer-motion';
import type { CSSProperties } from 'react';
import { SPRING } from '../design/motion';
import type { BitsView, FenwickView, SegTreeView } from './infer';
import { Glow, Value } from './Renderers';
import { ViewAsMenu } from './ViewAsMenu';
import './viz.css';

const useTransition = () => (useReducedMotion() ? ({ duration: 0.01 } as const) : SPRING);

/* ---------- segment tree ---------- */
export function SegTreeCard({ view, stepKey }: { view: SegTreeView; stepKey: number }) {
  const tr = useTransition();
  const w = 46;
  const h = 38;
  const px = 54;
  const py = 62;
  const W = view.width * px;
  const H = (view.depth - 1) * py + h + 4;
  const cx = (x: number) => x * px + px / 2;
  const cy = (y: number) => y * py + h / 2;
  const byI = new Map(view.nodes.map((n) => [n.i, n]));
  return (
    <motion.div layout="position" layoutId={`card:${view.id}`} transition={SPRING} className="card">
      <div className="card__head">
        <span className="card__name">{view.name}</span>
        <span className="card__badge">segment tree</span>
        <span className="card__meta">
          {view.query ? `query [${view.query[0]}..${view.query[1]}] · ` : ''}
          {view.n} items
        </span>
        <ViewAsMenu name={view.name} />
      </div>
      <div className="card__body">
        <div className="tcanvas">
          <div className="tcanvas__inner" style={{ width: W, height: H }}>
            <svg className="tedges" width={W} height={H} aria-hidden>
              {view.edges.map((e) => {
                const a = byI.get(e.from)!;
                const b = byI.get(e.to)!;
                return <line key={e.id} className={`tedge${a.path && b.path ? ' tedge--path' : ''}`} x1={cx(a.x)} y1={cy(a.y)} x2={cx(b.x)} y2={cy(b.y)} />;
              })}
            </svg>
            {view.nodes.map((n) => {
              const x = cx(n.x) - w / 2;
              const y = cy(n.y) - h / 2;
              const cls = ['snode', n.path && 'snode--path', n.cur && 'snode--cur', n.cover === 'full' && 'snode--full', n.cover === 'partial' && 'snode--partial', !n.built && 'snode--empty'].filter(Boolean).join(' ');
              return (
                <motion.div key={n.i} className={cls} style={{ width: w, height: h }} initial={false} animate={{ x, y }} transition={tr} title={`node ${n.i} covers [${n.l}..${n.r}]${n.cover ? (n.cover === 'full' ? ' (fully inside the query)' : ' (partly inside the query)') : ''}`}>
                  <span className="snode__v">{n.built ? <Value v={n.value} max={6} /> : '·'}</span>
                  <span className="snode__r">{n.l === n.r ? `[${n.l}]` : `[${n.l}..${n.r}]`}</span>
                  {n.changed && <Glow stepKey={stepKey} />}
                </motion.div>
              );
            })}
          </div>
        </div>
      </div>
    </motion.div>
  );
}

/* ---------- Fenwick tree ---------- */
export function FenwickCard({ view, stepKey }: { view: FenwickView; stepKey: number }) {
  const cell = 34;
  const pitch = cell + 4;
  const levels = Math.max(0, ...view.levels) + 1;
  const W = view.n * pitch - 4;
  const trail = new Set(view.trail);
  return (
    <motion.div layout="position" layoutId={`card:${view.id}`} transition={SPRING} className="card">
      <div className="card__head">
        <span className="card__name">{view.name}</span>
        <span className="card__badge">fenwick tree</span>
        <span className="card__meta">{view.cur !== undefined ? `${view.walker} = ${view.cur} · ` : ''}{view.n} items</span>
        <ViewAsMenu name={view.name} />
      </div>
      <div className="card__body">
        <div className="seq__scroll">
          <div className="fen" style={{ width: W, '--fw': `${cell}px` } as CSSProperties}>
            <div className="fen__row fen__row--idx">
              {view.values.map((_, k) => (
                <span key={k} className={`fen__i${view.cur === k + 1 ? ' fen__i--cur' : ''}`} style={{ left: k * pitch, width: cell }}>
                  {k + 1}
                </span>
              ))}
            </div>
            {view.base && (
              <div className="fen__row fen__row--base" aria-label="base array">
                {view.base.map((v, k) => (
                  <span key={k} className="fen__cell fen__cell--base" style={{ left: k * pitch, width: cell }}>
                    <Value v={v} max={5} />
                  </span>
                ))}
              </div>
            )}
            <div className="fen__row fen__row--tree" aria-label={`${view.name} values`}>
              {view.values.map((v, k) => (
                <span key={k} className={`fen__cell${trail.has(k + 1) ? ' fen__cell--path' : ''}${view.cur === k + 1 ? ' fen__cell--cur' : ''}`} style={{ left: k * pitch, width: cell }}>
                  <Value v={v} max={5} />
                  {view.changed[k] && <Glow stepKey={stepKey} />}
                </span>
              ))}
            </div>
            <div className="fen__brackets" style={{ height: levels * 18 }} aria-hidden>
              {view.values.map((_, k) => {
                const i = k + 1;
                const span = 2 ** view.levels[k];
                return (
                  <span key={i} className={`fen__br${trail.has(i) ? ' fen__br--path' : ''}${view.cur === i ? ' fen__br--cur' : ''}`} style={{ left: (i - span) * pitch, width: span * pitch - 4, top: view.levels[k] * 18 }}>
                    <span className="fen__brl">{i}</span>
                  </span>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </motion.div>
  );
}

/* ---------- bits ---------- */
export function BitsCard({ view, stepKey }: { view: BitsView; stepKey: number }) {
  const cell = view.width > 16 ? 20 : 28;
  const main = view.rows[0];
  return (
    <motion.div layout="position" layoutId={`card:${view.id}`} transition={SPRING} className="card">
      <div className="card__head">
        <span className="card__name">{view.name}</span>
        <span className="card__badge">bits</span>
        <span className="card__meta">{main.value}</span>
        <ViewAsMenu name={view.name} />
      </div>
      <div className="card__body">
        <div className="seq__scroll">
          <div className="bits" style={{ '--bw': `${cell}px` } as CSSProperties}>
              {view.rows.map((r) => (
                <div key={r.name} className={`bits__row${r.role === 'mask' ? ' bits__row--mask' : ''}`}>
                  <span className="bits__label">{r.label}</span>
                  <span className="bits__cells" role="img" aria-label={`${r.label} = ${r.value}`}>
                    {r.bits.map((b, k) => (
                      <span key={k} className={`bit${b ? ' bit--on' : ''}${(view.width - k) % 4 === 0 && k > 0 ? ' bit--gap' : ''}`}>
                        {b}
                        {r.flash[k] && <Glow stepKey={stepKey} />}
                      </span>
                    ))}
                  </span>
                  <span className="bits__dec">{r.value}</span>
                </div>
              ))}
          </div>
        </div>
      </div>
    </motion.div>
  );
}
