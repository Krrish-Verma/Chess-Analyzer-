import type { z } from "zod";

import type { chessComApiErrorCodeSchema } from "@/lib/chesscom/schemas";

export type ApiErrorCode = z.infer<typeof chessComApiErrorCodeSchema>;

export type ApiErrorBody = {
  ok: false;
  error: {
    code: ApiErrorCode;
    message: string;
    retryAfterSeconds?: number;
  };
};

export type ApiSuccessBody<T> = {
  ok: true;
  data: T;
};

export type ApiEnvelope<T> = ApiSuccessBody<T> | ApiErrorBody;

const BASE_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
} as const;

export function getClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  const firstForwardedIp = forwarded?.split(",", 1)[0]?.trim();
  return (
    firstForwardedIp || request.headers.get("x-real-ip")?.trim() || "unknown"
  );
}

export function mergeHeaders(
  ...sources: Array<HeadersInit | undefined>
): Headers {
  const headers = new Headers(BASE_HEADERS);
  for (const source of sources) {
    if (!source) continue;
    new Headers(source).forEach((value, key) => headers.set(key, value));
  }
  return headers;
}

function requestMatchesValidator(
  request: Request | undefined,
  etag: string | undefined,
  lastModified: string | undefined,
): boolean {
  if (!request) return false;

  const ifNoneMatch = request.headers.get("if-none-match");
  if (etag && ifNoneMatch) {
    return ifNoneMatch
      .split(",")
      .map((candidate) => candidate.trim())
      .some((candidate) => candidate === "*" || candidate === etag);
  }

  const ifModifiedSince = request.headers.get("if-modified-since");
  if (!etag && lastModified && ifModifiedSince) {
    const knownTimestamp = Date.parse(lastModified);
    const requestedTimestamp = Date.parse(ifModifiedSince);
    return (
      Number.isFinite(knownTimestamp) &&
      Number.isFinite(requestedTimestamp) &&
      knownTimestamp <= requestedTimestamp
    );
  }

  return false;
}

export function createWeakEtag(serializedBody: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < serializedBody.length; index += 1) {
    hash ^= serializedBody.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `W/"${(hash >>> 0).toString(16)}-${serializedBody.length}"`;
}

type SuccessResponseOptions = {
  status?: number;
  headers?: HeadersInit;
  cacheControl?: string;
  etag?: string;
  lastModified?: string;
  request?: Request;
};

export function successResponse<T>(
  data: T,
  options: SuccessResponseOptions = {},
): Response {
  const body = JSON.stringify({ ok: true, data } satisfies ApiSuccessBody<T>);
  const etag = options.etag ?? createWeakEtag(body);
  const headers = mergeHeaders(options.headers, {
    "cache-control": options.cacheControl ?? "no-store",
    etag,
    ...(options.lastModified ? { "last-modified": options.lastModified } : {}),
  });

  if (requestMatchesValidator(options.request, etag, options.lastModified)) {
    headers.delete("content-type");
    return new Response(null, { status: 304, headers });
  }

  return new Response(body, {
    status: options.status ?? 200,
    headers,
  });
}

type ErrorResponseOptions = {
  headers?: HeadersInit;
  retryAfterSeconds?: number;
};

export function errorResponse(
  status: number,
  code: ApiErrorCode,
  message: string,
  options: ErrorResponseOptions = {},
): Response {
  const retryAfterSeconds = options.retryAfterSeconds;
  const body: ApiErrorBody = {
    ok: false,
    error: {
      code,
      message,
      ...(retryAfterSeconds ? { retryAfterSeconds } : {}),
    },
  };
  const headers = mergeHeaders(options.headers, {
    "cache-control": "no-store",
    ...(retryAfterSeconds ? { "retry-after": String(retryAfterSeconds) } : {}),
  });

  return new Response(JSON.stringify(body), { status, headers });
}

export function parseRetryAfter(
  value: string | null,
  now = Date.now(),
): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds);

  const retryAt = Date.parse(value);
  if (!Number.isFinite(retryAt)) return undefined;
  return Math.max(1, Math.ceil((retryAt - now) / 1_000));
}
