import {
  OPENING_BOOK_POSITIONS,
  openingPositionKey,
  type OpeningBookPosition,
  type OpeningContinuation,
} from "./data";

export * from "./data";

export const MAX_BOOK_PLY = 20;

const POSITION_INDEX = new Map(
  OPENING_BOOK_POSITIONS.map(
    (position) => [position.positionKey, position] as const,
  ),
);

export type OpeningMoveMatch = {
  isBook: boolean;
  position?: OpeningBookPosition;
  continuation?: OpeningContinuation;
  reason?:
    "already-left-book" | "depth-limit" | "unknown-position" | "unknown-move";
};

export type OpeningBookState = {
  inBook: boolean;
  lastRecognizedPly?: number;
  firstOutOfBookPly?: number;
  eco?: string;
  openingName?: string;
  variationName?: string;
};

export const INITIAL_OPENING_BOOK_STATE: OpeningBookState = { inBook: true };

export function findOpeningPosition(
  fen: string,
): OpeningBookPosition | undefined {
  return POSITION_INDEX.get(openingPositionKey(fen));
}

export function matchOpeningMove(
  fenBefore: string,
  moveUci: string,
  ply: number,
  alreadyLeftBook = false,
): OpeningMoveMatch {
  if (alreadyLeftBook) return { isBook: false, reason: "already-left-book" };
  if (ply > MAX_BOOK_PLY) return { isBook: false, reason: "depth-limit" };
  const position = findOpeningPosition(fenBefore);
  if (!position) return { isBook: false, reason: "unknown-position" };
  const continuation = position.continuations.find(
    (candidate) => candidate.uci === moveUci.toLowerCase(),
  );
  return continuation
    ? { isBook: true, position, continuation }
    : { isBook: false, position, reason: "unknown-move" };
}

/**
 * Tracks a game sequentially. Once a move exits this compact book it does not
 * re-enter, even if a later position transposes back into a known position.
 */
export function advanceOpeningBookState(
  state: OpeningBookState,
  fenBefore: string,
  moveUci: string,
  ply: number,
): { state: OpeningBookState; match: OpeningMoveMatch } {
  const match = matchOpeningMove(fenBefore, moveUci, ply, !state.inBook);
  if (!match.isBook || !match.continuation) {
    return {
      match,
      state: {
        ...state,
        inBook: false,
        firstOutOfBookPly: state.firstOutOfBookPly ?? ply,
      },
    };
  }
  return {
    match,
    state: {
      inBook: true,
      lastRecognizedPly: ply,
      eco: match.continuation.eco,
      openingName: match.continuation.openingName,
      ...(match.continuation.variationName
        ? { variationName: match.continuation.variationName }
        : {}),
    },
  };
}
