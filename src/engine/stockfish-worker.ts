import type { EngineIdentity } from "@/types";

import { StockfishEngineError, toStockfishError } from "./errors";

export const STOCKFISH_DISTRIBUTION_VERSION = "18.0.8";
export const STOCKFISH_ENGINE_VERSION = "18";
/** Stable cache/UI-facing distribution version alias. */
export const ENGINE_VERSION = STOCKFISH_DISTRIBUTION_VERSION;
export const STOCKFISH_NETWORK = "nn-9067e33176e8.nnue";
export const STOCKFISH_BUILD = "lite-single";
export const STOCKFISH_WORKER_PATH = "/stockfish/stockfish-18-lite-single.js";
export const STOCKFISH_WASM_PATH = "/stockfish/stockfish-18-lite-single.wasm";

export const STOCKFISH_ENGINE_IDENTITY: EngineIdentity = Object.freeze({
  name: "Stockfish 18 Lite WASM",
  version: STOCKFISH_DISTRIBUTION_VERSION,
  network: STOCKFISH_NETWORK,
});

export type BrowserEngineCapabilities = {
  webAssembly: boolean;
  webWorker: boolean;
  sharedArrayBuffer: boolean;
  crossOriginIsolated: boolean;
  hardwareConcurrency: number;
  deviceMemoryGb?: number;
  /** This distributed engine is single-threaded even on thread-capable pages. */
  engineThreads: 1;
  recommendedHashMb: number;
  supported: boolean;
};

type NavigatorWithMemory = Navigator & { deviceMemory?: number };

export function detectBrowserEngineCapabilities(): BrowserEngineCapabilities {
  const browserNavigator =
    typeof navigator === "undefined"
      ? undefined
      : (navigator as NavigatorWithMemory);
  const deviceMemoryGb = browserNavigator?.deviceMemory;
  const hardwareConcurrency = Math.max(
    1,
    browserNavigator?.hardwareConcurrency ?? 1,
  );
  const webAssembly = typeof WebAssembly === "object";
  const webWorker = typeof Worker === "function";
  const sharedArrayBuffer = typeof SharedArrayBuffer === "function";
  const isolated =
    typeof globalThis.crossOriginIsolated === "boolean"
      ? globalThis.crossOriginIsolated
      : false;
  const recommendedHashMb =
    deviceMemoryGb !== undefined && deviceMemoryGb <= 2
      ? 8
      : deviceMemoryGb !== undefined && deviceMemoryGb <= 4
        ? 16
        : 32;

  return {
    webAssembly,
    webWorker,
    sharedArrayBuffer,
    crossOriginIsolated: isolated,
    hardwareConcurrency,
    ...(deviceMemoryGb === undefined ? {} : { deviceMemoryGb }),
    engineThreads: 1,
    recommendedHashMb,
    supported: webAssembly && webWorker,
  };
}

export function assertBrowserCanRunStockfish(
  capabilities = detectBrowserEngineCapabilities(),
): void {
  if (!capabilities.webAssembly) {
    throw new StockfishEngineError("unsupported-webassembly");
  }
  if (!capabilities.webWorker) {
    throw new StockfishEngineError("unsupported-worker");
  }
}

export function resolveStockfishWorkerPath(basePath = ""): string {
  const normalizedBasePath = basePath.trim().replace(/^\/+|\/+$/g, "");
  return normalizedBasePath
    ? `/${normalizedBasePath}${STOCKFISH_WORKER_PATH}`
    : STOCKFISH_WORKER_PATH;
}

export type StockfishWorkerMessageEvent = { data: unknown };
export type StockfishWorkerErrorEvent = {
  message?: string;
  error?: unknown;
  preventDefault?: () => void;
};

export interface StockfishWorkerLike {
  postMessage(message: string): void;
  terminate(): void;
  onmessage: ((event: StockfishWorkerMessageEvent) => void) | null;
  onerror: ((event: StockfishWorkerErrorEvent) => void) | null;
  onmessageerror: ((event: StockfishWorkerErrorEvent) => void) | null;
}

export type StockfishWorkerFactory = (url: string) => StockfishWorkerLike;

function defaultWorkerFactory(url: string): StockfishWorkerLike {
  return new Worker(url, {
    name: "openreview-stockfish-18-lite-single",
    type: "classic",
  }) as unknown as StockfishWorkerLike;
}

export type StockfishWorkerAdapterOptions = {
  workerUrl?: string;
  basePath?: string;
  workerFactory?: StockfishWorkerFactory;
  skipCapabilityCheck?: boolean;
};

export class StockfishWorkerAdapter {
  readonly workerUrl: string;
  readonly #workerFactory: StockfishWorkerFactory;
  readonly #skipCapabilityCheck: boolean;
  readonly #lineListeners = new Set<(line: string) => void>();
  readonly #errorListeners = new Set<(error: StockfishEngineError) => void>();
  #worker: StockfishWorkerLike | null = null;

  constructor(options: StockfishWorkerAdapterOptions = {}) {
    this.workerUrl =
      options.workerUrl ?? resolveStockfishWorkerPath(options.basePath);
    this.#workerFactory = options.workerFactory ?? defaultWorkerFactory;
    this.#skipCapabilityCheck = options.skipCapabilityCheck ?? false;
  }

  get started(): boolean {
    return this.#worker !== null;
  }

  start(): void {
    if (this.#worker) {
      return;
    }

    if (!this.#skipCapabilityCheck) {
      assertBrowserCanRunStockfish();
    }

    try {
      const worker = this.#workerFactory(this.workerUrl);
      worker.onmessage = (event) => this.#handleMessage(event.data);
      worker.onerror = (event) => {
        event.preventDefault?.();
        this.#handleError(event.error ?? event.message);
      };
      worker.onmessageerror = (event) => {
        this.#handleError(
          event.error ?? event.message ?? "Invalid engine worker message.",
        );
      };
      this.#worker = worker;
    } catch (error) {
      throw toStockfishError(error, "worker-load-failed");
    }
  }

  send(command: string): void {
    if (!this.#worker) {
      throw new StockfishEngineError(
        "worker-load-failed",
        "The Stockfish worker has not been started.",
      );
    }

    this.#worker.postMessage(command);
  }

  onLine(listener: (line: string) => void): () => void {
    this.#lineListeners.add(listener);
    return () => this.#lineListeners.delete(listener);
  }

  onError(listener: (error: StockfishEngineError) => void): () => void {
    this.#errorListeners.add(listener);
    return () => this.#errorListeners.delete(listener);
  }

  terminate(): void {
    const worker = this.#worker;
    this.#worker = null;
    if (!worker) {
      return;
    }

    worker.onmessage = null;
    worker.onerror = null;
    worker.onmessageerror = null;
    worker.terminate();
  }

  #handleMessage(data: unknown): void {
    if (typeof data !== "string") {
      return;
    }

    for (const line of data.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) {
        continue;
      }
      for (const listener of this.#lineListeners) {
        try {
          listener(trimmed);
        } catch {
          // One protocol observer must not block the engine client's observer.
        }
      }
    }
  }

  #handleError(error: unknown): void {
    const normalized = toStockfishError(error, "worker-load-failed");
    for (const listener of this.#errorListeners) {
      try {
        listener(normalized);
      } catch {
        // Preserve delivery to every error observer.
      }
    }
  }
}
