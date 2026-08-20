import { Chess } from "chess.js";
import { classifyMove } from "@/analysis/classify-move";
import { findCriticalPositions } from "@/analysis/critical-position";
import { buildMissInputFromScores } from "@/analysis/detect-miss";
import { evaluationToExpectedPoints } from "@/analysis/expected-points";
import { verifySacrificeCandidate } from "@/analysis/verify-sacrifice";
import {
  advanceOpeningBookState,
  INITIAL_OPENING_BOOK_STATE,
} from "@/chess/opening-book";
import type {
  ChessColor,
  ImportedGame,
  MoveReview,
  NormalizedScore,
  PositionAnalysis,
  PositionTree,
} from "@/types";

export type AnalysisByNode = Record<string, PositionAnalysis | undefined>;

function playerRating(game: ImportedGame, color: ChessColor) {
  return color === "white" ? game.white.rating : game.black.rating;
}

export function analysisScore(
  analysis?: PositionAnalysis,
): NormalizedScore | undefined {
  return analysis?.principalVariations[0]?.score;
}

export function scoreToPawns(score?: NormalizedScore): number | undefined {
  if (!score) return undefined;
  if (score.kind === "mate") return score.whiteMate > 0 ? 10 : -10;
  return Math.max(-10, Math.min(10, score.whiteCp / 100));
}

export function buildMoveReviews(
  game: ImportedGame,
  tree: PositionTree,
  analyses: AnalysisByNode,
): MoveReview[] {
  const reviews: MoveReview[] = [];
  let openingState = INITIAL_OPENING_BOOK_STATE;

  for (const move of game.moves) {
    const parentId = tree.originalNodeIds[move.ply - 1];
    const childId = tree.originalNodeIds[move.ply];
    if (!parentId || !childId) continue;
    const before = analyses[parentId];
    const after = analyses[childId];
    const scoreBefore = analysisScore(before);
    const scoreAfter = analysisScore(after);
    if (!before || !after || !scoreBefore || !scoreAfter) continue;

    const color = move.color;
    const chess = new Chess(move.fenBefore);
    const legalMoveCount = chess.moves().length;
    const bestPv = before.principalVariations[0];
    const engineRankIndex = before.principalVariations.findIndex(
      (variation) => variation.movesUci[0] === move.uci,
    );
    const bestMoveUci = before.bestMoveUci ?? bestPv?.movesUci[0];
    const book = advanceOpeningBookState(
      openingState,
      move.fenBefore,
      move.uci,
      move.ply,
    );
    openingState = book.state;
    const alternatives = before.principalVariations
      .filter((variation) => variation.movesUci[0])
      .map((variation) => ({
        moveUci: variation.movesUci[0]!,
        expectedPoints: evaluationToExpectedPoints(
          variation.score,
          color,
          playerRating(game, color),
        ),
        ...(variation.score.kind === "mate"
          ? {
              forcedMateAgainstPlayer:
                variation.score.whiteMate * (color === "white" ? 1 : -1) < 0,
            }
          : {}),
      }));
    const secondBest = before.principalVariations[1];
    const grandparentId = tree.originalNodeIds[move.ply - 2];
    const scoreBeforeOpponentMove = grandparentId
      ? analysisScore(analyses[grandparentId])
      : undefined;
    const previousOpportunity = scoreBeforeOpponentMove
      ? buildMissInputFromScores({
          p0: scoreBeforeOpponentMove,
          p1: scoreBefore,
          p2: scoreAfter,
          playerColor: color,
          playerRating: playerRating(game, color),
          strongPunishmentExists:
            bestMoveUci !== undefined && bestMoveUci !== move.uci,
          playedPunishment: bestMoveUci === move.uci,
          ...(bestPv?.movesSan.length
            ? { missedBestLine: bestPv.movesSan.slice(0, 8) }
            : {}),
        })
      : undefined;
    const secondBestExpectedPoints = secondBest
      ? evaluationToExpectedPoints(
          secondBest.score,
          color,
          playerRating(game, color),
        )
      : undefined;
    const sacrificeEvidence = verifySacrificeCandidate({
      fenBefore: move.fenBefore,
      moveUci: move.uci,
      playerColor: color,
      resultingPositionAnalysis: after,
      playerRating: playerRating(game, color),
      ...(before.principalVariations.length >= 2 &&
      secondBestExpectedPoints !== undefined
        ? { alternativesAlsoWinEasily: secondBestExpectedPoints >= 0.85 }
        : {}),
    });

    reviews.push(
      classifyMove({
        ply: move.ply,
        moveUci: move.uci,
        moveSan: move.san,
        playerColor: color,
        playerRating: playerRating(game, color),
        scoreBefore,
        scoreAfter,
        ...(bestMoveUci ? { bestMoveUci } : {}),
        ...(bestPv?.movesSan[0] ? { bestMoveSan: bestPv.movesSan[0] } : {}),
        ...(bestPv?.movesSan.length
          ? { bestLineSan: bestPv.movesSan.slice(0, 8) }
          : {}),
        ...((after.bestMoveUci ?? after.principalVariations[0]?.movesUci[0])
          ? {
              opponentBestMoveUci:
                after.bestMoveUci ?? after.principalVariations[0]!.movesUci[0],
            }
          : {}),
        ...(engineRankIndex >= 0 ? { engineRank: engineRankIndex + 1 } : {}),
        evaluationEquivalentToBest:
          engineRankIndex === 0 ||
          (bestMoveUci !== undefined && bestMoveUci === move.uci),
        isBook: book.match.isBook,
        ...(book.state.openingName
          ? { openingName: book.state.openingName }
          : {}),
        ...(book.state.eco ? { eco: book.state.eco } : {}),
        legalMoveCount,
        alternativeExpectedPoints: alternatives,
        allLegalMovesAnalyzed: alternatives.length >= legalMoveCount,
        ...(secondBestExpectedPoints !== undefined
          ? { secondBestExpectedPoints }
          : {}),
        ...(sacrificeEvidence ? { sacrificeEvidence } : {}),
        ...(previousOpportunity ? { previousOpportunity } : {}),
        alternativesSufficientlyAnalyzed:
          before.principalVariations.length >= Math.min(3, legalMoveCount),
        isPromotion: Boolean(move.uci[4]),
        fenBefore: move.fenBefore,
        analyzedDepthBefore: before.completedDepth,
        analyzedDepthAfter: after.completedDepth,
        reanalyzedDeeply:
          Math.min(before.completedDepth, after.completedDepth) >= 17,
      }),
    );
  }

  return reviews;
}

