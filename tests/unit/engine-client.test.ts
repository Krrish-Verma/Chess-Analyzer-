// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

import { StockfishClient } from "@/engine/stockfish-client";
import {
  assertBrowserCanRunStockfish,
  resolveStockfishWorkerPath,
  StockfishWorkerAdapter,
  type StockfishWorkerLike,
} from "@/engine/stockfish-worker";

class ProtocolWorker implements StockfishWorkerLike {
  readonly commands: string[] = [];
  onmessage: StockfishWorkerLike["onmessage"] = null;
  onerror: StockfishWorkerLike["onerror"] = null;
  onmessageerror: StockfishWorkerLike["onmessageerror"] = null;
  terminated = false;
  holdSearch = false;

  postMessage(command: string): void {
    this.commands.push(command);
    if (command === "uci") {
      this.emit("id name Stockfish 18 Lite WASM");
      this.emit("option name Threads type spin default 1 min 1 max 1");
      this.emit("uciok");
    } else if (command === "isready") {
      this.emit("readyok");
    } else if (command.startsWith("go ") && !this.holdSearch) {
      this.emit(
        "info depth 8 seldepth 11 multipv 1 score cp 40 nodes 5000 nps 100000 time 50 pv e7e5 g1f3",
      );
      this.emit("bestmove e7e5 ponder g1f3");
    } else if (command === "stop") {
      this.emit("bestmove e7e5");
    }
  }

  terminate(): void {
    this.terminated = true;
  }

  emit(line: string): void {
    queueMicrotask(() => this.onmessage?.({ data: line }));
  }
}

function createHarness(worker = new ProtocolWorker()) {
  const factory = vi.fn(() => worker);
  const adapter = new StockfishWorkerAdapter({
    workerFactory: factory,
    skipCapabilityCheck: true,
  });
  const client = new StockfishClient({ adapter, updateThrottleMs: 0 });
  return { worker, factory, adapter, client };
}

describe("Stockfish worker adapter and client", () => {
  it("reports actionable unsupported-browser capability errors", () => {
    const baseline = {
      webAssembly: true,
      webWorker: true,
      sharedArrayBuffer: false,
      crossOriginIsolated: false,
      hardwareConcurrency: 1,
      engineThreads: 1 as const,
      recommendedHashMb: 8,
      supported: true,
    };
    try {
      assertBrowserCanRunStockfish({
        ...baseline,
        webAssembly: false,
        supported: false,
      });
    } catch (error) {
      expect(error).toMatchObject({ code: "unsupported-webassembly" });
    }
    try {
      assertBrowserCanRunStockfish({
        ...baseline,
        webWorker: false,
        supported: false,
      });
    } catch (error) {
      expect(error).toMatchObject({ code: "unsupported-worker" });
    }
  });

  it("resolves public paths for root and basePath deployments", () => {
    expect(resolveStockfishWorkerPath()).toBe(
      "/stockfish/stockfish-18-lite-single.js",
    );
    expect(resolveStockfishWorkerPath("/chess/")).toBe(
      "/chess/stockfish/stockfish-18-lite-single.js",
    );
  });

  it("runs the UCI handshake and produces real-shape progressive analysis", async () => {
    const { worker, factory, client } = createHarness();
    const updates: number[] = [];
    const fen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1";

    const result = await client.analyze(
      {
        fen,
        settings: { depthTarget: 8, multiPv: 1, threads: 8, hashMb: 32 },
      },
      { onUpdate: (update) => updates.push(update.completedDepth) },
    );

    expect(factory).toHaveBeenCalledWith(
      "/stockfish/stockfish-18-lite-single.js",
    );
    expect(worker.commands).toEqual(
      expect.arrayContaining([
        "uci",
        "setoption name Hash value 32",
        "setoption name Threads value 1",
        "setoption name MultiPV value 1",
        "ucinewgame",
        "isready",
        `position fen ${fen}`,
        "go depth 8",
      ]),
    );
    expect(result).toMatchObject({
      fen,
      completedDepth: 8,
      bestMoveUci: "e7e5",
      status: "complete",
      settings: { depthTarget: 8, multiPv: 1, threads: 1, hashMb: 32 },
      principalVariations: [
        {
          rank: 1,
          score: { kind: "cp", sideToMoveCp: 40, whiteCp: -40 },
          movesUci: ["e7e5", "g1f3"],
          movesSan: ["e5", "Nf3"],
        },
      ],
    });
    expect(updates).toContain(8);
    client.dispose();
  });

  it("stops an active search when its AbortSignal fires", async () => {
    const worker = new ProtocolWorker();
    worker.holdSearch = true;
    const { client } = createHarness(worker);
    const controller = new AbortController();
    const result = client.analyze(
      {
        fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
        settings: { movetimeMs: 1000, multiPv: 1, threads: 1, hashMb: 16 },
      },
      { signal: controller.signal },
    );

    await vi.waitFor(() =>
      expect(worker.commands).toContain("go movetime 1000"),
    );
    controller.abort("position changed");

    await expect(result).rejects.toMatchObject({
      code: "analysis-cancelled",
    });
    expect(worker.commands).toContain("stop");
    client.dispose();
  });
});
