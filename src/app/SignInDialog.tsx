import { useState } from 'react';
import { Button, Modal } from '../design';
import { MIN_PASSWORD, signInEmail, useSync, type AuthError } from './sync';

export function SignInDialog({ onClose }: { onClose: () => void }) {
  const { user } = useSync();
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [f, setF] = useState({ name: '', email: '', password: '' });
  const [err, setErr] = useState<AuthError | null>(null);
  const [busy, setBusy] = useState(false);

  if (user) {
    queueMicrotask(onClose);
    return null;
  }
  const up = mode === 'up';
  const on = (k: 'name' | 'email' | 'password') => (e: React.ChangeEvent<HTMLInputElement>) => {
    setF({ ...f, [k]: e.target.value });
    if (err?.field === k) setErr(null);
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErr(await signInEmail(mode, f));
    setBusy(false);
  };
  const bad = (k: AuthError['field']) => (err?.field === k ? true : undefined);

  return (
    <Modal title={up ? 'Create account' : 'Sign in'} onClose={onClose} width={380}>
      <form className="signin" onSubmit={submit}>
        <p className="signin__lead">Save your code, history and progress, and pick up on any device. Without an account your code is kept only for this tab.</p>
        {up && <input aria-label="Name" placeholder="Name (optional)" autoComplete="name" value={f.name} onChange={on('name')} disabled={busy} />}
        <input aria-label="Email" type="email" required autoFocus placeholder="Email" autoComplete="email" aria-invalid={bad('email')} value={f.email} onChange={on('email')} disabled={busy} />
        {err?.field === 'email' && <p className="signin__err" role="alert">{err.message}</p>}
        <input aria-label="Password" type="password" required minLength={up ? MIN_PASSWORD : undefined} placeholder={up ? `Password (${MIN_PASSWORD}+ characters)` : 'Password'} autoComplete={up ? 'new-password' : 'current-password'} aria-invalid={bad('password')} value={f.password} onChange={on('password')} disabled={busy} />
        {err?.field === 'password' && <p className="signin__err" role="alert">{err.message}</p>}
        {err?.field === 'form' && <p className="signin__err" role="alert">{err.message}</p>}
        <Button variant="primary" type="submit" disabled={busy} aria-busy={busy}>
          {busy ? (up ? 'Creating account…' : 'Signing in…') : up ? 'Create account' : 'Sign in'}
        </Button>
        <button type="button" className="signin__switch" disabled={busy} onClick={() => { setMode(up ? 'in' : 'up'); setErr(null); }}>
          {up ? 'Have an account? Sign in' : 'No account yet? Create one'}
        </button>
      </form>
    </Modal>
  );
}
