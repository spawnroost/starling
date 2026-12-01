import { Check, Minus, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button, Drawer } from '../design';
import type { Attempt } from './api';
import { loadAttempts, useSync } from './sync';

export const ago = (t: number, now = Date.now()) => {
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

export function HistoryDrawer({ slug, title, onClose, onRestore }: { slug: string; title: string; onClose: () => void; onRestore: (a: Attempt) => void }) {
  const { user } = useSync();
  const [items, setItems] = useState<Attempt[] | null | undefined>(undefined);
  const [sel, setSel] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void loadAttempts(slug).then((a) => {
      if (!live) return;
      setItems(a);
      setSel(a?.[0]?.id ?? null);
    });
    return () => { live = false; };
  }, [slug]);

  const current = items?.find((a) => a.id === sel);
  return (
    <Drawer title={`History · ${title}`} onClose={onClose} width={460}>
      {!user ? (
        <p className="empty">Sign in to keep a history of your attempts.</p>
      ) : items === undefined ? (
        <p className="empty">Loading…</p>
      ) : items === null ? (
        <p className="empty">Couldn't load history. You may be offline.</p>
      ) : items.length === 0 ? (
        <p className="empty">No snapshots yet. One is saved after 30 seconds without typing, and whenever you solve.</p>
      ) : (
        <div className="history">
          <ul className="history__list" role="listbox" aria-label="Attempts">
            {items.map((a) => (
              <li key={a.id}>
                <button role="option" aria-selected={a.id === sel} className="history__item" onClick={() => setSel(a.id)}>
                  <span className={`history__state history__state--${a.passed === true ? 'pass' : a.passed === false ? 'fail' : 'none'}`}>
                    {a.passed === true ? <Check /> : a.passed === false ? <X /> : <Minus />}
                  </span>
                  <span>{ago(a.createdAt)}</span>
                  <em>{a.passed === true ? 'Passed' : a.passed === false ? 'Failed' : 'Snapshot'}</em>
                </button>
              </li>
            ))}
          </ul>
          {current && (
            <div className="history__preview">
              <div className="history__bar">
                <span>Read-only preview</span>
                <Button size="sm" variant="primary" onClick={() => { onRestore(current); onClose(); }}>Restore</Button>
              </div>
              <pre className="history__code" tabIndex={0}>{current.code}</pre>
              {current.args && <div className="history__args">{current.args}</div>}
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
}
