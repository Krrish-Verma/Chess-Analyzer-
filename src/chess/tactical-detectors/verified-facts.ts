import {
  Chess,
  SQUARES,
  type Color,
  type PieceSymbol,
  type Square,
} from "chess.js";

import { MATERIAL_VALUES, compareMaterial } from "../material";
import type { CommentaryFact, NormalizedScore, TacticalTheme } from "@/types";

export type TacticalFactInput = {
  fenBefore: string;
  moveUci: string;
  bestMoveUci?: string;
  /** Best reply from the resulting position, used only after legal replay. */
  opponentBestMoveUci?: string;
  scoreBefore?: NormalizedScore;
  scoreAfter?: NormalizedScore;
};

const PIECE_NAMES: Record<PieceSymbol, string> = {
  p: "pawn",
  n: "knight",
  b: "bishop",
  r: "rook",
  q: "queen",
  k: "king",
};

const CENTER_SQUARES = new Set<Square>(["d4", "e4", "d5", "e5"]);

function opposite(color: Color): Color {
  return color === "w" ? "b" : "w";
}

function parseUci(uci: string) {
  const match = uci
    .trim()
    .toLowerCase()
    .match(/^([a-h][1-8])([a-h][1-8])([qrbn])?$/);
  if (!match) throw new Error(`Invalid UCI move: ${uci}.`);
  return {
    from: match[1]!,
    to: match[2]!,
    ...(match[3] ? { promotion: match[3] } : {}),
  };
}

function fact(
  theme: TacticalTheme,
  description: string,
  input: TacticalFactInput,
  squares: string[],
  fenAfter: string,
): CommentaryFact {
  return {
    theme,
    description,
    evidence: {
      squares,
      fenBefore: input.fenBefore,
      fenAfter,
      moveUci: input.moveUci,
    },
  };
}

function isLegalCaptureOf(chess: Chess, target: Square): boolean {
  return chess
    .moves({ verbose: true })
    .some((candidate) => candidate.to === target && candidate.isCapture());
}

function attackedTargetsByMovedPiece(
  chess: Chess,
  movedSquare: Square,
  mover: Color,
): { square: Square; piece: PieceSymbol }[] {
  const enemy = opposite(mover);
  const targets: { square: Square; piece: PieceSymbol }[] = [];
  for (const square of SQUARES) {
    const piece = chess.get(square);
    if (!piece || piece.color !== enemy || piece.type === "p") continue;
    if (chess.attackers(square, mover).includes(movedSquare)) {
      targets.push({ square, piece: piece.type });
    }
  }
  return targets;
}

function hasPassedPawn(chess: Chess, square: Square, color: Color): boolean {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]);
  for (const candidate of SQUARES) {
    const piece = chess.get(candidate);
    if (!piece || piece.type !== "p" || piece.color === color) continue;
    const candidateFile = candidate.charCodeAt(0) - 97;
    const candidateRank = Number(candidate[1]);
    const onRelevantFile = Math.abs(candidateFile - file) <= 1;
    const ahead = color === "w" ? candidateRank > rank : candidateRank < rank;
    if (onRelevantFile && ahead) return false;
  }
  return true;
}

function rookFileIsOpen(chess: Chess, square: Square): boolean {
  const file = square[0];
  return SQUARES.every((candidate) => {
    if (candidate[0] !== file) return true;
    return chess.get(candidate)?.type !== "p";
  });
}

function rayThemes(
  chess: Chess,
  origin: Square,
  mover: Color,
): { theme: "pin" | "skewer"; squares: Square[] }[] {
  const piece = chess.get(origin);
  if (!piece || !["b", "r", "q"].includes(piece.type)) return [];
  const file = origin.charCodeAt(0) - 97;
  const rank = Number(origin[1]) - 1;
  const directions: [number, number][] = [];
  if (piece.type === "b" || piece.type === "q") {
    directions.push([1, 1], [1, -1], [-1, 1], [-1, -1]);
  }
  if (piece.type === "r" || piece.type === "q") {
    directions.push([1, 0], [-1, 0], [0, 1], [0, -1]);
  }
  const found: { theme: "pin" | "skewer"; squares: Square[] }[] = [];
  for (const [df, dr] of directions) {
    const occupied: { square: Square; type: PieceSymbol; color: Color }[] = [];
    let nextFile = file + df;
    let nextRank = rank + dr;
    while (nextFile >= 0 && nextFile < 8 && nextRank >= 0 && nextRank < 8) {
      const square =
        `${String.fromCharCode(97 + nextFile)}${nextRank + 1}` as Square;
      const target = chess.get(square);
      if (target) occupied.push({ square, ...target });
      if (occupied.length === 2) break;
      nextFile += df;
      nextRank += dr;
    }
    const [front, behind] = occupied;
    if (!front || !behind || front.color === mover || behind.color === mover)
      continue;
    if (front.type !== "k" && behind.type === "k") {
      found.push({
        theme: "pin",
        squares: [origin, front.square, behind.square],
      });
    } else if (front.type === "k" && behind.type !== "k") {
      found.push({
        theme: "skewer",
        squares: [origin, front.square, behind.square],
      });
    }
  }
  return found;
}

