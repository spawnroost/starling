import { MotionConfig } from 'framer-motion';
import { AlertTriangle, CopyPlus, History, Info, RotateCcw, WandSparkles, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Group, Panel as ResizePanel, Separator } from 'react-resizable-panels';
import { IconButton, Panel } from '../design';
import { Editor } from '../editor/Editor';
import { useLiveTrace } from '../engine/useLiveTrace';
import { Player } from '../player/Player';
import { usePlayer } from '../player/usePlayer';
import type { Problem } from '../problems';
import { Visualizer } from '../viz/Visualizer';
import { copyExample, isFileSlug } from './files';
import { HistoryDrawer } from './HistoryDrawer';
import { mismatchesProblem } from './mismatch';
import { store } from './storage';
import { TestsPanel } from './TestsPanel';
import { GUEST_LOCK, markSolved, recordAttempt, useSync } from './sync';

function useHotkeys(p: ReturnType<typeof usePlayer>) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest('.cm-editor, input, textarea, select, [role="slider"], [contenteditable="true"], [role="listbox"], [role="tree"], [role="menu"]')) return;
      if (e.key === ' ' || e.code === 'Space') {
        if (el?.closest('button')) return; // native activation toggles it already
        e.preventDefault();
        p.toggle();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        p.step(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        p.step(1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [p]);
}

export function Workspace({ problem, onSignIn, onOpen }: { problem: Problem; onSignIn: () => void; onOpen: (slug: string) => void }) {
  const { user } = useSync();
  const [code, setCode] = useState(() => store.code(problem.slug) ?? problem.code);
  const [args, setArgs] = useState(() => store.args(problem.slug) ?? problem.args);
  const live = useLiveTrace(code, args);
  const trace = live.shown;
  const player = usePlayer(trace?.steps.length ?? 0);
  useHotkeys(player);
  // Live mode: every fresh run shows its final state, so what you just typed is visible right away.
  const { toEnd } = player;
  useEffect(() => toEnd(), [trace, toEnd]);

  const onCode = useCallback(
    (v: string) => {
      setCode(v);
      store.saveCode(problem.slug, v);
    },
    [problem.slug],
  );
  const onArgs = (v: string) => {
    setArgs(v);
    store.saveArgs(problem.slug, v);
  };
  // Prettier is loaded only when the button is pressed, so it stays out of the main bundle.
  const format = async () => {
    const [prettier, babel, estree] = await Promise.all([
      import('prettier/standalone'),
      import('prettier/plugins/babel'),
      import('prettier/plugins/estree'),
    ]);
    try {
      const out = await prettier.format(code, { parser: 'babel', plugins: [babel, estree], tabWidth: 2, singleQuote: true, printWidth: 90 });
      if (out !== code) onCode(out);
    } catch {
      // Code doesn't parse yet: leave it as is; the error is already shown under the line.
    }
  };

  const reset = () => {
    onCode(problem.code);
    onArgs(problem.args);
  };
  const onTestsDone = (allPassed: boolean) => {
    if (allPassed) markSolved(problem.slug);
    recordAttempt(problem.slug, allPassed);
  };
  const [history, setHistory] = useState(false);
  const isFile = isFileSlug(problem.slug);
  const copy = () => {
    const node = copyExample(problem.slug);
    if (node) onOpen(node.id);
  };
  // Closed for the rest of this tab's session; a new tab shows the warning again (guest code dies with the tab).
  const [noteOpen, setNoteOpen] = useState(() => sessionStorage.getItem('dsav.guestnote.closed') !== '1');
  const closeNote = () => {
    setNoteOpen(false);
    try {
      sessionStorage.setItem('dsav.guestnote.closed', '1');
    } catch {
      /* storage unavailable */
    }
  };

  const err = live.latest?.error;
  const edited = code !== problem.code || args !== problem.args;
  const editorError = useMemo(() => (err?.line ? { line: err.line, message: err.message } : null), [err]);
  const activeLine = !live.stale && trace?.steps[player.index] ? trace.steps[player.index].line : null;
  const argsBad = err?.kind === 'args';
  const mismatch = mismatchesProblem(problem, trace);

  return (
    <MotionConfig reducedMotion="user">
      <Group orientation="horizontal" className="split">
        <ResizePanel defaultSize="46%" minSize="26%">
          <Panel
            title={
              <span className="ptitle">
                {problem.title}
                {problem.difficulty && <span className={`badge badge--${problem.difficulty.toLowerCase()}`}>{problem.difficulty}</span>}
              </span>
            }
            actions={
              <>
                <IconButton size="sm" label="History" icon={<History />} lockedReason={user ? undefined : GUEST_LOCK} onClick={() => setHistory(true)} />
                <IconButton size="sm" label="Format code" icon={<WandSparkles />} onClick={format} />
                {!isFile && <IconButton size="sm" label="Copy to My files" icon={<CopyPlus />} onClick={copy} />}
                <IconButton size="sm" label={isFile ? 'Reset to the new-file template' : 'Reset to starter code'} icon={<RotateCcw />} onClick={reset} disabled={!edited} />
              </>
            }
          >
            <div className="editor-pane">
              {problem.description && <p className="desc">{problem.description}</p>}
              {mismatch && (
                <p className="mismatch" role="note">
                  <Info aria-hidden />
                  This code doesn't match the selected problem: running it on the current input.
                </p>
              )}
              {!user && noteOpen && (
                <p className="guestnote" role="note">
                  <AlertTriangle aria-hidden className="guestnote__icon" />
                  <span>
                    Not signed in: your code is kept only for this tab. Sign in to save it. <button type="button" onClick={onSignIn}>Sign in</button>
                  </span>
                  <button type="button" className="guestnote__close" aria-label="Dismiss" onClick={closeNote}>
                    <X aria-hidden />
                  </button>
                </p>
              )}
              <div className="editor-pane__cm">
                <Editor value={code} onChange={onCode} activeLine={activeLine} error={editorError} />
              </div>
            </div>
          </Panel>
        </ResizePanel>
        <Separator className="sep" />
        <ResizePanel defaultSize="54%" minSize="30%">
          <Panel
            title="Visualization"
            actions={trace?.fn ? <span className="fnsig">{trace.fn}({trace.params.join(', ')})</span> : null}
            footer={
              <>
                {!isFile && problem.tests?.length ? <TestsPanel tests={problem.tests} code={code} onLoadArgs={onArgs} onDone={onTestsDone} /> : null}
                <div className={`argsbar${argsBad ? ' argsbar--bad' : ''}`}>
                  <label htmlFor="args">Input</label>
                  <input id="args" spellCheck={false} autoComplete="off" value={args} onChange={(e) => onArgs(e.target.value)} placeholder={trace?.params.length ? trace.params.map((p) => `${p} = …`).join(', ') : 'name = value, …'} />
                </div>
                <Player p={player} />
              </>
            }
          >
            <div className="viz-scroll">
              {err && (
                <div className="banner" role="status">
                  <AlertTriangle />
                  <span>{err.message}</span>
                  {live.stale && <em>showing last valid run</em>}
                </div>
              )}
              <Visualizer trace={trace} index={player.index} dim={live.stale} />
            </div>
          </Panel>
        </ResizePanel>
      </Group>
      {history && user && (
        <HistoryDrawer
          slug={problem.slug}
          title={problem.title}
          onClose={() => setHistory(false)}
          onRestore={(a) => {
            onCode(a.code);
            onArgs(a.args);
          }}
        />
      )}
    </MotionConfig>
  );
}
