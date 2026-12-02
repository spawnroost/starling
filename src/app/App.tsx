import { BarChart3, Moon, PanelLeft, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';
import { IconButton, TooltipProvider } from '../design';
import { AccountMenu } from './AccountMenu';
import { resolveProblem, useTree } from './files';
import { Progress } from './Progress';
import { isQuickOpenKey, QuickOpen } from './QuickOpen';
import { Sidebar, useSidebar } from './Sidebar';
import { SignInDialog } from './SignInDialog';
import { store } from './storage';
import { GUEST_LOCK, startSync, useSync } from './sync';
import { Workspace } from './Workspace';
import './app.css';

export function App() {
  const [slug, setSlug] = useState(() => store.problem() ?? '');
  const [theme, setTheme] = useState<string>(() => store.theme() ?? 'dark');
  const [view, setView] = useState<'work' | 'progress'>('work');
  const [signIn, setSignIn] = useState(false);
  const [quick, setQuick] = useState(false);
  const [revealKey, setRevealKey] = useState(0);
  const { solved, user, pullRev, ready } = useSync();
  useTree(); // re-render when files are renamed or deleted
  const sidebar = useSidebar();
  const problem = resolveProblem(slug);
  const open = (s: string) => {
    setSlug(s);
    store.saveProblem(s);
    store.pushRecent(s);
    setView('work');
  };
  const openFromSearch = (s: string) => {
    open(s);
    setRevealKey((k) => k + 1);
  };

  useEffect(() => startSync(), []);
  // Ctrl/⌘+P opens quick open. Capture phase on window so it also wins while the editor has focus.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!isQuickOpenKey(e)) return;
      e.preventDefault();
      e.stopPropagation();
      setQuick(true);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);
  useEffect(() => {
    if (!user) setView('work');
  }, [user]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    store.saveTheme(theme);
  }, [theme]);

  return (
    <TooltipProvider>
      <div className="app">
        <header className="header">
          <div className="brand">
            <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden>
              <rect width="16" height="16" rx="4" fill="var(--accent)" />
              <rect x="3" y="8" width="3" height="5" rx="1" fill="var(--text-on-accent)" />
              <rect x="6.5" y="5" width="3" height="8" rx="1" fill="var(--text-on-accent)" />
              <rect x="10" y="3" width="3" height="10" rx="1" fill="var(--text-on-accent)" />
            </svg>
            <span>Starling</span>
          </div>
          <span className="header__sep" />
          <IconButton label={sidebar.open ? 'Hide files' : 'Show files'} icon={<PanelLeft />} aria-pressed={sidebar.open} onClick={sidebar.toggle} />
          <div className="header__right">
            <IconButton label="Progress" icon={<BarChart3 />} lockedReason={user ? undefined : GUEST_LOCK} onClick={() => setView(view === 'progress' ? 'work' : 'progress')} />
            <IconButton label={theme === 'dark' ? 'Light theme' : 'Dark theme'} icon={theme === 'dark' ? <Sun /> : <Moon />} onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} />
            <AccountMenu onProgress={() => setView('progress')} />
          </div>
        </header>
        <main className="main">
          {sidebar.open && <Sidebar slug={problem.slug} solved={solved} width={sidebar.w} revealKey={revealKey} onResize={sidebar.resize} onOpen={open} onSearch={() => setQuick(true)} />}
          <div className="main__content">
            {!ready ? null : view === 'progress' && user ? <Progress onBack={() => setView('work')} onSignIn={() => setSignIn(true)} /> : <Workspace key={`${problem.slug}:${pullRev}`} problem={problem} onSignIn={() => setSignIn(true)} onOpen={open} />}
          </div>
        </main>
        {quick && <QuickOpen solved={solved} onOpen={openFromSearch} onClose={() => setQuick(false)} />}
        {signIn && <SignInDialog onClose={() => setSignIn(false)} />}
      </div>
    </TooltipProvider>
  );
}
