import { describe, expect, it } from "vitest";

import {
  calculateCentipawnLoss,
  calculateGameAccuracy,
  buildMissInputFromScores,
  classifyMove,
  classifyStandardLoss,
  detectBrilliantMove,
  detectForcedMove,
  detectGreatMove,
  detectMiss,
  evaluationToExpectedPoints,
  findCriticalPositions,
  moveAccuracyFromExpectedPointsLoss,
  verifySacrificeCandidate,
} from "@/analysis";
import { normalizePgn } from "@/chess";
import type { PositionAnalysis } from "@/types";
import type { NormalizedScore } from "@/types";
import { PGN_FIXTURES } from "../fixtures";

const cp = (whiteCp: number, whiteToMove = true): NormalizedScore => ({
  kind: "cp",
  whiteCp,
  sideToMoveCp: whiteToMove ? whiteCp : -whiteCp,
});

describe("expected-points model", () => {
  it("is bounded, symmetric by player color, and monotonic", () => {
    expect(evaluationToExpectedPoints(cp(0), "white")).toBeCloseTo(0.5, 10);
    expect(evaluationToExpectedPoints(cp(200), "white")).toBeGreaterThan(
      evaluationToExpectedPoints(cp(100), "white"),
    );
    expect(evaluationToExpectedPoints(cp(200), "white")).toBeCloseTo(
      1 - evaluationToExpectedPoints(cp(200), "black"),
      10,
    );
    expect(evaluationToExpectedPoints(cp(100_000), "white")).toBeLessThan(1);
    expect(evaluationToExpectedPoints(cp(-100_000), "white")).toBeGreaterThan(
      0,
    );
  });

  it("orients mate scores from the requested player's perspective", () => {
    const whiteMates: NormalizedScore = {
      kind: "mate",
      whiteMate: 3,
      sideToMoveMate: -3,
    };
    expect(evaluationToExpectedPoints(whiteMates, "white")).toBe(0.999);
    expect(evaluationToExpectedPoints(whiteMates, "black")).toBe(0.001);
  });

  it("computes centipawn loss with mover orientation", () => {
    expect(calculateCentipawnLoss(cp(100), cp(20), "white")).toBe(80);
    expect(calculateCentipawnLoss(cp(-100), cp(-20), "black")).toBe(80);
    expect(calculateCentipawnLoss(cp(20), cp(100), "white")).toBe(0);
  });
});

describe("classification thresholds", () => {
  it.each([
    [0, "best"],
    [0.0199, "excellent"],
    [0.02, "excellent"],
    [0.0201, "good"],
    [0.0499, "good"],
    [0.05, "good"],
    [0.0501, "inaccuracy"],
    [0.0999, "inaccuracy"],
    [0.1, "inaccuracy"],
    [0.1001, "mistake"],
    [0.1999, "mistake"],
    [0.2, "mistake"],
    [0.2001, "blunder"],
  ] as const)("classifies loss %s as %s", (loss, expected) => {
    expect(classifyStandardLoss(loss, true)).toBe(expected);
  });

  it("does not call an unconfirmed zero-loss move best", () => {
    expect(classifyStandardLoss(0, false)).toBe("excellent");
  });

  it("applies Book before Forced in configurable precedence", () => {
    const review = classifyMove({
      ply: 1,
      moveUci: "e2e4",
      moveSan: "e4",
      playerColor: "white",
      scoreBefore: cp(0),
      scoreAfter: cp(0, false),
      bestMoveUci: "e2e4",
      engineRank: 1,
      legalMoveCount: 1,
      isBook: true,
    });
    expect(review.classification).toBe("book");
    expect(review.underlyingClassification).toBe("best");
    expect(review.isOnlyMoveCandidate).toBe(true);
  });
});

