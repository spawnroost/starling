import { LayoutGroup } from 'framer-motion';
import { useMemo } from 'react';
import type { Trace } from '../engine/types';
import { Chips, LinearCard, ListCard, SeqCard, TableCard, TreeCard } from './Renderers';
import { GraphCard, GridCard } from './GridRenderers';
import { BitsCard, FenwickCard, SegTreeCard } from './RangeRenderers';
import { DsuCard, HeapCard, IntervalsCard, TrieCard } from './StructRenderers';
import { CallsPanel, BTreeCard } from './TreeRenderers';
import { ViewAsContext } from './ViewAsMenu';
import { useViewAsMap } from './viewasStore';
import { Crumbs, WhatRan } from './WhatRan';
import { explainStep } from './explain';
import { helperContext } from './frames';
import { buildView, pointerColors } from './infer';
import type { Chip } from './infer';
import './viz.css';

export function Visualizer({ trace, index, dim }: { trace: Trace | null; index: number; dim?: boolean }) {
  const colors = useMemo(() => (trace ? pointerColors(trace) : {}), [trace]);
  const ctx = useMemo(() => (trace ? helperContext(trace, index) : null), [trace, index]);
  // inside a helper the main function's picture stays (dimmed); the helper's own variables go in a small inset
  const shownIndex = ctx?.inHelper ? ctx.mainIndex : index;
  const viewAs = useViewAsMap();
  const view = useMemo(() => (trace ? buildView(trace, shownIndex, colors, viewAs) : null), [trace, shownIndex, colors, viewAs]);
  const ex = useMemo(() => (trace ? explainStep(trace, index, colors) : null), [trace, index, colors]);
  const step = trace?.steps[index];
  const locals = useMemo<Chip[]>(
    () => (ctx?.inHelper && step ? Object.entries(step.vars).map(([name, value]) => ({ name, value, color: colors[name], changed: false })) : []),
    [ctx, step, colors],
  );

  if (!trace || !view || !step) {
    return <div className="viz__empty">{trace?.error ? 'Nothing to show yet. Fix the error to see the run.' : 'Write a function and the visualization appears here.'}</div>;
  }
  const inHelper = !!ctx?.inHelper;
  return (
    <div className={`viz${dim ? ' viz--dim' : ''}`} aria-live="off">
      {step.stack.length > 1 && <Crumbs step={step} />}
      {ex && <WhatRan ex={ex} colors={colors} />}
      {inHelper && (
        <div className="inset">
          <span className="inset__title">{ctx!.helper} locals</span>
          {locals.length ? <Chips chips={locals} stepKey={index} /> : <span className="inset__none">none</span>}
        </div>
      )}
      <div className={`viz__main${inHelper ? ' viz__main--away' : ''}`}>
        <ViewAsContext.Provider value={view.viewAs}>
        <LayoutGroup>
          {view.items.map((it) => {
            switch (it.type) {
              case 'seq':
                return <SeqCard key={`s:${it.name}`} view={it} stepKey={shownIndex} />;
              case 'linear':
                return <LinearCard key={`n:${it.name}`} view={it} />;
              case 'list':
                return <ListCard key={it.id} view={it} stepKey={shownIndex} />;
              case 'btree':
                return <BTreeCard key={it.id} view={it} stepKey={shownIndex} />;
              case 'grid':
                return <GridCard key={`g:${it.id}`} view={it} stepKey={shownIndex} />;
              case 'graph':
                return <GraphCard key={it.id} view={it} stepKey={shownIndex} />;
              case 'heap':
                return <HeapCard key={`h:${it.id}`} view={it} stepKey={shownIndex} />;
              case 'trie':
                return <TrieCard key={it.id} view={it} stepKey={shownIndex} />;
              case 'dsu':
                return <DsuCard key={`d:${it.id}`} view={it} stepKey={shownIndex} />;
              case 'intervals':
                return <IntervalsCard key={it.id} view={it} />;
              case 'segtree':
                return <SegTreeCard key={it.id} view={it} stepKey={shownIndex} />;
              case 'fenwick':
                return <FenwickCard key={it.id} view={it} stepKey={shownIndex} />;
              case 'bits':
                return <BitsCard key={it.id} view={it} stepKey={shownIndex} />;
              case 'table':
                return <TableCard key={`t:${it.name}`} view={it} stepKey={shownIndex} />;
              default:
                return <TreeCard key={`j:${it.name}`} view={it} />;
            }
          })}
          <Chips chips={view.chips} stepKey={shownIndex} />
        </LayoutGroup>
        </ViewAsContext.Provider>
      </div>
      <CallsPanel trace={trace} index={index} />
    </div>
  );
}
