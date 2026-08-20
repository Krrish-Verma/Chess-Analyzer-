import { EXPECTED_POINTS_CONFIG } from "@/config/expected-points";
import type { ChessColor, EvaluationBand, NormalizedScore } from "@/types";

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function ratingAdjustedScale(playerRating?: number): number {
  if (playerRating === undefined || !Number.isFinite(playerRating)) {
    return EXPECTED_POINTS_CONFIG.baseScaleCp;
  }
  const rating = clamp(
    playerRating,
    EXPECTED_POINTS_CONFIG.minRating,
    EXPECTED_POINTS_CONFIG.maxRating,
  );
  const midpoint =
    (EXPECTED_POINTS_CONFIG.minRating + EXPECTED_POINTS_CONFIG.maxRating) / 2;
  const halfRange =
    (EXPECTED_POINTS_CONFIG.maxRating - EXPECTED_POINTS_CONFIG.minRating) / 2;
  const normalized = (rating - midpoint) / halfRange;
  return (
    EXPECTED_POINTS_CONFIG.baseScaleCp *
    (1 - EXPECTED_POINTS_CONFIG.ratingScaleAdjustment * normalized)
  );
}

/** Expected result from the requested player's perspective, always in [0, 1]. */
export function evaluationToExpectedPoints(
  score: NormalizedScore,
  playerColor: ChessColor,
  playerRating?: number,
): number {
  const orientation = playerColor === "white" ? 1 : -1;
  if (score.kind === "mate") {
    const mateForPlayer = score.whiteMate * orientation;
    if (mateForPlayer > 0) return EXPECTED_POINTS_CONFIG.mateCeiling;
    if (mateForPlayer < 0) return EXPECTED_POINTS_CONFIG.mateFloor;
    return 0.5;
  }

  const playerCp = score.whiteCp * orientation;
  const exponent = clamp(
    -playerCp / ratingAdjustedScale(playerRating),
    -40,
    40,
  );
  const probability = 1 / (1 + Math.exp(exponent));
  return clamp(
    probability,
    EXPECTED_POINTS_CONFIG.nonTerminalFloor,
    EXPECTED_POINTS_CONFIG.nonTerminalCeiling,
  );
}

export function calculateExpectedPointsLoss(
  scoreBefore: NormalizedScore,
  scoreAfter: NormalizedScore,
  playerColor: ChessColor,
  playerRating?: number,
): {
  before: number;
  after: number;
  loss: number;
} {
  const before = evaluationToExpectedPoints(
    scoreBefore,
    playerColor,
    playerRating,
  );
  const after = evaluationToExpectedPoints(
    scoreAfter,
    playerColor,
    playerRating,
  );
  return { before, after, loss: Math.max(0, before - after) };
}

export function expectedPointsToBand(
  expectedPoints: number,
  forcedMate = false,
): EvaluationBand {
  if (forcedMate) return "forced-mate";
  const value = clamp(expectedPoints, 0, 1);
  const bands = EXPECTED_POINTS_CONFIG.bands;
  if (value >= bands.winningMin) return "winning";
  if (value >= bands.advantageMin) return "advantage";
  if (value >= bands.equalMin) return "equal";
  if (value >= bands.disadvantageMin) return "disadvantage";
  return "losing";
}

export function evaluationToBand(
  score: NormalizedScore,
  playerColor: ChessColor,
  playerRating?: number,
): EvaluationBand {
  return expectedPointsToBand(
    evaluationToExpectedPoints(score, playerColor, playerRating),
    score.kind === "mate",
  );
}

/** Centipawn loss when both endpoints have ordinary CP evaluations. */
export function calculateCentipawnLoss(
  before: NormalizedScore,
  after: NormalizedScore,
  playerColor: ChessColor,
): number | undefined {
  if (before.kind !== "cp" || after.kind !== "cp") return undefined;
  const orientation = playerColor === "white" ? 1 : -1;
  return Math.max(0, (before.whiteCp - after.whiteCp) * orientation);
}
