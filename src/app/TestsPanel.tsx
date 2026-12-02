import { Check, ChevronRight, ListChecks, LoaderCircle, Play, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '../design';
import type { TestCase, TestOutcome } from '../engine/cases';
import { TraceClient } from '../engine/client';

type Row = TestOutcome | 'running';

/**
 * "Run tests" for an example: each case runs in its own worker run (a separate worker from the live one, so the shown trace
 * is untouched). Results are dropped when the code changes. Clicking a case loads its args into the Input box.
 */
export function TestsPanel({ tests, code, onLoadArgs, onDone }: { tests: TestCase[]; code: string; onLoadArgs: (args: string) => void; onDone: (allPassed: boolean) => void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [running, setRunning] = useState(false);
  const [open, setOpen] = useState(true);
  const client = useRef<TraceClient | null>(null);
  const token = useRef(0);

  const cancel = () => {
    token.current++;
    client.current?.dispose();
    client.current = null;
  };
  useEffect(() => cancel, []);
  // Results describe the code that ran: a new edit invalidates them (and stops a run in progress).
  useEffect(() => {
    cancel();
    setRows(null);
    setRunning(false);
  }, [code]);

  const run = async () => {
    cancel();
    const mine = token.current;
    const c = (client.current = new TraceClient());
    setRunning(true);
    setOpen(true);
    const out: Row[] = tests.map(() => 'running');
    setRows([...out]);
    for (let i = 0; i < tests.length; i++) {
      const r = await c.test(code, tests[i]);
      if (mine !== token.current || !r) return; // code changed, or run again
      out[i] = r;
      setRows([...out]);
    }
    cancel();
    setRunning(false);
    onDone((out as TestOutcome[]).every((r) => r.pass));
  };

  const done = rows?.filter((r): r is TestOutcome => r !== 'running') ?? [];
  const passed = done.filter((r) => r.pass).length;
  const summaryTone = !rows || running ? '' : passed === rows.length ? ' tests__sum--pass' : ' tests__sum--fail';

  return (
    <section className="tests" aria-label="Tests">
      <div className="tests__head">
        <button type="button" className="tests__toggle" aria-expanded={!!rows && open} disabled={!rows} onClick={() => setOpen((o) => !o)}>
          <ChevronRight aria-hidden className={`tests__chev${rows && open ? ' tests__chev--open' : ''}`} />
          <ListChecks aria-hidden className="tests__icon" />
          Tests
          {rows && (
            <span className={`tests__sum${summaryTone}`} role="status">
              {running ? `${done.length}/${rows.length} run` : `${passed}/${rows.length} passed`}
            </span>
          )}
        </button>
        <Button size="sm" variant={rows && !running ? 'secondary' : 'primary'} onClick={run} disabled={running}>
          <Play aria-hidden /> {rows && !running ? 'Run again' : 'Run tests'}
        </Button>
      </div>
      {rows && open && (
        <ul className="tests__list">
          {rows.map((r, i) => {
            const t = tests[i];
            const state = r === 'running' ? 'run' : r.pass ? 'pass' : 'fail';
            return (
              <li key={i}>
                <button type="button" className={`tests__row tests__row--${state}`} onClick={() => onLoadArgs(t.args)} title="Load these inputs">
                  <span className="tests__mark" aria-label={state === 'run' ? 'Running' : state === 'pass' ? 'Passed' : 'Failed'}>
                    {state === 'run' ? <LoaderCircle aria-hidden className="tests__spin" /> : state === 'pass' ? <Check aria-hidden /> : <X aria-hidden />}
                  </span>
                  <span className="tests__body">
                    <code className="tests__args">{t.args}</code>
                    {r !== 'running' && r.error && <span className="tests__err">{r.error}</span>}
                    {r !== 'running' && !r.error && (
                      <span className="tests__cmp">
                        {r.pass ? (
                          <>
                            <span>got</span> <code>{r.got}</code>
                          </>
                        ) : (
                          <>
                            <span>expected</span> <code>{r.expected}</code> <span>got</span> <code className="tests__got">{r.got}</code>
                          </>
                        )}
                        {t.anyOrder && <em> (any order)</em>}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
