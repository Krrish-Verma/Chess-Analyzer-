import type {
  EngineIdentity,
  EngineJob,
  EngineJobPurpose,
  EngineSettings,
  PositionAnalysis,
} from "@/types";

import {
  createAnalysisCacheKey,
  isCachedAnalysisUsable,
  MemoryAnalysisCache,
  type EngineAnalysisCache,
} from "./analysis-cache";
import {
  EnginePreemptedError,
  StockfishEngineError,
  toStockfishError,
} from "./errors";
import {
  normalizeStockfishSettings,
  StockfishClient,
  type StockfishAnalysisOptions,
  type StockfishAnalysisRequest,
} from "./stockfish-client";
import { STOCKFISH_ENGINE_IDENTITY } from "./stockfish-worker";

export type EngineJobState =
  "queued" | "running" | "preempted" | "completed" | "cancelled" | "failed";

export type EngineSchedulerEvent = {
  type: EngineJobState | "cache-hit" | "progress";
  jobId: string;
  job: EngineJob;
  analysis?: PositionAnalysis;
  error?: StockfishEngineError;
};

export type EngineJobSubscription = (event: EngineSchedulerEvent) => void;

export type ScheduledEngineJob = {
  id: string;
  promise: Promise<PositionAnalysis>;
  cancel: (reason?: unknown) => boolean;
  subscribe: (listener: EngineJobSubscription) => () => void;
  getState: () => EngineJobState;
};

export interface EngineAnalysisRunner {
  analyze(
    request: StockfishAnalysisRequest,
    options?: StockfishAnalysisOptions,
  ): Promise<PositionAnalysis>;
  dispose?(): void;
}

export type EngineJobSchedulerOptions = {
  cache?: EngineAnalysisCache;
  engine?: EngineIdentity;
  now?: () => number;
};

type QueueEntry = {
  job: EngineJob;
  state: EngineJobState;
  sequence: number;
  effectivePriority: number;
  promise: Promise<PositionAnalysis>;
  resolve: (analysis: PositionAnalysis) => void;
  reject: (error: StockfishEngineError) => void;
  listeners: Set<EngineJobSubscription>;
  lastEvent: EngineSchedulerEvent;
  controller?: AbortController;
  externalAbortCleanup?: () => void;
  cancelled: boolean;
  cancelReason?: unknown;
  preempted: boolean;
};

const PURPOSE_BAND: Record<EngineJobPurpose, number> = {
  interactive: 4,
  "classification-verification": 3,
  "game-deep-pass": 2,
  "game-fast-pass": 1,
};

const DEFAULT_DEPTH: Record<EngineJobPurpose, number> = {
  interactive: 16,
  "classification-verification": 18,
  "game-deep-pass": 20,
  "game-fast-pass": 13,
};

function effectivePriority(job: EngineJob): number {
  // A purpose band is intentionally larger than any reasonable user priority:
  // interactive work must always precede background review work.
  const boundedPriority = Math.max(-999_999, Math.min(999_999, job.priority));
  return PURPOSE_BAND[job.purpose] * 2_000_000 + boundedPriority;
}

export function engineSettingsForJob(job: EngineJob): EngineSettings {
  return {
    ...(job.depth === undefined && job.movetimeMs === undefined
      ? { depthTarget: DEFAULT_DEPTH[job.purpose] }
      : {}),
    ...(job.depth === undefined ? {} : { depthTarget: job.depth }),
    ...(job.movetimeMs === undefined ? {} : { movetimeMs: job.movetimeMs }),
    multiPv: job.multiPv,
    // The selected Stockfish build exposes Threads min/max 1.
    threads: 1,
    hashMb: job.hashMb,
  };
}

function notify(entry: QueueEntry, event: EngineSchedulerEvent): void {
  entry.lastEvent = event;
  for (const listener of entry.listeners) {
    try {
      listener(event);
    } catch {
      // A subscriber must not corrupt queue state or block other subscribers.
    }
  }
}

function cancellationError(reason?: unknown): StockfishEngineError {
  return new StockfishEngineError("analysis-cancelled", undefined, {
    cause: reason,
  });
}

export class EngineJobScheduler {
  readonly #runner: EngineAnalysisRunner;
  readonly #cache: EngineAnalysisCache;
  readonly #engine: EngineIdentity;
  readonly #now: () => number;
  readonly #entries = new Map<string, QueueEntry>();
  readonly #idleWaiters = new Set<() => void>();
  #sequence = 0;
  #running: QueueEntry | null = null;
  #pumping = false;
  #backgroundPaused = false;
  #disposed = false;

  constructor(
    runner: EngineAnalysisRunner = new StockfishClient(),
    options: EngineJobSchedulerOptions = {},
  ) {
    this.#runner = runner;
    this.#cache = options.cache ?? new MemoryAnalysisCache();
    this.#engine = options.engine ?? STOCKFISH_ENGINE_IDENTITY;
    this.#now = options.now ?? Date.now;
  }

  get size(): number {
    return this.#entries.size;
  }

  get activeJobId(): string | undefined {
    return this.#running?.job.id;
  }

