import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";

import {
  PgnImportError,
  normalizeFenForAnalysis,
  normalizePgn,
  parsePgnGames,
  sha256,
} from "@/chess";
import { MALFORMED_PGN, PGN_FIXTURES } from "../fixtures";

describe("PGN normalization", () => {
  it("imports every legal development fixture with the expected position count", () => {
    for (const fixture of Object.values(PGN_FIXTURES)) {
      const game = normalizePgn(fixture.pgn);
      expect(game.moves, fixture.name).toHaveLength(fixture.expectedPlies);
      expect(game.moves[0]?.fenBefore, fixture.name).toBe(game.initialFen);
      game.moves.forEach((move, index) => {
        expect(move.ply).toBe(index + 1);
        if (index > 0)
          expect(move.fenBefore).toBe(game.moves[index - 1]?.fenAfter);
      });
    }
  });

  it("preserves exact source PGN while producing a stable identity", () => {
    const original = PGN_FIXTURES.comments.pgn;
    const whitespaceVariant = original.replace("1. e4", "1.   e4");
    const first = normalizePgn(original, {
      source: "chess.com",
      sourceUrl: "HTTPS://Chess.com/Game/123 ",
    });
    const second = normalizePgn(whitespaceVariant, {
      source: "chess.com",
      sourceUrl: "https://chess.com/game/123",
    });
    expect(first.pgn).toBe(original);
    expect(first.normalizedPgn).toBe(second.normalizedPgn);
    expect(first.id).toBe(second.id);
    expect(first.moves[0]?.clockSeconds).toBe(300);
    expect(first.moves[0]?.comment).toContain("Controls the center");
  });

  it("creates different IDs for different sources", () => {
    const pgn = PGN_FIXTURES.scholarsMate.pgn;
    expect(normalizePgn(pgn, { source: "pgn" }).id).not.toBe(
      normalizePgn(pgn, { source: "chess.com" }).id,
    );
  });

  it("reports the illegal token for malformed PGN", () => {
    expect.assertions(3);
    try {
      normalizePgn(MALFORMED_PGN);
    } catch (error) {
      expect(error).toBeInstanceOf(PgnImportError);
      expect((error as PgnImportError).code).toBe("illegal-move");
      expect((error as PgnImportError).failingMove).toContain("ThisIsNotAMove");
    }
  });

  it("rejects unsupported variants", () => {
    const pgn = PGN_FIXTURES.scholarsMate.pgn.replace(
      '[Result "1-0"]',
      '[Result "1-0"]\n[Variant "Chess960"]',
    );
    expect(() => normalizePgn(pgn)).toThrow(/not supported/i);
  });

  it("splits multi-game PGN files", () => {
    const games = parsePgnGames(
      `${PGN_FIXTURES.forcedMate.pgn}\n\n${PGN_FIXTURES.castling.pgn}`,
    );
    expect(games).toHaveLength(2);
    expect(games.map((game) => game.headers.Event)).toEqual([
      "Fool's mate",
      "Castling",
    ]);
  });
});

describe("stable hashes and FEN keys", () => {
  it("uses a standards-compatible SHA-256", () => {
    expect(sha256("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("ignores only the fullmove counter in analysis keys", () => {
    const first = "8/8/8/8/8/5k2/7P/7K w - - 7 14";
    const samePosition = "8/8/8/8/8/5k2/7P/7K w - - 7 99";
    const differentDrawClock = "8/8/8/8/8/5k2/7P/7K w - - 8 14";
    expect(normalizeFenForAnalysis(first)).toBe(
      normalizeFenForAnalysis(samePosition),
    );
    expect(normalizeFenForAnalysis(first)).not.toBe(
      normalizeFenForAnalysis(differentDrawClock),
    );
  });

  it("the terminal fixtures reach their verified board states", () => {
    for (const [key, expected] of [
      ["scholarsMate", "checkmate"],
      ["stalemate", "stalemate"],
      ["threefold", "threefold"],
    ] as const) {
      const chess = new Chess();
      chess.loadPgn(PGN_FIXTURES[key].pgn);
      expect(
        expected === "checkmate"
          ? chess.isCheckmate()
          : expected === "stalemate"
            ? chess.isStalemate()
            : chess.isThreefoldRepetition(),
      ).toBe(true);
    }
  });
});
