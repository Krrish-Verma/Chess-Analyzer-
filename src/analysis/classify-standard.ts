import { CLASSIFICATION_CONFIG } from "@/config/classification";
import type { StandardMoveClassification } from "@/types";

export function classifyStandardLoss(
  expectedPointsLoss: number,
  bestMoveConfirmed = true,
): StandardMoveClassification {
  if (!Number.isFinite(expectedPointsLoss)) return "unknown";
  const loss = Math.max(0, expectedPointsLoss);
  const epsilon = CLASSIFICATION_CONFIG.epsilon;
  if (
    loss <= CLASSIFICATION_CONFIG.bestEquivalentLoss + epsilon &&
    bestMoveConfirmed
  ) {
    return "best";
  }
  if (loss <= CLASSIFICATION_CONFIG.excellentMax + epsilon) return "excellent";
  if (loss <= CLASSIFICATION_CONFIG.goodMax + epsilon) return "good";
  if (loss <= CLASSIFICATION_CONFIG.inaccuracyMax + epsilon)
    return "inaccuracy";
  if (loss <= CLASSIFICATION_CONFIG.mistakeMax + epsilon) return "mistake";
  return "blunder";
}