export function criticalNodeIds(
  reviews: readonly MoveReview[],
  tree: PositionTree,
  limit = 12,
): string[] {
  const ids = new Set<string>();
  for (const critical of findCriticalPositions(reviews).slice(0, limit)) {
    const parent = tree.originalNodeIds[critical.ply - 1];
    const child = tree.originalNodeIds[critical.ply];
    if (parent) ids.add(parent);
    if (child) ids.add(child);
  }
  return [...ids];
}

export function buildVariationMoveReview(
  game: ImportedGame,
  tree: PositionTree,
  nodeId: string,
  analyses: AnalysisByNode,
): MoveReview | undefined {
  const node = tree.nodes[nodeId];
  if (!node?.parentId || !node.move) return undefined;
  const parent = tree.nodes[node.parentId];
  const before = analyses[parent.id];
  const after = analyses[node.id];
  const scoreBefore = analysisScore(before);
  const scoreAfter = analysisScore(after);
  if (!before || !after || !scoreBefore || !scoreAfter) return undefined;
  const color = parent.fen.split(" ")[1] === "w" ? "white" : "black";
  const best = before.principalVariations[0];
  const rank = before.principalVariations.findIndex(
    (variation) => variation.movesUci[0] === node.move?.uci,
  );
  const legalMoveCount = new Chess(parent.fen).moves().length;
  return classifyMove({
    ply: node.ply,
    moveUci: node.move.uci,
    moveSan: node.move.san,
    playerColor: color,
    playerRating: playerRating(game, color),
    scoreBefore,
    scoreAfter,
    bestMoveUci: before.bestMoveUci ?? best?.movesUci[0],
    bestMoveSan: best?.movesSan[0],
    bestLineSan: best?.movesSan.slice(0, 8),
    engineRank: rank >= 0 ? rank + 1 : undefined,
    evaluationEquivalentToBest: rank === 0,
    legalMoveCount,
    alternativesSufficientlyAnalyzed:
      before.principalVariations.length >= Math.min(3, legalMoveCount),
    allLegalMovesAnalyzed: before.principalVariations.length >= legalMoveCount,
    isPromotion: Boolean(node.move.promotion),
    fenBefore: parent.fen,
    analyzedDepthBefore: before.completedDepth,
    analyzedDepthAfter: after.completedDepth,
    reanalyzedDeeply:
      Math.min(before.completedDepth, after.completedDepth) >= 17,
  });
}
