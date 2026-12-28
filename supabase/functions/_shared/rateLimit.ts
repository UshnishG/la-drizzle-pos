// Sliding-window in-memory rate limiter for Edge Function cold/warm isolates.
// For multi-region high-throughput deployments, back this with Redis/Upstash or Postgres.

interface Entry {
  timestamps: number[];
}

const buckets = new Map<string, Entry>();

export function checkRateLimit(key: string, maxRequests: number, windowMs: number): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const entry = buckets.get(key) ?? { timestamps: [] };
  entry.timestamps = entry.timestamps.filter((t) => t > cutoff);

  if (entry.timestamps.length >= maxRequests) {
    const oldest = entry.timestamps[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    buckets.set(key, entry);
    return { allowed: false, retryAfterSec };
  }

  entry.timestamps.push(now);
  buckets.set(key, entry);

  // Light opportunistic cleanup so memory stays bounded
  if (buckets.size > 2000) {
    for (const [k, v] of buckets.entries()) {
      const kept = v.timestamps.filter((t) => t > cutoff);
      if (kept.length === 0) buckets.delete(k);
      else v.timestamps = kept;
    }
  }

  return { allowed: true, retryAfterSec: 0 };
}
