import { CLASSIFICATION_CONFIG } from "@/config/classification";
import type { ClassificationConfidence } from "@/types";
import type { ChessColor, NormalizedScore } from "@/types";
import { evaluationToExpectedPoints } from "./expected-points";

export type MissMoveInput = {
  /** Current player's EP before the opponent's previous move. */
  p0ExpectedPoints: number;
  /** Current player's EP after the opponent erred. */
  p1ExpectedPoints: number;
  /** Current player's EP after the candidate missed the chance. */
  p2ExpectedPoints: number;
  strongPunishmentExists: boolean;
  playedPunishment?: boolean;
  missedBestLine?: string[];
};

export type MissDetection = {
  matched: boolean;
  confidence: ClassificationConfidence;
  reasons: string[];
  missedBestLine?: string[];
};

export function buildMissInputFromScores(input: {
  p0: NormalizedScore;
  p1: NormalizedScore;
  p2: NormalizedScore;
  playerColor: ChessColor;
  playerRating?: number;
  strongPunishmentExists: boolean;
  playedPunishment?: boolean;
  missedBestLine?: string[];
}): MissMoveInput {
  return {
    p0ExpectedPoints: evaluationToExpectedPoints(
      input.p0,
      input.playerColor,
      input.playerRating,
    ),
    p1ExpectedPoints: evaluationToExpectedPoints(
      input.p1,
      input.playerColor,
      input.playerRating,
    ),
    p2ExpectedPoints: evaluationToExpectedPoints(
      input.p2,
      input.playerColor,
      input.playerRating,
    ),
    strongPunishmentExists: input.strongPunishmentExists,
    playedPunishment: input.playedPunishment,
    missedBestLine: input.missedBestLine,
  };
}

export function detectMiss(input: MissMoveInput): MissDetection {
  const temporaryGain = input.p1ExpectedPoints - input.p0ExpectedPoints;
  const failureLoss = input.p1ExpectedPoints - input.p2ExpectedPoints;
  const retainedOpportunity = Math.max(
    0,
    input.p2ExpectedPoints - input.p0ExpectedPoints,
  );
  const matched =
    input.strongPunishmentExists &&
    !input.playedPunishment &&
    temporaryGain >= CLASSIFICATION_CONFIG.miss.minimumTemporaryGain &&
    failureLoss >= CLASSIFICATION_CONFIG.miss.minimumFailureLoss &&
    retainedOpportunity <=
      temporaryGain * 0.5 +
        CLASSIFICATION_CONFIG.miss.maximumOpportunityRetained;

  return matched
    ? {
        matched: true,
        confidence: input.missedBestLine?.length ? "medium" : "low",
        reasons: [
          `The opponent temporarily improved this player's expected outcome by ${(temporaryGain * 100).toFixed(1)} points, but the opportunity was not used.`,
        ],
        ...(input.missedBestLine
          ? { missedBestLine: input.missedBestLine }
          : {}),
      }
    : { matched: false, confidence: "low", reasons: [] };
}
