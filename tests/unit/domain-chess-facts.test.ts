import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";

import { classifyMove } from "@/analysis";
import {
  INITIAL_OPENING_BOOK_STATE,
  addVariationMove,
  advanceOpeningBookState,
  analyzeMaterial,
  buildOriginalPositionTree,
  compareMaterial,
  detectVerifiedTacticalFacts,
  exportAnnotatedPgn,
  findOpeningPosition,
  matchOpeningMove,
  normalizePgn,
} from "@/chess";
import type { NormalizedScore } from "@/types";
import { PGN_FIXTURES } from "../fixtures";

const cp = (whiteCp: number, whiteToMove = true): NormalizedScore => ({
  kind: "cp",
  whiteCp,
  sideToMoveCp: whiteToMove ? whiteCp : -whiteCp,
});

describe("material and verified chess facts", () => {
  it("calculates standard material in pawn units", () => {
    const material = analyzeMaterial(new Chess().fen());
    expect(material.white.nonKingValue).toBeCloseTo(40);
    expect(material.black.nonKingValue).toBeCloseTo(40);
    expect(material.balance).toBe(0);
  });

  it("measures a legally captured queen for the mover", () => {
    const game = normalizePgn(PGN_FIXTURES.hangingQueen.pgn);
    const capture = game.moves[5]!;
    const comparison = compareMaterial(
      capture.fenBefore,
      capture.fenAfter,
      "black",
    );
    expect(comparison.capturedValue).toBe(9);
    expect(comparison.moverBalanceChange).toBe(9);
  });

  it("detects an undefended queen exposure from legal capture availability", () => {
    const game = normalizePgn(PGN_FIXTURES.hangingQueen.pgn);
    const queenMove = game.moves[4]!;
    const themes = detectVerifiedTacticalFacts({
      fenBefore: queenMove.fenBefore,
      moveUci: queenMove.uci,
      opponentBestMoveUci: game.moves[5]!.uci,
    }).map((fact) => fact.theme);
    expect(themes).toContain("queen-exposure");
    expect(themes).toContain("lost-piece");
  });

  it("detects castling and a geometrically verified fork", () => {
    const game = normalizePgn(PGN_FIXTURES.castling.pgn);
    const castle = game.moves[6]!;
    expect(
      detectVerifiedTacticalFacts({
        fenBefore: castle.fenBefore,
        moveUci: castle.uci,
      }).map((fact) => fact.theme),
    ).toContain("castling");

    const forkFacts = detectVerifiedTacticalFacts({
      fenBefore: "4k3/5r2/2q5/8/8/5N2/8/4K3 w - - 0 1",
      moveUci: "f3e5",
    });
    expect(forkFacts.map((fact) => fact.theme)).toEqual(
      expect.arrayContaining(["fork", "double-attack"]),
    );
  });

  it("only reports defender relationships that are present on the board", () => {
    const facts = detectVerifiedTacticalFacts({
      fenBefore: "1r5k/8/2n5/rB6/3Q4/8/8/RR5K w - - 0 1",
      moveUci: "b5c6",
    });
    expect(facts.map((item) => item.theme)).toEqual(
      expect.arrayContaining([
        "removed-defender",
        "captured-defender",
        "overloaded-defender",
        "captured-attacker",
      ]),
    );
  });

  it("verifies back-rank geometry and substantial simplifying exchanges", () => {
    const backRank = detectVerifiedTacticalFacts({
      fenBefore: "6k1/5ppp/8/8/8/8/8/4R1K1 w - - 0 1",
      moveUci: "e1e8",
    });
    expect(backRank.map((item) => item.theme)).toContain("back-rank-weakness");

    const simplification = detectVerifiedTacticalFacts({
      fenBefore: "r2qk3/8/8/8/8/8/8/3QK3 w - - 0 1",
      moveUci: "d1d8",
      opponentBestMoveUci: "a8d8",
    });
    expect(simplification.map((item) => item.theme)).toContain(
      "simplification",
    );
  });
});

describe("position-based opening book", () => {
  it("recognizes real legal continuations by position", () => {
    const chess = new Chess();
    expect(findOpeningPosition(chess.fen())).toBeDefined();
    expect(
      matchOpeningMove(chess.fen(), "e2e4", 1).continuation?.openingName,
    ).toBe("King's Pawn Game");
    expect(matchOpeningMove(chess.fen(), "a2a3", 1).isBook).toBe(false);
  });

  it("does not resume book after a game exits", () => {
    const chess = new Chess();
    const first = advanceOpeningBookState(
      INITIAL_OPENING_BOOK_STATE,
      chess.fen(),
      "e2e4",
      1,
    );
    chess.move("e4");
    const exit = advanceOpeningBookState(first.state, chess.fen(), "a7a6", 2);
    expect(first.match.isBook).toBe(true);
    expect(exit.state.inBook).toBe(false);
    const later = advanceOpeningBookState(
      exit.state,
      new Chess().fen(),
      "d2d4",
      3,
    );
    expect(later.match.reason).toBe("already-left-book");
  });
});

describe("annotated PGN", () => {
  it("exports original headers, independent annotations, and selected variations", () => {
    const game = normalizePgn(PGN_FIXTURES.castling.pgn);
    const baseTree = buildOriginalPositionTree(game);
    const branch = addVariationMove(baseTree, baseTree.rootId, "d2d4");
    const review = classifyMove({
      ply: 1,
      moveUci: "e2e4",
      moveSan: "e4",
      playerColor: "white",
      scoreBefore: cp(20),
      scoreAfter: cp(18, false),
      bestMoveUci: "e2e4",
      bestMoveSan: "e4",
      engineRank: 1,
      fenBefore: game.initialFen,
    });
    const exported = exportAnnotatedPgn(game, {
      reviews: [review],
      variationTree: branch.tree,
      includeVariations: "selected",
      whiteAccuracy: 99.4,
      blackAccuracy: 98.2,
      engine: { name: "Stockfish", version: "18" },
    });
    expect(exported).toContain('[Annotator "OpenReview Chess"]');
    expect(exported).toContain('[OpenReviewAccuracyWhite "99.40"]');
    expect(exported).toContain("[%eval 0.18]");
    expect(exported).toContain("(1. d4)");
    const parsed = new Chess();
    expect(() => parsed.loadPgn(exported)).not.toThrow();
    expect(parsed.history()).toHaveLength(game.moves.length);
  });
});
