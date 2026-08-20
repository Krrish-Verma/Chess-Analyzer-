import { describe, expect, it } from "vitest";

import {
  VariationManager,
  VariationTreeError,
  addVariationMove,
  assertValidPositionTree,
  buildOriginalPositionTree,
  deleteVariation,
  exportNodeLineAsPgn,
  getNodeLine,
  getVariationOverlay,
  normalizePgn,
  returnToOriginal,
  selectBranch,
} from "@/chess";
import { PGN_FIXTURES } from "../fixtures";

describe("position variation tree", () => {
  const game = normalizePgn(PGN_FIXTURES.castling.pgn);

  it("builds a protected original spine", () => {
    const tree = buildOriginalPositionTree(game);
    expect(tree.originalNodeIds).toHaveLength(game.moves.length + 1);
    expect(tree.nodes[tree.originalLeafId]?.fen).toBe(
      game.moves.at(-1)?.fenAfter,
    );
    expect(() => deleteVariation(tree, tree.originalNodeIds[1]!)).toThrow(
      VariationTreeError,
    );
    assertValidPositionTree(tree);
  });

  it("creates and switches multiple legal branches without mutating the original", () => {
    const originalTree = buildOriginalPositionTree(game);
    const originalSnapshot = originalTree.originalNodeIds
      .slice(1)
      .map((id) => originalTree.nodes[id]);
    const d4 = addVariationMove(
      originalTree,
      originalTree.rootId,
      "d2d4",
      "user",
    );
    const c4 = addVariationMove(d4.tree, d4.tree.rootId, "c2c4", "user");

    expect(d4.created).toBe(true);
    expect(c4.created).toBe(true);
    expect(c4.tree.nodes[c4.tree.rootId]?.childrenIds).toHaveLength(3);
    expect(c4.tree.nodes[c4.tree.rootId]?.selectedChildId).toBe(c4.node.id);
    const switched = selectBranch(c4.tree, c4.tree.rootId, d4.node.id, true);
    expect(switched.activeNodeId).toBe(d4.node.id);
    expect(
      switched.originalNodeIds.slice(1).map((id) => switched.nodes[id]),
    ).toEqual(originalSnapshot);
    expect(switched.nodes[switched.rootId]?.childrenIds).toContain(
      switched.originalNodeIds[1],
    );
    assertValidPositionTree(switched);
  });

  it("continues a branch for either side, returns to the same original ply, and deletes it", () => {
    const tree = buildOriginalPositionTree(game);
    const first = addVariationMove(tree, tree.rootId, "d2d4", "user");
    const reply = addVariationMove(first.tree, first.node.id, "g8f6", "engine");
    expect(
      getNodeLine(reply.tree, reply.node.id).map((node) => node.move?.uci),
    ).toEqual([undefined, "d2d4", "g8f6"]);
    expect(getVariationOverlay(reply.tree)?.divergencePly).toBe(0);

    const returned = returnToOriginal(reply.tree, reply.node.id);
    expect(returned.activeNodeId).toBe(returned.originalNodeIds[2]);
    const deleted = deleteVariation(returned, first.node.id);
    expect(deleted.nodes[first.node.id]).toBeUndefined();
    expect(deleted.nodes[reply.node.id]).toBeUndefined();
    expect(deleted.originalNodeIds).toEqual(tree.originalNodeIds);
    assertValidPositionTree(deleted);
  });

  it("reuses an existing branch for the same legal move", () => {
    const tree = buildOriginalPositionTree(game);
    const first = addVariationMove(tree, tree.rootId, "d2d4");
    const duplicate = addVariationMove(first.tree, first.tree.rootId, "d2d4");
    expect(duplicate.created).toBe(false);
    expect(duplicate.node.id).toBe(first.node.id);
  });

  it("rejects illegal alternate moves", () => {
    const tree = buildOriginalPositionTree(game);
    expect(() => addVariationMove(tree, tree.rootId, "e2e5")).toThrow(
      /not legal/i,
    );
  });

  it("offers a stateful manager and exports a legal branch PGN", () => {
    const manager = new VariationManager(game);
    const first = manager.addMove("d2d4");
    const second = manager.addMove("d7d5", "engine");
    expect(manager.activePath()).toHaveLength(3);
    const pgn = exportNodeLineAsPgn(manager.snapshot, second.node.id, {
      White: "Analyst",
      Black: "Engine",
    });
    expect(pgn).toContain("1. d4 1... d5");
    manager.returnToGame();
    expect(manager.snapshot.activeNodeId).toBe(
      manager.snapshot.originalNodeIds[2],
    );
    manager.delete(first.node.id);
    expect(manager.snapshot.nodes[first.node.id]).toBeUndefined();
  });
});
