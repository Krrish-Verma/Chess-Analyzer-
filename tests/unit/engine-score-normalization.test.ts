// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  normalizeCentipawnScore,
  normalizeMateScore,
  normalizeUciScore,
  sideToMoveFromFen,
} from "@/engine/score-normalization";

describe("Stockfish score normalization", () => {
  it("keeps a White-to-move centipawn score White-positive", () => {
    expect(normalizeCentipawnScore(73, "white")).toEqual({
      kind: "cp",
      sideToMoveCp: 73,
      whiteCp: 73,
    });
    expect(normalizeCentipawnScore(-21, "white").whiteCp).toBe(-21);
  });

  it("inverts a Black-to-move centipawn score for the UI", () => {
    expect(normalizeCentipawnScore(73, "black")).toEqual({
      kind: "cp",
      sideToMoveCp: 73,
      whiteCp: -73,
    });
    expect(normalizeCentipawnScore(-21, "black").whiteCp).toBe(21);
  });

  it("normalizes mate scores without losing the side-to-move value", () => {
    expect(normalizeMateScore(3, "black")).toEqual({
      kind: "mate",
      sideToMoveMate: 3,
      whiteMate: -3,
    });
    expect(normalizeUciScore({ kind: "mate", value: -2 }, "black")).toEqual({
      kind: "mate",
      sideToMoveMate: -2,
      whiteMate: 2,
    });
  });

  it("avoids negative zero and rejects invalid numeric scores", () => {
    expect(Object.is(normalizeCentipawnScore(0, "black").whiteCp, -0)).toBe(
      false,
    );
    expect(() => normalizeCentipawnScore(Number.NaN, "white")).toThrow(
      TypeError,
    );
    expect(() => normalizeMateScore(1.5, "white")).toThrow(TypeError);
  });

  it("reads the root side to move from FEN", () => {
    expect(sideToMoveFromFen("8/8/8/8/8/8/4K3/7k w - - 0 1")).toBe("white");
    expect(sideToMoveFromFen("8/8/8/8/8/8/4K3/7k b - - 0 1")).toBe("black");
    expect(() => sideToMoveFromFen("not a fen")).toThrow(TypeError);
  });
});
