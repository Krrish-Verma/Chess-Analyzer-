import type { z } from "zod";

import { parseRetryAfter } from "@/lib/http";

const CHESSCOM_API_ORIGIN = "https://api.chess.com";
const DEFAULT_TIMEOUT_MS = 8_000;
const MAX_MEMORY_CACHE_BYTES = 32 * 1_024 * 1_024;

type CachePolicy = {
  freshForMs: number;
  staleForMs: number;
  maxResponseBytes: number;
};

type CacheEntry = {
  data: unknown;
  sizeBytes: number;
  expiresAt: number;
  staleUntil: number;
  etag?: string;
  lastModified?: string;
};

type ChessComCacheGlobal = typeof globalThis & {
  __openReviewChessComCache?: Map<string, CacheEntry>;
};

const cacheGlobal = globalThis as ChessComCacheGlobal;
const responseCache =
  cacheGlobal.__openReviewChessComCache ?? new Map<string, CacheEntry>();
cacheGlobal.__openReviewChessComCache = responseCache;

function cacheResponse(key: string, entry: CacheEntry) {
  const existing = responseCache.get(key);
  let totalBytes = [...responseCache.values()].reduce(
    (total, cached) => total + (cached.sizeBytes ?? 0),
    0,
  );
  if (existing) {
    totalBytes -= existing.sizeBytes ?? 0;
    responseCache.delete(key);
  }

  while (
    responseCache.size > 0 &&
    totalBytes + entry.sizeBytes > MAX_MEMORY_CACHE_BYTES
  ) {
    const oldestKey = responseCache.keys().next().value as string | undefined;
    if (!oldestKey) break;
    const oldest = responseCache.get(oldestKey);
    totalBytes -= oldest?.sizeBytes ?? 0;
    responseCache.delete(oldestKey);
  }

  if (entry.sizeBytes <= MAX_MEMORY_CACHE_BYTES) responseCache.set(key, entry);
}

export const CHESSCOM_CACHE_POLICIES = {
  player: {
    freshForMs: 5 * 60_000,
    staleForMs: 60 * 60_000,
    maxResponseBytes: 512 * 1_024,
  },
  archives: {
    freshForMs: 10 * 60_000,
    staleForMs: 6 * 60 * 60_000,
    maxResponseBytes: 512 * 1_024,
  },
  currentMonth: {
    freshForMs: 5 * 60_000,
    staleForMs: 60 * 60_000,
    maxResponseBytes: 8 * 1_024 * 1_024,
  },
  historicalMonth: {
    freshForMs: 30 * 24 * 60 * 60_000,
    staleForMs: 90 * 24 * 60 * 60_000,
    maxResponseBytes: 8 * 1_024 * 1_024,
  },
} as const satisfies Record<string, CachePolicy>;

export type ChessComUpstreamErrorKind =
  "not_found" | "rate_limited" | "timeout" | "invalid_response" | "unavailable";

export class ChessComUpstreamError extends Error {
  readonly kind: ChessComUpstreamErrorKind;
  readonly upstreamStatus?: number;
  readonly retryAfterSeconds?: number;

  constructor(
    kind: ChessComUpstreamErrorKind,
    options: { upstreamStatus?: number; retryAfterSeconds?: number } = {},
  ) {
    super(kind);
    this.name = "ChessComUpstreamError";
    this.kind = kind;
    this.upstreamStatus = options.upstreamStatus;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

export type ChessComFetchMetadata = {
  cacheStatus: "hit" | "miss" | "revalidated" | "stale";
  etag?: string;
  lastModified?: string;
  freshForMs: number;
};

export type ChessComFetchResult<T> = {
  data: T;
  metadata: ChessComFetchMetadata;
};

type FetchValidatedOptions<TSchema extends z.ZodType> = {
  path: string;
  schema: TSchema;
  policy: CachePolicy;
  signal?: AbortSignal;
  timeoutMs?: number;
};

function sanitizeHeaderPart(value: string, fallback: string): string {
  const sanitized = value.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  return sanitized ? sanitized.slice(0, 200) : fallback;
}

export function chessComUserAgent(): string {
  const appName = sanitizeHeaderPart(
    process.env.NEXT_PUBLIC_APP_NAME ?? "OpenReview Chess",
    "OpenReview Chess",
  );
  const configuredAgent = process.env.CHESSCOM_USER_AGENT
    ? sanitizeHeaderPart(process.env.CHESSCOM_USER_AGENT, `${appName}/1.0`)
    : `${appName}/1.0`;
  const contact = sanitizeHeaderPart(
    process.env.CHESSCOM_CONTACT_EMAIL ?? "contact-email-not-configured",
    "contact-email-not-configured",
  );
  return `${configuredAgent} (${appName}; contact: ${contact})`;
}

async function readResponseText(
  response: Response,
  maxResponseBytes: number,
): Promise<string> {
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxResponseBytes) {
    await response.body?.cancel();
    throw new ChessComUpstreamError("invalid_response", {
      upstreamStatus: response.status,
    });
  }

  if (!response.body) {
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > maxResponseBytes) {
      throw new ChessComUpstreamError("invalid_response", {
        upstreamStatus: response.status,
      });
    }
    return new TextDecoder().decode(buffer);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytesRead = 0;
  let text = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytesRead += value.byteLength;
      if (bytesRead > maxResponseBytes) {
        await reader.cancel();
        throw new ChessComUpstreamError("invalid_response", {
          upstreamStatus: response.status,
        });
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

function combineAbortSignals(
  timeoutSignal: AbortSignal,
  callerSignal: AbortSignal | undefined,
): AbortSignal {
  if (!callerSignal) return timeoutSignal;
  if (typeof AbortSignal.any === "function") {
    return AbortSignal.any([timeoutSignal, callerSignal]);
  }

  const controller = new AbortController();
  const abort = () => controller.abort();
  timeoutSignal.addEventListener("abort", abort, { once: true });
  callerSignal.addEventListener("abort", abort, { once: true });
  return controller.signal;
}

function staleResult<T>(
  entry: CacheEntry | undefined,
  policy: CachePolicy,
  now: number,
): ChessComFetchResult<T> | null {
  if (!entry || entry.staleUntil <= now) return null;
  return {
    data: entry.data as T,
    metadata: {
      cacheStatus: "stale",
      etag: entry.etag,
      lastModified: entry.lastModified,
      freshForMs: policy.freshForMs,
    },
  };
}

export async function fetchChessComValidated<TSchema extends z.ZodType>(
  options: FetchValidatedOptions<TSchema>,
): Promise<ChessComFetchResult<z.output<TSchema>>> {
  if (!options.path.startsWith("/pub/")) {
    throw new ChessComUpstreamError("invalid_response");
  }

  const now = Date.now();
  const cacheKey = options.path;
  const cached = responseCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return {
      data: cached.data as z.output<TSchema>,
      metadata: {
        cacheStatus: "hit",
        etag: cached.etag,
        lastModified: cached.lastModified,
        freshForMs: options.policy.freshForMs,
      },
    };
  }

  const timeoutController = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    timeoutController.abort();
  }, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);

