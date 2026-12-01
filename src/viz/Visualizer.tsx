import { LayoutGroup } from 'framer-motion';
import { useMemo } from 'react';
import type { Trace } from '../engine/types';
import { Chips, SeqCard, TableCard, TreeCard, Value } from './Renderers';
import { buildView, pointerColors } from './infer';
import './viz.css';

export function Visualizer({ trace, index, dim }: { trace: Trace | null; index: number; dim?: boolean }) {
  const colors = useMemo(() => (trace ? pointerColors(trace) : {}), [trace]);
  const view = useMemo(() => (trace ? buildView(trace, index, colors) : null), [trace, index, colors]);
  const step = trace?.steps[index];

  if (!trace || !view || !step) {
    return <div className="viz__empty">{trace?.error ? 'Nothing to show yet. Fix the error to see the run.' : 'Write a function and the visualization appears here.'}</div>;
  }
  const last = index === trace.steps.length - 1;
  return (
    <div className={`viz${dim ? ' viz--dim' : ''}`} aria-live="off">
      <div className="vstrip">
        <span className="vstrip__pill">line {step.line}</span>
        {step.stack.length > 0 && (
          <span className="vstrip__pill" title="call stack">
            {step.stack.map((f) => f.fn).join(' › ')}
          </span>
        )}
        {'ret' in step && (
          <span className="vstrip__pill vstrip__pill--ret">
            return <Value v={step.ret} max={48} />
          </span>
        )}
        {last && trace.returned && !('ret' in step) && (
          <span className="vstrip__pill vstrip__pill--ret">
            returned <Value v={trace.result} max={48} />
          </span>
        )}
      </div>
      <LayoutGroup>
        {view.items.map((it) =>
          it.type === 'seq' ? <SeqCard key={`s:${it.name}`} view={it} stepKey={index} /> : it.type === 'table' ? <TableCard key={`t:${it.name}`} view={it} stepKey={index} /> : <TreeCard key={`j:${it.name}`} view={it} />,
        )}
        <Chips chips={view.chips} stepKey={index} />
      </LayoutGroup>
    </div>
  );
}
