import { Chess, DEFAULT_POSITION } from "chess.js";
import { z } from "zod";

export const normalizedUsernameSchema = z
  .string()
  .trim()
  .min(1, "Enter a Chess.com username.")
  .max(50, "Chess.com usernames cannot exceed 50 characters.")
  .regex(
    /^[A-Za-z0-9_-]+$/,
    "Use only letters, numbers, hyphens, and underscores.",
  )
  .transform((username) => username.toLowerCase());

export const archiveYearSchema = z
  .string()
  .regex(/^\d{4}$/, "Year must use the format YYYY.")
  .transform(Number)
  .pipe(z.number().int().min(2007).max(2100));

export const archiveMonthSchema = z
  .string()
  .regex(/^(?:0[1-9]|1[0-2])$/, "Month must use the format MM (01-12).")
  .transform((month) => Number(month));

export const archiveParamsSchema = z
  .object({
    year: archiveYearSchema,
    month: archiveMonthSchema,
  })
  .superRefine((archive, context) => {
    const now = new Date();
    const currentYear = now.getUTCFullYear();
    const currentMonth = now.getUTCMonth() + 1;
    if (
      archive.year > currentYear ||
      (archive.year === currentYear && archive.month > currentMonth)
    ) {
      context.addIssue({
        code: "custom",
        message: "The requested archive month cannot be in the future.",
      });
    }
  });

const optionalUrlSchema = z.url().optional();
const optionalUnixTimeSchema = z.number().int().nonnegative().optional();

export const chessComPlayerUpstreamSchema = z.object({
  player_id: z.number().int().nonnegative().optional(),
  username: z.string().trim().min(1).max(100),
  name: z.string().trim().max(200).optional(),
  url: optionalUrlSchema,
  avatar: optionalUrlSchema,
  followers: z.number().int().nonnegative().optional(),
  country: optionalUrlSchema,
  last_online: optionalUnixTimeSchema,
  joined: optionalUnixTimeSchema,
  status: z.string().trim().max(100).optional(),
  is_streamer: z.boolean().optional(),
  verified: z.boolean().optional(),
  league: z.string().trim().max(100).optional(),
});

export const chessComPlayerSchema = z.object({
  username: normalizedUsernameSchema,
  displayName: z.string().max(200).nullable(),
  profileUrl: z.url().nullable(),
  avatarUrl: z.url().nullable(),
  countryUrl: z.url().nullable(),
  followers: z.number().int().nonnegative().nullable(),
  joinedAt: z.number().int().nonnegative().nullable(),
  lastOnlineAt: z.number().int().nonnegative().nullable(),
  status: z.string().max(100).nullable(),
  streamer: z.boolean(),
  verified: z.boolean(),
  league: z.string().max(100).nullable(),
});

export type ChessComPlayer = z.infer<typeof chessComPlayerSchema>;

export const archiveListUpstreamSchema = z.object({
  archives: z.array(z.url()).max(2_000),
});

export const archiveRefSchema = z.object({
  year: z.number().int().min(2007).max(2100),
  month: z.number().int().min(1).max(12),
});

export type ArchiveRef = z.infer<typeof archiveRefSchema>;

const chessComSideUpstreamSchema = z.object({
  username: z.string().trim().min(1).max(100),
  rating: z.number().int().nonnegative().optional(),
  result: z.string().trim().min(1).max(100),
  uuid: z.string().trim().max(200).optional(),
});

export const chessComGameUpstreamSchema = z.object({
  url: z.url(),
  pgn: z.string().max(2_000_000),
  uuid: z.string().trim().max(200).optional(),
  rated: z.boolean().optional(),
  time_control: z.string().trim().max(100).optional(),
  end_time: optionalUnixTimeSchema,
  time_class: z.string().trim().max(50).optional(),
  rules: z.string().trim().max(100).optional(),
  initial_setup: z.string().trim().max(200).optional(),
  fen: z.string().trim().max(200).optional(),
  tcn: z.string().max(100_000).optional(),
  white: chessComSideUpstreamSchema,
  black: chessComSideUpstreamSchema,
});

export const chessComMonthUpstreamSchema = z.object({
  games: z.array(chessComGameUpstreamSchema).max(20_000),
});

export const chessComTimeClassSchema = z.enum([
  "bullet",
  "blitz",
  "rapid",
  "daily",
  "unknown",
]);

export const unsupportedGameReasonSchema = z.enum([
  "unsupported_variant",
  "active_daily",
  "malformed_pgn",
  "custom_starting_position",
]);

export const chessComGameSchema = z.object({
  id: z.string().min(1).max(500),
  sourceUrl: z.url(),
  pgn: z.string().max(2_000_000),
  uuid: z.string().max(200).nullable(),
  rated: z.boolean().nullable(),
  timeControl: z.string().max(100).nullable(),
  timeClass: chessComTimeClassSchema,
  endTime: z.number().int().nonnegative().nullable(),
  rules: z.string().max(100),
  white: z.object({
    username: z.string().min(1).max(100),
    rating: z.number().int().nonnegative().nullable(),
    result: z.string().min(1).max(100),
  }),
  black: z.object({
    username: z.string().min(1).max(100),
    rating: z.number().int().nonnegative().nullable(),
    result: z.string().min(1).max(100),
  }),
  supported: z.boolean(),
  unsupportedReason: unsupportedGameReasonSchema.nullable(),
});

