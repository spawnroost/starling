import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runTrace } from '../engine/run';
import { problems } from '../problems';
import { buildView, pointerColors } from './infer';
import { BitsCard, FenwickCard, SegTreeCard } from './RangeRenderers';
import { SeqCard } from './Renderers';
import { ViewAsContext, ViewAsMenu } from './ViewAsMenu';

const trace = (slug: string) => {
  const p = problems.find((x) => x.slug === slug)!;
  return runTrace(p.code, p.args);
};

/** every step of each example renders its card without throwing */
describe('range-tree, bits and bars cards render', () => {
  const cases: [string, string][] = [
    ['range-sum-query-mutable', 'segtree'],
    ['range-sum-query-bit', 'fenwick'],
    ['number-of-1-bits', 'bits'],
    ['single-number', 'bits'],
    ['bubble-sort', 'seq'],
    ['quick-sort', 'seq'],
  ];
  for (const [slug, type] of cases) {
    it(`${slug}: ${type}`, () => {
      const t = trace(slug);
      const colors = pointerColors(t);
      let drawn = 0;
      t.steps.forEach((_, i) => {
        const v = buildView(t, i, colors);
        for (const it of v.items) {
          if (it.type !== type || (it.type === 'seq' && !it.bars)) continue;
          const html = renderToString(
            <ViewAsContext.Provider value={v.viewAs}>
              {it.type === 'segtree' ? <SegTreeCard view={it} stepKey={i} /> : it.type === 'fenwick' ? <FenwickCard view={it} stepKey={i} /> : it.type === 'bits' ? <BitsCard view={it} stepKey={i} /> : it.type === 'seq' ? <SeqCard view={it} stepKey={i} /> : <></>}
            </ViewAsContext.Provider>,
          );
          expect(html).toContain('card__head');
          expect(html).toContain('View ' + it.name + ' as');
          drawn++;
        }
      });
      expect(drawn).toBeGreaterThan(0);
    });
  }
  it('bars: one bar per item, the toggle reads "bars"', () => {
    const t = trace('bubble-sort');
    const v = buildView(t, 5, pointerColors(t));
    const s = v.items.find((x) => x.type === 'seq')!;
    const html = renderToString(<ViewAsContext.Provider value={v.viewAs}>{s.type === 'seq' && <SeqCard view={s} stepKey={5} />}</ViewAsContext.Provider>);
    expect((html.match(/class="bar[ "]/g) ?? []).length).toBe(7);
    expect(html).toContain('vam__toggle');
  });
});

describe('view as menu', () => {
  it('renders nothing for a variable without an entry (cards drawn outside the Visualizer)', () => {
    expect(renderToString(<ViewAsMenu name="x" />)).toBe('');
  });
  it('a faint note appears when a stored choice was ignored', () => {
    const html = renderToString(
      <ViewAsContext.Provider value={{ x: { key: 'f:x', name: 'x', choice: 'auto', options: ['cells'], note: 'Heap does not fit x now, showing the automatic view' } }}>
        <ViewAsMenu name="x" />
      </ViewAsContext.Provider>,
    );
    expect(html).toContain('vam__note');
  });
});

describe('stored choices (localStorage starling.viewAs)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });
  const stub = () => {
    const mem = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) });
    return mem;
  };
  it('setViewAs writes the map under starling.viewAs; null resets to auto', async () => {
    const mem = stub();
    vi.resetModules();
    const { setViewAs } = await import('./viewasStore');
    setViewAs('twoSum:nums', 'bars');
    setViewAs('twoSum:seen', 'json');
    expect(JSON.parse(mem.get('starling.viewAs')!)).toEqual({ 'twoSum:nums': 'bars', 'twoSum:seen': 'json' });
    setViewAs('twoSum:nums', null);
    expect(JSON.parse(mem.get('starling.viewAs')!)).toEqual({ 'twoSum:seen': 'json' });
    setViewAs('twoSum:seen', null);
    expect(mem.has('starling.viewAs')).toBe(false);
  });
  it('reads what an earlier session stored, ignoring junk', async () => {
    const mem = stub();
    mem.set('starling.viewAs', '{"f:a":"heap","f:b":"zzz"}');
    vi.resetModules();
    const { useViewAsMap } = await import('./viewasStore');
    expect(typeof useViewAsMap).toBe('function');
    const { parseViewAs } = await import('./viewas');
    expect(parseViewAs(mem.get('starling.viewAs')!)).toEqual({ 'f:a': 'heap' });
  });
});
