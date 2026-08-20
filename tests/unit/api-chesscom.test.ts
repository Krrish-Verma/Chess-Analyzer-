import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as getPlayerRoute } from "@/app/api/chesscom/player/[username]/route";
import {
  ChessComUpstreamError,
  clearChessComMemoryCacheForTests,
  fetchChessComValidated,
} from "@/lib/chesscom/client";
import {
  chessComPlayerUpstreamSchema,
  normalizeGame,
  normalizedUsernameSchema,
} from "@/lib/chesscom/schemas";
import { getRecentChessComGames } from "@/lib/chesscom/service";
import { checkRateLimit, resetRateLimitForTests } from "@/lib/rate-limit";

const standardPgn = `[Event "Test"]
[Site "https://www.chess.com/game/live/123"]
[Date "2026.07.01"]
[Round "-"]
[White "Alpha"]
[Black "Beta"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 1-0`;

function upstreamGame(overrides: Record<string, unknown> = {}) {
  return {
    url: "https://www.chess.com/game/live/123",
    pgn: standardPgn,
    uuid: "game-123",
    rated: true,
    time_control: "600",
    end_time: 1_780_000_000,
    time_class: "rapid",
    rules: "chess",
    white: { username: "Alpha", rating: 1500, result: "win" },
    black: { username: "Beta", rating: 1490, result: "resigned" },
    ...overrides,
  };
}

const metadata = {
  cacheStatus: "miss" as const,
  freshForMs: 60_000,
};

beforeEach(() => {
  clearChessComMemoryCacheForTests();
  resetRateLimitForTests();
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("Chess.com validation and normalization", () => {
  it("trims, validates, and lowercases usernames", () => {
    expect(normalizedUsernameSchema.parse("  Test_User-7 ")).toBe(
      "test_user-7",
    );
    expect(normalizedUsernameSchema.safeParse("bad user!").success).toBe(false);
    expect(normalizedUsernameSchema.safeParse("x".repeat(51)).success).toBe(
      false,
    );
  });

  it("marks unsupported and malformed games without exposing upstream extras", () => {
    const variant = normalizeGame(
      upstreamGame({ rules: "chess960", accuracies: { white: 99 } }),
    );
    expect(variant.supported).toBe(false);
    expect(variant.unsupportedReason).toBe("unsupported_variant");
    expect(variant).not.toHaveProperty("accuracies");

    const malformed = normalizeGame(upstreamGame({ pgn: "not a PGN" }));
    expect(malformed.supported).toBe(false);
    expect(malformed.unsupportedReason).toBe("malformed_pgn");
  });
});

describe("cache-aware upstream client", () => {
  it("sends identifying headers and revalidates expired entries with ETag", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-02T12:00:00Z"));
    vi.stubEnv("NEXT_PUBLIC_APP_NAME", "OpenReview Chess");
    vi.stubEnv("CHESSCOM_CONTACT_EMAIL", "maintainer@example.test");
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ username: "TestUser" }), {
          status: 200,
          headers: { etag: '"player-v1"' },
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 304 }));

    const options = {
      path: "/pub/player/testuser",
      schema: chessComPlayerUpstreamSchema,
      policy: { freshForMs: 10, staleForMs: 1_000, maxResponseBytes: 1_024 },
    };
    const first = await fetchChessComValidated(options);
    await vi.advanceTimersByTimeAsync(11);
    const second = await fetchChessComValidated(options);

    expect(first.metadata.cacheStatus).toBe("miss");
    expect(second.metadata.cacheStatus).toBe("revalidated");
    const firstHeaders = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    const secondHeaders = new Headers(fetchMock.mock.calls[1]?.[1]?.headers);
    expect(firstHeaders.get("user-agent")).toContain("OpenReview Chess");
    expect(firstHeaders.get("user-agent")).toContain("maintainer@example.test");
    expect(secondHeaders.get("if-none-match")).toBe('"player-v1"');
  });

  it("rejects an oversized response before parsing it", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("{}", {
        status: 200,
        headers: { "content-length": "9999" },
      }),
    );

    await expect(
      fetchChessComValidated({
        path: "/pub/player/testuser",
        schema: chessComPlayerUpstreamSchema,
        policy: { freshForMs: 1, staleForMs: 1, maxResponseBytes: 10 },
      }),
    ).rejects.toMatchObject({
      kind: "invalid_response",
    } satisfies Partial<ChessComUpstreamError>);
  });

  it("aborts an upstream request that exceeds its timeout", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        }),
    );

    await expect(
      fetchChessComValidated({
        path: "/pub/player/slow-player",
        schema: chessComPlayerUpstreamSchema,
        policy: { freshForMs: 1, staleForMs: 1, maxResponseBytes: 1_024 },
        timeoutMs: 5,
      }),
    ).rejects.toMatchObject({ kind: "timeout" });
  });
});

