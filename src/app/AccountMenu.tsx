import { BarChart3, LogOut } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '../design';
import { SignInDialog } from './SignInDialog';
import { signOut, useSync } from './sync';

export function AccountMenu({ onProgress }: { onProgress: () => void }) {
  const { user, status, ready } = useSync();
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', down);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('mousedown', down);
      window.removeEventListener('keydown', key);
    };
  }, [open]);

  if (!user) {
    return (
      <>
        <Button size="sm" variant="secondary" onClick={() => setDialog(true)} disabled={!ready}>Sign in</Button>
        {dialog && <SignInDialog onClose={() => setDialog(false)} />}
      </>
    );
  }
  const initial = (user.name || user.email).trim().charAt(0).toUpperCase();
  const label = status === 'offline' ? 'Offline: changes will sync when you reconnect' : status === 'syncing' ? 'Syncing…' : 'Synced';
  return (
    <div className="select" ref={ref}>
      <button type="button" className="avatar" aria-haspopup="menu" aria-expanded={open} aria-label={`Account: ${user.email}`} title={label} onClick={() => setOpen((o) => !o)}>
        {user.image ? <img src={user.image} alt="" referrerPolicy="no-referrer" /> : initial}
        <span className={`avatar__dot avatar__dot--${status}`} />
      </button>
      {open && (
        <div role="menu" className="select__menu select__menu--right account">
          <div className="account__who">
            <strong>{user.name}</strong>
            <span>{user.email}</span>
            <em>{label}</em>
          </div>
          <button role="menuitem" className="select__item" onClick={() => { setOpen(false); onProgress(); }}>
            <BarChart3 size={13} /> Progress
          </button>
          <button role="menuitem" className="select__item" onClick={() => { setOpen(false); void signOut(); }}>
            <LogOut size={13} /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}
