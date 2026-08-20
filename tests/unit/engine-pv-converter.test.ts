// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  convertPvToSan,
  convertPvToSanPrefix,
  parseUciMove,
  PvConversionError,
} from "@/engine/pv-converter";

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

describe("UCI principal variation conversion", () => {
  it("replays a PV through chess.js to produce SAN", () => {
    expect(convertPvToSan(START_FEN, ["e2e4", "e7e5", "g1f3", "b8c6"])).toEqual(
      ["e4", "e5", "Nf3", "Nc6"],
    );
  });

  it("handles castling and promotion SAN", () => {
    expect(
      convertPvToSan("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1", ["e1g1", "e8c8"]),
    ).toEqual(["O-O", "O-O-O"]);
    expect(convertPvToSan("7k/P7/8/8/8/8/8/7K w - - 0 1", ["a7a8q"])).toEqual([
      "a8=Q+",
    ]);
  });

  it("parses underpromotions", () => {
    expect(parseUciMove("a7a8n")).toEqual({
      from: "a7",
      to: "a8",
      promotion: "n",
    });
  });

  it("reports the exact illegal PV move", () => {
    expect(() => convertPvToSan(START_FEN, ["e2e4", "e7e4"])).toThrow(
      PvConversionError,
    );
    try {
      convertPvToSan(START_FEN, ["e2e4", "e7e4"]);
    } catch (error) {
      expect(error).toMatchObject({ moveIndex: 1, moveUci: "e7e4" });
    }
  });

  it("can retain the legal prefix of a racing/truncated engine update", () => {
    expect(convertPvToSanPrefix(START_FEN, ["e2e4", "e7e5", "bad"])).toEqual({
      movesSan: ["e4", "e5"],
      complete: false,
    });
  });
});
