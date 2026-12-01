import { useCallback, useEffect, useState } from 'react';

export const SPEEDS = [0.5, 1, 2, 4, 8] as const;

export function usePlayer(total: number) {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const max = Math.max(0, total - 1);
  const at = Math.min(index, max);

  useEffect(() => {
    if (index > max) setIndex(max);
  }, [index, max]);

  useEffect(() => {
    if (!playing) return;
    if (at >= max) {
      setPlaying(false);
      return;
    }
    const h = setTimeout(() => setIndex(at + 1), 700 / speed);
    return () => clearTimeout(h);
  }, [playing, at, max, speed]);

  const toggle = useCallback(() => {
    setPlaying((p) => {
      if (!p && at >= max) setIndex(0);
      return !p;
    });
  }, [at, max]);
  const step = useCallback((d: number) => {
    setPlaying(false);
    setIndex((i) => Math.max(0, Math.min(max, Math.min(i, max) + d)));
  }, [max]);
  // Jump to the final step (clamped to max by the effect above).
  const toEnd = useCallback(() => { setPlaying(false); setIndex(Number.MAX_SAFE_INTEGER); }, []);
  const seek = useCallback((i: number) => setIndex(Math.max(0, Math.min(max, i))), [max]);

  return { index: at, total, playing, speed, setSpeed, toggle, step, seek, toEnd, first: () => step(-Infinity), last: () => step(Infinity) };
}
export type PlayerState = ReturnType<typeof usePlayer>;
