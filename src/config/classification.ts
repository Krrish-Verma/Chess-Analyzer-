import type { MoveClassification } from "@/types";

export const CLASSIFICATION_CONFIG = {
  epsilon: 1e-9,
  bestEquivalentLoss: 0.002,
  excellentMax: 0.02,
  goodMax: 0.05,
  inaccuracyMax: 0.1,
  mistakeMax: 0.2,
  miss: {
    minimumTemporaryGain: 0.12,
    minimumFailureLoss: 0.1,
    maximumOpportunityRetained: 0.04,
  },
  forced: {
    severeAlternativeLoss: 0.25,
  },
  great: {
    maxLoss: 0.02,
    topSecondGap: 0.14,
    outcomeBandGainRequired: 1,
    lowerRatingToleranceBonus: 0.025,
  },
  brilliant: {
    maxLoss: 0.02,
    minimumSacrificePawns: 1.75,
    minimumCompensationExpectedPoints: 0.48,
    overwhelminglyWinningExpectedPoints: 0.94,
  },
  precedence: [
    "book",
    "forced",
    "brilliant",
    "great",
    "miss",
    "best",
    "excellent",
    "good",
    "inaccuracy",
    "mistake",
    "blunder",
  ] satisfies MoveClassification[],
} as const;