function newlyDiscoveredAttack(
  before: Chess,
  after: Chess,
  movedFrom: Square,
  movedTo: Square,
  mover: Color,
): Square[] | null {
  const enemy = opposite(mover);
  for (const target of SQUARES) {
    const targetPiece = after.get(target);
    if (
      !targetPiece ||
      targetPiece.color !== enemy ||
      MATERIAL_VALUES[targetPiece.type] < 3
    ) {
      continue;
    }
    const beforeAttackers = new Set(before.attackers(target, mover));
    const newAttacker = after
      .attackers(target, mover)
      .find(
        (attacker) =>
          attacker !== movedTo &&
          attacker !== movedFrom &&
          !beforeAttackers.has(attacker),
      );
    if (newAttacker) return [movedFrom, newAttacker, target];
  }
  return null;
}

function bestMoveGives(chess: Chess, bestMoveUci: string | undefined) {
  if (!bestMoveUci) return { check: false, mate: false };
  const clone = new Chess(chess.fen());
  try {
    clone.move(parseUci(bestMoveUci));
    return { check: clone.isCheck(), mate: clone.isCheckmate() };
  } catch {
    return { check: false, mate: false };
  }
}

function legalOpponentReply(after: Chess, replyUci: string | undefined) {
  if (!replyUci) return undefined;
  const replyPosition = new Chess(after.fen());
  try {
    const move = replyPosition.move(parseUci(replyUci));
    return { move, position: replyPosition };
  } catch {
    return undefined;
  }
}

/**
 * Returns only facts supported by a legal before/after board comparison. It
 * intentionally omits motifs when the geometry is suggestive but not provable.
 */