  get backgroundPaused(): boolean {
    return this.#backgroundPaused;
  }

  enqueue(job: EngineJob): ScheduledEngineJob {
    if (this.#disposed) {
      throw new StockfishEngineError(
        "engine-crashed",
        "The engine scheduler was disposed.",
      );
    }
    if (this.#entries.has(job.id)) {
      throw new StockfishEngineError(
        "invalid-request",
        `An engine job with id ${job.id} is already queued or running.`,
      );
    }
    if (!Number.isFinite(job.priority)) {
      throw new StockfishEngineError(
        "invalid-request",
        "Engine job priority must be finite.",
      );
    }

    let resolvePromise!: (analysis: PositionAnalysis) => void;
    let rejectPromise!: (error: StockfishEngineError) => void;
    const promise = new Promise<PositionAnalysis>((resolve, reject) => {
      resolvePromise = resolve;
      rejectPromise = reject;
    });
    const entry: QueueEntry = {
      job: { ...job, requestedAt: job.requestedAt || this.#now() },
      state: "queued" as const,
      sequence: this.#sequence++,
      effectivePriority: effectivePriority(job),
      promise,
      resolve: resolvePromise,
      reject: rejectPromise,
      listeners: new Set<EngineJobSubscription>(),
      lastEvent: undefined as unknown as EngineSchedulerEvent,
      cancelled: false,
      preempted: false,
    };
    entry.lastEvent = { type: "queued", jobId: job.id, job: entry.job };
    this.#entries.set(job.id, entry);

    if (job.abortSignal) {
      const abort = () => this.cancel(job.id, job.abortSignal?.reason);
      if (job.abortSignal.aborted) {
        queueMicrotask(abort);
      } else {
        job.abortSignal.addEventListener("abort", abort, { once: true });
        entry.externalAbortCleanup = () =>
          job.abortSignal?.removeEventListener("abort", abort);
      }
    }

    if (
      job.purpose === "interactive" &&
      this.#running &&
      this.#running.job.purpose !== "interactive"
    ) {
      this.#preempt(this.#running);
    }

    void this.#pump();

    return {
      id: job.id,
      promise,
      cancel: (reason) => this.cancel(job.id, reason),
      subscribe: (listener) => {
        entry.listeners.add(listener);
        listener(entry.lastEvent);
        return () => entry.listeners.delete(listener);
      },
      getState: () => entry.state,
    };
  }

  schedule(job: EngineJob): Promise<PositionAnalysis> {
    return this.enqueue(job).promise;
  }

  subscribe(jobId: string, listener: EngineJobSubscription): () => void {
    const entry = this.#entries.get(jobId);
    if (!entry) {
      return () => undefined;
    }
    entry.listeners.add(listener);
    listener(entry.lastEvent);
    return () => entry.listeners.delete(listener);
  }

  cancel(jobId: string, reason?: unknown): boolean {
    const entry = this.#entries.get(jobId);
    if (!entry || entry.state === "completed" || entry.state === "failed") {
      return false;
    }

    entry.cancelled = true;
    entry.cancelReason = reason;
    if (entry === this.#running) {
      entry.controller?.abort(reason);
    } else {
      this.#settleCancelled(entry);
      void this.#pump();
    }
    return true;
  }

  cancelPurpose(purpose: EngineJobPurpose, reason?: unknown): number {
    const matches = [...this.#entries.values()].filter(
      (entry) => entry.job.purpose === purpose,
    );
    for (const entry of matches) {
      this.cancel(entry.job.id, reason);
    }
    return matches.length;
  }

  pauseBackground(): void {
    this.#backgroundPaused = true;
    if (this.#running && this.#isBackground(this.#running.job)) {
      this.#preempt(this.#running);
    }
  }

  resumeBackground(): void {
    if (!this.#backgroundPaused) {
      return;
    }
    this.#backgroundPaused = false;
    void this.#pump();
  }

  onIdle(): Promise<void> {
    if (this.#entries.size === 0 && !this.#running) {
      return Promise.resolve();
    }
    return new Promise((resolve) => this.#idleWaiters.add(resolve));
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    for (const entry of [...this.#entries.values()]) {
      this.cancel(entry.job.id, "Scheduler disposed");
    }
    this.#runner.dispose?.();
    this.#resolveIdleIfNeeded();
  }

  async #pump(): Promise<void> {
    if (this.#pumping || this.#disposed) {
      return;
    }
    this.#pumping = true;
    try {
      while (!this.#disposed) {
        const entry = this.#nextEntry();
        if (!entry) {
          break;
        }
        await this.#run(entry);
      }
    } finally {
      this.#pumping = false;
      this.#resolveIdleIfNeeded();
    }
  }

  #nextEntry(): QueueEntry | undefined {
    return [...this.#entries.values()]
      .filter(
        (entry) =>
          entry.state === "queued" &&
          !entry.cancelled &&
          (!this.#backgroundPaused || !this.#isBackground(entry.job)),
      )
      .sort(
        (left, right) =>
          right.effectivePriority - left.effectivePriority ||
          left.job.requestedAt - right.job.requestedAt ||
          left.sequence - right.sequence,
      )[0];
  }

  async #run(entry: QueueEntry): Promise<void> {
    let settings: EngineSettings;
    let cacheKey: string;
    try {
      settings = normalizeStockfishSettings(engineSettingsForJob(entry.job));
      cacheKey = createAnalysisCacheKey(entry.job.fen, settings, this.#engine);
    } catch (error) {
      const normalized = toStockfishError(error, "invalid-request");
      entry.state = "failed";
      notify(entry, {
        type: "failed",
        jobId: entry.job.id,
        job: entry.job,
        error: normalized,
      });
      entry.reject(normalized);
      this.#removeEntry(entry);
      return;
    }

    try {
      const cached = await this.#cache.get(cacheKey);
      if (
        !this.#entries.has(entry.job.id) ||
        entry.cancelled ||
        this.#disposed
      ) {
        return;
      }
      if (
        cached &&
        isCachedAnalysisUsable(cached, entry.job.fen, settings, this.#engine)
      ) {
        entry.state = "completed";
        notify(entry, {
          type: "cache-hit",
          jobId: entry.job.id,
          job: entry.job,
          analysis: cached,
        });
        entry.resolve(cached);
        this.#removeEntry(entry);
        return;
      }
    } catch {
      // Cache corruption/unavailability must not prevent fresh local analysis.
    }

    if (entry.cancelled || this.#disposed) {
      this.#settleCancelled(entry);
      return;
    }
    if (this.#backgroundPaused && this.#isBackground(entry.job)) {
      return;
    }

    entry.state = "running";
    entry.preempted = false;
    entry.controller = new AbortController();
    this.#running = entry;
    notify(entry, { type: "running", jobId: entry.job.id, job: entry.job });

    try {
      const analysis = await this.#runner.analyze(
        { fen: entry.job.fen, settings },
        {
          signal: entry.controller.signal,
          onUpdate: (update) => {
            if (entry.state === "running" && !entry.cancelled) {
              notify(entry, {
                type: "progress",
                jobId: entry.job.id,
                job: entry.job,
                analysis: update,
              });
            }
          },
        },
      );

      if (entry.cancelled || this.#disposed) {
        this.#settleCancelled(entry);
        return;
      }

      // The CPU-intensive search is over. Do not report this entry as the
      // preemptible active search while its small persistence write finishes.
      if (this.#running === entry) {
        this.#running = null;
      }
      entry.controller = undefined;
      try {
        await this.#cache.set(cacheKey, analysis);
      } catch {
        // A successful engine result remains valid even when persistence fails.
      }
      if (!this.#entries.has(entry.job.id)) {
        return;
      }
      if (entry.cancelled || this.#disposed) {
        this.#settleCancelled(entry);
        return;
      }
      entry.state = "completed";
      notify(entry, {
        type: "completed",
        jobId: entry.job.id,
        job: entry.job,
        analysis,
      });
      entry.resolve(analysis);
      this.#removeEntry(entry);
    } catch (error) {
      if (entry.preempted && !entry.cancelled && !this.#disposed) {
        entry.state = "queued";
        entry.preempted = false;
        entry.controller = undefined;
        notify(entry, { type: "queued", jobId: entry.job.id, job: entry.job });
      } else if (entry.cancelled || this.#disposed) {
        this.#settleCancelled(entry);
      } else {
        const normalized = toStockfishError(error);
        entry.state = "failed";
        notify(entry, {
          type: "failed",
          jobId: entry.job.id,
          job: entry.job,
          error: normalized,
        });
        entry.reject(normalized);
        this.#removeEntry(entry);
      }
    } finally {
      if (this.#running === entry) {
        this.#running = null;
      }
      entry.controller = undefined;
    }
  }

  #preempt(entry: QueueEntry): void {
    if (entry !== this.#running || entry.preempted || entry.cancelled) {
      return;
    }
    entry.preempted = true;
    entry.state = "preempted";
    notify(entry, { type: "preempted", jobId: entry.job.id, job: entry.job });
    entry.controller?.abort(new EnginePreemptedError());
  }

  #settleCancelled(entry: QueueEntry): void {
    if (!this.#entries.has(entry.job.id)) {
      return;
    }
    const error = cancellationError(entry.cancelReason);
    entry.state = "cancelled";
    notify(entry, {
      type: "cancelled",
      jobId: entry.job.id,
      job: entry.job,
      error,
    });
    entry.reject(error);
    this.#removeEntry(entry);
  }

  #removeEntry(entry: QueueEntry): void {
    entry.externalAbortCleanup?.();
    this.#entries.delete(entry.job.id);
    this.#resolveIdleIfNeeded();
  }

  #isBackground(job: EngineJob): boolean {
    return job.purpose === "game-fast-pass" || job.purpose === "game-deep-pass";
  }

  #resolveIdleIfNeeded(): void {
    if (this.#entries.size > 0 || this.#running) {
      return;
    }
    for (const resolve of this.#idleWaiters) {
      resolve();
    }
    this.#idleWaiters.clear();
  }
}
