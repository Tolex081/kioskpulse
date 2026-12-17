import { useCallback, useEffect, useState } from 'react';

export type ApiState<T> =
  | { status: 'loading' }
  | { status: 'error'; error: string }
  | { status: 'ready'; data: T };

/** Loads `load()` on mount and every `refreshMs`; exposes loading / error / ready states. */
export function useApi<T>(load: (signal: AbortSignal) => Promise<T>, refreshMs?: number) {
  const [state, setState] = useState<ApiState<T>>({ status: 'loading' });
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal)
      .then((data) => setState({ status: 'ready', data }))
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setState({ status: 'error', error: (err as Error).message });
      });
    const timer = refreshMs ? setTimeout(reload, refreshMs) : undefined;
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [load, refreshMs, reload, tick]);

  return { state, reload };
}
