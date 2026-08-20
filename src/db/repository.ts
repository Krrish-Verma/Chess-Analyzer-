import type { Table } from "dexie";
import { z } from "zod";

import { getOpenReviewDatabase, type OpenReviewDatabase } from "@/db/database";
import {
  DATABASE_SCHEMA_VERSION,
  archiveCacheRecordSchema,
  gameRecordSchema,
  gameReviewRecordSchema,
  migrateRecord,
  positionAnalysisRecordSchema,
  preferenceRecordSchema,
  tableRecordSchemas,
  variationTreeRecordSchema,
  type ArchiveCacheRecord,
  type GameRecord,
  type GameReviewRecord,
  type PersistentTableName,
  type PositionAnalysisRecord,
  type PreferenceRecord,
  type VariationTreeRecord,
} from "@/db/schemas";
import type { PositionAnalysis } from "@/types/analysis";
import type { ImportedGame, PositionTree } from "@/types/chess";

export class PersistenceValidationError extends Error {
  readonly table: PersistentTableName;

  constructor(table: PersistentTableName, message: string) {
    super(message);
    this.name = "PersistenceValidationError";
    this.table = table;
  }
}

function parseForWrite<T>(
  table: PersistentTableName,
  schema: z.ZodType<T>,
  value: unknown,
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new PersistenceValidationError(
      table,
      parsed.error.issues[0]?.message ?? "The record is invalid.",
    );
  }
  return parsed.data;
}

async function readValidated<T>(
  tableName: PersistentTableName,
  table: Table<T, string>,
  key: string,
  schema: z.ZodType<T>,
): Promise<T | undefined> {
  const raw = await table.get(key);
  if (raw === undefined) return undefined;

  const migrated = migrateRecord(tableName, raw);
  const parsed = schema.safeParse(migrated);
  if (!parsed.success) {
    await table.delete(key);
    return undefined;
  }

  const rawWasValid = schema.safeParse(raw).success;
  if (
    !rawWasValid ||
    typeof raw !== "object" ||
    raw === null ||
    !("schemaVersion" in raw) ||
    raw.schemaVersion !== DATABASE_SCHEMA_VERSION
  ) {
    await table.put(parsed.data);
  }
  return parsed.data;
}

export type NewGameReview = Omit<
  GameReviewRecord,
  "schemaVersion" | "createdAt" | "updatedAt" | "review"
> & { review: unknown };
export type NewArchiveCacheRecord = Omit<
  ArchiveCacheRecord,
  "schemaVersion" | "updatedAt" | "data"
> & { data: unknown };

function jsonSafe(table: PersistentTableName, value: unknown): unknown {
  try {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) {
      throw new Error("The value is not JSON serializable.");
    }
    return JSON.parse(serialized) as unknown;
  } catch {
    throw new PersistenceValidationError(
      table,
      "The record contains data that cannot be saved safely.",
    );
  }
}

export class OpenReviewRepository {
  constructor(private readonly database = getOpenReviewDatabase()) {}

  async saveGame(game: ImportedGame): Promise<GameRecord> {
    const now = Date.now();
    const existing = await this.database.games.get(game.id);
    const record = parseForWrite("games", gameRecordSchema, {
      ...game,
      schemaVersion: DATABASE_SCHEMA_VERSION,
      savedAt: typeof existing?.savedAt === "number" ? existing.savedAt : now,
      updatedAt: now,
    });
    await this.database.games.put(record);
    return record;
  }

  async getGame(id: string): Promise<GameRecord | undefined> {
    return readValidated("games", this.database.games, id, gameRecordSchema);
  }

  async listGames(): Promise<GameRecord[]> {
    const records = await this.database.games.toArray();
    const valid: GameRecord[] = [];
    for (const record of records) {
      const parsed = await this.getGame(record.id);
      if (parsed) valid.push(parsed);
    }
    return valid.sort((left, right) => right.updatedAt - left.updatedAt);
  }

  async deleteGame(id: string): Promise<void> {
    await this.database.transaction(
      "rw",
      [
        this.database.games,
        this.database.gameReviews,
        this.database.variationTrees,
      ],
      async () => {
        await Promise.all([
          this.database.games.delete(id),
          this.database.gameReviews.delete(id),
          this.database.variationTrees.delete(id),
        ]);
      },
    );
  }

  async savePositionAnalysis(
    key: string,
    analysis: PositionAnalysis,
  ): Promise<PositionAnalysisRecord> {
    const record = parseForWrite(
      "positionAnalyses",
      positionAnalysisRecordSchema,
      {
        ...analysis,
        key,
        schemaVersion: DATABASE_SCHEMA_VERSION,
        updatedAt: Date.now(),
      },
    );
    await this.database.positionAnalyses.put(record);
    return record;
  }

  async getPositionAnalysis(
    key: string,
    expectedEngineVersion?: string,
  ): Promise<PositionAnalysisRecord | undefined> {
    const record = await readValidated(
      "positionAnalyses",
      this.database.positionAnalyses,
      key,
      positionAnalysisRecordSchema,
    );
    if (
      expectedEngineVersion &&
      record?.engine.version !== expectedEngineVersion
    ) {
      return undefined;
    }
    return record;
  }

  async saveGameReview(input: NewGameReview): Promise<GameReviewRecord> {
    const now = Date.now();
    const existing = await this.database.gameReviews.get(input.gameId);
    const record = parseForWrite("gameReviews", gameReviewRecordSchema, {
      ...input,
      review: jsonSafe("gameReviews", input.review),
      schemaVersion: DATABASE_SCHEMA_VERSION,
      createdAt:
        typeof existing?.createdAt === "number" ? existing.createdAt : now,
      updatedAt: now,
    });
    await this.database.gameReviews.put(record);
    return record;
  }

