import { useSyncExternalStore } from 'react';
import { parseViewAs, STORAGE_KEY } from './viewas';
import type { ViewAsMap, ViewKind } from './viewas';

/** The stored "view as…" choices (localStorage `starling.viewAs`), shared by every card. */
const EMPTY: ViewAsMap = {};
let map: ViewAsMap | null = null;
const listeners = new Set<() => void>();

const read = (): ViewAsMap => {
  try {
    return parseViewAs(localStorage.getItem(STORAGE_KEY));
  } catch {
    return {};
  }
};
const get = (): ViewAsMap => (map ??= read());

/** Set (or, with null, reset to auto) the choice for one `<function>:<variable>` key. */
export function setViewAs(key: string, kind: ViewKind | null) {
  const next = { ...get() };
  if (kind) next[key] = kind;
  else delete next[key];
  map = next;
  try {
    if (Object.keys(next).length) localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // storage full or blocked: the choice still applies for this session
  }
  listeners.forEach((l) => l());
}

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY || e.key === null) {
      map = null;
      cb();
    }
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener('storage', onStorage);
  };
};

export const useViewAsMap = (): ViewAsMap => useSyncExternalStore(subscribe, get, () => EMPTY);
