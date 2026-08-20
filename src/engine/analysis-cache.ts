import { Chess } from "chess.js";

import type { EngineIdentity, EngineSettings, PositionAnalysis } from "@/types";

import { STOCKFISH_ENGINE_IDENTITY } from "./stockfish-worker";

export interface EngineAnalysisCache {
  get(
    key: string,
  ): PositionAnalysis | undefined | Promise<PositionAnalysis | undefined>;
  set(key: string, analysis: PositionAnalysis): void | Promise<void>;
  delete?(key: string): boolean | void | Promise<boolean | void>;
  clear?(): void | Promise<void>;
}

export interface PositionAnalysisRepository {
  getPositionAnalysis(
    key: string,
    expectedEngineVersion?: string,
  ): Promise<PositionAnalysis | undefined>;
  savePositionAnalysis(
    key: string,
    analysis: PositionAnalysis,
  ): Promise<unknown>;
}

/**
 * The fullmove number does not affect Stockfish's position evaluation, so it is
 * normalized to 1. The halfmove clock is deliberately retained because it can
 * change fifty-move-rule evaluations.
 */
export function canonicalizeFenForAnalysis(fen: string): string {
  const canonical = new Chess(fen).fen();
  const fields = canonical.split(" ");
  fields[5] = "1";
  return fields.join(" ");
}

function settingValue(value: number | undefined): string {
  return value === undefined ? "-" : String(value);
}

export function createAnalysisCacheKey(
  fen: string,
  settings: EngineSettings,
  engine: EngineIdentity = STOCKFISH_ENGINE_IDENTITY,
): string {
  const identity = [engine.name, engine.version, engine.network ?? "-"].join(
    "@",
  );
  const settingsKey = [
    `depth=${settingValue(settings.depthTarget)}`,
    `movetime=${settingValue(settings.movetimeMs)}`,
    `multipv=${settings.multiPv}`,
    `threads=${settings.threads}`,
    `hash=${settings.hashMb}`,
  ].join(";");

  return `engine-analysis:v1|${identity}|${settingsKey}|${canonicalizeFenForAnalysis(fen)}`;
}

function statusQuality(status: PositionAnalysis["status"]): number {
  switch (status) {
    case "complete":
      return 4;
    case "analyzing":
      return 3;
    case "queued":
      return 2;
    case "cancelled":
      return 1;
    case "error":
      return 0;
  }
}

function compareNumber(left: number, right: number): -1 | 0 | 1 {
  return left === right ? 0 : left > right ? 1 : -1;
}

/** Returns 1 when left is better, -1 when right is better, and 0 for a tie. */
export function compareAnalysisQuality(
  left: PositionAnalysis,
  right: PositionAnalysis,
): -1 | 0 | 1 {
  const comparisons: Array<readonly [number, number]> = [
    [statusQuality(left.status), statusQuality(right.status)],
    [left.completedDepth, right.completedDepth],
    [left.principalVariations.length, right.principalVariations.length],
    [left.nodes ?? 0, right.nodes ?? 0],
    [left.elapsedMs ?? 0, right.elapsedMs ?? 0],
    [left.analyzedAt, right.analyzedAt],
  ];

  for (const [leftValue, rightValue] of comparisons) {
    const comparison = compareNumber(leftValue, rightValue);
    if (comparison !== 0) {
      return comparison;
    }
  }

  return 0;
}

export function analysisSatisfiesSettings(
  analysis: PositionAnalysis,
  settings: EngineSettings,
): boolean {
  if (analysis.status !== "complete") {
    return false;
  }

  let legalMoveCount = settings.multiPv;
  try {
    legalMoveCount = new Chess(analysis.fen).moves().length;
  } catch {
    return false;
  }
  const requiredVariations = Math.min(settings.multiPv, legalMoveCount);
  if (analysis.principalVariations.length < requiredVariations) {
    return false;
  }
  if (legalMoveCount === 0) {
    return true;
  }

  if (settings.depthTarget !== undefined) {
    return analysis.completedDepth >= settings.depthTarget;
  }

  if (settings.movetimeMs !== undefined) {
    // Wall-clock elapsed time can include throttling or a suspended tab; only
    // the requested engine search limit is comparable across cached results.
    return (analysis.settings.movetimeMs ?? 0) >= settings.movetimeMs;
  }

  return true;
}

export function isCachedAnalysisUsable(
  analysis: PositionAnalysis,
  fen: string,
  settings: EngineSettings,
  engine: EngineIdentity = STOCKFISH_ENGINE_IDENTITY,
): boolean {
  return (
    canonicalizeFenForAnalysis(analysis.fen) ===
      canonicalizeFenForAnalysis(fen) &&
    analysis.engine.name === engine.name &&
    analysis.engine.version === engine.version &&
    analysis.engine.network === engine.network &&
    analysis.settings.multiPv >= settings.multiPv &&
    analysis.settings.threads === settings.threads &&
    analysis.settings.hashMb === settings.hashMb &&
    analysisSatisfiesSettings(analysis, settings)
  );
}

export function chooseHigherQualityAnalysis(
  current: PositionAnalysis | undefined,
  candidate: PositionAnalysis,
): PositionAnalysis {
  return !current || compareAnalysisQuality(candidate, current) > 0
    ? candidate
    : current;
}

export class MemoryAnalysisCache implements EngineAnalysisCache {
  readonly #entries = new Map<string, PositionAnalysis>();

  get size(): number {
    return this.#entries.size;
  }

  get(key: string): PositionAnalysis | undefined {
    return this.#entries.get(key);
  }

  set(key: string, analysis: PositionAnalysis): void {
    this.#entries.set(
      key,
      chooseHigherQualityAnalysis(this.#entries.get(key), analysis),
    );
  }

  delete(key: string): boolean {
    return this.#entries.delete(key);
  }

  clear(): void {
    this.#entries.clear();
  }
}

/** Thin cache adapter for OpenReviewRepository without coupling engine code to Dexie. */
export class IndexedDbEngineAnalysisCache implements EngineAnalysisCache {
  readonly #repository: PositionAnalysisRepository;
  readonly #expectedEngineVersion: string;

  constructor(
    repository: PositionAnalysisRepository,
    expectedEngineVersion = STOCKFISH_ENGINE_IDENTITY.version,
  ) {
    this.#repository = repository;
    this.#expectedEngineVersion = expectedEngineVersion;
  }

  async get(key: string): Promise<PositionAnalysis | undefined> {
    return this.#repository.getPositionAnalysis(
      key,
      this.#expectedEngineVersion,
    );
  }

  async set(key: string, analysis: PositionAnalysis): Promise<void> {
    await this.#repository.savePositionAnalysis(key, analysis);
  }
}