  async getGameReview(gameId: string): Promise<GameReviewRecord | undefined> {
    return readValidated(
      "gameReviews",
      this.database.gameReviews,
      gameId,
      gameReviewRecordSchema,
    );
  }

  async listGameReviews(): Promise<GameReviewRecord[]> {
    const records = await this.database.gameReviews.toArray();
    const valid: GameReviewRecord[] = [];
    for (const record of records) {
      const parsed = await this.getGameReview(record.gameId);
      if (parsed) valid.push(parsed);
    }
    return valid.sort((left, right) => right.updatedAt - left.updatedAt);
  }

  async saveVariationTree(
    gameId: string,
    tree: PositionTree,
  ): Promise<VariationTreeRecord> {
    const record = parseForWrite("variationTrees", variationTreeRecordSchema, {
      gameId,
      tree: jsonSafe("variationTrees", tree),
      schemaVersion: DATABASE_SCHEMA_VERSION,
      updatedAt: Date.now(),
    });
    await this.database.variationTrees.put(record);
    return record;
  }

  async getVariationTree(
    gameId: string,
  ): Promise<VariationTreeRecord | undefined> {
    return readValidated(
      "variationTrees",
      this.database.variationTrees,
      gameId,
      variationTreeRecordSchema,
    );
  }

  async setPreference(key: string, value: unknown): Promise<PreferenceRecord> {
    const record = parseForWrite("preferences", preferenceRecordSchema, {
      key,
      value: jsonSafe("preferences", value),
      schemaVersion: DATABASE_SCHEMA_VERSION,
      updatedAt: Date.now(),
    });
    await this.database.preferences.put(record);
    return record;
  }

  async getPreference<T>(
    key: string,
    valueSchema: z.ZodType<T>,
    fallback: T,
  ): Promise<T> {
    const record = await readValidated(
      "preferences",
      this.database.preferences,
      key,
      preferenceRecordSchema,
    );
    if (!record) return fallback;

    const parsed = valueSchema.safeParse(record.value);
    if (parsed.success) return parsed.data;
    await this.database.preferences.delete(key);
    return fallback;
  }

  async putArchiveCache(
    input: NewArchiveCacheRecord,
  ): Promise<ArchiveCacheRecord> {
    const record = parseForWrite("archiveCache", archiveCacheRecordSchema, {
      ...input,
      data: jsonSafe("archiveCache", input.data),
      username: input.username.trim().toLowerCase(),
      schemaVersion: DATABASE_SCHEMA_VERSION,
      updatedAt: Date.now(),
    });
    await this.database.archiveCache.put(record);
    return record;
  }

  async getArchiveCache(
    key: string,
    options: { allowExpired?: boolean } = {},
  ): Promise<ArchiveCacheRecord | undefined> {
    const record = await readValidated(
      "archiveCache",
      this.database.archiveCache,
      key,
      archiveCacheRecordSchema,
    );
    if (!record) return undefined;
    if (!options.allowExpired && record.expiresAt <= Date.now()) {
      await this.database.archiveCache.delete(key);
      return undefined;
    }
    return record;
  }

  async clearAllLocalData(): Promise<void> {
    await this.database.transaction("rw", this.database.tables, async () => {
      await Promise.all(this.database.tables.map((table) => table.clear()));
    });
  }

  async deleteGameReview(
    gameId: string,
    options: { deleteImportedGame?: boolean } = {},
  ): Promise<void> {
    await this.database.transaction(
      "rw",
      [
        this.database.games,
        this.database.gameReviews,
        this.database.variationTrees,
      ],
      async () => {
        await Promise.all([
          this.database.gameReviews.delete(gameId),
          this.database.variationTrees.delete(gameId),
          ...(options.deleteImportedGame
            ? [this.database.games.delete(gameId)]
            : []),
        ]);
      },
    );
  }
}

export type RecoveryIssue = {
  table: PersistentTableName;
  key: string;
  action: "migrated" | "removed";
};

export type RecoveryReport = {
  scanned: number;
  migrated: number;
  removed: number;
  issues: RecoveryIssue[];
};

export async function validateAndRecoverDatabase(
  database: OpenReviewDatabase = getOpenReviewDatabase(),
): Promise<RecoveryReport> {
  const report: RecoveryReport = {
    scanned: 0,
    migrated: 0,
    removed: 0,
    issues: [],
  };

  for (const tableName of Object.keys(
    tableRecordSchemas,
  ) as PersistentTableName[]) {
    const table = database.table(tableName);
    const keys = (await table.toCollection().primaryKeys()) as string[];
    const values = await table.bulkGet(keys);
    const schema = tableRecordSchemas[tableName];

    await database.transaction("rw", table, async () => {
      for (let index = 0; index < keys.length; index += 1) {
        const key = String(keys[index]);
        const value = values[index];
        report.scanned += 1;
        const hadCurrentVersion =
          typeof value === "object" &&
          value !== null &&
          "schemaVersion" in value &&
          value.schemaVersion === DATABASE_SCHEMA_VERSION;
        const parsed = schema.safeParse(migrateRecord(tableName, value));
        if (!parsed.success) {
          await table.delete(keys[index]);
          report.removed += 1;
          report.issues.push({ table: tableName, key, action: "removed" });
        } else if (!hadCurrentVersion) {
          await table.put(parsed.data);
          report.migrated += 1;
          report.issues.push({ table: tableName, key, action: "migrated" });
        } else {
          // Zod strips unknown fields so an explicit recovery pass also
          // rewrites otherwise-valid records into the canonical v1 shape.
          await table.put(parsed.data);
        }
      }
    });
  }

  return report;
}
