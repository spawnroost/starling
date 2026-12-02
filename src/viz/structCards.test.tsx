import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { runTrace } from '../engine/run';
import { problems } from '../problems';
import { buildView, pointerColors } from './infer';
import { DsuCard, HeapCard, IntervalsCard, TrieCard } from './StructRenderers';

/** every step of each example renders its heap / trie / union-find / interval card without throwing */
describe('struct cards render', () => {
  const cases: [string, string][] = [
    ['kth-largest-element', 'heap'],
    ['top-k-frequent-elements', 'heap'],
    ['implement-trie', 'trie'],
    ['redundant-connection', 'dsu'],
    ['merge-intervals', 'intervals'],
    ['meeting-rooms-ii', 'intervals'],
  ];
  for (const [slug, type] of cases) {
    it(`${slug}: ${type}`, () => {
      const p = problems.find((x) => x.slug === slug)!;
      const t = runTrace(p.code, p.args);
      const colors = pointerColors(t);
      let drawn = 0;
      t.steps.forEach((_, i) => {
        for (const it of buildView(t, i, colors).items) {
          if (it.type !== type) continue;
          const html = renderToString(it.type === 'heap' ? <HeapCard view={it} stepKey={i} /> : it.type === 'trie' ? <TrieCard view={it} stepKey={i} /> : it.type === 'dsu' ? <DsuCard view={it} stepKey={i} /> : it.type === 'intervals' ? <IntervalsCard view={it} /> : <></>);
          expect(html).toContain('card__head');
          drawn++;
        }
      });
      expect(drawn).toBeGreaterThan(0);
    });
  }
});
