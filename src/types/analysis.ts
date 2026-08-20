import type { ChessColor } from "./chess";

export type NormalizedScore =
  | {
      kind: "cp";
      /** Positive means White is better. */
      whiteCp: number;
      /** Positive means the side to move is better. */
      sideToMoveCp: number;
    }
  | {
      kind: "mate";
      /** Positive means White has a forced mate; magnitude is moves to mate. */
      whiteMate: number;
      /** Positive means the side to move has a forced mate. */
      sideToMoveMate: number;
    };

export type EngineIdentity = {
  name: string;
  version: string;
  network?: string;
};

export type EngineSettings = {
  depthTarget?: number;
  movetimeMs?: number;
  multiPv: number;
  threads: number;
  hashMb: number;
};

export type PrincipalVariation = {
  rank: number;
  score: NormalizedScore;
  movesUci: string[];
  movesSan: string[];
  depth?: number;
};

export type PositionAnalysis = {
  fen: string;
  engine: EngineIdentity;
  settings: EngineSettings;
  completedDepth: number;
  nodes?: number;
  elapsedMs?: number;
  principalVariations: PrincipalVariation[];
  bestMoveUci?: string;
  analyzedAt: number;
  status: "queued" | "analyzing" | "complete" | "cancelled" | "error";
  errorMessage?: string;
};

export type EngineJobPurpose =
  | "game-fast-pass"
  | "game-deep-pass"
  | "interactive"
  | "classification-verification";

export type EngineJob = {
  id: string;
  fen: string;
  purpose: EngineJobPurpose;
  priority: number;
  depth?: number;
  movetimeMs?: number;
  multiPv: number;
  hashMb: number;
  threads?: number;
  requestedAt: number;
  abortSignal?: AbortSignal;
};

export type MoveClassification =
  | "book"
  | "brilliant"
  | "great"
  | "best"
  | "excellent"
  | "good"
  | "inaccuracy"
  | "mistake"
  | "blunder"
  | "miss"
  | "forced"
  | "unknown";

export type StandardMoveClassification = Extract<
  MoveClassification,
  | "best"
  | "excellent"
  | "good"
  | "inaccuracy"
  | "mistake"
  | "blunder"
  | "unknown"
>;

export type ClassificationConfidence = "low" | "medium" | "high";

export type TacticalTheme =
  | "hanging-piece"
  | "lost-piece"
  | "won-piece"
  | "fork"
  | "pin"
  | "skewer"
  | "discovered-attack"
  | "double-attack"
  | "removed-defender"
  | "overloaded-defender"
  | "back-rank-weakness"
  | "missed-check"
  | "missed-mate"
  | "forced-mate"
  | "queen-exposure"
  | "king-exposure"
  | "castling"
  | "development"
  | "center-control"
  | "passed-pawn"
  | "promotion-threat"
  | "rook-open-file"
  | "material-trade"
  | "simplification"
  | "repetition"
  | "stalemate-danger"
  | "captured-attacker"
  | "captured-defender";

export type CommentaryFact = {
  theme: TacticalTheme;
  description: string;
  /** Machine-readable evidence; never render this as trusted HTML. */
  evidence?: {
    squares?: string[];
    fenBefore?: string;
    fenAfter?: string;
    moveUci?: string;
  };
};

export type Commentary = {
  headline: string;
  summary: string;
  consequence?: string;
  recommendation?: string;
  bestLineExplanation?: string;
  facts: CommentaryFact[];
};

export type MoveReview = {
  ply: number;
  playerColor: ChessColor;
  moveUci: string;
  moveSan: string;
  classification: MoveClassification;
  /** Standard EP-loss bucket before precedence-based overrides. */
  underlyingClassification: StandardMoveClassification;
  classificationConfidence: ClassificationConfidence;
  classificationReasons: string[];
  scoreBefore: NormalizedScore;
  scoreAfter: NormalizedScore;
  bestMoveUci?: string;
  bestMoveSan?: string;
  engineRank?: number;
  centipawnLoss?: number;
  expectedPointsBefore: number;
  expectedPointsAfter: number;
  expectedPointsLoss: number;
  isBook: boolean;
  isOnlyMoveCandidate: boolean;
  isSacrificeCandidate: boolean;
  isMissCandidate: boolean;
  tacticalThemes: TacticalTheme[];
  commentary: Commentary;
  analyzedDepth?: number;
  reanalyzedDeeply?: boolean;
};

export type EvaluationBand =
  "forced-mate" | "winning" | "advantage" | "equal" | "disadvantage" | "losing";

export type AccuracyConfidence = "low" | "medium" | "high";

export type PlayerAccuracy = {
  color: ChessColor;
  accuracy: number | null;
  confidence: AccuracyConfidence;
  reviewedMoves: number;
  weightedMoves: number;
  averageCentipawnLoss: number | null;
  bestMoveMatchPercentage: number | null;
  classificationCounts: Record<MoveClassification, number>;
};

export type CriticalPositionReason =
  | "large-expected-points-drop"
  | "equality-swing"
  | "mate-transition"
  | "only-move-candidate"
  | "sacrifice-candidate"
  | "missed-opportunity"
  | "result-band-crossing"
  | "large-candidate-gap"
  | "provisional-error";

export type CriticalPosition = {
  ply: number;
  priority: number;
  reasons: CriticalPositionReason[];
};
