import { useCallback, useState, type SetStateAction } from 'react';

const memory = new Map<string, unknown>();

/** useState that survives route changes for the length of the browser session (no storage, resets on reload). */
export function usePersist<T>(key: string, init: T | (() => T)): [T, (v: SetStateAction<T>) => void] {
  const [value, setValue] = useState<T>(() => {
    if (memory.has(key)) return memory.get(key) as T;
    const v = typeof init === 'function' ? (init as () => T)() : init;
    memory.set(key, v);
    return v;
  });
  const set = useCallback(
    (v: SetStateAction<T>) => {
      setValue((prev) => {
        const next = typeof v === 'function' ? (v as (p: T) => T)(prev) : v;
        memory.set(key, next);
        return next;
      });
    },
    [key],
  );
  return [value, set];
}