describe("rate limiting", () => {
  it("limits repeated requests in a fixed per-client window", async () => {
    const options = { namespace: "test", limit: 2, windowMs: 60_000 };
    expect((await checkRateLimit("client", options)).allowed).toBe(true);
    expect((await checkRateLimit("client", options)).allowed).toBe(true);
    const denied = await checkRateLimit("client", options);
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterSeconds).toBeGreaterThan(0);
  });
});

describe("recent archive service", () => {
  it("loads newest months sequentially and stops after enough supported games", async () => {
    const callOrder: string[] = [];
    let activeMonthRequests = 0;
    const archives = [
      { year: 2026, month: 7 },
      { year: 2026, month: 6 },
      { year: 2026, month: 5 },
    ];
    const loadArchives = vi.fn(async () => ({
      data: { username: "testuser", archives },
      metadata,
    }));
    const loadMonth = vi.fn(
      async (_username: string, archive: (typeof archives)[number]) => {
        activeMonthRequests += 1;
        expect(activeMonthRequests).toBe(1);
        callOrder.push(`${archive.year}-${archive.month}`);
        await Promise.resolve();
        activeMonthRequests -= 1;
        return {
          data: {
            username: "testuser",
            archive,
            games: Array.from(
              { length: archive.month === 7 ? 10 : 20 },
              (_, index) =>
                normalizeGame(
                  upstreamGame({
                    uuid: `${archive.month}-${index}`,
                    url: `https://www.chess.com/game/live/${archive.month}${index}`,
                    end_time: 1_780_000_000 - index,
                  }),
                ),
            ),
          },
          metadata,
        };
      },
    );

    const result = await getRecentChessComGames("TestUser", {
      loadArchives,
      loadMonth: loadMonth as never,
    });

    expect(callOrder).toEqual(["2026-7", "2026-6"]);
    expect(loadMonth).toHaveBeenCalledTimes(2);
    expect(result.data.games).toHaveLength(30);
    expect(result.data.nextArchive).toEqual({ year: 2026, month: 5 });
  });
});

describe("Next route handler responses", () => {
  it("returns a validated success envelope with cache and security headers", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          username: "TestUser",
          name: "Test User",
          url: "https://www.chess.com/member/testuser",
        }),
        { status: 200, headers: { etag: '"profile-v1"' } },
      ),
    );
    const response = await getPlayerRoute(
      new Request("http://localhost/api/chesscom/player/TestUser"),
      { params: Promise.resolve({ username: "TestUser" }) },
    );

    expect(response.status).toBe(200);
    const etag = response.headers.get("etag");
    expect(etag).toMatch(/^W\/"[a-f0-9]+-\d+"$/);
    expect(response.headers.get("cache-control")).toContain("s-maxage=300");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      data: {
        username: "testuser",
        player: { username: "testuser", displayName: "Test User" },
      },
    });

    const notModified = await getPlayerRoute(
      new Request("http://localhost/api/chesscom/player/TestUser", {
        headers: { "if-none-match": etag! },
      }),
      { params: Promise.resolve({ username: "TestUser" }) },
    );
    expect(notModified.status).toBe(304);
    expect(await notModified.text()).toBe("");
  });

  it("awaits dynamic params, normalizes the username, and maps upstream 404", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("not found", { status: 404 }));
    const response = await getPlayerRoute(
      new Request("http://localhost/api/chesscom/player/Missing"),
      { params: Promise.resolve({ username: " Missing " }) },
    );

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      ok: false,
      error: { code: "PLAYER_NOT_FOUND" },
    });
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "https://api.chess.com/pub/player/missing",
    );
  });

  it("returns a stable 400 response for invalid usernames", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const response = await getPlayerRoute(
      new Request("http://localhost/api/chesscom/player/bad"),
      { params: Promise.resolve({ username: "bad username!" }) },
    );

    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(response.json()).resolves.toMatchObject({
      ok: false,
      error: { code: "INVALID_USERNAME" },
    });
  });

  it("maps upstream request throttling without leaking its response body", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("upstream details", {
        status: 429,
        headers: { "retry-after": "3" },
      }),
    );
    const response = await getPlayerRoute(
      new Request("http://localhost/api/chesscom/player/TestUser"),
      { params: Promise.resolve({ username: "TestUser" }) },
    );

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("3");
    await expect(response.json()).resolves.toMatchObject({
      ok: false,
      error: { code: "CHESSCOM_RATE_LIMITED", retryAfterSeconds: 3 },
    });
  });
});
