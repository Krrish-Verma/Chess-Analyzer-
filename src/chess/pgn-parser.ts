import { Chess, DEFAULT_POSITION } from "chess.js";

import { sha256 } from "./hash";
import type {
  GameResult,
  ImportedGame,
  ImportedMove,
  PlayerSide,
  TimeClass,
} from "@/types";

const SUPPORTED_VARIANTS = new Set(["", "standard", "chess", "from position"]);
const GAME_RESULTS = new Set<GameResult>(["1-0", "0-1", "1/2-1/2", "*"]);

export type PgnSourceOptions = {
  source?: ImportedGame["source"];
  sourceUrl?: string;
  rated?: boolean;
  endTime?: number;
  timeClass?: TimeClass;
};

export class PgnImportError extends Error {
  readonly code:
    | "empty-pgn"
    | "invalid-pgn"
    | "illegal-move"
    | "unsupported-variant"
    | "invalid-start-position";
  readonly failingMove?: string;

  constructor(
    code: PgnImportError["code"],
    message: string,
    options?: { cause?: unknown; failingMove?: string },
  ) {
    super(message, { cause: options?.cause });
    this.name = "PgnImportError";
    this.code = code;
    this.failingMove = options?.failingMove;
  }
}

function parseOptionalInteger(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function playerFromHeaders(
  headers: Record<string, string>,
  side: "White" | "Black",
): PlayerSide {
  const username = headers[side]?.trim() || "Unknown";
  const rating = parseOptionalInteger(headers[`${side}Elo`]);
  return {
    username,
    ...(rating !== undefined ? { rating } : {}),
    ...(headers[`${side}Result`] ? { result: headers[`${side}Result`] } : {}),
  };
}

function inferTimeClass(raw: string | undefined): TimeClass | undefined {
  if (!raw || raw === "-") return undefined;
  if (/\b(?:day|daily)\b/i.test(raw) || raw.includes("/")) return "daily";
  const [baseText, incrementText = "0"] = raw.split("+");
  const base = Number(baseText);
  const increment = Number(incrementText);
  if (!Number.isFinite(base) || !Number.isFinite(increment)) return "unknown";
  const estimatedSeconds = base + increment * 40;
  if (estimatedSeconds < 180) return "bullet";
  if (estimatedSeconds < 600) return "blitz";
  return "rapid";
}

function parseClockSeconds(comment: string | undefined): number | undefined {
  if (!comment) return undefined;
  const match = comment.match(/\[%clk\s+(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)\]/i);
  if (!match) return undefined;
  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const total = hours * 3600 + minutes * 60 + seconds;
  return Number.isFinite(total) ? total : undefined;
}

function canonicalHeaders(headers: Record<string, string>): string {
  return Object.entries(headers)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(
      ([key, value]) =>
        `[${key} "${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"]`,
    )
    .join("\n");
}

/**
 * Produces an identity representation independent of PGN whitespace, comments,
 * NAGs, and SAN spelling. The legal UCI main line and sorted headers remain.
 */
export function canonicalizePgn(
  headers: Record<string, string>,
  moves: Pick<ImportedMove, "uci">[],
  result: GameResult,
): string {
  return `${canonicalHeaders(headers)}\n\n${moves.map((move) => move.uci).join(" ")} ${result}`.trim();
}

export function createImportedGameId(
  source: ImportedGame["source"],
  sourceUrl: string | undefined,
  normalizedPgn: string,
): string {
  const normalizedUrl = sourceUrl?.trim().toLowerCase() ?? "";
  const pgnHash = sha256(normalizedPgn);
  return `${source}_${sha256(`${source}\u0000${normalizedUrl}\u0000${pgnHash}`).slice(0, 24)}`;
}

function resultFromHeaders(headers: Record<string, string>): GameResult {
  const value = headers.Result as GameResult | undefined;
  return value && GAME_RESULTS.has(value) ? value : "*";
}

function classifyParseFailure(error: unknown): PgnImportError {
  const message =
    error instanceof Error ? error.message : "The PGN could not be parsed.";
  const moveMatch = message.match(
    /(?:invalid|illegal) move(?: in pgn)?[:\s]+['"]?([^'"\s]+)/i,
  );
  if (moveMatch?.[1]) {
    return new PgnImportError(
      "illegal-move",
      `The PGN contains an illegal or unrecognized move: ${moveMatch[1]}.`,
      { cause: error, failingMove: moveMatch[1] },
    );
  }
  if (/fen/i.test(message)) {
    return new PgnImportError(
      "invalid-start-position",
      "The PGN contains an invalid starting FEN.",
      { cause: error },
    );
  }
  return new PgnImportError(
    "invalid-pgn",
    `The PGN could not be parsed: ${message}`,
    {
      cause: error,
    },
  );
}

export function normalizePgn(
  pgn: string,
  options: PgnSourceOptions = {},
): ImportedGame {
  if (!pgn.trim()) {
    throw new PgnImportError(
      "empty-pgn",
      "Paste a PGN containing at least one game.",
    );
  }

  const chess = new Chess();
  try {
    chess.loadPgn(pgn, { strict: false });
  } catch (error) {
    throw classifyParseFailure(error);
  }

  const headers = chess.getHeaders();
  const variant = (headers.Variant ?? "").trim().toLowerCase();
  if (!SUPPORTED_VARIANTS.has(variant)) {
    throw new PgnImportError(
      "unsupported-variant",
      `The ${headers.Variant || "unknown"} variant is not supported.`,
    );
  }

  const initialFen = headers.FEN?.trim() || DEFAULT_POSITION;
  try {
    // Validate independently because permissive PGNs can retain malformed setup headers.
    new Chess(initialFen);
  } catch (error) {
    throw new PgnImportError(
      "invalid-start-position",
      "The PGN contains an invalid starting FEN.",
      { cause: error },
    );
  }

  const commentsByFen = new Map(
    chess.getComments().map(({ fen, comment }) => [fen, comment] as const),
  );
  const moves: ImportedMove[] = chess
    .history({ verbose: true })
    .map((move, index) => {
      const clockSeconds = parseClockSeconds(commentsByFen.get(move.after));
      const comment = commentsByFen.get(move.after);
      return {
        ply: index + 1,
        san: move.san,
        uci: `${move.from}${move.to}${move.promotion ?? ""}`,
        fenBefore: move.before,
        fenAfter: move.after,
        ...(clockSeconds !== undefined ? { clockSeconds } : {}),
        ...(comment ? { comment } : {}),
        moveNumber: Number(
          move.before.split(/\s+/)[5] ?? Math.floor(index / 2) + 1,
        ),
        color: move.color === "w" ? "white" : "black",
      };
    });

  const result = resultFromHeaders(headers);
  const normalizedPgn = canonicalizePgn(headers, moves, result);
  const source = options.source ?? "pgn";
  const timeControlRaw = headers.TimeControl;
  const ratedHeader = headers.Rated?.toLowerCase();
  const rated =
    options.rated ??
    (ratedHeader === "true"
      ? true
      : ratedHeader === "false"
        ? false
        : undefined);

  return {
    id: createImportedGameId(source, options.sourceUrl, normalizedPgn),
    source,
    ...(options.sourceUrl ? { sourceUrl: options.sourceUrl } : {}),
    pgn,
    normalizedPgn,
    headers,
    initialFen,
    variant: "standard",
    white: playerFromHeaders(headers, "White"),
    black: playerFromHeaders(headers, "Black"),
    result,
    ...(timeControlRaw ? { timeControlRaw } : {}),
    ...((options.timeClass ?? inferTimeClass(timeControlRaw)) !== undefined
      ? { timeClass: options.timeClass ?? inferTimeClass(timeControlRaw) }
      : {}),
    ...(rated !== undefined ? { rated } : {}),
    ...((options.endTime ?? parseOptionalInteger(headers.EndTimeEpoch)) !==
    undefined
      ? {
          endTime:
            options.endTime ?? parseOptionalInteger(headers.EndTimeEpoch),
        }
      : {}),
    ...(headers.Termination ? { termination: headers.Termination } : {}),
    ...(headers.ECO ? { eco: headers.ECO } : {}),
    ...(headers.Opening ? { openingName: headers.Opening } : {}),
    moves,
  };
}

/** Splits common multi-game PGN files without treating header-like comments as games. */
export function splitPgnGames(input: string): string[] {
  const normalized = input.replaceAll("\r\n", "\n").trim();
  if (!normalized) return [];

  const eventStarts = [...normalized.matchAll(/^\s*\[Event\s+"/gim)].map(
    (match) => match.index ?? 0,
  );
  if (eventStarts.length <= 1) return [normalized];

  return eventStarts
    .map((start, index) =>
      normalized.slice(start, eventStarts[index + 1]).trim(),
    )
    .filter(Boolean);
}

export function parsePgnGames(
  input: string,
  options: PgnSourceOptions = {},
): ImportedGame[] {
  const games = splitPgnGames(input);
  if (games.length === 0) {
    throw new PgnImportError(
      "empty-pgn",
      "Paste a PGN containing at least one game.",
    );
  }
  return games.map((pgn) => normalizePgn(pgn, options));
}
