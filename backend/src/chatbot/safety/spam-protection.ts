export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * In-memory per-user sliding window rate limiter with automatic stale cleanup.
 */
export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private lastPruneAt = Date.now();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number = 60_000,
  ) {}

  public check(key: string, nowMs = Date.now()): RateLimitResult {
    if (nowMs - this.lastPruneAt > this.windowMs * 2) {
      this.prune(nowMs);
      this.lastPruneAt = nowMs;
    }

    const windowStart = nowMs - this.windowMs;
    const timestamps = (this.hits.get(key) ?? []).filter((t) => t > windowStart);

    if (timestamps.length >= this.maxRequests) {
      const oldest = timestamps[0] ?? nowMs;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000));
      this.hits.set(key, timestamps);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds,
      };
    }

    timestamps.push(nowMs);
    this.hits.set(key, timestamps);
    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - timestamps.length),
      retryAfterSeconds: 0,
    };
  }

  private prune(nowMs: number): void {
    const windowStart = nowMs - this.windowMs;
    for (const [k, list] of this.hits.entries()) {
      const active = list.filter((t) => t > windowStart);
      if (active.length === 0) {
        this.hits.delete(k);
      } else {
        this.hits.set(k, active);
      }
    }
  }
}
