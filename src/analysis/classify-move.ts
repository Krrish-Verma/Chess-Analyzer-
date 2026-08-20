import { CLASSIFICATION_CONFIG } from "@/config/classification";
import { detectVerifiedTacticalFacts } from "@/chess/tactical-detectors";
import type {
  ChessColor,
  ClassificationConfidence,
  CommentaryFact,
  MoveClassification,
  MoveReview,
  NormalizedScore,
} from "@/types";
import { classifyStandardLoss } from "./classify-standard";
import { generateCommentary } from "./commentary";
import {
  detectBrilliantMove,
  type SacrificeEvidence,
} from "./detect-brilliant";
import {
  detectForcedMove,
  type CandidateExpectedOutcome,
} from "./detect-forced";
import { detectGreatMove } from "./detect-great";
import { detectMiss, type MissMoveInput } from "./detect-miss";
import {
  calculateCentipawnLoss,
  calculateExpectedPointsLoss,
} from "./expected-points";

export type ClassifyMoveInput = {
  ply: number;
  moveUci: string;
  moveSan: string;
  playerColor: ChessColor;
  playerRating?: number;
  scoreBefore: NormalizedScore;
  scoreAfter: NormalizedScore;
  bestMoveUci?: string;
  opponentBestMoveUci?: string;
  bestMoveSan?: string;
  bestLineSan?: string[];
  engineRank?: number;
  evaluationEquivalentToBest?: boolean;
  isBook?: boolean;
  openingName?: string;
  eco?: string;
  legalMoveCount?: number;
  alternativeExpectedPoints?: CandidateExpectedOutcome[];
  allLegalMovesAnalyzed?: boolean;
  secondBestExpectedPoints?: number;
  alternativesSufficientlyAnalyzed?: boolean;
  sacrificeEvidence?: SacrificeEvidence;
  previousOpportunity?: MissMoveInput;
  isTrivialRecapture?: boolean;
  isPromotion?: boolean;
  fenBefore?: string;
  tacticalFacts?: CommentaryFact[];
  analyzedDepthBefore?: number;
  analyzedDepthAfter?: number;
  reanalyzedDeeply?: boolean;
};

function standardReason(
  classification: MoveClassification,
  loss: number,
): string {
  if (classification === "book") {
    return "The position and played continuation match the configured position-based opening book.";
  }
  if (classification === "best") {
    return "The move matches or is evaluation-equivalent to the engine's top choice.";
  }
  return `The expected-points loss of ${loss.toFixed(4)} falls in the ${classification} threshold.`;
}

