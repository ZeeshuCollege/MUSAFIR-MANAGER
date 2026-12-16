/**
 * Bounded per-key sliding-window rate limiter to mitigate command floods and memory DoS.
 * ASVS V2.4 / V11.1.4: throttle interactions and cap in-memory state cardinality.
 */
export class RateLimiter {
  /**
   * @param {{windowMs: number, maxRequests: number, maxEntries?: number, nowFn?: () => number}} options
   */
  constructor({ windowMs, maxRequests, maxEntries = 5000, nowFn = () => Date.now() }) {
    this.windowMs = Math.max(1, Number(windowMs));
    this.maxRequests = Math.max(1, Number(maxRequests));
    this.maxEntries = Math.max(1, Number(maxEntries));
    this.nowFn = nowFn;
    this.buckets = new Map();
  }

  get size() {
    return this.buckets.size;
  }

  #evictExpired(now) {
    for (const [key, entry] of this.buckets) {
      if (now >= entry.resetAt) {
        this.buckets.delete(key);
      }
    }
  }

  /**
   * Attempts to consume one slot for `key`.
   * @param {string} key
   * @returns {{allowed: boolean, remaining: number, retryAfterMs: number}}
   */
  consume(key) {
    const now = this.nowFn();
    const existing = this.buckets.get(key);

    if (!existing || now >= existing.resetAt) {
      if (!existing && this.buckets.size >= this.maxEntries) {
        this.#evictExpired(now);
        if (this.buckets.size >= this.maxEntries) {
          const oldestKey = this.buckets.keys().next().value;
          if (oldestKey !== undefined) this.buckets.delete(oldestKey);
        }
      }
      this.buckets.set(key, { count: 1, resetAt: now + this.windowMs });
      return { allowed: true, remaining: this.maxRequests - 1, retryAfterMs: 0 };
    }

    if (existing.count >= this.maxRequests) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterMs: Math.max(1, existing.resetAt - now),
      };
    }

    existing.count += 1;
    return { allowed: true, remaining: this.maxRequests - existing.count, retryAfterMs: 0 };
  }
}
