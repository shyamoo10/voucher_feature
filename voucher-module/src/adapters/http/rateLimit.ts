import type { Request } from 'express';
import { VoucherError } from '../../core/errors';
import type { RateLimitHook } from './express';

export interface MemoryRateLimiterOptions {
  /** Sliding window length. */
  windowMs: number;
  /** Maximum requests per key per window. */
  max: number;
  /** Defaults to the authenticated user id, then the IP address. */
  key?: (req: Request) => string;
}

/**
 * Example hook for POST /validate. Hosts with Redis or an API gateway should
 * pass their own `rateLimit` function instead — this one only guards a single
 * process and is meant for demos and small deployments.
 */
export function createMemoryRateLimiter(options: MemoryRateLimiterOptions): RateLimitHook {
  const hits = new Map<string, number[]>();

  return (req) => {
    const key = options.key?.(req) ?? req.ip ?? 'unknown';
    const now = Date.now();
    const windowStart = now - options.windowMs;
    const timestamps = (hits.get(key) ?? []).filter((time) => time > windowStart);

    if (timestamps.length >= options.max) {
      hits.set(key, timestamps);
      const retryAfterMs = Math.max(0, timestamps[0] + options.windowMs - now);
      throw new VoucherError('RATE_LIMITED', 'Too many requests. Please try again shortly.', 429, {
        retryAfterMs,
      });
    }

    timestamps.push(now);
    hits.set(key, timestamps);

    // Keep the map from growing forever in long-running processes.
    if (hits.size > 10_000) {
      for (const [storedKey, times] of hits) {
        if (times.every((time) => time <= windowStart)) hits.delete(storedKey);
      }
    }
  };
}
