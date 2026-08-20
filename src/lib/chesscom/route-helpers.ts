import { ZodError } from "zod";

import {
  ChessComUpstreamError,
  type ChessComFetchMetadata,
} from "@/lib/chesscom/client";
import {
  errorResponse,
  getClientIp,
  successResponse,
  type ApiErrorCode,
} from "@/lib/http";
import {
  checkRateLimit,
  rateLimitHeaders,
  type RateLimitResult,
} from "@/lib/rate-limit";
import { chessComCacheControl } from "@/lib/chesscom/service";

type RouteOperationResult<T> = {
  data: T;
  metadata: ChessComFetchMetadata;
};

type ChessComRouteOptions = {
  notFoundCode: Extract<ApiErrorCode, "PLAYER_NOT_FOUND" | "ARCHIVE_NOT_FOUND">;
};

function validationMessage(error: ZodError) {
  return error.issues[0]?.message || "The request parameter is invalid.";
}

function upstreamErrorResponse(
  error: ChessComUpstreamError,
  notFoundCode: ChessComRouteOptions["notFoundCode"],
  headers: HeadersInit,
) {
  switch (error.kind) {
    case "not_found":
      return errorResponse(
        404,
        notFoundCode,
        notFoundCode === "PLAYER_NOT_FOUND"
          ? "That Chess.com player could not be found."
          : "That Chess.com game archive could not be found.",
        { headers },
      );
    case "rate_limited":
      return errorResponse(
        429,
        "CHESSCOM_RATE_LIMITED",
        "Chess.com is temporarily limiting requests. Try again shortly.",
        {
          headers,
          retryAfterSeconds: error.retryAfterSeconds ?? 60,
        },
      );
    case "timeout":
      return errorResponse(
        504,
        "CHESSCOM_TIMEOUT",
        "Chess.com took too long to respond. Please try again.",
        { headers },
      );
    case "invalid_response":
      return errorResponse(
        502,
        "CHESSCOM_INVALID_RESPONSE",
        "Chess.com returned data that could not be safely read.",
        { headers },
      );
    case "unavailable":
      return errorResponse(
        502,
        "CHESSCOM_UNAVAILABLE",
        "Chess.com is temporarily unavailable. Please try again.",
        { headers },
      );
  }
}

export async function runChessComRoute<T>(
  request: Request,
  operation: () => Promise<RouteOperationResult<T>>,
  options: ChessComRouteOptions,
): Promise<Response> {
  const rateLimit = await checkRateLimit(getClientIp(request), {
    namespace: "chesscom-proxy",
    limit: 60,
    windowMs: 60_000,
  });
  const limitHeaders = rateLimitHeaders(rateLimit);
  if (!rateLimit.allowed) {
    return errorResponse(
      429,
      "RATE_LIMITED",
      "Too many requests. Please wait a moment and try again.",
      {
        headers: limitHeaders,
        retryAfterSeconds: rateLimit.retryAfterSeconds,
      },
    );
  }

  try {
    const result = await operation();
    return successResponse(result.data, {
      request,
      headers: {
        ...Object.fromEntries(new Headers(limitHeaders)),
        "x-openreview-cache": result.metadata.cacheStatus,
      },
      cacheControl: chessComCacheControl(result.metadata),
      lastModified: result.metadata.lastModified,
    });
  } catch (error) {
    if (error instanceof ZodError) {
      return errorResponse(
        502,
        "CHESSCOM_INVALID_RESPONSE",
        "Chess.com returned data that could not be safely read.",
        { headers: limitHeaders },
      );
    }
    if (error instanceof ChessComUpstreamError) {
      return upstreamErrorResponse(error, options.notFoundCode, limitHeaders);
    }

    return errorResponse(
      502,
      "CHESSCOM_UNAVAILABLE",
      "Chess.com is temporarily unavailable. Please try again.",
      { headers: limitHeaders },
    );
  }
}

export function invalidUsernameResponse(error: ZodError): Response {
  return errorResponse(400, "INVALID_USERNAME", validationMessage(error));
}

export function invalidArchiveResponse(error: ZodError): Response {
  return errorResponse(400, "INVALID_ARCHIVE", validationMessage(error));
}

export function rateLimitResponse(result: RateLimitResult) {
  return errorResponse(
    429,
    "RATE_LIMITED",
    "Too many requests. Please wait a moment and try again.",
    {
      headers: rateLimitHeaders(result),
      retryAfterSeconds: result.retryAfterSeconds,
    },
  );
}
