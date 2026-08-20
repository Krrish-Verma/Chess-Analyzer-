import { Chess, type Square } from "chess.js";

const UCI_MOVE_PATTERN = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/;

export type ParsedUciMove = {
  from: Square;
  to: Square;
  promotion?: "q" | "r" | "b" | "n";
};

export class PvConversionError extends Error {
  readonly fen: string;
  readonly moveUci: string;
  readonly moveIndex: number;
  readonly cause?: unknown;

  constructor(
    message: string,
    details: {
      fen: string;
      moveUci: string;
      moveIndex: number;
      cause?: unknown;
    },
  ) {
    super(message);
    this.name = "PvConversionError";
    this.fen = details.fen;
    this.moveUci = details.moveUci;
    this.moveIndex = details.moveIndex;
    this.cause = details.cause;
  }
}

export function parseUciMove(moveUci: string): ParsedUciMove {
  const match = UCI_MOVE_PATTERN.exec(moveUci.trim().toLowerCase());
  if (!match) {
    throw new TypeError(`Invalid UCI move: ${moveUci}`);
  }

  const [, from, to, promotion] = match;
  return {
    from: from as Square,
    to: to as Square,
    ...(promotion
      ? { promotion: promotion as ParsedUciMove["promotion"] }
      : {}),
  };
}

/** Converts a legal Stockfish PV into SAN by replaying it with chess.js. */
export function convertPvToSan(
  fen: string,
  pv: readonly string[] | string,
): string[] {
  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch (error) {
    throw new PvConversionError("Cannot convert a PV from an invalid FEN.", {
      fen,
      moveUci: "",
      moveIndex: -1,
      cause: error,
    });
  }

  const moves =
    typeof pv === "string" ? pv.trim().split(/\s+/).filter(Boolean) : [...pv];
  const sanMoves: string[] = [];

  for (const [moveIndex, moveUci] of moves.entries()) {
    try {
      const move = chess.move(parseUciMove(moveUci));
      sanMoves.push(move.san);
    } catch (error) {
      throw new PvConversionError(
        `Stockfish PV contains an illegal move at index ${moveIndex}: ${moveUci}`,
        { fen, moveUci, moveIndex, cause: error },
      );
    }
  }

  return sanMoves;
}

/**
 * UI updates should survive a truncated/late PV. This returns the legal SAN
 * prefix while the strict converter above remains available for validation.
 */
export function convertPvToSanPrefix(
  fen: string,
  pv: readonly string[],
): { movesSan: string[]; complete: boolean } {
  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch {
    return { movesSan: [], complete: false };
  }

  const movesSan: string[] = [];
  for (const moveUci of pv) {
    try {
      movesSan.push(chess.move(parseUciMove(moveUci)).san);
    } catch {
      // Keep only the legal prefix; Stockfish can emit a partial final line
      // while a stop command is racing with a search update.
      return { movesSan, complete: false };
    }
  }
  return { movesSan, complete: true };
}
