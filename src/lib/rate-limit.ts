export type RateLimitOptions = {
  limit?: number;
  windowMs?: number;
  namespace?: string;
};

export type RateLimitResult = {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  retryAfterSeconds?: number;
  backend: "memory" | "upstash";
};

type MemoryBucket = {
  count: number;
  resetAt: number;
};

type RateLimitGlobal = typeof globalThis & {
  __openReviewRateLimitBuckets?: Map<string, MemoryBucket>;
  __openReviewRateLimitChecks?: number;
  __openReviewRateLimitWarned?: boolean;
};

const rateLimitGlobal = globalThis as RateLimitGlobal;
const buckets =
  rateLimitGlobal.__openReviewRateLimitBuckets ??
  new Map<string, MemoryBucket>();
rateLimitGlobal.__openReviewRateLimitBuckets = buckets;

const DEFAULT_LIMIT = 60;
const DEFAULT_WINDOW_MS = 60_000;

function normalizedOptions(options: RateLimitOptions) {
  const limit = Math.max(1, Math.floor(options.limit ?? DEFAULT_LIMIT));
  const windowMs = Math.max(
    1_000,
    Math.floor(options.windowMs ?? DEFAULT_WINDOW_MS),
  );
  return { limit, windowMs, namespace: options.namespace ?? "api" };
}

function pruneExpiredBuckets(now: number) {
  rateLimitGlobal.__openReviewRateLimitChecks =
    (rateLimitGlobal.__openReviewRateLimitChecks ?? 0) + 1;
  if (rateLimitGlobal.__openReviewRateLimitChecks % 100 !== 0) return;

  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

function checkMemoryRateLimit(
  identifier: string,
  options: Required<Pick<RateLimitOptions, "limit" | "windowMs" | "namespace">>,
  now: number,
): RateLimitResult {
  pruneExpiredBuckets(now);
  const key = `${options.namespace}:${identifier}`;
  const existing = buckets.get(key);
  const bucket =
    !existing || existing.resetAt <= now
      ? { count: 0, resetAt: now + options.windowMs }
      : existing;

  bucket.count += 1;
  buckets.set(key, bucket);

  const allowed = bucket.count <= options.limit;
  return {
    allowed,
    limit: options.limit,
    remaining: Math.max(0, options.limit - bucket.count),
    resetAt: bucket.resetAt,
    ...(allowed
      ? {}
      : {
          retryAfterSeconds: Math.max(
            1,
            Math.ceil((bucket.resetAt - now) / 1_000),
          ),
        }),
    backend: "memory",
  };
}

async function checkUpstashRateLimit(
  identifier: string,
  options: Required<Pick<RateLimitOptions, "limit" | "windowMs" | "namespace">>,
  now: number,
): Promise<RateLimitResult | null> {
  const url = process.env.UPSTASH_REDIS_REST_URL?.replace(/\/$/, "");
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;

  const key = `openreview:ratelimit:${options.namespace}:${identifier}`;
  const script = [
    "local count = redis.call('INCR', KEYS[1])",
    "if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end",
    "local ttl = redis.call('PTTL', KEYS[1])",
    "return {count, ttl}",
  ].join("\n");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2_000);

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify([
        "EVAL",
        script,
        "1",
        key,
        String(options.windowMs),
      ]),
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) return null;

    const payload: unknown = await response.json();
    if (
      typeof payload !== "object" ||
      payload === null ||
      !("result" in payload) ||
      !Array.isArray(payload.result)
    ) {
      return null;
    }

    const count = Number(payload.result[0]);
    const ttl = Number(payload.result[1]);
    if (!Number.isFinite(count) || !Number.isFinite(ttl)) return null;

    const remainingMs = Math.max(1, ttl);
    const allowed = count <= options.limit;
    return {
      allowed,
      limit: options.limit,
      remaining: Math.max(0, options.limit - count),
      resetAt: now + remainingMs,
      ...(allowed
        ? {}
        : { retryAfterSeconds: Math.max(1, Math.ceil(remainingMs / 1_000)) }),
      backend: "upstash",
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function checkRateLimit(
  identifier: string,
  options: RateLimitOptions = {},
): Promise<RateLimitResult> {
  const normalized = normalizedOptions(options);
  const now = Date.now();
  const distributed = await checkUpstashRateLimit(identifier, normalized, now);
  if (distributed) return distributed;

  if (
    process.env.NODE_ENV === "production" &&
    !rateLimitGlobal.__openReviewRateLimitWarned
  ) {
    rateLimitGlobal.__openReviewRateLimitWarned = true;
    console.warn(
      "OpenReview Chess is using an in-memory rate limiter. Configure Upstash for multi-instance deployments.",
    );
  }

  return checkMemoryRateLimit(identifier, normalized, now);
}

export function rateLimitHeaders(result: RateLimitResult): HeadersInit {
  return {
    "x-ratelimit-limit": String(result.limit),
    "x-ratelimit-remaining": String(result.remaining),
    "x-ratelimit-reset": String(Math.ceil(result.resetAt / 1_000)),
  };
}

export function resetRateLimitForTests() {
  buckets.clear();
  rateLimitGlobal.__openReviewRateLimitChecks = 0;
}
