import { Chess } from "chess.js";

/**
 * Source metadata for the compact opening subset embedded below. The upstream
 * project publishes opening names/ECO mappings under CC0-1.0. Only verified
 * legal continuations needed by the MVP are included here; this is not the
 * complete upstream database.
 */
export const OPENING_BOOK_SOURCE = {
  name: "lichess-org/chess-openings",
  url: "https://github.com/lichess-org/chess-openings",
  license: "CC0-1.0",
  licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
  subsetDescription:
    "A compact, position-indexed subset of common standard openings, replayed from legal SAN lines.",
} as const;

export type OpeningContinuation = {
  uci: string;
  san: string;
  eco: string;
  openingName: string;
  variationName?: string;
};

export type OpeningBookPosition = {
  positionKey: string;
  ply: number;
  continuations: OpeningContinuation[];
};

type OpeningLine = {
  eco: string;
  openingName: string;
  variationName?: string;
  moves: string[];
};

// Conventional opening moves from the CC0 source. Building keys by replaying
// SAN prevents impossible positions and permits matching transpositions.
const OPENING_LINES: OpeningLine[] = [
  { eco: "B00", openingName: "King's Pawn Game", moves: ["e4"] },
  {
    eco: "C20",
    openingName: "King's Pawn Game",
    variationName: "Open Game",
    moves: ["e4", "e5"],
  },
  {
    eco: "C40",
    openingName: "King's Knight Opening",
    moves: ["e4", "e5", "Nf3"],
  },
  {
    eco: "C50",
    openingName: "Italian Game",
    moves: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5"],
  },
  {
    eco: "C60",
    openingName: "Ruy Lopez",
    moves: ["e4", "e5", "Nf3", "Nc6", "Bb5"],
  },
  {
    eco: "C65",
    openingName: "Ruy Lopez",
    variationName: "Berlin Defense",
    moves: ["e4", "e5", "Nf3", "Nc6", "Bb5", "Nf6"],
  },
  {
    eco: "C70",
    openingName: "Ruy Lopez",
    variationName: "Morphy Defense",
    moves: ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Ba4"],
  },
  {
    eco: "B20",
    openingName: "Sicilian Defense",
    moves: ["e4", "c5", "Nf3", "d6", "d4", "cxd4", "Nxd4"],
  },
  {
    eco: "B27",
    openingName: "Sicilian Defense",
    variationName: "Hyperaccelerated Dragon",
    moves: ["e4", "c5", "Nf3", "g6"],
  },
  {
    eco: "B10",
    openingName: "Caro-Kann Defense",
    moves: ["e4", "c6", "d4", "d5"],
  },
  {
    eco: "C00",
    openingName: "French Defense",
    moves: ["e4", "e6", "d4", "d5"],
  },
  {
    eco: "B01",
    openingName: "Scandinavian Defense",
    moves: ["e4", "d5", "exd5", "Qxd5"],
  },
  {
    eco: "B07",
    openingName: "Pirc Defense",
    moves: ["e4", "d6", "d4", "Nf6", "Nc3", "g6"],
  },
  { eco: "A40", openingName: "Queen's Pawn Game", moves: ["d4"] },
  { eco: "D00", openingName: "Queen's Pawn Game", moves: ["d4", "d5"] },
  { eco: "D06", openingName: "Queen's Gambit", moves: ["d4", "d5", "c4"] },
  {
    eco: "D20",
    openingName: "Queen's Gambit Accepted",
    moves: ["d4", "d5", "c4", "dxc4"],
  },
  {
    eco: "D30",
    openingName: "Queen's Gambit Declined",
    moves: ["d4", "d5", "c4", "e6", "Nc3", "Nf6"],
  },
  {
    eco: "D10",
    openingName: "Slav Defense",
    moves: ["d4", "d5", "c4", "c6", "Nf3", "Nf6"],
  },
  { eco: "A45", openingName: "Indian Game", moves: ["d4", "Nf6", "c4"] },
  {
    eco: "E20",
    openingName: "Nimzo-Indian Defense",
    moves: ["d4", "Nf6", "c4", "e6", "Nc3", "Bb4"],
  },
  {
    eco: "E00",
    openingName: "Catalan Opening",
    moves: ["d4", "Nf6", "c4", "e6", "g3", "d5", "Bg2"],
  },
  {
    eco: "A10",
    openingName: "English Opening",
    moves: ["c4", "e5", "Nc3", "Nf6"],
  },
  {
    eco: "A04",
    openingName: "Réti Opening",
    moves: ["Nf3", "d5", "g3", "Nf6", "Bg2"],
  },
];

export function openingPositionKey(fen: string): string {
  const fields = fen.trim().split(/\s+/);
  if (fields.length < 4)
    throw new Error("A position key requires a complete FEN.");
  // Halfmove/fullmove counters are irrelevant; placement, turn, castling and
  // en-passant rights are part of the legal position.
  return fields.slice(0, 4).join(" ");
}

function buildOpeningPositions(): OpeningBookPosition[] {
  const byPosition = new Map<string, OpeningBookPosition>();
  for (const line of OPENING_LINES) {
    const chess = new Chess();
    line.moves.forEach((san, index) => {
      const key = openingPositionKey(chess.fen());
      const played = chess.move(san);
      const continuation: OpeningContinuation = {
        uci: `${played.from}${played.to}${played.promotion ?? ""}`,
        san: played.san,
        eco: line.eco,
        openingName: line.openingName,
        ...(line.variationName ? { variationName: line.variationName } : {}),
      };
      const existing = byPosition.get(key) ?? {
        positionKey: key,
        ply: index,
        continuations: [],
      };
      if (
        !existing.continuations.some((item) => item.uci === continuation.uci)
      ) {
        existing.continuations.push(continuation);
      }
      existing.ply = Math.min(existing.ply, index);
      byPosition.set(key, existing);
    });
  }
  return [...byPosition.values()];
}

export const OPENING_BOOK_POSITIONS: readonly OpeningBookPosition[] =
  buildOpeningPositions();
