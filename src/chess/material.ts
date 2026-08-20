import { Chess, type PieceSymbol } from "chess.js";

import type { ChessColor } from "@/types";

export const MATERIAL_VALUES = {
  p: 1,
  n: 3.2,
  b: 3.3,
  r: 5,
  q: 9,
  k: 0,
} as const satisfies Record<PieceSymbol, number>;

export type MaterialCounts = Record<PieceSymbol, number>;

export type SideMaterial = {
  counts: MaterialCounts;
  nonKingValue: number;
};

export type MaterialAnalysis = {
  white: SideMaterial;
  black: SideMaterial;
  /** White material minus Black material, expressed in pawn units. */
  balance: number;
  totalNonKingValue: number;
};

export type MaterialComparison = {
  before: MaterialAnalysis;
  after: MaterialAnalysis;
  whiteBalanceChange: number;
  moverBalanceChange: number;
  capturedValue: number;
};

function emptyCounts(): MaterialCounts {
  return { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 };
}

function sideMaterial(counts: MaterialCounts): SideMaterial {
  return {
    counts,
    nonKingValue: (Object.keys(counts) as PieceSymbol[]).reduce(
      (sum, piece) => sum + counts[piece] * MATERIAL_VALUES[piece],
      0,
    ),
  };
}

export function analyzeMaterial(fen: string): MaterialAnalysis {
  const chess = new Chess(fen);
  const whiteCounts = emptyCounts();
  const blackCounts = emptyCounts();
  for (const rank of chess.board()) {
    for (const piece of rank) {
      if (!piece) continue;
      (piece.color === "w" ? whiteCounts : blackCounts)[piece.type] += 1;
    }
  }
  const white = sideMaterial(whiteCounts);
  const black = sideMaterial(blackCounts);
  return {
    white,
    black,
    balance: white.nonKingValue - black.nonKingValue,
    totalNonKingValue: white.nonKingValue + black.nonKingValue,
  };
}

export function compareMaterial(
  fenBefore: string,
  fenAfter: string,
  mover: ChessColor,
): MaterialComparison {
  const before = analyzeMaterial(fenBefore);
  const after = analyzeMaterial(fenAfter);
  const whiteBalanceChange = after.balance - before.balance;
  const beforeTotal = before.totalNonKingValue;
  const capturedValue = Math.max(0, beforeTotal - after.totalNonKingValue);
  return {
    before,
    after,
    whiteBalanceChange,
    moverBalanceChange:
      mover === "white" ? whiteBalanceChange : -whiteBalanceChange,
    capturedValue,
  };
}

export function materialForColor(
  analysis: MaterialAnalysis,
  color: ChessColor,
): SideMaterial {
  return color === "white" ? analysis.white : analysis.black;
}
