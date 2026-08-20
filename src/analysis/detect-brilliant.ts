import { CLASSIFICATION_CONFIG } from "@/config/classification";
import type { ClassificationConfidence } from "@/types";

export type SacrificeEvidence = {
  movedPieceEnPrise: boolean;
  leftValuablePieceEnPrise?: boolean;
  opponentCanLegallyAccept: boolean;
  acceptanceInTopResponse: boolean;
  materialLossPawns: number;
  compensationExpectedPoints: number;
  compensationKind?:
    "mate" | "material-recovery" | "promotion" | "attack" | "positional";
  immediatelyForcedRecovery?: boolean;
  alternativesAlsoWinEasily?: boolean;
};

export type BrilliantMoveInput = {
  expectedPointsBefore: number;
  expectedPointsLoss: number;
  isBestOrEquivalent: boolean;
  isBook?: boolean;
  isForced?: boolean;
  isTrivialRecapture?: boolean;
  isPromotion?: boolean;
  evidence?: SacrificeEvidence;
};

export function detectBrilliantMove(input: BrilliantMoveInput): {
  matched: boolean;
  confidence: ClassificationConfidence;
  reasons: string[];
} {
  const evidence = input.evidence;
  if (
    !evidence ||
    !input.isBestOrEquivalent ||
    input.expectedPointsLoss > CLASSIFICATION_CONFIG.brilliant.maxLoss ||
    input.isBook ||
    input.isForced ||
    input.isTrivialRecapture ||
    input.isPromotion ||
    input.expectedPointsBefore >=
      CLASSIFICATION_CONFIG.brilliant.overwhelminglyWinningExpectedPoints ||
    (!evidence.movedPieceEnPrise && !evidence.leftValuablePieceEnPrise) ||
    !evidence.opponentCanLegallyAccept ||
    !evidence.acceptanceInTopResponse ||
    evidence.materialLossPawns <
      CLASSIFICATION_CONFIG.brilliant.minimumSacrificePawns ||
    evidence.compensationExpectedPoints <
      CLASSIFICATION_CONFIG.brilliant.minimumCompensationExpectedPoints ||
    evidence.immediatelyForcedRecovery ||
    evidence.alternativesAlsoWinEasily !== false
  ) {
    return { matched: false, confidence: "low", reasons: [] };
  }

  const compensation = evidence.compensationKind
    ? ` with verified ${evidence.compensationKind.replace("-", " ")} compensation`
    : " with sufficient engine-verified compensation";
  return {
    matched: true,
    confidence: evidence.compensationKind ? "medium" : "low",
    reasons: [
      `The top move permits a legal material sacrifice of about ${evidence.materialLossPawns.toFixed(1)} pawns${compensation}.`,
    ],
  };
}