  try {
    const headers = new Headers({
      accept: "application/json",
      "user-agent": chessComUserAgent(),
    });
    if (cached?.etag) headers.set("if-none-match", cached.etag);
    if (cached?.lastModified) {
      headers.set("if-modified-since", cached.lastModified);
    }

    const response = await fetch(`${CHESSCOM_API_ORIGIN}${options.path}`, {
      headers,
      cache: "no-store",
      signal: combineAbortSignals(timeoutController.signal, options.signal),
    });

    if (response.status === 304 && cached) {
      cached.expiresAt = now + options.policy.freshForMs;
      cached.staleUntil = cached.expiresAt + options.policy.staleForMs;
      cached.etag = response.headers.get("etag") ?? cached.etag;
      cached.lastModified =
        response.headers.get("last-modified") ?? cached.lastModified;
      cacheResponse(cacheKey, cached);
      return {
        data: cached.data as z.output<TSchema>,
        metadata: {
          cacheStatus: "revalidated",
          etag: cached.etag,
          lastModified: cached.lastModified,
          freshForMs: options.policy.freshForMs,
        },
      };
    }

    if (response.status === 404) {
      throw new ChessComUpstreamError("not_found", {
        upstreamStatus: response.status,
      });
    }
    if (response.status === 429) {
      throw new ChessComUpstreamError("rate_limited", {
        upstreamStatus: response.status,
        retryAfterSeconds: parseRetryAfter(response.headers.get("retry-after")),
      });
    }
    if (!response.ok) {
      throw new ChessComUpstreamError("unavailable", {
        upstreamStatus: response.status,
      });
    }

    const text = await readResponseText(
      response,
      options.policy.maxResponseBytes,
    );
    let json: unknown;
    try {
      json = JSON.parse(text) as unknown;
    } catch {
      throw new ChessComUpstreamError("invalid_response", {
        upstreamStatus: response.status,
      });
    }

    const parsed = options.schema.safeParse(json);
    if (!parsed.success) {
      throw new ChessComUpstreamError("invalid_response", {
        upstreamStatus: response.status,
      });
    }

    const etag = response.headers.get("etag") ?? undefined;
    const lastModified = response.headers.get("last-modified") ?? undefined;
    cacheResponse(cacheKey, {
      data: parsed.data,
      sizeBytes: new TextEncoder().encode(text).byteLength,
      expiresAt: now + options.policy.freshForMs,
      staleUntil: now + options.policy.freshForMs + options.policy.staleForMs,
      etag,
      lastModified,
    });

    return {
      data: parsed.data,
      metadata: {
        cacheStatus: "miss",
        etag,
        lastModified,
        freshForMs: options.policy.freshForMs,
      },
    };
  } catch (error) {
    if (error instanceof ChessComUpstreamError) {
      if (error.kind === "not_found" || error.kind === "rate_limited") {
        throw error;
      }
      const stale = staleResult<z.output<TSchema>>(cached, options.policy, now);
      if (stale) return stale;
      throw error;
    }

    if (timedOut) {
      const stale = staleResult<z.output<TSchema>>(cached, options.policy, now);
      if (stale) return stale;
      throw new ChessComUpstreamError("timeout");
    }

    if (options.signal?.aborted) throw error;
    const stale = staleResult<z.output<TSchema>>(cached, options.policy, now);
    if (stale) return stale;
    throw new ChessComUpstreamError("unavailable");
  } finally {
    clearTimeout(timer);
  }
}

export function isHistoricalArchive(
  year: number,
  month: number,
  now = new Date(),
) {
  const currentYear = now.getUTCFullYear();
  const currentMonth = now.getUTCMonth() + 1;
  return year < currentYear || (year === currentYear && month < currentMonth);
}

export function monthCachePolicy(year: number, month: number): CachePolicy {
  return isHistoricalArchive(year, month)
    ? CHESSCOM_CACHE_POLICIES.historicalMonth
    : CHESSCOM_CACHE_POLICIES.currentMonth;
}

export function clearChessComMemoryCacheForTests() {
  responseCache.clear();
}
