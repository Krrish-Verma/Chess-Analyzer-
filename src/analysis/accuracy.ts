import { CLASSIFICATION_CONFIG } from "@/config/classification";
import type {
  ChessColor,
  MoveClassification,
  MoveReview,
  PlayerAccuracy,
} from "@/types";

const ALL_CLASSIFICATIONS: MoveClassification[] = [
  "book",
  "brilliant",
  "great",
  "best",
  "excellent",
  "good",
  "inaccuracy",
  "mistake",
  "blunder",
  "miss",
  "forced",
  "unknown",
];

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

export function moveAccuracyFromExpectedPointsLoss(loss: number): number {
  if (!Number.isFinite(loss)) return 0;
  const normalizedLoss = clamp(loss, 0, 1);
  // Smooth, nonlinear and deliberately documented: errors become increasingly
  // expensive while an equivalent-best move remains exactly 100.
  return clamp(100 * Math.exp(-3.35 * normalizedLoss ** 0.82), 0, 100);
}

export function accuracyMoveWeight(review: MoveReview): number {
  if (review.classification === "forced") return 0;
  if (review.classification === "book") return 0.2;
  if (review.classification === "unknown") return 0;
  if (
    review.expectedPointsBefore <= 0.03 ||
    review.expectedPointsBefore >= 0.97
  ) {
    return 0.35;
  }
  return 1;
}

function emptyCounts(): Record<MoveClassification, number> {
  return Object.fromEntries(
    ALL_CLASSIFICATIONS.map((classification) => [classification, 0]),
  ) as Record<MoveClassification, number>;
}

export function calculatePlayerAccuracy(
  reviews: readonly MoveReview[],
  color: ChessColor,
): PlayerAccuracy {
  const playerReviews = reviews.filter(
    (review) => review.playerColor === color,
  );
  const classificationCounts = emptyCounts();
  let weightedAccuracy = 0;
  let totalWeight = 0;
  for (const review of playerReviews) {
    classificationCounts[review.classification] += 1;
    const weight = accuracyMoveWeight(review);
    weightedAccuracy +=
      moveAccuracyFromExpectedPointsLoss(review.expectedPointsLoss) * weight;
    totalWeight += weight;
  }

  const centipawnReviews = playerReviews.filter(
    (review): review is MoveReview & { centipawnLoss: number } =>
      review.centipawnLoss !== undefined &&
      Number.isFinite(review.centipawnLoss),
  );
  const rankedReviews = playerReviews.filter(
    (review) =>
      review.engineRank !== undefined || review.bestMoveUci !== undefined,
  );
  const bestMatches = rankedReviews.filter(
    (review) =>
      review.engineRank === 1 ||
      review.moveUci === review.bestMoveUci ||
      (review.expectedPointsLoss <= CLASSIFICATION_CONFIG.bestEquivalentLoss &&
        review.underlyingClassification === "best"),
  ).length;
  const effectiveMoves = playerReviews.reduce(
    (sum, review) => sum + accuracyMoveWeight(review),
    0,
  );

  return {
    color,
    accuracy:
      totalWeight > 0 ? clamp(weightedAccuracy / totalWeight, 0, 100) : null,
    confidence:
      effectiveMoves < 6 ? "low" : effectiveMoves < 15 ? "medium" : "high",
    reviewedMoves: playerReviews.length,
    weightedMoves: Number(effectiveMoves.toFixed(2)),
    averageCentipawnLoss:
      centipawnReviews.length > 0
        ? centipawnReviews.reduce(
            (sum, review) => sum + review.centipawnLoss,
            0,
          ) / centipawnReviews.length
        : null,
    bestMoveMatchPercentage:
      rankedReviews.length > 0
        ? (bestMatches / rankedReviews.length) * 100
        : null,
    classificationCounts,
  };
}

export function calculateGameAccuracy(reviews: readonly MoveReview[]): {
  white: PlayerAccuracy;
  black: PlayerAccuracy;
} {
  return {
    white: calculatePlayerAccuracy(reviews, "white"),
    black: calculatePlayerAccuracy(reviews, "black"),
  };
}

/**
 * Transparent approximation for optional summary display. It is not a rating
 * calculation: accuracy is centered on the player's known rating and adjusted
 * by at most roughly one rating class.
 */
export function estimateGamePerformance(
  knownRating: number,
  accuracy: number,
  reviewedMoves: number,
): {
  estimate: number;
  confidence: "low" | "medium" | "high";
  formula: string;
} {
  const boundedAccuracy = clamp(accuracy, 0, 100);
  const adjustment = (boundedAccuracy - 75) * 12;
  return {
    estimate: Math.max(100, Math.round(knownRating + adjustment)),
    confidence:
      reviewedMoves < 6 ? "low" : reviewedMoves < 15 ? "medium" : "high",
    formula: "known rating + (OpenReview Accuracy - 75) × 12",
  };
}
