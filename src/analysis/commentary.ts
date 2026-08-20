import type {
  Commentary,
  CommentaryFact,
  MoveClassification,
  NormalizedScore,
} from "@/types";

export type CommentaryInput = {
  classification: MoveClassification;
  moveSan: string;
  expectedPointsBefore: number;
  expectedPointsAfter: number;
  expectedPointsLoss: number;
  scoreBefore: NormalizedScore;
  scoreAfter: NormalizedScore;
  bestMoveSan?: string;
  bestLineSan?: string[];
  engineRank?: number;
  openingName?: string;
  eco?: string;
  facts?: CommentaryFact[];
};

const HEADLINES: Record<MoveClassification, string> = {
  book: "Recognized opening move",
  brilliant: "A verified sacrifice candidate",
  great: "A critical engine resource",
  best: "The engine's top choice",
  excellent: "A very precise move",
  good: "A sound move",
  inaccuracy: "A small opportunity was lost",
  mistake: "A meaningful setback",
  blunder: "A major turning point",
  miss: "A temporary opportunity was missed",
  forced: "The position demanded this move",
  unknown: "Analysis is not complete",
};

function percentage(value: number): string {
  return `${(Math.max(0, Math.min(1, value)) * 100).toFixed(1)}%`;
}

export function formatEvaluation(score: NormalizedScore): string {
  if (score.kind === "mate") {
    if (score.whiteMate === 0) return "mate now";
    return score.whiteMate > 0
      ? `White M${score.whiteMate}`
      : `Black M${Math.abs(score.whiteMate)}`;
  }
  const pawns = score.whiteCp / 100;
  return `${pawns >= 0 ? "+" : ""}${pawns.toFixed(2)}`;
}

function genericSummary(input: CommentaryInput): string {
  switch (input.classification) {
    case "book":
      return input.openingName
        ? `This legal continuation is included in the ${input.openingName}${input.eco ? ` (${input.eco})` : ""} opening data.`
        : "This legal continuation is present in the configured opening book.";
    case "forced":
      return "The move was the only legal move, or every fully verified alternative caused a severe collapse.";
    case "brilliant":
      return "The move stays near the engine's top choice while allowing a legally verified material sacrifice with compensation.";
    case "great":
      return "The move stays near the engine's top choice in a position where the analyzed alternatives were substantially worse.";
    case "best":
      return input.engineRank === 1
        ? "This matched the first-ranked engine move without a meaningful expected-points loss."
        : "This was evaluation-equivalent to the engine's best continuation.";
    case "excellent":
    case "good":
      return `The move retained most of the position's expected outcome (${percentage(input.expectedPointsAfter)} after the move).`;
    case "inaccuracy":
    case "mistake":
    case "blunder":
      return `The expected outcome fell from ${percentage(input.expectedPointsBefore)} to ${percentage(input.expectedPointsAfter)} for the player who moved.`;
    case "miss":
      return "The preceding move created a verified, temporary opportunity, but this move did not use the engine's punishment.";
    case "unknown":
      return "There is not enough completed before-and-after analysis to classify this move reliably.";
  }
}

/** Deterministic commentary that only refers to supplied engine or legal-board facts. */
export function generateCommentary(input: CommentaryInput): Commentary {
  const facts = input.facts ?? [];
  const primaryFact = facts[0];
  const isError = ["inaccuracy", "mistake", "blunder", "miss"].includes(
    input.classification,
  );
  const recommendation =
    input.bestMoveSan && input.bestMoveSan !== input.moveSan
      ? `The engine's top alternative is ${input.bestMoveSan}.`
      : undefined;
  const bestLineExplanation = input.bestLineSan?.length
    ? `The analyzed principal variation begins ${input.bestLineSan.join(" ")}.`
    : undefined;
  const consequence = primaryFact
    ? primaryFact.description
    : isError
      ? `The independently estimated expected-points loss is ${(input.expectedPointsLoss * 100).toFixed(1)} percentage points.`
      : undefined;

  return {
    headline: HEADLINES[input.classification],
    summary: genericSummary(input),
    ...(consequence ? { consequence } : {}),
    ...(recommendation ? { recommendation } : {}),
    ...(bestLineExplanation ? { bestLineExplanation } : {}),
    facts,
  };
}
