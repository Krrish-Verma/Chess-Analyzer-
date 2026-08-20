// @vitest-environment node

import { describe, expect, it } from "vitest";

import type { EngineSettings, PositionAnalysis } from "@/types";

import {
  analysisSatisfiesSettings,
  canonicalizeFenForAnalysis,
  compareAnalysisQuality,
  createAnalysisCacheKey,
  IndexedDbEngineAnalysisCache,
  isCachedAnalysisUsable,
  MemoryAnalysisCache,
} from "@/engine/analysis-cache";
import { STOCKFISH_ENGINE_IDENTITY } from "@/engine/stockfish-worker";

const FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const SETTINGS: EngineSettings = {
  depthTarget: 16,
  multiPv: 1,
  threads: 1,
  hashMb: 32,
};

function analysis(overrides: Partial<PositionAnalysis> = {}): PositionAnalysis {
  return {
    fen: FEN,
    engine: STOCKFISH_ENGINE_IDENTITY,
    settings: SETTINGS,
    completedDepth: 16,
    nodes: 10_000,
    elapsedMs: 100,
    principalVariations: [
      {
        rank: 1,
        score: { kind: "cp", whiteCp: 20, sideToMoveCp: 20 },
        movesUci: ["e2e4"],
        movesSan: ["e4"],
        depth: 16,
      },
    ],
    bestMoveUci: "e2e4",
    analyzedAt: 1000,
    status: "complete",
    ...overrides,
  };
}

describe("engine analysis cache", () => {
  it("normalizes the irrelevant fullmove number but retains the halfmove clock", () => {
    expect(canonicalizeFenForAnalysis(FEN.replace("0 1", "0 42"))).toBe(
      canonicalizeFenForAnalysis(FEN),
    );
    expect(canonicalizeFenForAnalysis(FEN.replace("0 1", "1 1"))).not.toBe(
      canonicalizeFenForAnalysis(FEN),
    );
  });

  it("keys by canonical FEN, engine identity, network, and settings", () => {
    const first = createAnalysisCacheKey(FEN, SETTINGS);
    expect(createAnalysisCacheKey(FEN.replace("0 1", "0 99"), SETTINGS)).toBe(
      first,
    );
    expect(createAnalysisCacheKey(FEN, { ...SETTINGS, multiPv: 2 })).not.toBe(
      first,
    );
    expect(
      createAnalysisCacheKey(FEN, SETTINGS, {
        ...STOCKFISH_ENGINE_IDENTITY,
        version: "different",
      }),
    ).not.toBe(first);
  });

  it("compares completion and actual search quality", () => {
    expect(
      compareAnalysisQuality(analysis(), analysis({ status: "analyzing" })),
    ).toBe(1);
    expect(
      compareAnalysisQuality(analysis({ completedDepth: 18 }), analysis()),
    ).toBe(1);
    expect(
      compareAnalysisQuality(analysis(), analysis({ completedDepth: 18 })),
    ).toBe(-1);
  });

  it("requires enough depth and principal variations", () => {
    expect(analysisSatisfiesSettings(analysis(), SETTINGS)).toBe(true);
    expect(
      analysisSatisfiesSettings(analysis(), { ...SETTINGS, depthTarget: 17 }),
    ).toBe(false);
    expect(
      analysisSatisfiesSettings(analysis(), { ...SETTINGS, multiPv: 2 }),
    ).toBe(false);
    expect(isCachedAnalysisUsable(analysis(), FEN, SETTINGS)).toBe(true);
    expect(
      isCachedAnalysisUsable(analysis(), FEN, SETTINGS, {
        ...STOCKFISH_ENGINE_IDENTITY,
        network: "another.nnue",
      }),
    ).toBe(false);
  });

  it("does not replace a deeper in-memory result with a weaker result", () => {
    const cache = new MemoryAnalysisCache();
    cache.set("position", analysis({ completedDepth: 20 }));
    cache.set("position", analysis({ completedDepth: 12, analyzedAt: 2000 }));
    expect(cache.get("position")?.completedDepth).toBe(20);
  });

  it("adapts the IndexedDB repository while enforcing the engine version", async () => {
    const saved: Array<{ key: string; value: PositionAnalysis }> = [];
    const repository = {
      getPositionAnalysis: async (_key: string, version?: string) => {
        expect(version).toBe(STOCKFISH_ENGINE_IDENTITY.version);
        return analysis();
      },
      savePositionAnalysis: async (key: string, value: PositionAnalysis) => {
        saved.push({ key, value });
      },
    };
    const cache = new IndexedDbEngineAnalysisCache(repository);
    await expect(cache.get("position")).resolves.toMatchObject({
      status: "complete",
    });
    await cache.set("position", analysis());
    expect(saved).toHaveLength(1);
    expect(saved[0].key).toBe("position");
  });
});
