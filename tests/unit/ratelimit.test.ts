import { describe, expect, it } from 'vitest';
import { RateLimiter, TokenBucket } from '../../src/core/ratelimit';

describe('TokenBucket', () => {
  it('allows a burst then refills over time', () => {
    let now = 0;
    const b = new TokenBucket(3, 1, () => now);
    expect([b.take(), b.take(), b.take(), b.take()]).toEqual([true, true, true, false]);
    expect(b.retryAfterMs()).toBe(1000);
    now = 1000;
    expect(b.take()).toBe(true);
    expect(b.take()).toBe(false);
  });
  it('never exceeds capacity after long idle', () => {
    let now = 0;
    const b = new TokenBucket(2, 10, () => now);
    now = 60_000;
    expect([b.take(), b.take(), b.take()]).toEqual([true, true, false]);
  });
});

describe('RateLimiter', () => {
  it('isolates keys and bounds memory', () => {
    const now = 0;
    const r = new RateLimiter(1, 0.001, 2, () => now);
    expect(r.allow('a')).toBe(true);
    expect(r.allow('a')).toBe(false);
    expect(r.allow('b')).toBe(true);
    expect(r.allow('c')).toBe(true); // evicts 'a'
    expect(r.allow('a')).toBe(true); // fresh bucket after eviction
  });
});
