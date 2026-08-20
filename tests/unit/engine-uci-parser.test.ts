// @vitest-environment node

import { describe, expect, it } from "vitest";

import { parseUciInfo, parseUciLine } from "@/engine/uci-parser";

describe("UCI parser", () => {
  it("parses progressive MultiPV centipawn output", () => {
    expect(
      parseUciLine(
        "info depth 18 seldepth 27 multipv 2 score cp -34 nodes 123456 nps 789000 hashfull 42 tbhits 3 time 156 pv e2e4 e7e5 g1f3",
      ),
    ).toEqual({
      type: "info",
      raw: "info depth 18 seldepth 27 multipv 2 score cp -34 nodes 123456 nps 789000 hashfull 42 tbhits 3 time 156 pv e2e4 e7e5 g1f3",
      depth: 18,
      seldepth: 27,
      multipv: 2,
      score: { kind: "cp", value: -34 },
      nodes: 123456,
      nps: 789000,
      hashfull: 42,
      tbhits: 3,
      timeMs: 156,
      pv: ["e2e4", "e7e5", "g1f3"],
    });
  });

  it("parses mate, bound, WDL, and current-move fields", () => {
    expect(
      parseUciInfo(
        "info depth 22 score mate -3 upperbound wdl 0 4 996 currmove h7h8q currmovenumber 7",
      ),
    ).toMatchObject({
      depth: 22,
      score: { kind: "mate", value: -3, bound: "upperbound" },
      wdl: [0, 4, 996],
      currmove: "h7h8q",
      currmovenumber: 7,
    });
  });

  it("parses protocol controls and bestmove/ponder", () => {
    expect(parseUciLine("uciok")).toEqual({ type: "uciok", raw: "uciok" });
    expect(parseUciLine("readyok")).toEqual({
      type: "readyok",
      raw: "readyok",
    });
    expect(parseUciLine("bestmove e2e4 ponder e7e5")).toEqual({
      type: "bestmove",
      raw: "bestmove e2e4 ponder e7e5",
      move: "e2e4",
      ponder: "e7e5",
    });
    expect(parseUciLine("bestmove (none)")).toEqual({
      type: "bestmove",
      raw: "bestmove (none)",
    });
  });

  it("preserves engine identity, option, string, and unknown lines", () => {
    expect(parseUciLine("id name Stockfish 18 Lite WASM")).toMatchObject({
      type: "id",
      field: "name",
      value: "Stockfish 18 Lite WASM",
    });
    expect(
      parseUciLine("option name Threads type spin default 1 min 1 max 1"),
    ).toMatchObject({
      type: "option",
    });
    expect(
      parseUciLine("info string NNUE evaluation using nn-test.nnue"),
    ).toMatchObject({
      type: "info",
      string: "NNUE evaluation using nn-test.nnue",
    });
    expect(parseUciLine("Stockfish 18 Lite WASM")).toEqual({
      type: "unknown",
      raw: "Stockfish 18 Lite WASM",
    });
  });
});
