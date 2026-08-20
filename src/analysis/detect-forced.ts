import { CLASSIFICATION_CONFIG } from "@/config/classification";
import type { ClassificationConfidence } from "@/types";

export type CandidateExpectedOutcome = {
  moveUci: string;
  expectedPoints: number;
};

export type ForcedMoveInput = {
  legalMoveCount?: number;
  playedMoveUci: string;
  bestMoveUci?: string;
  playedExpectedPoints: number;
  alternatives?: CandidateExpectedOutcome[];
  /** True only after every other legal move was evaluated deeply enough. */
  allLegalMovesAnalyzed?: boolean;
};

export type HeuristicDetection = {
  matched: boolean;
  confidence: ClassificationConfidence;
  reasons: string[];
};

export function detectForcedMove(input: ForcedMoveInput): HeuristicDetection {
  if (input.legalMoveCount === 1) {
    return {
      matched: true,
      confidence: "high",
      reasons: ["Only one legal move exists in the position."],
    };
  }
  if (
    !input.allLegalMovesAnalyzed ||
    !input.legalMoveCount ||
    input.legalMoveCount < 2 ||
    !input.bestMoveUci ||
    input.playedMoveUci !== input.bestMoveUci ||
    !input.alternatives ||
    new Set(
      input.alternatives
        .filter((candidate) => candidate.moveUci !== input.playedMoveUci)
        .map((candidate) => candidate.moveUci),
    ).size <
      input.legalMoveCount - 1
  ) {
    return { matched: false, confidence: "low", reasons: [] };
  }
  const everyAlternativeCollapses = input.alternatives.every(
    (candidate) =>
      candidate.moveUci === input.playedMoveUci ||
      input.playedExpectedPoints - candidate.expectedPoints >=
        CLASSIFICATION_CONFIG.forced.severeAlternativeLoss,
  );
  return everyAlternativeCollapses
    ? {
        matched: true,
        confidence: "medium",
        reasons: [
          "Every fully analyzed legal alternative causes a severe outcome collapse.",
        ],
      }
    : { matched: false, confidence: "medium", reasons: [] };
}
