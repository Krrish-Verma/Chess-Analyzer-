import type { ChessColor, NormalizedScore } from "@/types";

export type UciScore =
  { kind: "cp"; value: number } | { kind: "mate"; value: number };

function orientForWhite(value: number, sideToMove: ChessColor): number {
  const oriented = sideToMove === "white" ? value : -value;
  return Object.is(oriented, -0) ? 0 : oriented;
}

/**
 * Stockfish reports root scores from the side-to-move perspective. This
 * converts a centipawn score into the application invariant: positive always
 * means White is better.
 */
export function normalizeCentipawnScore(
  sideToMoveCp: number,
  sideToMove: ChessColor,
): NormalizedScore & { kind: "cp" } {
  if (!Number.isFinite(sideToMoveCp)) {
    throw new TypeError("Centipawn score must be a finite number.");
  }

  const normalizedSideToMoveCp = Object.is(sideToMoveCp, -0) ? 0 : sideToMoveCp;
  return {
    kind: "cp",
    sideToMoveCp: normalizedSideToMoveCp,
    whiteCp: orientForWhite(normalizedSideToMoveCp, sideToMove),
  };
}

/** Mate signs follow the same UCI orientation as centipawn scores. */
export function normalizeMateScore(
  sideToMoveMate: number,
  sideToMove: ChessColor,
): NormalizedScore & { kind: "mate" } {
  if (!Number.isInteger(sideToMoveMate)) {
    throw new TypeError("Mate score must be an integer.");
  }

  const normalizedSideToMoveMate = Object.is(sideToMoveMate, -0)
    ? 0
    : sideToMoveMate;
  return {
    kind: "mate",
    sideToMoveMate: normalizedSideToMoveMate,
    whiteMate: orientForWhite(normalizedSideToMoveMate, sideToMove),
  };
}

export function normalizeUciScore(
  score: UciScore,
  sideToMove: ChessColor,
): NormalizedScore {
  return score.kind === "cp"
    ? normalizeCentipawnScore(score.value, sideToMove)
    : normalizeMateScore(score.value, sideToMove);
}

export function sideToMoveFromFen(fen: string): ChessColor {
  const fields = fen.trim().split(/\s+/);
  if (fields.length < 2 || (fields[1] !== "w" && fields[1] !== "b")) {
    throw new TypeError("FEN must contain a valid side-to-move field.");
  }

  return fields[1] === "w" ? "white" : "black";
}
