import { CLASSIFICATION_CONFIG } from "@/config/classification";
import type { ClassificationConfidence } from "@/types";
import { expectedPointsToBand } from "./expected-points";

export type GreatMoveInput = {
  expectedPointsBefore: number;
  expectedPointsAfter: number;
  expectedPointsLoss: number;
  secondBestExpectedPoints?: number;
  playerRating?: number;
  isBestOrEquivalent: boolean;
  isBook?: boolean;
  isBrilliant?: boolean;
  isForced?: boolean;
  isTrivialRecapture?: boolean;
  alternativesSufficientlyAnalyzed?: boolean;
};

const BAND_RANK = {
  losing: 0,
  disadvantage: 1,
  equal: 2,
  advantage: 3,
  winning: 4,
  "forced-mate": 5,
} as const;

export function detectGreatMove(input: GreatMoveInput): {
  matched: boolean;
  confidence: ClassificationConfidence;
  reasons: string[];
} {
  const ratingBonus =
    input.playerRating !== undefined && input.playerRating < 1400
      ? CLASSIFICATION_CONFIG.great.lowerRatingToleranceBonus *
        Math.min(1, (1400 - input.playerRating) / 800)
      : 0;
  if (
    !input.isBestOrEquivalent ||
    input.expectedPointsLoss >
      CLASSIFICATION_CONFIG.great.maxLoss + ratingBonus ||
    input.isBook ||
    input.isBrilliant ||
    input.isForced ||
    input.isTrivialRecapture
  ) {
    return { matched: false, confidence: "low", reasons: [] };
  }

  const reasons: string[] = [];
  const beforeBand = expectedPointsToBand(input.expectedPointsBefore);
  const afterBand = expectedPointsToBand(input.expectedPointsAfter);
  if (BAND_RANK[afterBand] - BAND_RANK[beforeBand] >= 1) {
    reasons.push(
      `The move improves the outcome band from ${beforeBand} to ${afterBand}.`,
    );
  }
  if (
    input.alternativesSufficientlyAnalyzed &&
    input.secondBestExpectedPoints !== undefined &&
    input.expectedPointsAfter - input.secondBestExpectedPoints >=
      Math.max(0.08, CLASSIFICATION_CONFIG.great.topSecondGap - ratingBonus)
  ) {
    reasons.push(
      "The top move preserves substantially more expected outcome than the second choice.",
    );
  }
  if (input.expectedPointsBefore < 0.38 && input.expectedPointsAfter >= 0.38) {
    reasons.push(
      "The move finds a defensive resource that avoids a losing outcome band.",
    );
  }

  return reasons.length > 0
    ? {
        matched: true,
        confidence: input.alternativesSufficientlyAnalyzed ? "medium" : "low",
        reasons,
      }
    : { matched: false, confidence: "low", reasons: [] };
}
