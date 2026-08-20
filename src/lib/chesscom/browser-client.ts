import { z } from "zod";

import {
  archiveRefSchema,
  chessComApiErrorSchema,
  chessComMonthResponseSchema,
  chessComPlayerResponseSchema,
  chessComRecentGamesResponseSchema,
  normalizedUsernameSchema,
  type ArchiveRef,
  type ChessComMonthResponse,
  type ChessComPlayerResponse,
  type ChessComRecentGamesResponse,
} from "@/lib/chesscom/schemas";
import type { ApiErrorCode } from "@/lib/http";

export class ChessComClientError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly retryAfterSeconds?: number;

  constructor(
    code: ApiErrorCode,
    message: string,
    options: { status: number; retryAfterSeconds?: number },
  ) {
    super(message);
    this.name = "ChessComClientError";
    this.code = code;
    this.status = options.status;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

async function fetchEnvelope<TSchema extends z.ZodType>(
  path: string,
  schema: TSchema,
  signal?: AbortSignal,
): Promise<z.output<TSchema>> {
  let response: Response;
  try {
    response = await fetch(path, {
      headers: { accept: "application/json" },
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ChessComClientError(
      "CHESSCOM_UNAVAILABLE",
      "The game service is temporarily unavailable.",
      { status: 502 },
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new ChessComClientError(
      "CHESSCOM_INVALID_RESPONSE",
      "The game service returned an unreadable response.",
      { status: response.status || 502 },
    );
  }

  const error = chessComApiErrorSchema.safeParse(payload);
  if (!response.ok || error.success) {
    if (error.success) {
      throw new ChessComClientError(
        error.data.error.code,
        error.data.error.message,
        {
          status: response.status,
          retryAfterSeconds: error.data.error.retryAfterSeconds,
        },
      );
    }
    throw new ChessComClientError(
      "CHESSCOM_INVALID_RESPONSE",
      "The game service returned an unexpected response.",
      { status: response.status || 502 },
    );
  }

  if (
    typeof payload !== "object" ||
    payload === null ||
    !("ok" in payload) ||
    payload.ok !== true ||
    !("data" in payload)
  ) {
    throw new ChessComClientError(
      "CHESSCOM_INVALID_RESPONSE",
      "The game service returned data that could not be safely read.",
      { status: 502 },
    );
  }
  const parsedData = schema.safeParse(payload.data);
  if (!parsedData.success) {
    throw new ChessComClientError(
      "CHESSCOM_INVALID_RESPONSE",
      "The game service returned data that could not be safely read.",
      { status: 502 },
    );
  }
  return parsedData.data;
}

function validatedUsername(usernameInput: string) {
  const parsed = normalizedUsernameSchema.safeParse(usernameInput);
  if (parsed.success) return parsed.data;
  throw new ChessComClientError(
    "INVALID_USERNAME",
    parsed.error.issues[0]?.message ?? "Enter a valid Chess.com username.",
    { status: 400 },
  );
}

export function playerApiPath(usernameInput: string) {
  const username = validatedUsername(usernameInput);
  return `/api/chesscom/player/${encodeURIComponent(username)}`;
}

export async function fetchChessComPlayer(
  usernameInput: string,
  signal?: AbortSignal,
): Promise<ChessComPlayerResponse> {
  return fetchEnvelope(
    playerApiPath(usernameInput),
    chessComPlayerResponseSchema,
    signal,
  );
}

export async function fetchRecentChessComGames(
  usernameInput: string,
  signal?: AbortSignal,
): Promise<ChessComRecentGamesResponse> {
  return fetchEnvelope(
    `${playerApiPath(usernameInput)}/games`,
    chessComRecentGamesResponseSchema,
    signal,
  );
}

export async function fetchChessComArchiveMonth(
  usernameInput: string,
  archiveInput: ArchiveRef,
  signal?: AbortSignal,
): Promise<ChessComMonthResponse> {
  const archive = archiveRefSchema.parse(archiveInput);
  const month = String(archive.month).padStart(2, "0");
  return fetchEnvelope(
    `${playerApiPath(usernameInput)}/games/${archive.year}/${month}`,
    chessComMonthResponseSchema,
    signal,
  );
}

/** Adds one older month without mutating the previously loaded result. */
export async function loadNextChessComArchive(
  current: ChessComRecentGamesResponse,
  signal?: AbortSignal,
): Promise<ChessComRecentGamesResponse> {
  if (!current.nextArchive) return current;

  const loaded = await fetchChessComArchiveMonth(
    current.username,
    current.nextArchive,
    signal,
  );
  const games = [...current.games, ...loaded.games]
    .filter(
      (game, index, all) =>
        all.findIndex((candidate) => candidate.id === game.id) === index,
    )
    .sort(
      (left, right) =>
        (right.endTime ?? 0) - (left.endTime ?? 0) ||
        left.id.localeCompare(right.id),
    );
  const loadedIndex = current.archives.findIndex(
    (archive) =>
      archive.year === loaded.archive.year &&
      archive.month === loaded.archive.month,
  );
  if (loadedIndex < 0) {
    throw new ChessComClientError(
      "CHESSCOM_INVALID_RESPONSE",
      "The loaded archive was not present in the archive list.",
      { status: 502 },
    );
  }
  const nextArchive = current.archives[loadedIndex + 1] ?? null;

  return chessComRecentGamesResponseSchema.parse({
    ...current,
    fetchedArchives: [...current.fetchedArchives, loaded.archive].filter(
      (archive, index, all) =>
        all.findIndex(
          (candidate) =>
            candidate.year === archive.year &&
            candidate.month === archive.month,
        ) === index,
    ),
    games,
    nextArchive,
    hasOlder: nextArchive !== null,
  });
}
