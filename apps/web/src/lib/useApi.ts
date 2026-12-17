import { useCallback, useEffect, useRef, useState } from 'react';

export type ApiState<T> =
  | { status: 'loading' }
  | { status: 'error'; error: unknown; stale?: T }
  | { status: 'ready'; data: T };

/**
 * Loads `load()` on mount and again every `refreshMs` (when given). Keeps the last good data
 * while a refresh fails (`stale`), so a screen can show a "connection lost" banner instead of
 * blanking. `load` must be stable (useCallback) or the hook reloads on every render.
 */
export function useApi<T>(load: (signal: AbortSignal) => Promise<T>, refreshMs?: number) {
  const [state, setState] = useState<ApiState<T>>({ status: 'loading' });
  const [tick, setTick] = useState(0);
  const last = useRef<T | undefined>(undefined);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal)
      .then((data) => {
        last.current = data;
        setState({ status: 'ready', data });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setState(last.current === undefined ? { status: 'error', error: err } : { status: 'error', error: err, stale: last.current });
      });
    const timer = refreshMs ? setTimeout(reload, refreshMs) : undefined;
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [load, refreshMs, reload, tick]);

  return { state, reload };
}

/** The data to show: fresh, or the last good data during an error. */
export function dataOf<T>(s: ApiState<T>): T | undefined {
  return s.status === 'ready' ? s.data : s.status === 'error' ? s.stale : undefined;
}
