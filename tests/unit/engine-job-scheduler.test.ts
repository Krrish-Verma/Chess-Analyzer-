// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

import type { EngineJob, PositionAnalysis } from "@/types";

import { StockfishEngineError } from "@/engine/errors";
import {
  createAnalysisCacheKey,
  MemoryAnalysisCache,
} from "@/engine/analysis-cache";
import {
  EngineJobScheduler,
  engineSettingsForJob,
  type EngineAnalysisRunner,
  type EngineSchedulerEvent,
} from "@/engine/job-scheduler";
import type {
  StockfishAnalysisOptions,
  StockfishAnalysisRequest,
} from "@/engine/stockfish-client";
import { STOCKFISH_ENGINE_IDENTITY } from "@/engine/stockfish-worker";

const FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

type PendingCall = {
  request: StockfishAnalysisRequest;
  options?: StockfishAnalysisOptions;
  resolve: (analysis: PositionAnalysis) => void;
  reject: (error: unknown) => void;
};

function resultFor(call: PendingCall): PositionAnalysis {
  const depth = call.request.settings.depthTarget ?? 8;
  return {
    fen: call.request.fen,
    engine: STOCKFISH_ENGINE_IDENTITY,
    settings: call.request.settings,
    completedDepth: depth,
    nodes: 1000,
    elapsedMs: 25,
    principalVariations: [
      {
        rank: 1,
        score: { kind: "cp", whiteCp: 15, sideToMoveCp: 15 },
        movesUci: ["e2e4"],
        movesSan: ["e4"],
        depth,
      },
    ],
    bestMoveUci: "e2e4",
    analyzedAt: Date.now(),
    status: "complete",
  };
}

class ControlledRunner implements EngineAnalysisRunner {
  readonly calls: PendingCall[] = [];
  disposed = false;

  analyze(
    request: StockfishAnalysisRequest,
    options?: StockfishAnalysisOptions,
  ): Promise<PositionAnalysis> {
    return new Promise((resolve, reject) => {
      const call = { request, options, resolve, reject };
      this.calls.push(call);
      options?.signal?.addEventListener(
        "abort",
        () => reject(new StockfishEngineError("analysis-cancelled")),
        { once: true },
      );
    });
  }

  complete(index: number): void {
    const call = this.calls[index];
    call.options?.onUpdate?.({ ...resultFor(call), status: "analyzing" });
    call.resolve(resultFor(call));
  }

  dispose(): void {
    this.disposed = true;
  }
}

function job(
  id: string,
  purpose: EngineJob["purpose"],
  priority = 0,
): EngineJob {
  return {
    id,
    fen: FEN,
    purpose,
    priority,
    depth: purpose === "interactive" ? 16 : 13,
    multiPv: 1,
    hashMb: 16,
    requestedAt: Date.now(),
  };
}

describe("engine priority scheduler", () => {
  it("preempts and later resumes a background job for interactive analysis", async () => {
    const runner = new ControlledRunner();
    const scheduler = new EngineJobScheduler(runner);
    const background = scheduler.enqueue(
      job("background", "game-fast-pass", 999_999),
    );
    const events: EngineSchedulerEvent["type"][] = [];
    background.subscribe((event) => events.push(event.type));
    await vi.waitFor(() => expect(runner.calls).toHaveLength(1));

    const interactive = scheduler.enqueue(
      job("interactive", "interactive", -999_999),
    );
    await vi.waitFor(() => expect(runner.calls).toHaveLength(2));
    expect(events).toContain("preempted");
    expect(runner.calls[0].options?.signal?.aborted).toBe(true);

    runner.complete(1);
    await expect(interactive.promise).resolves.toMatchObject({
      status: "complete",
    });
    await vi.waitFor(() => expect(runner.calls).toHaveLength(3));

    runner.complete(2);
    await expect(background.promise).resolves.toMatchObject({
      completedDepth: 13,
    });
    expect(events.filter((event) => event === "running")).toHaveLength(2);
    expect(events).toContain("progress");
    await scheduler.onIdle();
    scheduler.dispose();
  });

  it("pauses background work while allowing interactive work", async () => {
    const runner = new ControlledRunner();
    const scheduler = new EngineJobScheduler(runner);
    scheduler.pauseBackground();
    const background = scheduler.enqueue(job("paused", "game-deep-pass"));
    await Promise.resolve();
    expect(runner.calls).toHaveLength(0);

    const interactive = scheduler.enqueue(job("live", "interactive"));
    await vi.waitFor(() => expect(runner.calls).toHaveLength(1));
    runner.complete(0);
    await interactive.promise;
    expect(runner.calls).toHaveLength(1);

    scheduler.resumeBackground();
    await vi.waitFor(() => expect(runner.calls).toHaveLength(2));
    runner.complete(1);
    await background.promise;
    scheduler.dispose();
  });

  it("cancels queued work and reports a recoverable cancellation", async () => {
    const runner = new ControlledRunner();
    const scheduler = new EngineJobScheduler(runner);
    scheduler.pauseBackground();
    const handle = scheduler.enqueue(job("cancel-me", "game-fast-pass"));
    expect(handle.cancel("user request")).toBe(true);
    await expect(handle.promise).rejects.toMatchObject({
      code: "analysis-cancelled",
    });
    expect(handle.getState()).toBe("cancelled");
    expect(runner.calls).toHaveLength(0);
    scheduler.dispose();
  });

  it("rejects duplicate live job IDs", () => {
    const runner = new ControlledRunner();
    const scheduler = new EngineJobScheduler(runner);
    scheduler.pauseBackground();
    const first = scheduler.enqueue(job("same", "game-fast-pass"));
    void first.promise.catch(() => undefined);
    expect(() => scheduler.enqueue(job("same", "game-fast-pass"))).toThrow(
      StockfishEngineError,
    );
    scheduler.dispose();
  });

  it("serves a sufficient finished position from cache without starting the worker", async () => {
    const runner = new ControlledRunner();
    const cache = new MemoryAnalysisCache();
    const cachedJob = job("cached", "game-fast-pass");
    const settings = engineSettingsForJob(cachedJob);
    const syntheticCall = { request: { fen: FEN, settings } } as PendingCall;
    const cached = resultFor(syntheticCall);
    cache.set(createAnalysisCacheKey(FEN, settings), cached);
    const scheduler = new EngineJobScheduler(runner, { cache });
    const handle = scheduler.enqueue(cachedJob);
    const events: EngineSchedulerEvent["type"][] = [];
    handle.subscribe((event) => events.push(event.type));

    await expect(handle.promise).resolves.toBe(cached);
    expect(runner.calls).toHaveLength(0);
    expect(events).toContain("cache-hit");
    scheduler.dispose();
  });

  it("rejects an invalid FEN without wedging the queue", async () => {
    const runner = new ControlledRunner();
    const scheduler = new EngineJobScheduler(runner);
    const invalid = scheduler.enqueue({
      ...job("invalid", "interactive"),
      fen: "not a fen",
    });
    await expect(invalid.promise).rejects.toMatchObject({
      code: "invalid-request",
    });
    expect(invalid.getState()).toBe("failed");
    expect(runner.calls).toHaveLength(0);
    await scheduler.onIdle();
    scheduler.dispose();
  });

  it("rejects new work after disposal so owners must create a fresh scheduler", () => {
    const runner = new ControlledRunner();
    const scheduler = new EngineJobScheduler(runner);

    scheduler.dispose();

    expect(runner.disposed).toBe(true);
    expect(() => scheduler.enqueue(job("too-late", "interactive"))).toThrow(
      expect.objectContaining({ code: "engine-crashed" }),
    );
  });
});
