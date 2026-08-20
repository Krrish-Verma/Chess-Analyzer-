import { Chess } from "chess.js";

import type {
  EngineSettings,
  PositionAnalysis,
  PrincipalVariation,
} from "@/types";

import {
  StockfishEngineError,
  type StockfishErrorCode,
  toStockfishError,
} from "./errors";
import { convertPvToSanPrefix } from "./pv-converter";
import { normalizeUciScore, sideToMoveFromFen } from "./score-normalization";
import {
  STOCKFISH_ENGINE_IDENTITY,
  StockfishWorkerAdapter,
  type StockfishWorkerAdapterOptions,
} from "./stockfish-worker";
import { parseUciLine, type UciBestMove, type UciInfo } from "./uci-parser";

export type StockfishAnalysisRequest = {
  fen: string;
  settings: EngineSettings;
};

export type StockfishAnalysisOptions = {
  signal?: AbortSignal;
  onUpdate?: (analysis: PositionAnalysis) => void;
};

export type StockfishClientOptions = {
  adapter?: StockfishWorkerAdapter;
  worker?: StockfishWorkerAdapterOptions;
  initializationTimeoutMs?: number;
  readyTimeoutMs?: number;
  stopTimeoutMs?: number;
  updateThrottleMs?: number;
  now?: () => number;
};

type LineWaiter = {
  predicate: (line: string) => boolean;
  resolve: (line: string) => void;
  reject: (error: StockfishEngineError) => void;
  timeout: ReturnType<typeof setTimeout>;
};

type ActiveSearch = {
  request: StockfishAnalysisRequest;
  sideToMove: "white" | "black";
  requiredPvCount: number;
  startedAt: number;
  variations: Map<number, PrincipalVariation>;
  maxNodes: number;
  maxElapsedMs: number;
  cancelled: boolean;
  cancelCause?: unknown;
  resolve: (analysis: PositionAnalysis) => void;
  reject: (error: StockfishEngineError) => void;
  onUpdate?: (analysis: PositionAnalysis) => void;
  abortCleanup?: () => void;
  stopTimeout?: ReturnType<typeof setTimeout>;
  updateTimer?: ReturnType<typeof setTimeout>;
  lastUpdateAt: number;
  pendingUpdate?: PositionAnalysis;
};

const DEFAULT_SETTINGS: EngineSettings = {
  depthTarget: 16,
  multiPv: 1,
  threads: 1,
  hashMb: 32,
};

function assertIntegerInRange(
  name: string,
  value: number,
  minimum: number,
  maximum: number,
): void {
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new StockfishEngineError(
      "invalid-request",
      `${name} must be an integer between ${minimum} and ${maximum}.`,
    );
  }
}

/** Validates settings and applies the distributed build's one-thread limit. */
export function normalizeStockfishSettings(
  settings: EngineSettings,
): EngineSettings {
  const hasDepth = settings.depthTarget !== undefined;
  const hasMovetime = settings.movetimeMs !== undefined;
  if (hasDepth === hasMovetime) {
    throw new StockfishEngineError(
      "invalid-request",
      "Choose exactly one Stockfish limit: depthTarget or movetimeMs.",
    );
  }

  if (settings.depthTarget !== undefined) {
    assertIntegerInRange("depthTarget", settings.depthTarget, 1, 99);
  }
  if (settings.movetimeMs !== undefined) {
    assertIntegerInRange("movetimeMs", settings.movetimeMs, 1, 600_000);
  }
  assertIntegerInRange("multiPv", settings.multiPv, 1, 3);
  assertIntegerInRange("hashMb", settings.hashMb, 1, 512);
  assertIntegerInRange("threads", settings.threads, 1, 256);

  return {
    ...(settings.depthTarget === undefined
      ? {}
      : { depthTarget: settings.depthTarget }),
    ...(settings.movetimeMs === undefined
      ? {}
      : { movetimeMs: settings.movetimeMs }),
    multiPv: settings.multiPv,
    // stockfish-18-lite-single advertises min/max Threads = 1.
    threads: 1,
    hashMb: settings.hashMb,
  };
}

function makeGoCommand(settings: EngineSettings): string {
  return settings.depthTarget !== undefined
    ? `go depth ${settings.depthTarget}`
    : `go movetime ${settings.movetimeMs}`;
}

function validateAnalysisFen(fen: string): {
  fen: string;
  legalMoveCount: number;
} {
  const trimmed = fen.trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed)) {
    throw new StockfishEngineError(
      "invalid-request",
      "FEN contains invalid control characters.",
    );
  }
  try {
    const chess = new Chess(trimmed);
    return { fen: trimmed, legalMoveCount: chess.moves().length };
  } catch (error) {
    throw new StockfishEngineError(
      "invalid-request",
      "Stockfish requires a valid standard FEN.",
      {
        cause: error,
      },
    );
  }
}