export function detectVerifiedTacticalFacts(
  input: TacticalFactInput,
): CommentaryFact[] {
  const initial = new Chess(input.fenBefore);
  const working = new Chess(input.fenBefore);
  const descriptor = parseUci(input.moveUci);
  const played = working.move(descriptor);
  const after = new Chess(working.fen());
  const mover = played.color;
  const enemy = opposite(mover);
  const from = played.from;
  const to = played.to;
  const result: CommentaryFact[] = [];

  if (played.isCapture() && played.captured) {
    const capturedName = PIECE_NAMES[played.captured];
    result.push(
      fact(
        MATERIAL_VALUES[played.captured] >= 3 ? "won-piece" : "material-trade",
        `The move legally captures a ${capturedName} on ${to}.`,
        input,
        [from, to],
        after.fen(),
      ),
    );

    const defendedTargets = SQUARES.filter((square) => {
      const target = initial.get(square);
      return (
        target?.color === enemy &&
        square !== to &&
        initial.attackers(square, enemy).includes(to) &&
        after.attackers(square, mover).length > 0
      );
    });
    if (defendedTargets.length > 0) {
      result.push(
        fact(
          "removed-defender",
          `The captured ${capturedName} on ${to} directly defended ${defendedTargets.join(
            " and ",
          )}, which remains attacked after the capture.`,
          input,
          [to, ...defendedTargets],
          after.fen(),
        ),
      );
      result.push(
        fact(
          "captured-defender",
          `The piece captured on ${to} was a direct defender of another attacked piece.`,
          input,
          [to, ...defendedTargets],
          after.fen(),
        ),
      );
    }
    if (defendedTargets.length >= 2) {
      result.push(
        fact(
          "overloaded-defender",
          `The captured piece on ${to} directly defended multiple attacked pieces.`,
          input,
          [to, ...defendedTargets],
          after.fen(),
        ),
      );
    }

    const attackedFriendlyPieces = SQUARES.filter((square) => {
      const target = initial.get(square);
      return (
        target?.color === mover &&
        square !== from &&
        initial.attackers(square, enemy).includes(to)
      );
    });
    if (attackedFriendlyPieces.length > 0) {
      result.push(
        fact(
          "captured-attacker",
          `The captured piece on ${to} directly attacked ${attackedFriendlyPieces.join(
            " and ",
          )} before it was removed.`,
          input,
          [to, ...attackedFriendlyPieces],
          after.fen(),
        ),
      );
    }
  }

  if (played.isKingsideCastle() || played.isQueensideCastle()) {
    result.push(
      fact(
        "castling",
        "The king castles and the rook is developed in the same move.",
        input,
        [from, to],
        after.fen(),
      ),
    );
  }

  const movedPiece = after.get(to);
  if (movedPiece) {
    const legalEnemyCapture =
      after.turn() === enemy && isLegalCaptureOf(after, to);
    const defenders = after.attackers(to, mover);
    if (
      movedPiece.type !== "k" &&
      legalEnemyCapture &&
      defenders.length === 0
    ) {
      result.push(
        fact(
          movedPiece.type === "q" ? "queen-exposure" : "hanging-piece",
          `The ${PIECE_NAMES[movedPiece.type]} on ${to} can be captured legally and has no direct defender.`,
          input,
          [to],
          after.fen(),
        ),
      );
    }

    const targets = attackedTargetsByMovedPiece(after, to, mover);
    if (targets.length >= 2) {
      const squares = [to, ...targets.map((target) => target.square)];
      result.push(
        fact(
          "fork",
          `The moved ${PIECE_NAMES[movedPiece.type]} attacks multiple non-pawn pieces.`,
          input,
          squares,
          after.fen(),
        ),
      );
      result.push(
        fact(
          "double-attack",
          "The moved piece directly attacks at least two valuable targets.",
          input,
          squares,
          after.fen(),
        ),
      );
    }

    for (const ray of rayThemes(after, to, mover)) {
      result.push(
        fact(
          ray.theme,
          ray.theme === "pin"
            ? "A line piece attacks a piece aligned directly in front of its king."
            : "A line piece checks the king with another piece aligned behind it.",
          input,
          ray.squares,
          after.fen(),
        ),
      );
    }

    if (movedPiece.type === "p") {
      if (hasPassedPawn(after, to, mover)) {
        result.push(
          fact(
            "passed-pawn",
            `The pawn on ${to} has no opposing pawn ahead on its file or adjacent files.`,
            input,
            [to],
            after.fen(),
          ),
        );
      }
      if (
        (mover === "w" && to[1] === "7") ||
        (mover === "b" && to[1] === "2")
      ) {
        result.push(
          fact(
            "promotion-threat",
            `The pawn on ${to} is one rank from promotion.`,
            input,
            [to],
            after.fen(),
          ),
        );
      }
    }

    if (movedPiece.type === "r" && rookFileIsOpen(after, to)) {
      result.push(
        fact(
          "rook-open-file",
          `The rook on ${to} occupies a file with no pawns.`,
          input,
          [to],
          after.fen(),
        ),
      );
    }

    const homeMinorSquares =
      mover === "w" ? ["b1", "g1", "c1", "f1"] : ["b8", "g8", "c8", "f8"];
    if (
      (movedPiece.type === "n" || movedPiece.type === "b") &&
      homeMinorSquares.includes(from)
    ) {
      result.push(
        fact(
          "development",
          `The ${PIECE_NAMES[movedPiece.type]} leaves its starting square.`,
          input,
          [from, to],
          after.fen(),
        ),
      );
    }

    if (
      CENTER_SQUARES.has(to) ||
      [...CENTER_SQUARES].some((square) =>
        after.attackers(square, mover).includes(to),
      )
    ) {
      result.push(
        fact(
          "center-control",
          "The moved piece occupies or directly attacks a central square.",
          input,
          [to],
          after.fen(),
        ),
      );
    }
  }

  const discoveredSquares = newlyDiscoveredAttack(
    new Chess(input.fenBefore),
    after,
    from,
    to,
    mover,
  );
  if (discoveredSquares) {
    result.push(
      fact(
        "discovered-attack",
        "Moving the piece uncovers a direct attack by another piece.",
        input,
        discoveredSquares,
        after.fen(),
      ),
    );
  }

  if (after.isCheckmate()) {
    result.push(
      fact(
        "forced-mate",
        "The move delivers checkmate.",
        input,
        [to],
        after.fen(),
      ),
    );
  } else if (after.isStalemate()) {
    result.push(
      fact(
        "stalemate-danger",
        "The move ends the game by stalemate.",
        input,
        [to],
        after.fen(),
      ),
    );
  } else if (after.isThreefoldRepetition()) {
    result.push(
      fact(
        "repetition",
        "The resulting position is a threefold repetition.",
        input,
        [],
        after.fen(),
      ),
    );
  } else if (after.isCheck()) {
    result.push(
      fact(
        "king-exposure",
        "The move gives check to the opposing king.",
        input,
        [to],
        after.fen(),
      ),
    );
  }

  if (
    input.scoreAfter?.kind === "mate" &&
    input.scoreAfter.whiteMate !== 0 &&
    !result.some((item) => item.theme === "forced-mate")
  ) {
    const matingSide = input.scoreAfter.whiteMate > 0 ? "White" : "Black";
    result.push(
      fact(
        "forced-mate",
        `The supplied engine analysis reports forced mate for ${matingSide} in ${Math.abs(
          input.scoreAfter.whiteMate,
        )}.`,
        input,
        [to],
        after.fen(),
      ),
    );
  }

  if (after.isCheck()) {
    const enemyKing = SQUARES.find((square) => {
      const piece = after.get(square);
      return piece?.type === "k" && piece.color === enemy;
    });
    const enemyHomeRank = enemy === "w" ? "1" : "8";
    const legalKingMoves = enemyKing
      ? after.moves({ square: enemyKing, verbose: true })
      : [];
    if (
      enemyKing?.[1] === enemyHomeRank &&
      legalKingMoves.every((move) => move.to[1] === enemyHomeRank)
    ) {
      result.push(
        fact(
          "back-rank-weakness",
          `The checked king on ${enemyKing} has no legal move off its back rank.`,
          input,
          [enemyKing, to],
          after.fen(),
        ),
      );
    }
  }

  const opponentReply = legalOpponentReply(after, input.opponentBestMoveUci);
  if (
    movedPiece &&
    opponentReply?.move.isCapture() &&
    opponentReply.move.to === to &&
    opponentReply.move.captured === movedPiece.type
  ) {
    result.push(
      fact(
        "lost-piece",
        `The verified engine reply ${opponentReply.move.san} legally captures the moved ${PIECE_NAMES[movedPiece.type]} on ${to}.`,
        input,
        [opponentReply.move.from, to],
        opponentReply.position.fen(),
      ),
    );

    if (played.isCapture()) {
      const beforeMaterial = compareMaterial(
        input.fenBefore,
        input.fenBefore,
        mover === "w" ? "white" : "black",
      ).before;
      const afterReplyMaterial = compareMaterial(
        opponentReply.position.fen(),
        opponentReply.position.fen(),
        mover === "w" ? "white" : "black",
      ).after;
      const removedMaterial =
        beforeMaterial.totalNonKingValue - afterReplyMaterial.totalNonKingValue;
      const balanceShift = Math.abs(
        beforeMaterial.balance - afterReplyMaterial.balance,
      );
      if (removedMaterial >= 6 && balanceShift <= 1) {
        result.push(
          fact(
            "simplification",
            "The move and verified reply exchange substantial material while leaving the material balance nearly unchanged.",
            input,
            [from, to, opponentReply.move.from],
            opponentReply.position.fen(),
          ),
        );
      }
    }
  }

  const best = bestMoveGives(new Chess(input.fenBefore), input.bestMoveUci);
  if (best.mate && !after.isCheckmate()) {
    result.push(
      fact(
        "missed-mate",
        "The verified best move gives checkmate, while the played move does not.",
        input,
        [],
        after.fen(),
      ),
    );
  } else if (best.check && !after.isCheck()) {
    result.push(
      fact(
        "missed-check",
        "The verified best move gives check, while the played move does not.",
        input,
        [],
        after.fen(),
      ),
    );
  }

  // Capture value is verified from the two legal board states. This comparison
  // also guards unusual en-passant and promotion cases.
  const comparison = compareMaterial(
    input.fenBefore,
    after.fen(),
    mover === "w" ? "white" : "black",
  );
  if (
    comparison.capturedValue >= 3 &&
    !result.some((item) => item.theme === "won-piece")
  ) {
    result.push(
      fact(
        "won-piece",
        "The move removes at least a minor piece of material from the board.",
        input,
        [to],
        after.fen(),
      ),
    );
  }

  const seen = new Set<string>();
  return result.filter((item) => {
    const key = `${item.theme}:${item.description}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function detectVerifiedTacticalThemes(
  input: TacticalFactInput,
): TacticalTheme[] {
  return [
    ...new Set(detectVerifiedTacticalFacts(input).map((item) => item.theme)),
  ];
}
