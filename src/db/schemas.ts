import { z } from "zod";

export const DATABASE_SCHEMA_VERSION = 1 as const;
const schemaVersion = z.literal(DATABASE_SCHEMA_VERSION);
const timestampSchema = z.number().int().nonnegative();
const fenSchema = z.string().trim().min(1).max(200);

export const playerSideSchema = z.object({
  username: z.string().min(1).max(100),
  rating: z.number().int().nonnegative().optional(),
  result: z.string().max(100).optional(),
});

export const importedMoveSchema = z.object({
  ply: z.number().int().positive(),
  san: z.string().min(1).max(100),
  uci: z.string().regex(/^[a-h][1-8][a-h][1-8][qrbn]?$/),
  fenBefore: fenSchema,
  fenAfter: fenSchema,
  clockSeconds: z.number().nonnegative().optional(),
  moveNumber: z.number().int().positive(),
  color: z.enum(["white", "black"]),
});

export const importedGameSchema = z.object({
  id: z.string().min(1).max(500),
  source: z.enum(["chess.com", "pgn"]),
  sourceUrl: z.url().optional(),
  pgn: z.string().min(1).max(5_000_000),
  normalizedPgn: z.string().min(1).max(5_000_000),
  headers: z.record(z.string(), z.string()),
  initialFen: fenSchema,
  variant: z.literal("standard"),
  white: playerSideSchema,
  black: playerSideSchema,
  result: z.enum(["1-0", "0-1", "1/2-1/2", "*"]),
  timeControlRaw: z.string().max(100).optional(),
  timeClass: z
    .enum(["bullet", "blitz", "rapid", "daily", "unknown"])
    .optional(),
  rated: z.boolean().optional(),
  endTime: timestampSchema.optional(),
  termination: z.string().max(500).optional(),
  eco: z.string().max(20).optional(),
  openingName: z.string().max(500).optional(),
  moves: z.array(importedMoveSchema).max(20_000),
});

export const gameRecordSchema = importedGameSchema.extend({
  schemaVersion,
  savedAt: timestampSchema,
  updatedAt: timestampSchema,
});

const normalizedScoreSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("cp"),
    whiteCp: z.number().finite(),
    sideToMoveCp: z.number().finite(),
  }),
  z.object({
    kind: z.literal("mate"),
    whiteMate: z.number().int(),
    sideToMoveMate: z.number().int(),
  }),
]);

const engineIdentitySchema = z.object({
  name: z.string().min(1).max(200),
  version: z.string().min(1).max(200),
  network: z.string().max(500).optional(),
});

const engineSettingsSchema = z.object({
  depthTarget: z.number().int().positive().optional(),
  movetimeMs: z.number().int().positive().optional(),
  multiPv: z.number().int().positive().max(10),
  threads: z.number().int().positive().max(128),
  hashMb: z.number().int().positive().max(65_536),
});

const principalVariationSchema = z.object({
  rank: z.number().int().positive(),
  score: normalizedScoreSchema,
  movesUci: z.array(z.string().regex(/^[a-h][1-8][a-h][1-8][qrbn]?$/)),
  movesSan: z.array(z.string().min(1).max(100)),
  depth: z.number().int().nonnegative().optional(),
});

export const positionAnalysisSchema = z.object({
  fen: fenSchema,
  engine: engineIdentitySchema,
  settings: engineSettingsSchema,
  completedDepth: z.number().int().nonnegative(),
  nodes: z.number().int().nonnegative().optional(),
  elapsedMs: z.number().int().nonnegative().optional(),
  principalVariations: z.array(principalVariationSchema).max(10),
  bestMoveUci: z
    .string()
    .regex(/^[a-h][1-8][a-h][1-8][qrbn]?$/)
    .optional(),
  analyzedAt: timestampSchema,
  status: z.enum(["queued", "analyzing", "complete", "cancelled", "error"]),
  errorMessage: z.string().max(2_000).optional(),
});

