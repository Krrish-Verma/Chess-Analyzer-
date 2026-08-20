export type StockfishErrorCode =
  | "unsupported-webassembly"
  | "unsupported-worker"
  | "worker-load-failed"
  | "initialization-timeout"
  | "insufficient-memory"
  | "analysis-timeout"
  | "engine-busy"
  | "invalid-request"
  | "analysis-cancelled"
  | "engine-crashed";

const RECOVERY_MESSAGES: Record<StockfishErrorCode, string> = {
  "unsupported-webassembly":
    "This browser cannot run the WebAssembly chess engine. Update the browser or use a current Chrome, Edge, Firefox, or Safari release.",
  "unsupported-worker":
    "This browser cannot run the chess engine in a Web Worker. Update the browser and try again.",
  "worker-load-failed":
    "The engine could not load. Reload the page and check that content blockers allow same-origin worker and WASM files.",
  "initialization-timeout":
    "The engine took too long to start. Reload the page, close memory-heavy tabs, and try the Fast analysis mode.",
  "insufficient-memory":
    "The browser could not reserve enough memory for the engine. Close other tabs, lower the engine hash size, and try again.",
  "analysis-timeout":
    "The engine did not stop cleanly. Reload the analyzer and try a shallower analysis mode.",
  "engine-busy":
    "The engine is already analyzing another position. Cancel that analysis before starting a new one.",
  "invalid-request":
    "The engine request is invalid. Check the position and analysis settings, then try again.",
  "analysis-cancelled": "Analysis was cancelled.",
  "engine-crashed":
    "The chess engine stopped unexpectedly. Reload the page, lower the hash size, and try again.",
};

export class StockfishEngineError extends Error {
  readonly code: StockfishErrorCode;
  readonly cause?: unknown;
  readonly recoveryMessage: string;

  constructor(
    code: StockfishErrorCode,
    message?: string,
    options: { cause?: unknown; recoveryMessage?: string } = {},
  ) {
    super(message ?? RECOVERY_MESSAGES[code]);
    this.name = "StockfishEngineError";
    this.code = code;
    this.cause = options.cause;
    this.recoveryMessage = options.recoveryMessage ?? RECOVERY_MESSAGES[code];
  }
}

export class EnginePreemptedError extends Error {
  constructor(message = "Analysis was preempted by a higher-priority job.") {
    super(message);
    this.name = "EnginePreemptedError";
  }
}

export function getEngineRecoveryMessage(error: unknown): string {
  if (error instanceof StockfishEngineError) {
    return error.recoveryMessage;
  }

  return RECOVERY_MESSAGES["engine-crashed"];
}

export function isEngineCancellation(error: unknown): boolean {
  return (
    (error instanceof StockfishEngineError &&
      error.code === "analysis-cancelled") ||
    (typeof DOMException !== "undefined" &&
      error instanceof DOMException &&
      error.name === "AbortError")
  );
}

export function toStockfishError(
  error: unknown,
  fallbackCode: StockfishErrorCode = "engine-crashed",
): StockfishEngineError {
  if (error instanceof StockfishEngineError) {
    return error;
  }

  const message = error instanceof Error ? error.message : String(error);
  const lowerMessage = message.toLowerCase();
  const code =
    /out of memory|memory access|allocation|array buffer|wasm memory/.test(
      lowerMessage,
    )
      ? "insufficient-memory"
      : fallbackCode;

  return new StockfishEngineError(code, message || undefined, { cause: error });
}
