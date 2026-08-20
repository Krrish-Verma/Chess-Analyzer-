export type PgnFixture = {
  name: string;
  pgn: string;
  expectedPlies: number;
};

const headers = (event: string, result: string, extra = "") =>
  `[Event "${event}"]\n[Site "Local"]\n[Date "2026.08.02"]\n[Round "-"]\n[White "White"]\n[Black "Black"]\n[Result "${result}"]${extra ? `\n${extra}` : ""}\n\n`;

export const PGN_FIXTURES = {
  scholarsMate: {
    name: "Scholar's mate",
    expectedPlies: 7,
    pgn: `${headers("Scholar's mate", "1-0")}1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6?? 4. Qxf7# 1-0`,
  },
  stalemate: {
    name: "Stalemate",
    expectedPlies: 1,
    pgn: `${headers("Stalemate", "1/2-1/2", '[SetUp "1"]\n[FEN "k7/2Q5/2K5/8/8/8/8/8 w - - 0 1"]')}1. Qb6 1/2-1/2`,
  },
  threefold: {
    name: "Threefold repetition",
    expectedPlies: 8,
    pgn: `${headers("Threefold", "1/2-1/2")}1. Nf3 Nf6 2. Ng1 Ng8 3. Nf3 Nf6 4. Ng1 Ng8 1/2-1/2`,
  },
  castling: {
    name: "Castling",
    expectedPlies: 8,
    pgn: `${headers("Castling", "*")}1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O Nf6 *`,
  },
  enPassant: {
    name: "En passant",
    expectedPlies: 5,
    pgn: `${headers("En passant", "*")}1. e4 a6 2. e5 d5 3. exd6 *`,
  },
  promotion: {
    name: "Promotion",
    expectedPlies: 1,
    pgn: `${headers("Promotion", "*", '[SetUp "1"]\n[FEN "7k/P7/8/8/8/8/8/7K w - - 0 1"]')}1. a8=Q+ *`,
  },
  underpromotion: {
    name: "Underpromotion",
    expectedPlies: 1,
    pgn: `${headers("Underpromotion", "*", '[SetUp "1"]\n[FEN "7k/P7/8/8/8/8/8/7K w - - 0 1"]')}1. a8=N *`,
  },
  hangingQueen: {
    name: "Hanging queen",
    expectedPlies: 6,
    pgn: `${headers("Hanging queen", "*")}1. e4 e5 2. Qh5 Nc6 3. Qxe5+ Nxe5 *`,
  },
  forcedMate: {
    name: "Forced mate",
    expectedPlies: 4,
    pgn: `${headers("Fool's mate", "0-1")}1. f3 e5 2. g4 Qh4# 0-1`,
  },
  missedMate: {
    name: "Missed mate",
    expectedPlies: 4,
    pgn: `${headers("Missed mate", "*")}1. f3 e5 2. g4 Nc6 *`,
  },
  tacticalSacrifice: {
    name: "Tactical sacrifice",
    expectedPlies: 15,
    pgn: `${headers("Greek gift candidate", "*")}1. e4 e6 2. d4 d5 3. Nc3 Nf6 4. e5 Nfd7 5. Nf3 Be7 6. Bd3 O-O 7. h4 c5 8. Bxh7+ *`,
  },
  defensiveOnlyMove: {
    name: "One legal defense",
    expectedPlies: 1,
    pgn: `${headers("Only move", "*", '[SetUp "1"]\n[FEN "7r/8/8/8/8/5k2/8/7K w - - 0 1"]')}1. Kg1 *`,
  },
  comments: {
    name: "Comments and clocks",
    expectedPlies: 4,
    pgn: `${headers("Comments", "*")}1. e4 {[%clk 0:05:00] Controls the center.} e5 $1 2. Nf3 {A developing move.} Nc6 *`,
  },
  fenStart: {
    name: "FEN start",
    expectedPlies: 2,
    pgn: `${headers("FEN start", "*", '[SetUp "1"]\n[FEN "8/8/8/8/8/5k2/7P/7K w - - 0 1"]')}1. h4 Kg3 *`,
  },
} as const satisfies Record<string, PgnFixture>;

export const MALFORMED_PGN = `${headers("Malformed", "*")}1. e4 e5 2. ThisIsNotAMove *`;