export const positionAnalysisRecordSchema = positionAnalysisSchema.extend({
  key: z.string().min(1).max(1_000),
  schemaVersion,
  updatedAt: timestampSchema,
});

const positionMoveSchema = z.object({
  san: z.string().min(1).max(100),
  uci: z.string().regex(/^[a-h][1-8][a-h][1-8][qrbn]?$/),
  from: z.string().regex(/^[a-h][1-8]$/),
  to: z.string().regex(/^[a-h][1-8]$/),
  promotion: z
    .string()
    .regex(/^[qrbn]$/)
    .optional(),
});

const positionNodeSchema = z.object({
  id: z.string().min(1).max(500),
  parentId: z.string().min(1).max(500).nullable(),
  childrenIds: z.array(z.string().min(1).max(500)).max(50_000),
  selectedChildId: z.string().min(1).max(500).optional(),
  origin: z.enum(["root", "original", "user", "engine"]),
  ply: z.number().int().nonnegative(),
  move: positionMoveSchema.optional(),
  fen: fenSchema,
  comment: z.string().max(20_000).optional(),
  originalPly: z.number().int().nonnegative().optional(),
  analysis: z.union([positionAnalysisSchema, z.json()]).optional(),
});

export const positionTreeSchema = z
  .object({
    version: z.literal(1),
    rootId: z.string().min(1).max(500),
    activeNodeId: z.string().min(1).max(500),
    originalLeafId: z.string().min(1).max(500),
    originalNodeIds: z.array(z.string().min(1).max(500)).min(1).max(50_000),
    nodes: z.record(z.string(), positionNodeSchema),
  })
  .superRefine((tree, context) => {
    const root = tree.nodes[tree.rootId];
    if (!root || root.parentId !== null || root.origin !== "root") {
      context.addIssue({
        code: "custom",
        message: "The tree root is invalid.",
      });
      return;
    }
    if (!tree.nodes[tree.activeNodeId]) {
      context.addIssue({
        code: "custom",
        message: "The active tree node does not exist.",
      });
    }
    if (
      tree.originalNodeIds[0] !== tree.rootId ||
      tree.originalLeafId !== tree.originalNodeIds.at(-1)
    ) {
      context.addIssue({
        code: "custom",
        message: "The original line endpoints are invalid.",
      });
    }

    tree.originalNodeIds.forEach((nodeId, index) => {
      const node = tree.nodes[nodeId];
      const expectedParent =
        index === 0 ? null : tree.originalNodeIds[index - 1];
      if (
        !node ||
        node.parentId !== expectedParent ||
        (index > 0 && node.origin !== "original")
      ) {
        context.addIssue({
          code: "custom",
          message: "The immutable original line is invalid.",
        });
      }
    });

    const fullyChecked = new Set<string>();
    for (const [nodeId, node] of Object.entries(tree.nodes)) {
      if (node.id !== nodeId) {
        context.addIssue({
          code: "custom",
          message: "A tree node is stored under the wrong identifier.",
        });
      }
      if (
        node.selectedChildId &&
        !node.childrenIds.includes(node.selectedChildId)
      ) {
        context.addIssue({
          code: "custom",
          message: "A selected variation is not a child of its node.",
        });
      }
      for (const childId of node.childrenIds) {
        if (tree.nodes[childId]?.parentId !== nodeId) {
          context.addIssue({
            code: "custom",
            message: "A variation child has the wrong parent.",
          });
        }
      }

      if (
        node.parentId &&
        !tree.nodes[node.parentId]?.childrenIds.includes(nodeId)
      ) {
        context.addIssue({
          code: "custom",
          message: "A variation parent does not reference its child.",
        });
      }

      if (fullyChecked.has(nodeId)) continue;
      const visited = new Set<string>();
      const path: string[] = [];
      let cursor: string | null = nodeId;
      while (cursor !== null && !fullyChecked.has(cursor)) {
        if (visited.has(cursor)) {
          context.addIssue({
            code: "custom",
            message: "The variation tree contains a cycle.",
          });
          break;
        }
        visited.add(cursor);
        path.push(cursor);
        const current: z.infer<typeof positionNodeSchema> | undefined =
          tree.nodes[cursor];
        if (!current) {
          context.addIssue({
            code: "custom",
            message: "A variation references a missing parent.",
          });
          break;
        }
        if (current.parentId === null && current.id !== tree.rootId) {
          context.addIssue({
            code: "custom",
            message: "A variation is disconnected from the tree root.",
          });
        }
        cursor = current.parentId;
      }
      path.forEach((id) => fullyChecked.add(id));
    }
  });

