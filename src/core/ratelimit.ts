/**
 * Token-bucket rate limiter.
 *
 * Used on the client to give instant feedback ("slow down") and on the
 * authority (presenter tab in demo mode, Postgres RPC in production) to
 * actually enforce limits. Client-side limits alone are never trusted.
 */
export class TokenBucket {
  private tokens: number;
  private last: number;

  constructor(
    private readonly capacity: number,
    private readonly refillPerSec: number,
    private readonly now: () => number = () => Date.now(),
  ) {
    this.tokens = capacity;
    this.last = now();
  }

  /** Returns true and spends a token if allowed. */
  take(cost = 1): boolean {
    this.refill();
    if (this.tokens >= cost) {
      this.tokens -= cost;
      return true;
    }
    return false;
  }

  /** Milliseconds until `cost` tokens are available. */
  retryAfterMs(cost = 1): number {
    this.refill();
    if (this.tokens >= cost) return 0;
    return Math.ceil(((cost - this.tokens) / this.refillPerSec) * 1000);
  }

  private refill() {
    const t = this.now();
    const elapsed = Math.max(0, t - this.last) / 1000;
    this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.refillPerSec);
    this.last = t;
  }
}

/** Keyed buckets (one per participant) with a hard cap so memory cannot be exhausted. */
export class RateLimiter {
  private buckets = new Map<string, TokenBucket>();

  constructor(
    private readonly capacity: number,
    private readonly refillPerSec: number,
    private readonly maxKeys = 5000,
    private readonly now: () => number = () => Date.now(),
  ) {}

  allow(key: string, cost = 1): boolean {
    let b = this.buckets.get(key);
    if (!b) {
      if (this.buckets.size >= this.maxKeys) {
        // Evict the oldest entry (Map keeps insertion order).
        const first = this.buckets.keys().next().value;
        if (first !== undefined) this.buckets.delete(first);
      }
      b = new TokenBucket(this.capacity, this.refillPerSec, this.now);
      this.buckets.set(key, b);
    }
    return b.take(cost);
  }
}
