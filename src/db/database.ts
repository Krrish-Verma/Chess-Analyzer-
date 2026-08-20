import Dexie, { type Table } from "dexie";

import type {
  ArchiveCacheRecord,
  GameRecord,
  GameReviewRecord,
  PositionAnalysisRecord,
  PreferenceRecord,
  VariationTreeRecord,
} from "@/db/schemas";

export const OPEN_REVIEW_DATABASE_NAME = "openreview-chess";

export class PersistenceUnavailableError extends Error {
  constructor(
    message = "IndexedDB is not available in this browser.",
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "PersistenceUnavailableError";
  }
}

export class OpenReviewDatabase extends Dexie {
  games!: Table<GameRecord, string>;
  positionAnalyses!: Table<PositionAnalysisRecord, string>;
  gameReviews!: Table<GameReviewRecord, string>;
  variationTrees!: Table<VariationTreeRecord, string>;
  preferences!: Table<PreferenceRecord, string>;
  archiveCache!: Table<ArchiveCacheRecord, string>;

  constructor(name = OPEN_REVIEW_DATABASE_NAME) {
    super(name);

    this.version(1).stores({
      games: "&id, source, endTime, savedAt, updatedAt",
      positionAnalyses: "&key, fen, engine.version, status, updatedAt",
      gameReviews: "&gameId, status, engineVersion, createdAt, updatedAt",
      variationTrees: "&gameId, updatedAt",
      preferences: "&key, updatedAt",
      archiveCache:
        "&key, username, kind, [username+year+month], expiresAt, updatedAt",
    });
  }
}

let database: OpenReviewDatabase | undefined;

export function indexedDbIsAvailable() {
  return typeof indexedDB !== "undefined";
}

export function getOpenReviewDatabase(): OpenReviewDatabase {
  if (!indexedDbIsAvailable()) throw new PersistenceUnavailableError();
  database ??= new OpenReviewDatabase();
  return database;
}

export async function openOpenReviewDatabase(): Promise<OpenReviewDatabase> {
  const openReviewDatabase = getOpenReviewDatabase();
  try {
    await openReviewDatabase.open();
    return openReviewDatabase;
  } catch (error) {
    throw new PersistenceUnavailableError(
      "Local saving could not be started. Check this browser's storage permissions.",
      { cause: error },
    );
  }
}

export function resetDatabaseSingletonForTests() {
  database?.close();
  database = undefined;
}
