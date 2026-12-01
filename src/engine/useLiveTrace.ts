import { useEffect, useRef, useState } from 'react';
import { TraceClient } from './client';
import type { Trace } from './types';

export const DEBOUNCE_MS = 120;

export interface Live {
  /** latest run (may carry an error) */
  latest: Trace | null;
  /** last run that finished without an error */
  good: Trace | null;
  /** what the visual should show */
  shown: Trace | null;
  /** true when `shown` is stale because the latest run failed */
  stale: boolean;
}

/** Re-runs the code in the worker on every edit (debounced); keeps the last good trace on error. */
export function useLiveTrace(code: string, args: string): Live {
  const client = useRef<TraceClient | null>(null);
  const [state, setState] = useState<{ latest: Trace | null; good: Trace | null }>({ latest: null, good: null });

  useEffect(() => {
    const c = new TraceClient();
    client.current = c;
    return () => {
      c.dispose();
      client.current = null;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const h = setTimeout(async () => {
      const res = await client.current?.run(code, args);
      if (cancelled || !res) return;
      setState((s) => ({ latest: res, good: res.error ? s.good : res }));
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(h);
    };
  }, [code, args]);

  const { latest, good } = state;
  const failed = !!latest?.error;
  const shown = failed ? (good ?? latest) : latest;
  return { latest, good, shown, stale: failed && !!good };
}