export type ChessComGame = z.infer<typeof chessComGameSchema>;

export const chessComPlayerResponseSchema = z.object({
  username: normalizedUsernameSchema,
  player: chessComPlayerSchema,
});

export const chessComMonthResponseSchema = z.object({
  username: normalizedUsernameSchema,
  archive: archiveRefSchema,
  games: z.array(chessComGameSchema),
});

export const chessComRecentGamesResponseSchema = z.object({
  username: normalizedUsernameSchema,
  archives: z.array(archiveRefSchema),
  fetchedArchives: z.array(archiveRefSchema).max(2_000),
  games: z.array(chessComGameSchema),
  nextArchive: archiveRefSchema.nullable(),
  hasOlder: z.boolean(),
});

export type ChessComPlayerResponse = z.infer<
  typeof chessComPlayerResponseSchema
>;
export type ChessComMonthResponse = z.infer<typeof chessComMonthResponseSchema>;
export type ChessComRecentGamesResponse = z.infer<
  typeof chessComRecentGamesResponseSchema
>;

export const chessComApiErrorCodeSchema = z.enum([
  "INVALID_USERNAME",
  "INVALID_ARCHIVE",
  "PLAYER_NOT_FOUND",
  "ARCHIVE_NOT_FOUND",
  "RATE_LIMITED",
  "CHESSCOM_RATE_LIMITED",
  "CHESSCOM_TIMEOUT",
  "CHESSCOM_INVALID_RESPONSE",
  "CHESSCOM_UNAVAILABLE",
]);

export const chessComApiErrorSchema = z.object({
  ok: z.literal(false),
  error: z.object({
    code: chessComApiErrorCodeSchema,
    message: z.string().min(1),
    retryAfterSeconds: z.number().int().positive().optional(),
  }),
});

export function normalizePlayer(
  player: z.infer<typeof chessComPlayerUpstreamSchema>,
): ChessComPlayer {
  return chessComPlayerSchema.parse({
    username: player.username,
    displayName: player.name ?? null,
    profileUrl: player.url ?? null,
    avatarUrl: player.avatar ?? null,
    countryUrl: player.country ?? null,
    followers: player.followers ?? null,
    joinedAt: player.joined ?? null,
    lastOnlineAt: player.last_online ?? null,
    status: player.status ?? null,
    streamer: player.is_streamer ?? false,
    verified: player.verified ?? false,
    league: player.league ?? null,
  });
}

export function parseArchiveRef(
  value: string,
  expectedUsername: string,
): ArchiveRef | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.hostname !== "api.chess.com") {
      return null;
    }

    const match = url.pathname.match(
      /^\/pub\/player\/([^/]+)\/games\/(\d{4})\/(\d{2})\/?$/,
    );
    if (!match) return null;

    const username = decodeURIComponent(match[1]).toLowerCase();
    if (username !== expectedUsername) return null;

    const parsed = archiveRefSchema.safeParse({
      year: Number(match[2]),
      month: Number(match[3]),
    });
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function normalizeTimeClass(value: string | undefined) {
  const parsed = chessComTimeClassSchema.safeParse(value);
  return parsed.success ? parsed.data : "unknown";
}

function pgnSupportReason(
  game: z.infer<typeof chessComGameUpstreamSchema>,
): z.infer<typeof unsupportedGameReasonSchema> | null {
  if ((game.rules ?? "chess").toLowerCase() !== "chess") {
    return "unsupported_variant";
  }

  if (game.initial_setup && game.initial_setup !== DEFAULT_POSITION) {
    return "custom_starting_position";
  }

  if (!game.pgn.trim()) return "malformed_pgn";

  try {
    const chess = new Chess();
    chess.loadPgn(game.pgn, { strict: false });
    const headers = chess.getHeaders();
    if (headers.SetUp === "1" || headers.FEN) {
      return "custom_starting_position";
    }
    if (
      normalizeTimeClass(game.time_class) === "daily" &&
      headers.Result === "*"
    ) {
      return "active_daily";
    }
    if (chess.history().length === 0) return "malformed_pgn";
  } catch {
    return "malformed_pgn";
  }

  return null;
}

export function normalizeGame(
  game: z.infer<typeof chessComGameUpstreamSchema>,
): ChessComGame {
  const unsupportedReason = pgnSupportReason(game);
  const pathId = new URL(game.url).pathname.split("/").filter(Boolean).at(-1);

  return chessComGameSchema.parse({
    id: game.uuid ?? pathId ?? game.url,
    sourceUrl: game.url,
    pgn: game.pgn,
    uuid: game.uuid ?? null,
    rated: game.rated ?? null,
    timeControl: game.time_control ?? null,
    timeClass: normalizeTimeClass(game.time_class),
    endTime: game.end_time ?? null,
    rules: game.rules ?? "chess",
    white: {
      username: game.white.username,
      rating: game.white.rating ?? null,
      result: game.white.result,
    },
    black: {
      username: game.black.username,
      rating: game.black.rating ?? null,
      result: game.black.result,
    },
    supported: unsupportedReason === null,
    unsupportedReason,
  });
}
