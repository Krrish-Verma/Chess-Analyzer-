import type {
  CriticalPosition,
  CriticalPositionReason,
  MoveReview,
} from "@/types";
import { expectedPointsToBand } from "./expected-points";

export type CriticalPositionContext = {
  candidateExpectedPointsGap?: number;
};

const REASON_WEIGHT: Record<CriticalPositionReason, number> = {
  "large-expected-points-drop": 4,
  "equality-swing": 3,
  "mate-transition": 5,
  "only-move-candidate": 3,
  "sacrifice-candidate": 3,
  "missed-opportunity": 4,
  "result-band-crossing": 3,
  "large-candidate-gap": 2,
  "provisional-error": 3,
};

export function identifyCriticalPosition(
  review: MoveReview,
  context: CriticalPositionContext = {},
): CriticalPosition | null {
  const reasons: CriticalPositionReason[] = [];
  if (review.expectedPointsLoss >= 0.1)
    reasons.push("large-expected-points-drop");
  if (
    review.expectedPointsBefore >= 0.38 &&
    review.expectedPointsBefore <= 0.62 &&
    review.expectedPointsLoss >= 0.05
  ) {
    reasons.push("equality-swing");
  }
  if (
    review.scoreBefore.kind !== review.scoreAfter.kind ||
    (review.scoreBefore.kind === "mate" &&
      review.scoreAfter.kind === "mate" &&
      Math.sign(review.scoreBefore.whiteMate) !==
        Math.sign(review.scoreAfter.whiteMate))
  ) {
    reasons.push("mate-transition");
  }
  if (review.isOnlyMoveCandidate) reasons.push("only-move-candidate");
  if (review.isSacrificeCandidate) reasons.push("sacrifice-candidate");
  if (review.isMissCandidate) reasons.push("missed-opportunity");
  if (
    expectedPointsToBand(review.expectedPointsBefore) !==
    expectedPointsToBand(review.expectedPointsAfter)
  ) {
    reasons.push("result-band-crossing");
  }
  if ((context.candidateExpectedPointsGap ?? 0) >= 0.14) {
    reasons.push("large-candidate-gap");
  }
  if (
    review.classification === "mistake" ||
    review.classification === "blunder"
  ) {
    reasons.push("provisional-error");
  }
  if (reasons.length === 0) return null;
  return {
    ply: review.ply,
    priority: reasons.reduce((sum, reason) => sum + REASON_WEIGHT[reason], 0),
    reasons,
  };
}

export function findCriticalPositions(
  reviews: readonly MoveReview[],
  contexts: Readonly<Record<number, CriticalPositionContext>> = {},
): CriticalPosition[] {
  return reviews
    .map((review) => identifyCriticalPosition(review, contexts[review.ply]))
    .filter((position): position is CriticalPosition => position !== null)
    .sort(
      (left, right) => right.priority - left.priority || left.ply - right.ply,
    );
}
