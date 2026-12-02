import * as Menu from '@radix-ui/react-dropdown-menu';
import { Check, Eye } from 'lucide-react';
import { createContext, useContext } from 'react';
import type { ViewAsInfo, ViewKind } from './viewas';
import { KIND_LABEL } from './viewas';
import { setViewAs } from './viewasStore';
import './viz.css';

/** The "view as…" menus of the cards on screen, by variable name (set by the Visualizer). */
export const ViewAsContext = createContext<Record<string, ViewAsInfo>>({});

/** The small "view as…" menu in a card head: the views valid for the variable's value, and "Auto". */
export function ViewAsMenu({ name }: { name: string }) {
  const info = useContext(ViewAsContext)[name];
  if (!info) return null;
  return (
    <>
      {info.note && (
        <span className="vam__note" title={info.note}>
          auto
        </span>
      )}
      <Menu.Root>
        <Menu.Trigger asChild>
          <button type="button" className="vam__btn" aria-label={`View ${name} as…`} title="View as…">
            <Eye aria-hidden />
          </button>
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Content className="vam__menu" align="end" sideOffset={4}>
            <Menu.Label className="vam__label">View {name} as…</Menu.Label>
            <Menu.RadioGroup value={info.choice} onValueChange={(v) => setViewAs(info.key, v === 'auto' ? null : (v as ViewKind))}>
              <Menu.RadioItem value="auto" className="vam__item">
                <span className="vam__check">
                  <Menu.ItemIndicator>
                    <Check aria-hidden />
                  </Menu.ItemIndicator>
                </span>
                Auto
              </Menu.RadioItem>
              {info.options.map((k) => (
                <Menu.RadioItem key={k} value={k} className="vam__item">
                  <span className="vam__check">
                    <Menu.ItemIndicator>
                      <Check aria-hidden />
                    </Menu.ItemIndicator>
                  </span>
                  {KIND_LABEL[k]}
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
            {info.note && <div className="vam__hint">{info.note}</div>}
          </Menu.Content>
        </Menu.Portal>
      </Menu.Root>
    </>
  );
}

/** The bars / cells switch in the head of a sorting array's card. */
export function BarsToggle({ name, bars }: { name: string; bars: boolean }) {
  const info = useContext(ViewAsContext)[name];
  if (!info) return null;
  return (
    <button type="button" className="vam__toggle" aria-pressed={bars} title={bars ? 'Show as cells' : 'Show as bars'} onClick={() => setViewAs(info.key, bars ? 'cells' : 'bars')}>
      {bars ? 'bars' : 'cells'}
    </button>
  );
}
