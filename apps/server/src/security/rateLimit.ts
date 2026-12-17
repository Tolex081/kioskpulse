// In-memory sliding-window rate limiter, keyed by string (e.g. "session:<id>", "ip:<addr>").

export interface RateLimiterOptions {
  limit: number;
  windowMs: number;
  now?: () => number;
}

export type RateDecision = { ok: true; remaining: number } | { ok: false; retryAfterMs: number };

export function createRateLimiter(options: RateLimiterOptions) {
  const { limit, windowMs } = options;
  const now = options.now ?? Date.now;
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError('limit must be a positive integer');
  if (!(windowMs > 0)) throw new RangeError('windowMs must be positive');
  const hits = new Map<string, number[]>();

  function recent(key: string, t: number): number[] {
    const list = (hits.get(key) ?? []).filter((at) => at > t - windowMs);
    if (list.length === 0) hits.delete(key);
    else hits.set(key, list);
    return list;
  }

  return {
    /** Counts one hit for every key, but only if all of them are under the limit. */
    take(...keys: string[]): RateDecision {
      const t = now();
      let retryAfterMs = 0;
      const lists = keys.map((k) => recent(k, t));
      for (const list of lists) {
        if (list.length >= limit) retryAfterMs = Math.max(retryAfterMs, list[0]! + windowMs - t);
      }
      if (retryAfterMs > 0) return { ok: false, retryAfterMs };
      keys.forEach((k, i) => hits.set(k, [...lists[i]!, t]));
      const remaining = Math.min(...lists.map((l) => limit - l.length - 1));
      return { ok: true, remaining };
    },
    reset(key: string): void {
      hits.delete(key);
    },
  };
}

export type RateLimiter = ReturnType<typeof createRateLimiter>;