export const variationTreeRecordSchema = z.object({
  gameId: z.string().min(1).max(500),
  tree: positionTreeSchema,
  schemaVersion,
  updatedAt: timestampSchema,
});

export const gameReviewRecordSchema = z.object({
  gameId: z.string().min(1).max(500),
  status: z.enum(["queued", "analyzing", "cancelled", "complete", "error"]),
  engineVersion: z.string().min(1).max(200),
  completedPlies: z.number().int().nonnegative(),
  totalPlies: z.number().int().nonnegative(),
  review: z.json(),
  schemaVersion,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});

export const preferenceRecordSchema = z.object({
  key: z.string().min(1).max(200),
  value: z.json(),
  schemaVersion,
  updatedAt: timestampSchema,
});

export const archiveCacheRecordSchema = z
  .object({
    key: z.string().min(1).max(1_000),
    username: z.string().regex(/^[a-z0-9_-]{1,50}$/),
    kind: z.enum(["archives", "month"]),
    year: z.number().int().min(2007).max(2100).optional(),
    month: z.number().int().min(1).max(12).optional(),
    data: z.json(),
    etag: z.string().max(500).optional(),
    lastModified: z.string().max(500).optional(),
    expiresAt: timestampSchema,
    schemaVersion,
    updatedAt: timestampSchema,
  })
  .superRefine((record, context) => {
    if (record.kind === "month" && (!record.year || !record.month)) {
      context.addIssue({
        code: "custom",
        message: "Month cache records require a year and month.",
      });
    }
  });

export type GameRecord = z.infer<typeof gameRecordSchema>;
export type PositionAnalysisRecord = z.infer<
  typeof positionAnalysisRecordSchema
>;
export type GameReviewRecord = z.infer<typeof gameReviewRecordSchema>;
export type VariationTreeRecord = z.infer<typeof variationTreeRecordSchema>;
export type PreferenceRecord = z.infer<typeof preferenceRecordSchema>;
export type ArchiveCacheRecord = z.infer<typeof archiveCacheRecordSchema>;

export const tableRecordSchemas = {
  games: gameRecordSchema,
  positionAnalyses: positionAnalysisRecordSchema,
  gameReviews: gameReviewRecordSchema,
  variationTrees: variationTreeRecordSchema,
  preferences: preferenceRecordSchema,
  archiveCache: archiveCacheRecordSchema,
} as const;

export type PersistentTableName = keyof typeof tableRecordSchemas;

function plainObject(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

/** Normalizes records written before explicit v1 metadata was introduced. */
export function migrateRecord(
  table: PersistentTableName,
  value: unknown,
  now = Date.now(),
): unknown {
  const record = plainObject(value);
  if (!record) return value;

  const migrated: Record<string, unknown> = {
    ...record,
    schemaVersion: record.schemaVersion ?? DATABASE_SCHEMA_VERSION,
    updatedAt: record.updatedAt ?? now,
  };

  if (table === "games") migrated.savedAt = record.savedAt ?? now;
  if (table === "gameReviews") migrated.createdAt = record.createdAt ?? now;
  if (table === "positionAnalyses" && !record.key && record.cacheKey) {
    migrated.key = record.cacheKey;
  }
  return migrated;
}
