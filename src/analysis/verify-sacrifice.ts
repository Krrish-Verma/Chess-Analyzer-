import { Chess, type Color, type Square } from "chess.js";

import { analyzeMaterial, MATERIAL_VALUES } from "@/chess/material";
import type { ChessColor, NormalizedScore, PositionAnalysis } from "@/types";
import { evaluationToExpectedPoints } from "./expected-points";
import type { SacrificeEvidence } from "./detect-brilliant";

export type SacrificeVerificationInput = {
  fenBefore: string;
  moveUci: string;
  playerColor: ChessColor;
  resultingPositionAnalysis: PositionAnalysis;
  playerRating?: number;
  alternativesAlsoWinEasily?: boolean;
  minimumDepth?: number;
  maximumLinePlies?: number;
};

function parseUci(uci: string) {
  const match = uci.toLowerCase().match(/^([a-h][1-8])([a-h][1-8])([qrbn])?$/);
  if (!match) return undefined;
  return {
    from: match[1]!,
    to: match[2]!,
    ...(match[3] ? { promotion: match[3] } : {}),
  };
}

function materialBalanceForPlayer(fen: string, color: ChessColor): number {
  const whiteBalance = analyzeMaterial(fen).balance;
  return color === "white" ? whiteBalance : -whiteBalance;
}

function chessColor(color: ChessColor): Color {
  return color === "white" ? "w" : "b";
}

function favorableMate(score: NormalizedScore, color: ChessColor): boolean {
  return (
    score.kind === "mate" && score.whiteMate * (color === "white" ? 1 : -1) > 0
  );
}

/**
 * Verifies sacrifice evidence by legally replaying the opponent's top engine
 * response and several continuation plies. It does not itself award Brilliant.
 */
export function verifySacrificeCandidate(
  input: SacrificeVerificationInput,
): SacrificeEvidence | undefined {
  const analysis = input.resultingPositionAnalysis;
  if (
    analysis.status !== "complete" ||
    analysis.completedDepth < (input.minimumDepth ?? 12)
  ) {
    return undefined;
  }
  const topVariation = [...analysis.principalVariations].sort(
    (left, right) => left.rank - right.rank,
  )[0];
  if (!topVariation?.movesUci.length) return undefined;

  const before = new Chess(input.fenBefore);
  const descriptor = parseUci(input.moveUci);
  if (!descriptor) return undefined;
  let played;
  try {
    played = before.move(descriptor);
  } catch {
    return undefined;
  }
  const after = new Chess(before.fen());
  const mover = chessColor(input.playerColor);
  const movedPiece = after.get(played.to);
  if (!movedPiece || movedPiece.color !== mover) return undefined;

  const legalCaptures = after
    .moves({ verbose: true })
    .filter((move) => move.isCapture() && move.captured);
  const movedPieceEnPrise = legalCaptures.some(
    (move) => move.to === played.to && move.captured === movedPiece.type,
  );
  const leftValuablePieceEnPrise = legalCaptures.some((move) => {
    if (move.to === played.to || !move.captured) return false;
    const captured = after.get(move.to);
    return captured?.color === mover && MATERIAL_VALUES[move.captured] >= 3;
  });

  const linePosition = new Chess(after.fen());
  const beforeBalance = materialBalanceForPlayer(
    input.fenBefore,
    input.playerColor,
  );
  const balances = [materialBalanceForPlayer(after.fen(), input.playerColor)];
  let acceptanceInTopResponse = false;
  let acceptedSquare: Square | undefined;
  let promotionSeen = false;
  let attackingChecks = after.isCheck() ? 1 : 0;
  let replayedPlies = 0;
  const maximumLinePlies = input.maximumLinePlies ?? 10;

  for (const [index, uci] of topVariation.movesUci
    .slice(0, maximumLinePlies)
    .entries()) {
    const moveDescriptor = parseUci(uci);
    if (!moveDescriptor) break;
    const movingColor = linePosition.turn();
    try {
      const move = linePosition.move(moveDescriptor);
      replayedPlies += 1;
      if (
        index === 0 &&
        move.isCapture() &&
        move.captured &&
        MATERIAL_VALUES[move.captured] >= 3 &&
        after.get(move.to)?.color === mover
      ) {
        acceptanceInTopResponse = true;
        acceptedSquare = move.to;
      }
      if (move.isPromotion()) promotionSeen = true;
      if (movingColor === mover && linePosition.isCheck()) attackingChecks += 1;
      balances.push(
        materialBalanceForPlayer(linePosition.fen(), input.playerColor),
      );
    } catch {
      break;
    }
  }

  const minimumBalance = Math.min(...balances);
  const materialLossPawns = Math.max(0, beforeBalance - minimumBalance);
  const balanceAfterAcceptance = balances[1];
  const recoveredWithinTwoPlies = balances
    .slice(2, 4)
    .some((balance) => balance >= beforeBalance - 0.5);
  const immediatelyForcedRecovery =
    acceptanceInTopResponse &&
    balanceAfterAcceptance !== undefined &&
    balanceAfterAcceptance < beforeBalance - 1 &&
    recoveredWithinTwoPlies;
  const finalBalance = balances.at(-1) ?? minimumBalance;
  const score = topVariation.score;
  const compensationExpectedPoints = evaluationToExpectedPoints(
    score,
    input.playerColor,
    input.playerRating,
  );
  const compensationKind = favorableMate(score, input.playerColor)
    ? "mate"
    : promotionSeen
      ? "promotion"
      : finalBalance >= beforeBalance - 0.5 && materialLossPawns >= 1.75
        ? "material-recovery"
        : attackingChecks >= 2
          ? "attack"
          : undefined;

  // Requiring a legal accepted square and several replayed plies prevents a
  // one-ply "can be captured" guess from becoming sacrifice evidence.
  const verifiedAcceptance =
    acceptanceInTopResponse &&
    acceptedSquare !== undefined &&
    replayedPlies >= 3;

  return {
    movedPieceEnPrise,
    leftValuablePieceEnPrise,
    opponentCanLegallyAccept: movedPieceEnPrise || leftValuablePieceEnPrise,
    acceptanceInTopResponse: verifiedAcceptance,
    materialLossPawns,
    compensationExpectedPoints,
    ...(compensationKind ? { compensationKind } : {}),
    immediatelyForcedRecovery,
    ...(input.alternativesAlsoWinEasily !== undefined
      ? { alternativesAlsoWinEasily: input.alternativesAlsoWinEasily }
      : {}),
  };
}