describe("conservative special heuristics", () => {
  it("recognizes exactly one legal move as forced", () => {
    expect(
      detectForcedMove({
        legalMoveCount: 1,
        playedMoveUci: "h1g1",
        playedExpectedPoints: 0.4,
      }).matched,
    ).toBe(true);
    expect(
      detectForcedMove({
        legalMoveCount: 4,
        playedMoveUci: "e2e4",
        bestMoveUci: "e2e4",
        playedExpectedPoints: 0.6,
        alternatives: [{ moveUci: "d2d4", expectedPoints: 0.2 }],
        allLegalMovesAnalyzed: false,
      }).matched,
    ).toBe(false);
  });

  it("requires a temporary opponent-created opportunity for Miss", () => {
    expect(
      detectMiss({
        p0ExpectedPoints: 0.35,
        p1ExpectedPoints: 0.72,
        p2ExpectedPoints: 0.37,
        strongPunishmentExists: true,
        playedPunishment: false,
        missedBestLine: ["Qxd8+", "Rxd8"],
      }).matched,
    ).toBe(true);
    expect(
      detectMiss({
        p0ExpectedPoints: 0.5,
        p1ExpectedPoints: 0.55,
        p2ExpectedPoints: 0.4,
        strongPunishmentExists: true,
      }).matched,
    ).toBe(false);

    const derived = buildMissInputFromScores({
      p0: cp(-100),
      p1: cp(100),
      p2: cp(-90),
      playerColor: "white",
      strongPunishmentExists: true,
    });
    expect(derived.p1ExpectedPoints).toBeGreaterThan(derived.p0ExpectedPoints);
  });

  it("requires legal acceptance, real material, and compensation for Brilliant", () => {
    const baseline = {
      expectedPointsBefore: 0.55,
      expectedPointsLoss: 0.005,
      isBestOrEquivalent: true,
      evidence: {
        movedPieceEnPrise: true,
        opponentCanLegallyAccept: true,
        acceptanceInTopResponse: true,
        materialLossPawns: 3,
        compensationExpectedPoints: 0.7,
        compensationKind: "attack" as const,
        alternativesAlsoWinEasily: false,
      },
    };
    expect(detectBrilliantMove(baseline).matched).toBe(true);
    expect(
      detectBrilliantMove({
        ...baseline,
        evidence: { ...baseline.evidence, acceptanceInTopResponse: false },
      }).matched,
    ).toBe(false);
    expect(
      detectBrilliantMove({
        ...baseline,
        evidence: {
          ...baseline.evidence,
          alternativesAlsoWinEasily: undefined,
        },
      }).matched,
    ).toBe(false);
  });

  it("requires an analyzed criticality condition for Great", () => {
    expect(
      detectGreatMove({
        expectedPointsBefore: 0.51,
        expectedPointsAfter: 0.505,
        expectedPointsLoss: 0.005,
        secondBestExpectedPoints: 0.3,
        isBestOrEquivalent: true,
        alternativesSufficientlyAnalyzed: true,
      }).matched,
    ).toBe(true);
    expect(
      detectGreatMove({
        expectedPointsBefore: 0.51,
        expectedPointsAfter: 0.505,
        expectedPointsLoss: 0.005,
        secondBestExpectedPoints: 0.49,
        isBestOrEquivalent: true,
        alternativesSufficientlyAnalyzed: true,
      }).matched,
    ).toBe(false);
  });

  it("verifies a sacrifice only by replaying a legal multi-ply acceptance line", () => {
    const game = normalizePgn(PGN_FIXTURES.tacticalSacrifice.pgn);
    const sacrifice = game.moves.at(-1)!;
    const analysis: PositionAnalysis = {
      fen: sacrifice.fenAfter,
      engine: { name: "Stockfish", version: "18" },
      settings: { depthTarget: 16, multiPv: 1, threads: 1, hashMb: 16 },
      completedDepth: 16,
      principalVariations: [
        {
          rank: 1,
          score: cp(120, false),
          movesUci: ["g8h7", "f3g5", "h7g8", "d1h5"],
          movesSan: ["Kxh7", "Ng5+", "Kg8", "Qh5"],
        },
      ],
      bestMoveUci: "g8h7",
      analyzedAt: 1,
      status: "complete",
    };
    const evidence = verifySacrificeCandidate({
      fenBefore: sacrifice.fenBefore,
      moveUci: sacrifice.uci,
      playerColor: "white",
      resultingPositionAnalysis: analysis,
      alternativesAlsoWinEasily: false,
    });
    expect(evidence).toMatchObject({
      movedPieceEnPrise: true,
      opponentCanLegallyAccept: true,
      acceptanceInTopResponse: true,
      compensationKind: "attack",
    });
    expect(evidence?.materialLossPawns).toBeGreaterThanOrEqual(2);
    expect(
      verifySacrificeCandidate({
        fenBefore: sacrifice.fenBefore,
        moveUci: sacrifice.uci,
        playerColor: "white",
        resultingPositionAnalysis: { ...analysis, completedDepth: 8 },
      }),
    ).toBeUndefined();
  });
});

describe("OpenReview Accuracy and critical positions", () => {
  it("maps loss smoothly into the documented range", () => {
    expect(moveAccuracyFromExpectedPointsLoss(0)).toBe(100);
    expect(moveAccuracyFromExpectedPointsLoss(0.02)).toBeGreaterThan(
      moveAccuracyFromExpectedPointsLoss(0.2),
    );
    expect(moveAccuracyFromExpectedPointsLoss(1)).toBeGreaterThanOrEqual(0);
    expect(moveAccuracyFromExpectedPointsLoss(1)).toBeLessThanOrEqual(100);
  });

  it("scores each color separately and gives short samples low confidence", () => {
    const reviews = [
      classifyMove({
        ply: 1,
        moveUci: "e2e4",
        moveSan: "e4",
        playerColor: "white",
        scoreBefore: cp(0),
        scoreAfter: cp(0, false),
        bestMoveUci: "e2e4",
        engineRank: 1,
      }),
      classifyMove({
        ply: 2,
        moveUci: "e7e5",
        moveSan: "e5",
        playerColor: "black",
        scoreBefore: cp(0, false),
        scoreAfter: cp(250),
        bestMoveUci: "c7c5",
        engineRank: 3,
      }),
    ];
    const result = calculateGameAccuracy(reviews);
    expect(result.white.accuracy).toBe(100);
    expect(result.black.accuracy).toBeLessThan(100);
    expect(result.white.confidence).toBe("low");
    expect(result.black.classificationCounts.blunder).toBeGreaterThanOrEqual(0);
    expect(
      findCriticalPositions(reviews).some((position) => position.ply === 2),
    ).toBe(true);
  });
});
