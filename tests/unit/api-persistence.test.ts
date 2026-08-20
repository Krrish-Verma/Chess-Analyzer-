import "fake-indexeddb/auto";

import Dexie from "dexie";
import {
  IDBKeyRange as FakeIDBKeyRange,
  indexedDB as fakeIndexedDB,
} from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";

import { OpenReviewDatabase } from "@/db/database";
import {
  OpenReviewRepository,
  validateAndRecoverDatabase,
} from "@/db/repository";
import { DATABASE_SCHEMA_VERSION } from "@/db/schemas";
import type { ImportedGame, PositionTree } from "@/types/chess";

const game: ImportedGame = {
  id: "game-1",
  source: "pgn",
  pgn: `[Event "Persistence test"]
[White "Alpha"]
[Black "Beta"]
[Result "1-0"]

1. e4 e5 1-0`,
  normalizedPgn: "1. e4 e5 1-0",
  headers: {
    Event: "Persistence test",
    White: "Alpha",
    Black: "Beta",
    Result: "1-0",
  },
  initialFen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
  variant: "standard",
  white: { username: "Alpha" },
  black: { username: "Beta" },
  result: "1-0",
  moves: [
    {
      ply: 1,
      san: "e4",
      uci: "e2e4",
      fenBefore: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
      fenAfter: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
      moveNumber: 1,
      color: "white",
    },
  ],
};

function tree(): PositionTree {
  return {
    version: 1,
    rootId: "root",
    activeNodeId: "root",
    originalLeafId: "root",
    originalNodeIds: ["root"],
    nodes: {
      root: {
        id: "root",
        parentId: null,
        childrenIds: [],
        origin: "root",
        ply: 0,
        fen: game.initialFen,
      },
    },
  };
}

let database: OpenReviewDatabase;
let repository: OpenReviewRepository;

beforeEach(async () => {
  Dexie.dependencies.indexedDB = fakeIndexedDB;
  Dexie.dependencies.IDBKeyRange = FakeIDBKeyRange;
  database = new OpenReviewDatabase(`openreview-test-${crypto.randomUUID()}`);
  repository = new OpenReviewRepository(database);
  await database.open();
});

afterEach(async () => {
  database.close();
  await database.delete();
});

describe("Dexie v1 persistence", () => {
  it("round-trips validated games and variation trees", async () => {
    const saved = await repository.saveGame(game);
    await repository.saveVariationTree(game.id, tree());

    expect(saved.schemaVersion).toBe(DATABASE_SCHEMA_VERSION);
    await expect(repository.getGame(game.id)).resolves.toMatchObject({
      id: game.id,
      pgn: game.pgn,
    });
    await expect(repository.getVariationTree(game.id)).resolves.toMatchObject({
      gameId: game.id,
      tree: { rootId: "root" },
    });
  });

  it("recovers preferences with a caller-provided schema and fallback", async () => {
    await repository.setPreference("board", { coordinates: true });
    await expect(
      repository.getPreference(
        "board",
        z.object({ coordinates: z.boolean() }),
        { coordinates: false },
      ),
    ).resolves.toEqual({ coordinates: true });

    await database.preferences.put({
      key: "corrupt",
      value: "wrong-shape",
      schemaVersion: 1,
      updatedAt: Date.now(),
    });
    await expect(
      repository.getPreference(
        "corrupt",
        z.object({ coordinates: z.boolean() }),
        { coordinates: false },
      ),
    ).resolves.toEqual({ coordinates: false });
    await expect(database.preferences.get("corrupt")).resolves.toBeUndefined();
  });

  it("migrates safe legacy metadata and removes unrecoverable records", async () => {
    await database.table("preferences").put({
      key: "legacy",
      value: { coordinates: false },
    });
    await database.table("preferences").put({
      key: "broken",
      value: undefined,
      schemaVersion: 99,
      updatedAt: Date.now(),
    });

    const report = await validateAndRecoverDatabase(database);

    expect(report.migrated).toBe(1);
    expect(report.removed).toBe(1);
    await expect(database.preferences.get("legacy")).resolves.toMatchObject({
      schemaVersion: 1,
    });
    await expect(database.preferences.get("broken")).resolves.toBeUndefined();
  });

  it("removes a structurally valid but disconnected variation tree", async () => {
    const saved = await repository.saveVariationTree(game.id, tree());
    await database.table("variationTrees").put({
      ...saved,
      tree: { ...saved.tree, activeNodeId: "missing-node" },
    });

    await expect(repository.getVariationTree(game.id)).resolves.toBeUndefined();
    await expect(database.variationTrees.get(game.id)).resolves.toBeUndefined();
  });

  it("deletes a game and its review/tree atomically", async () => {
    await repository.saveGame(game);
    await repository.saveVariationTree(game.id, tree());
    await repository.saveGameReview({
      gameId: game.id,
      status: "complete",
      engineVersion: "18",
      completedPlies: 1,
      totalPlies: 1,
      review: { summary: "done" },
    });

    await repository.deleteGame(game.id);

    await expect(database.games.get(game.id)).resolves.toBeUndefined();
    await expect(database.gameReviews.get(game.id)).resolves.toBeUndefined();
    await expect(database.variationTrees.get(game.id)).resolves.toBeUndefined();
  });
});
