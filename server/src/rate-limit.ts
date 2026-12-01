/** Simple in-memory fixed-window limiter, keyed per user. */
export function createRateLimiter(limit = 240, windowMs = 60_000) {
  const hits = new Map<string, { n: number; reset: number }>();
  return (key: string, now = Date.now()): boolean => {
    const h = hits.get(key);
    if (!h || h.reset <= now) {
      hits.set(key, { n: 1, reset: now + windowMs });
      if (hits.size > 5000) for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
      return true;
    }
    h.n++;
    return h.n <= limit;
  };
}