function safelyNotify(
  listener: ((analysis: PositionAnalysis) => void) | undefined,
  analysis: PositionAnalysis,
): void {
  if (!listener) {
    return;
  }
  try {
    listener(analysis);
  } catch {
    // Consumer rendering errors must never kill the engine protocol loop.
  }
}

export class StockfishClient {
  readonly #adapter: StockfishWorkerAdapter;
  readonly #initializationTimeoutMs: number;
  readonly #readyTimeoutMs: number;
  readonly #stopTimeoutMs: number;
  readonly #updateThrottleMs: number;
  readonly #now: () => number;
  readonly #waiters = new Set<LineWaiter>();
  readonly #unsubscribeLine: () => void;
  readonly #unsubscribeError: () => void;
  #initializing: Promise<void> | null = null;
  #initialized = false;
  #disposed = false;
  #startingSearch = false;
  #active: ActiveSearch | null = null;
  #configuredSettings: EngineSettings | null = null;

  constructor(options: StockfishClientOptions = {}) {
    this.#adapter =
      options.adapter ?? new StockfishWorkerAdapter(options.worker);
    this.#initializationTimeoutMs = options.initializationTimeoutMs ?? 30_000;
    this.#readyTimeoutMs = options.readyTimeoutMs ?? 10_000;
    this.#stopTimeoutMs = options.stopTimeoutMs ?? 3_000;
    this.#updateThrottleMs = Math.max(0, options.updateThrottleMs ?? 100);
    this.#now = options.now ?? Date.now;
    this.#unsubscribeLine = this.#adapter.onLine((line) =>
      this.#handleLine(line),
    );
    this.#unsubscribeError = this.#adapter.onError((error) =>
      this.#handleWorkerError(error),
    );
  }

  get initialized(): boolean {
    return this.#initialized;
  }

  get analyzing(): boolean {
    return this.#active !== null || this.#startingSearch;
  }

  get workerUrl(): string {
    return this.#adapter.workerUrl;
  }

  async initialize(): Promise<void> {
    if (this.#disposed) {
      throw new StockfishEngineError(
        "engine-crashed",
        "The Stockfish client was disposed.",
      );
    }
    if (this.#initialized) {
      return;
    }
    if (this.#initializing) {
      return this.#initializing;
    }

    this.#initializing = this.#initializeProtocol();
    try {
      await this.#initializing;
      this.#initialized = true;
    } finally {
      this.#initializing = null;
    }
  }

  async #initializeProtocol(): Promise<void> {
    try {
      this.#adapter.start();
      const uciOk = this.#waitForLine(
        (line) => line === "uciok",
        this.#initializationTimeoutMs,
        "initialization-timeout",
      );
      this.#adapter.send("uci");
      await uciOk;

      this.#sendSettings(DEFAULT_SETTINGS);
      this.#configuredSettings = DEFAULT_SETTINGS;
      this.#adapter.send("ucinewgame");
      await this.#waitUntilReady();
    } catch (error) {
      this.#initialized = false;
      this.#configuredSettings = null;
      this.#adapter.terminate();
      throw toStockfishError(error, "worker-load-failed");
    }
  }

  async analyze(
    request: StockfishAnalysisRequest,
    options: StockfishAnalysisOptions = {},
  ): Promise<PositionAnalysis> {
    if (this.#active || this.#startingSearch) {
      throw new StockfishEngineError("engine-busy");
    }
    if (options.signal?.aborted) {
      throw new StockfishEngineError("analysis-cancelled", undefined, {
        cause: options.signal.reason,
      });
    }

    this.#startingSearch = true;
    try {
      const settings = normalizeStockfishSettings(request.settings);
      const validatedFen = validateAnalysisFen(request.fen);
      const { fen } = validatedFen;
      const normalizedRequest = { fen, settings };
      const sideToMove = sideToMoveFromFen(fen);
      await this.initialize();
      try {
        await this.#configureForSearch(settings);
      } catch (error) {
        this.#initialized = false;
        this.#configuredSettings = null;
        this.#adapter.terminate();
        throw error;
      }
      if (options.signal?.aborted) {
        throw new StockfishEngineError("analysis-cancelled", undefined, {
          cause: options.signal.reason,
        });
      }

      return await new Promise<PositionAnalysis>((resolve, reject) => {
        const active: ActiveSearch = {
          request: normalizedRequest,
          sideToMove,
          requiredPvCount: Math.min(
            settings.multiPv,
            validatedFen.legalMoveCount,
          ),
          startedAt: this.#now(),
          variations: new Map(),
          maxNodes: 0,
          maxElapsedMs: 0,
          cancelled: false,
          resolve,
          reject,
          ...(options.onUpdate ? { onUpdate: options.onUpdate } : {}),
          lastUpdateAt: Number.NEGATIVE_INFINITY,
        };

        if (options.signal) {
          const abort = () => this.#requestCancellation(options.signal?.reason);
          options.signal.addEventListener("abort", abort, { once: true });
          active.abortCleanup = () =>
            options.signal?.removeEventListener("abort", abort);
        }

        this.#active = active;
        this.#startingSearch = false;
        try {
          this.#adapter.send(`position fen ${fen}`);
          this.#adapter.send(makeGoCommand(settings));
        } catch (error) {
          this.#cleanupActive(active);
          this.#active = null;
          this.#initialized = false;
          this.#configuredSettings = null;
          this.#adapter.terminate();
          reject(toStockfishError(error, "engine-crashed"));
        }
      });
    } catch (error) {
      throw toStockfishError(error, "engine-crashed");
    } finally {
      this.#startingSearch = false;
    }
  }

  cancelActiveSearch(reason?: unknown): boolean {
    if (!this.#active) {
      return false;
    }
    this.#requestCancellation(reason);
    return true;
  }

  async newGame(): Promise<void> {
    if (this.analyzing) {
      throw new StockfishEngineError("engine-busy");
    }
    await this.initialize();
    this.#adapter.send("ucinewgame");
    await this.#waitUntilReady();
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    const error = new StockfishEngineError(
      "analysis-cancelled",
      "Analysis was cancelled because the engine client was disposed.",
    );
    this.#rejectWaiters(error);
    this.#failActive(error);
    this.#adapter.terminate();
    this.#unsubscribeLine();
    this.#unsubscribeError();
    this.#initialized = false;
  }

  async #configureForSearch(settings: EngineSettings): Promise<void> {
    const current = this.#configuredSettings;
    if (
      current &&
      current.hashMb === settings.hashMb &&
      current.threads === settings.threads &&
      current.multiPv === settings.multiPv
    ) {
      return;
    }

    this.#sendSettings(settings);
    await this.#waitUntilReady();
    this.#configuredSettings = settings;
  }

  #sendSettings(settings: EngineSettings): void {
    this.#adapter.send(`setoption name Hash value ${settings.hashMb}`);
    this.#adapter.send("setoption name Threads value 1");
    this.#adapter.send(`setoption name MultiPV value ${settings.multiPv}`);
  }

  async #waitUntilReady(): Promise<void> {
    const ready = this.#waitForLine(
      (line) => line === "readyok",
      this.#readyTimeoutMs,
      "initialization-timeout",
    );
    this.#adapter.send("isready");
    await ready;
  }

  #waitForLine(
    predicate: (line: string) => boolean,
    timeoutMs: number,
    timeoutCode: StockfishErrorCode,
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      const waiter: LineWaiter = {
        predicate,
        resolve: (line) => {
          clearTimeout(waiter.timeout);
          this.#waiters.delete(waiter);
          resolve(line);
        },
        reject: (error) => {
          clearTimeout(waiter.timeout);
          this.#waiters.delete(waiter);
          reject(error);
        },
        timeout: setTimeout(() => {
          waiter.reject(new StockfishEngineError(timeoutCode));
        }, timeoutMs),
      };
      this.#waiters.add(waiter);
    });
  }

  #handleLine(line: string): void {
    for (const waiter of [...this.#waiters]) {
      if (waiter.predicate(line)) {
        waiter.resolve(line);
      }
    }

    const active = this.#active;
    if (!active) {
      return;
    }

    const message = parseUciLine(line);
    if (message.type === "info") {
      this.#handleInfo(active, message);
    } else if (message.type === "bestmove") {
      this.#handleBestMove(active, message);
    }
  }

  #handleInfo(active: ActiveSearch, info: UciInfo): void {
    if (active !== this.#active) {
      return;
    }

    active.maxNodes = Math.max(active.maxNodes, info.nodes ?? 0);
    active.maxElapsedMs = Math.max(active.maxElapsedMs, info.timeMs ?? 0);

    if (info.score) {
      const rank = info.multipv ?? 1;
      const previous = active.variations.get(rank);
      const movesUci = info.pv ?? previous?.movesUci ?? [];
      const depth = info.depth ?? previous?.depth;

      if ((depth ?? 0) >= (previous?.depth ?? 0)) {
        const { movesSan } = convertPvToSanPrefix(active.request.fen, movesUci);
        active.variations.set(rank, {
          rank,
          score: normalizeUciScore(info.score, active.sideToMove),
          movesUci,
          movesSan,
          ...(depth === undefined ? {} : { depth }),
        });
      }
    }

    if (!active.cancelled && active.variations.size > 0) {
      this.#emitProgress(active, this.#snapshot(active, "analyzing"));
    }
  }

  #handleBestMove(active: ActiveSearch, bestMove: UciBestMove): void {
    if (active !== this.#active) {
      return;
    }

    const status = active.cancelled ? "cancelled" : "complete";
    const result = this.#snapshot(active, status, bestMove.move);
    this.#cleanupActive(active);
    this.#active = null;

    safelyNotify(active.onUpdate, result);
    if (active.cancelled) {
      active.reject(
        new StockfishEngineError("analysis-cancelled", undefined, {
          cause: active.cancelCause,
        }),
      );
    } else {
      active.resolve(result);
    }
  }

  #snapshot(
    active: ActiveSearch,
    status: PositionAnalysis["status"],
    bestMoveUci?: string,
  ): PositionAnalysis {
    const principalVariations = [...active.variations.values()]
      .sort((left, right) => left.rank - right.rank)
      .slice(0, active.request.settings.multiPv);
    const depths = principalVariations
      .map((variation) => variation.depth)
      .filter((depth): depth is number => depth !== undefined);
    const completedDepth =
      depths.length === 0
        ? 0
        : principalVariations.length >= active.requiredPvCount
          ? Math.min(...depths)
          : Math.max(...depths);

    return {
      fen: active.request.fen,
      engine: STOCKFISH_ENGINE_IDENTITY,
      settings: active.request.settings,
      completedDepth,
      ...(active.maxNodes > 0 ? { nodes: active.maxNodes } : {}),
      elapsedMs: Math.max(active.maxElapsedMs, this.#now() - active.startedAt),
      principalVariations,
      ...(bestMoveUci ? { bestMoveUci } : {}),
      analyzedAt: this.#now(),
      status,
    };
  }

  #emitProgress(active: ActiveSearch, analysis: PositionAnalysis): void {
    const now = this.#now();
    const waitMs = this.#updateThrottleMs - (now - active.lastUpdateAt);
    if (waitMs <= 0) {
      active.lastUpdateAt = now;
      active.pendingUpdate = undefined;
      safelyNotify(active.onUpdate, analysis);
      return;
    }

    active.pendingUpdate = analysis;
    if (active.updateTimer) {
      return;
    }
    active.updateTimer = setTimeout(() => {
      active.updateTimer = undefined;
      if (
        active !== this.#active ||
        !active.pendingUpdate ||
        active.cancelled
      ) {
        return;
      }
      const pending = active.pendingUpdate;
      active.pendingUpdate = undefined;
      active.lastUpdateAt = this.#now();
      safelyNotify(active.onUpdate, pending);
    }, waitMs);
  }

  #requestCancellation(reason?: unknown): void {
    const active = this.#active;
    if (!active || active.cancelled) {
      return;
    }
    active.cancelled = true;
    active.cancelCause = reason;
    if (active.updateTimer) {
      clearTimeout(active.updateTimer);
      active.updateTimer = undefined;
    }
    active.pendingUpdate = undefined;
    try {
      this.#adapter.send("stop");
    } catch (error) {
      const normalized = toStockfishError(error, "engine-crashed");
      this.#failActive(normalized);
      this.#initialized = false;
      this.#configuredSettings = null;
      this.#adapter.terminate();
      return;
    }
    active.stopTimeout = setTimeout(() => {
      if (active !== this.#active) {
        return;
      }
      const error = new StockfishEngineError("analysis-timeout");
      this.#failActive(error);
      this.#initialized = false;
      this.#configuredSettings = null;
      this.#adapter.terminate();
    }, this.#stopTimeoutMs);
  }

  #cleanupActive(active: ActiveSearch): void {
    active.abortCleanup?.();
    if (active.stopTimeout) {
      clearTimeout(active.stopTimeout);
    }
    if (active.updateTimer) {
      clearTimeout(active.updateTimer);
    }
  }

  #failActive(error: StockfishEngineError): void {
    const active = this.#active;
    if (!active) {
      return;
    }
    this.#cleanupActive(active);
    this.#active = null;
    active.reject(error);
  }

  #rejectWaiters(error: StockfishEngineError): void {
    for (const waiter of [...this.#waiters]) {
      waiter.reject(error);
    }
  }

  #handleWorkerError(error: StockfishEngineError): void {
    const normalized = toStockfishError(error, "engine-crashed");
    this.#initialized = false;
    this.#configuredSettings = null;
    this.#rejectWaiters(normalized);
    this.#failActive(normalized);
    this.#adapter.terminate();
  }
}