export function classifyMove(input: ClassifyMoveInput): MoveReview {
  const expected = calculateExpectedPointsLoss(
    input.scoreBefore,
    input.scoreAfter,
    input.playerColor,
    input.playerRating,
  );
  const isBestOrEquivalent =
    input.engineRank === 1 ||
    (input.bestMoveUci !== undefined && input.moveUci === input.bestMoveUci) ||
    input.evaluationEquivalentToBest === true;
  const underlyingClassification = classifyStandardLoss(
    expected.loss,
    isBestOrEquivalent,
  );
  const forced = detectForcedMove({
    legalMoveCount: input.legalMoveCount,
    playedMoveUci: input.moveUci,
    bestMoveUci: input.bestMoveUci,
    playedExpectedPoints: expected.after,
    alternatives: input.alternativeExpectedPoints,
    allLegalMovesAnalyzed: input.allLegalMovesAnalyzed,
  });
  const brilliant = detectBrilliantMove({
    expectedPointsBefore: expected.before,
    expectedPointsLoss: expected.loss,
    isBestOrEquivalent,
    isBook: input.isBook,
    isForced: forced.matched,
    isTrivialRecapture: input.isTrivialRecapture,
    isPromotion: input.isPromotion,
    evidence: input.sacrificeEvidence,
  });
  const great = detectGreatMove({
    expectedPointsBefore: expected.before,
    expectedPointsAfter: expected.after,
    expectedPointsLoss: expected.loss,
    secondBestExpectedPoints: input.secondBestExpectedPoints,
    playerRating: input.playerRating,
    isBestOrEquivalent,
    isBook: input.isBook,
    isBrilliant: brilliant.matched,
    isForced: forced.matched,
    isTrivialRecapture: input.isTrivialRecapture,
    alternativesSufficientlyAnalyzed: input.alternativesSufficientlyAnalyzed,
  });
  const miss = input.previousOpportunity
    ? detectMiss(input.previousOpportunity)
    : { matched: false as const, confidence: "low" as const, reasons: [] };

  const candidates = new Set<MoveClassification>([underlyingClassification]);
  if (input.isBook) candidates.add("book");
  if (forced.matched) candidates.add("forced");
  if (brilliant.matched) candidates.add("brilliant");
  if (great.matched) candidates.add("great");
  if (
    miss.matched &&
    (
      ["good", "inaccuracy", "mistake", "blunder"] as MoveClassification[]
    ).includes(underlyingClassification)
  ) {
    candidates.add("miss");
  }
  const classification =
    CLASSIFICATION_CONFIG.precedence.find((candidate) =>
      candidates.has(candidate),
    ) ?? underlyingClassification;

  const special =
    classification === "forced"
      ? forced
      : classification === "brilliant"
        ? brilliant
        : classification === "great"
          ? great
          : classification === "miss"
            ? miss
            : undefined;
  const depthConfidence: ClassificationConfidence =
    (input.analyzedDepthBefore ?? 0) >= 16 &&
    (input.analyzedDepthAfter ?? 0) >= 16
      ? "high"
      : (input.analyzedDepthBefore ?? 0) >= 12 &&
          (input.analyzedDepthAfter ?? 0) >= 12
        ? "medium"
        : "low";
  const classificationConfidence = input.isBook
    ? "high"
    : (special?.confidence ?? depthConfidence);
  const classificationReasons = special?.reasons.length
    ? special.reasons
    : [standardReason(classification, expected.loss)];
  const tacticalFacts =
    input.tacticalFacts ??
    (input.fenBefore
      ? detectVerifiedTacticalFacts({
          fenBefore: input.fenBefore,
          moveUci: input.moveUci,
          bestMoveUci: input.bestMoveUci,
          opponentBestMoveUci: input.opponentBestMoveUci,
          scoreBefore: input.scoreBefore,
          scoreAfter: input.scoreAfter,
        })
      : []);
  const tacticalThemes = [...new Set(tacticalFacts.map((fact) => fact.theme))];
  const centipawnLoss = calculateCentipawnLoss(
    input.scoreBefore,
    input.scoreAfter,
    input.playerColor,
  );

  const commentary = generateCommentary({
    classification,
    moveSan: input.moveSan,
    expectedPointsBefore: expected.before,
    expectedPointsAfter: expected.after,
    expectedPointsLoss: expected.loss,
    scoreBefore: input.scoreBefore,
    scoreAfter: input.scoreAfter,
    bestMoveSan: input.bestMoveSan,
    bestLineSan: input.bestLineSan,
    engineRank: input.engineRank,
    openingName: input.openingName,
    eco: input.eco,
    facts: tacticalFacts,
  });

  return {
    ply: input.ply,
    playerColor: input.playerColor,
    moveUci: input.moveUci,
    moveSan: input.moveSan,
    classification,
    underlyingClassification,
    classificationConfidence,
    classificationReasons,
    scoreBefore: input.scoreBefore,
    scoreAfter: input.scoreAfter,
    ...(input.bestMoveUci ? { bestMoveUci: input.bestMoveUci } : {}),
    ...(input.bestMoveSan ? { bestMoveSan: input.bestMoveSan } : {}),
    ...(input.engineRank !== undefined ? { engineRank: input.engineRank } : {}),
    ...(centipawnLoss !== undefined ? { centipawnLoss } : {}),
    expectedPointsBefore: expected.before,
    expectedPointsAfter: expected.after,
    expectedPointsLoss: expected.loss,
    isBook: input.isBook ?? false,
    isOnlyMoveCandidate: forced.matched,
    isSacrificeCandidate:
      brilliant.matched || input.sacrificeEvidence !== undefined,
    isMissCandidate: miss.matched,
    tacticalThemes,
    commentary,
    ...(input.analyzedDepthAfter !== undefined
      ? { analyzedDepth: input.analyzedDepthAfter }
      : {}),
    ...(input.reanalyzedDeeply !== undefined
      ? { reanalyzedDeeply: input.reanalyzedDeeply }
      : {}),
  };
}
