import {
  CHESSCOM_CACHE_POLICIES,
  ChessComUpstreamError,
  fetchChessComValidated,
  monthCachePolicy,
  type ChessComFetchMetadata,
} from "@/lib/chesscom/client";
import {
  archiveListUpstreamSchema,
  archiveRefSchema,
  chessComMonthResponseSchema,
  chessComMonthUpstreamSchema,
  chessComPlayerResponseSchema,
  chessComPlayerUpstreamSchema,
  chessComRecentGamesResponseSchema,
  normalizeGame,
  normalizePlayer,
  normalizedUsernameSchema,
  parseArchiveRef,
  type ArchiveRef,
  type ChessComMonthResponse,
  type ChessComPlayerResponse,
  type ChessComRecentGamesResponse,
} from "@/lib/chesscom/schemas";

export type ChessComServiceResult<T> = {
  data: T;
  metadata: ChessComFetchMetadata;
};

function playerPath(username: string) {
  return `/pub/player/${encodeURIComponent(username)}`;
}

function archivesPath(username: string) {
  return `${playerPath(username)}/games/archives`;
}

function monthPath(username: string, archive: ArchiveRef) {
  return `${playerPath(username)}/games/${archive.year}/${String(archive.month).padStart(2, "0")}`;
}

function mergeMetadata(
  metadata: ChessComFetchMetadata[],
): ChessComFetchMetadata {
  const cacheStatus = metadata.some((item) => item.cacheStatus === "stale")
    ? "stale"
    : metadata.some((item) => item.cacheStatus === "miss")
      ? "miss"
      : metadata.some((item) => item.cacheStatus === "revalidated")
        ? "revalidated"
        : "hit";

  return {
    cacheStatus,
    freshForMs: Math.min(...metadata.map((item) => item.freshForMs)),
  };
}

export async function getChessComPlayer(
  usernameInput: string,
  signal?: AbortSignal,
): Promise<ChessComServiceResult<ChessComPlayerResponse>> {
  const username = normalizedUsernameSchema.parse(usernameInput);
  const result = await fetchChessComValidated({
    path: playerPath(username),
    schema: chessComPlayerUpstreamSchema,
    policy: CHESSCOM_CACHE_POLICIES.player,
    signal,
  });
  if (result.data.username.toLowerCase() !== username) {
    throw new ChessComUpstreamError("invalid_response");
  }

  return {
    data: chessComPlayerResponseSchema.parse({
      username,
      player: normalizePlayer(result.data),
    }),
    metadata: result.metadata,
  };
}

export async function getChessComArchives(
  usernameInput: string,
  signal?: AbortSignal,
): Promise<
  ChessComServiceResult<{ username: string; archives: ArchiveRef[] }>
> {
  const username = normalizedUsernameSchema.parse(usernameInput);
  const result = await fetchChessComValidated({
    path: archivesPath(username),
    schema: archiveListUpstreamSchema,
    policy: CHESSCOM_CACHE_POLICIES.archives,
    signal,
  });

  const archives = result.data.archives
    .map((archive) => parseArchiveRef(archive, username))
    .filter((archive): archive is ArchiveRef => archive !== null)
    .filter(
      (archive, index, all) =>
        all.findIndex(
          (candidate) =>
            candidate.year === archive.year &&
            candidate.month === archive.month,
        ) === index,
    )
    .sort((left, right) => right.year - left.year || right.month - left.month);

  if (result.data.archives.length > 0 && archives.length === 0) {
    throw new ChessComUpstreamError("invalid_response");
  }

  return {
    data: { username, archives },
    metadata: result.metadata,
  };
}

export async function getChessComMonth(
  usernameInput: string,
  archiveInput: ArchiveRef,
  signal?: AbortSignal,
): Promise<ChessComServiceResult<ChessComMonthResponse>> {
  const username = normalizedUsernameSchema.parse(usernameInput);
  const archive = archiveRefSchema.parse(archiveInput);
  const result = await fetchChessComValidated({
    path: monthPath(username, archive),
    schema: chessComMonthUpstreamSchema,
    policy: monthCachePolicy(archive.year, archive.month),
    signal,
  });
  const games = result.data.games
    .map(normalizeGame)
    .sort(
      (left, right) =>
        (right.endTime ?? 0) - (left.endTime ?? 0) ||
        left.id.localeCompare(right.id),
    );

  return {
    data: chessComMonthResponseSchema.parse({ username, archive, games }),
    metadata: result.metadata,
  };
}

export type RecentGamesLoadOptions = {
  minimumSupportedGames?: number;
  maxMonths?: number;
  signal?: AbortSignal;
  loadArchives?: typeof getChessComArchives;
  loadMonth?: typeof getChessComMonth;
};

/**
 * Loads archive months one at a time, newest first. The default policy stops
 * after 25 supported games or two months, whichever comes first.
 */
export async function getRecentChessComGames(
  usernameInput: string,
  options: RecentGamesLoadOptions = {},
): Promise<ChessComServiceResult<ChessComRecentGamesResponse>> {
  const username = normalizedUsernameSchema.parse(usernameInput);
  const minimumSupportedGames = Math.max(
    1,
    Math.floor(options.minimumSupportedGames ?? 25),
  );
  const maxMonths = Math.min(
    2,
    Math.max(1, Math.floor(options.maxMonths ?? 2)),
  );
  const loadArchives = options.loadArchives ?? getChessComArchives;
  const loadMonth = options.loadMonth ?? getChessComMonth;

  const archiveResult = await loadArchives(username, options.signal);
  const fetchedArchives: ArchiveRef[] = [];
  const games: ChessComMonthResponse["games"] = [];
  const metadata = [archiveResult.metadata];

  for (const archive of archiveResult.data.archives.slice(0, maxMonths)) {
    const monthResult = await loadMonth(username, archive, options.signal);
    fetchedArchives.push(archive);
    metadata.push(monthResult.metadata);
    games.push(...monthResult.data.games);

    if (
      games.filter((game) => game.supported).length >= minimumSupportedGames
    ) {
      break;
    }
  }

  const uniqueGames = games
    .filter(
      (game, index, all) =>
        all.findIndex((candidate) => candidate.id === game.id) === index,
    )
    .sort(
      (left, right) =>
        (right.endTime ?? 0) - (left.endTime ?? 0) ||
        left.id.localeCompare(right.id),
    );
  const nextArchive =
    archiveResult.data.archives[fetchedArchives.length] ?? null;

  return {
    data: chessComRecentGamesResponseSchema.parse({
      username,
      archives: archiveResult.data.archives,
      fetchedArchives,
      games: uniqueGames,
      nextArchive,
      hasOlder: nextArchive !== null,
    }),
    metadata: mergeMetadata(metadata),
  };
}

export function chessComCacheControl(metadata: ChessComFetchMetadata): string {
  if (metadata.cacheStatus === "stale") {
    return "public, max-age=0, s-maxage=0, stale-if-error=3600";
  }
  const seconds = Math.max(0, Math.floor(metadata.freshForMs / 1_000));
  return `public, max-age=60, s-maxage=${seconds}, stale-while-revalidate=${Math.max(60, seconds)}`;
}
