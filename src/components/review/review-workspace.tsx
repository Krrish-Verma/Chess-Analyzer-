"use client";

import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { Square } from "chess.js";
import { z } from "zod";
import {
  AlertTriangle,
  ArrowLeftRight,
  BarChart3,
  BookOpen,
  Check,
  CircleStop,
  Copy,
  Download,
  ExternalLink,
  FlipVertical2,
  GitBranch,
  LoaderCircle,
  RotateCcw,
  Save,
  Settings,
  Sparkles,
  Trash2,
  Undo2,
} from "lucide-react";
import {
  ChessBoard,
  BoardArrow,
  BoardMove,
} from "@/components/board/chess-board";
import { OpenReviewRepository } from "@/db";
import {
  EngineJobScheduler,
  IndexedDbEngineAnalysisCache,
  STOCKFISH_ENGINE_IDENTITY,
  StockfishClient,
  detectBrowserEngineCapabilities,
  getEngineRecoveryMessage,
  isEngineCancellation,
} from "@/engine";
import {
  addVariationMove,
  createPositionTree,
  deleteVariation,
  getOriginalLine,
  getPathToNode,
  getSelectedLine,
  getVariationOverlay,
  makeMainVariation,
  navigateToNode,
  returnToOriginalLine,
} from "@/chess/position-tree";
import { exportAnnotatedPgn, exportNodeLineAsPgn } from "@/chess/annotated-pgn";
import { analyzeMaterial } from "@/chess/material";
import { normalizePgn } from "@/chess/pgn-parser";
import { ANALYSIS_MODE_CONFIG } from "@/config/analysis";
import {
  calculateGameAccuracy,
  estimateGamePerformance,
} from "@/analysis/accuracy";
import {
  analysisScore,
  buildMoveReviews,
  buildVariationMoveReview,
  criticalNodeIds,
  scoreToPawns,
  type AnalysisByNode,
} from "@/lib/review-pipeline";
import type {
  ImportedGame,
  MoveReview,
  PositionAnalysis,
  PositionNode,
  PositionTree,
} from "@/types";
import {
  DEFAULT_REVIEW_PREFERENCES,
  ReviewPreferences,
  usePreferencesStore,
} from "@/stores/preferences-store";
import {
  classificationMeta,
  DisplayClassification,
  ClassificationBadge,
} from "./classification-badge";
import {
  EvaluationBar,
  EvaluationScore,
  formatEvaluation,
} from "./evaluation-bar";
import { EvaluationGraph, GraphPoint } from "./evaluation-graph";
import { MoveList, MoveListItem } from "./move-list";
import { PrincipalVariations, DisplayVariation } from "./principal-variations";
import { ReviewControls } from "./review-controls";
import { ReviewSettings } from "./review-settings";
import "./workspace.css";

type ReviewTab = "review" | "moves" | "summary";
const REVIEW_TABS: ReviewTab[] = ["review", "moves", "summary"];
const REPORT_CLASSIFICATIONS: DisplayClassification[] = [
  "book",
  "brilliant",
  "great",
  "best",
  "excellent",
  "good",
  "forced",
  "inaccuracy",
  "mistake",
  "miss",
  "blunder",
];
type PipelinePhase =
  "idle" | "quick" | "critical" | "complete" | "cancelled" | "error";

type SavedReviewPayload = {
  analyses?: AnalysisByNode;
  reviews?: MoveReview[];
  phase?: PipelinePhase;
  mode?: ReviewPreferences["analysisMode"];
};

const preferenceSchema = z.object({
  analysisMode: z.enum(["fast", "standard", "deep"]),
  showBestArrow: z.boolean(),
  lineCount: z.union([z.literal(1), z.literal(3)]),
  showClassifications: z.boolean(),
  showCommentary: z.boolean(),
  coordinates: z.boolean(),
  orientation: z.enum(["white", "black"]),
  autoplayEngineLine: z.boolean(),
  threads: z.number().int().min(1).max(16),
  hashMb: z.number().int().min(8).max(512),
  perspective: z.enum(["both", "white", "black"]),
});

function createRepository() {
  if (typeof window === "undefined") return null;
  try {
    return new OpenReviewRepository();
  } catch {
    return null;
  }
}

const repository = createRepository();

function isSavedReviewPayload(value: unknown): value is SavedReviewPayload {
  return typeof value === "object" && value !== null;
}

function toDisplayScore(
  analysis?: PositionAnalysis,
): EvaluationScore | undefined {
  const score = analysisScore(analysis);
  if (!score) return undefined;
  return score.kind === "cp"
    ? { kind: "cp", whiteCp: score.whiteCp }
    : { kind: "mate", whiteMate: score.whiteMate };
}

function formatPlayer(player: ImportedGame["white"]) {
  return player.rating
    ? `${player.username} · ${player.rating}`
    : player.username;
}

function resultLabel(result: ImportedGame["result"]) {
  if (result === "1-0") return "White won";
  if (result === "0-1") return "Black won";
  if (result === "1/2-1/2") return "Draw";
  return "Unfinished";
}

function createScheduler() {
  const cache = repository
    ? new IndexedDbEngineAnalysisCache(repository)
    : undefined;
  return new EngineJobScheduler(new StockfishClient(), cache ? { cache } : {});
}

function downloadText(fileName: string, text: string) {
  const url = URL.createObjectURL(
    new Blob([text], { type: "application/x-chess-pgn;charset=utf-8" }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

function firstVariationRoot(tree: PositionTree, nodeId: string) {
  return getPathToNode(tree, nodeId).find(
    (node) => node.origin === "user" || node.origin === "engine",
  );
}

function nodeLastMove(node?: PositionNode) {
  if (!node?.move) return undefined;
  return { from: node.move.from as Square, to: node.move.to as Square };
}

function currentMoveReview(
  node: PositionNode | undefined,
  reviews: MoveReview[],
  variationReview?: MoveReview,
) {
  if (!node?.move) return undefined;
  if (node.origin === "original" && node.originalPly) {
    return reviews.find((review) => review.ply === node.originalPly);
  }
  return variationReview;
}

function verdictFor(review?: MoveReview) {
  if (!review) return "Analyzing…";
  if (review.engineRank === 1 || review.classification === "best")
    return "Correct";
  if (["excellent", "great", "brilliant"].includes(review.classification))
    return "Strong alternative";
  if (["good", "inaccuracy"].includes(review.classification))
    return "Better, but not best";
  return "Still inaccurate";
}

function perspectiveIncludes(
  review: MoveReview | undefined,
  perspective: ReviewPreferences["perspective"],
) {
  return Boolean(
    review && (perspective === "both" || review.playerColor === perspective),
  );
}

function describeReview(review?: MoveReview) {
  if (!review) return "—";
  return `${review.moveSan} (${classificationMeta[review.classification].label})`;
}

type GamePhase = "opening" | "middlegame" | "endgame";
type PhaseGrade = {
  averageCentipawnLoss: number | null;
  grade: string;
  moves: number;
};
type PhaseReport = Record<"white" | "black", Record<GamePhase, PhaseGrade>>;

const GAME_PHASES: GamePhase[] = ["opening", "middlegame", "endgame"];

function gradePhase(averageCentipawnLoss: number | null) {
  if (averageCentipawnLoss === null) return "Pending";
  if (averageCentipawnLoss <= 20) return "Best";
  if (averageCentipawnLoss <= 35) return "Excellent";
  if (averageCentipawnLoss <= 55) return "Good";
  if (averageCentipawnLoss <= 90) return "Inaccuracy";
  if (averageCentipawnLoss <= 140) return "Mistake";
  return "Blunder";
}

function phaseForPly(game: ImportedGame, ply: number): GamePhase {
  if (ply <= 20) return "opening";
  const move = game.moves[ply - 1];
  if (!move) return "middlegame";
  const material = analyzeMaterial(move.fenAfter);
  const queens = material.white.counts.q + material.black.counts.q;
  return material.totalNonKingValue <= 30 ||
    (queens === 0 && material.totalNonKingValue <= 42)
    ? "endgame"
    : "middlegame";
}

function calculatePhaseReport(
  game: ImportedGame | null,
  reviews: readonly MoveReview[],
): PhaseReport {
  const report = {
    white: {},
    black: {},
  } as PhaseReport;

  for (const color of ["white", "black"] as const) {
    for (const phase of GAME_PHASES) {
      const losses = game
        ? reviews
            .filter(
              (review) =>
                review.playerColor === color &&
                phaseForPly(game, review.ply) === phase &&
                review.centipawnLoss !== undefined &&
                Number.isFinite(review.centipawnLoss),
            )
            .map((review) => review.centipawnLoss as number)
        : [];
      const averageCentipawnLoss = losses.length
        ? losses.reduce((sum, loss) => sum + loss, 0) / losses.length
        : null;
      report[color][phase] = {
        averageCentipawnLoss,
        grade: gradePhase(averageCentipawnLoss),
        moves: losses.length,
      };
    }
  }

  return report;
}

export function ReviewWorkspace({
  gameId,
  initialGame,
  standalone = false,
}: {
  gameId?: string;
  initialGame?: ImportedGame;
  standalone?: boolean;
}) {
  const [game, setGame] = useState<ImportedGame | null>(initialGame ?? null);
  const [tree, setTree] = useState<PositionTree | null>(
    initialGame ? createPositionTree(initialGame) : null,
  );
  const [analyses, setAnalyses] = useState<AnalysisByNode>({});
  const [reviews, setReviews] = useState<MoveReview[]>([]);
  const [loading, setLoading] = useState(!initialGame);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [phase, setPhase] = useState<PipelinePhase>("idle");
  const [phaseLabel, setPhaseLabel] = useState("Preparing local analysis");
  const [progress, setProgress] = useState({ complete: 0, total: 0 });
  const [activeTab, setActiveTab] = useState<ReviewTab>("review");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [autoplay, setAutoplay] = useState(false);
  const [variationIntent, setVariationIntent] = useState(false);
  const [retryTargetPly, setRetryTargetPly] = useState<number | null>(null);
  const [revealRetryBest, setRevealRetryBest] = useState(false);
  const [saveState, setSaveState] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");
  const preferences = usePreferencesStore();
  const schedulerRef = useRef<EngineJobScheduler | null>(null);
  const analysesRef = useRef<AnalysisByNode>({});
  const runTokenRef = useRef(0);
  const autoStartedRef = useRef<string | null>(null);
  const interactiveRef = useRef<{ cancel: (reason?: unknown) => void } | null>(
    null,
  );

  const handleReviewTabKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>) => {
      const currentIndex = REVIEW_TABS.indexOf(activeTab);
      let nextIndex = currentIndex;
      if (event.key === "ArrowLeft") {
        nextIndex =
          (currentIndex - 1 + REVIEW_TABS.length) % REVIEW_TABS.length;
      } else if (event.key === "ArrowRight") {
        nextIndex = (currentIndex + 1) % REVIEW_TABS.length;
      } else if (event.key === "Home") {
        nextIndex = 0;
      } else if (event.key === "End") {
        nextIndex = REVIEW_TABS.length - 1;
      } else {
        return;
      }

      event.preventDefault();
      const nextTab = REVIEW_TABS[nextIndex];
      setActiveTab(nextTab);
      requestAnimationFrame(() =>
        document.getElementById(`review-tab-${nextTab}`)?.focus(),
      );
    },
    [activeTab],
  );

  useEffect(() => {
    analysesRef.current = analyses;
  }, [analyses]);

  const getScheduler = useCallback(() => {
    schedulerRef.current ??= createScheduler();
    return schedulerRef.current;
  }, []);

  useEffect(() => {
    const scheduler = getScheduler();

    return () => {
      if (schedulerRef.current === scheduler) {
        schedulerRef.current = null;
      }
      scheduler.dispose();
    };
  }, [getScheduler]);

  useEffect(() => {
    if (!repository) return;
    void repository
      .getPreference(
        "review-settings",
        preferenceSchema,
        DEFAULT_REVIEW_PREFERENCES,
      )
      .then((value) => preferences.hydrate(value))
      .catch(() => preferences.hydrate(DEFAULT_REVIEW_PREFERENCES));
    // The store actions are stable and hydration should run once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (initialGame || !gameId) return;
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        let loaded = repository ? await repository.getGame(gameId!) : undefined;
        if (!loaded) {
          const pending = sessionStorage.getItem("openreview:pending-game");
          if (pending) {
            const value = JSON.parse(pending) as {
              pgn?: unknown;
              source?: unknown;
              sourceUrl?: unknown;
            };
            if (typeof value.pgn === "string") {
              const normalized = normalizePgn(value.pgn, {
                source: value.source === "chess.com" ? "chess.com" : "pgn",
                ...(typeof value.sourceUrl === "string"
                  ? { sourceUrl: value.sourceUrl }
                  : {}),
              });
              if (normalized.id === gameId) {
                loaded = repository
                  ? await repository.saveGame(normalized)
                  : ({
                      ...normalized,
                      schemaVersion: 1,
                      savedAt: Date.now(),
                      updatedAt: Date.now(),
                    } as Awaited<ReturnType<OpenReviewRepository["saveGame"]>>);
              }
            }
          }
        }
        if (!loaded)
          throw new Error(
            "This review was not found on this device. Import the game again to continue.",
          );
        const [savedTree, savedReview] = repository
          ? await Promise.all([
              repository.getVariationTree(loaded.id),
              repository.getGameReview(loaded.id),
            ])
          : [undefined, undefined];
        if (cancelled) return;
        const nextTree = savedTree?.tree ?? createPositionTree(loaded);
        setGame(loaded);
        setTree(nextTree);
        if (savedReview && isSavedReviewPayload(savedReview.review)) {
          const payload = savedReview.review;
          if (payload.analyses) setAnalyses(payload.analyses);
          if (payload.reviews) setReviews(payload.reviews);
          if (payload.phase) setPhase(payload.phase);
        }
        setLoadError(null);
      } catch (error) {
        if (!cancelled)
          setLoadError(
            error instanceof Error
              ? error.message
              : "The review could not be opened.",
          );
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [gameId, initialGame]);

  const activeNode = tree ? tree.nodes[tree.activeNodeId] : undefined;
  const activeAnalysis = activeNode ? analyses[activeNode.id] : undefined;
  const variationReview =
    game && tree && activeNode
      ? buildVariationMoveReview(game, tree, activeNode.id, analyses)
      : undefined;
  const rawMoveReview = currentMoveReview(activeNode, reviews, variationReview);
  const moveReview = perspectiveIncludes(rawMoveReview, preferences.perspective)
    ? rawMoveReview
    : undefined;
  const variationOverlay =
    tree && activeNode ? getVariationOverlay(tree, activeNode.id) : null;

  const updateAnalyses = useCallback(
    (nodeId: string, analysis: PositionAnalysis) => {
      setAnalyses((current) => ({ ...current, [nodeId]: analysis }));
    },
    [],
  );

  const runFullAnalysis = useCallback(async () => {
    if (!game || !tree) return;
    const capabilities = detectBrowserEngineCapabilities();
    if (!capabilities.supported) {
      setEngineError(
        "This browser cannot run the local WebAssembly engine. Use a current browser with Web Workers enabled.",
      );
      setPhase("error");
      return;
    }
    const scheduler = getScheduler();
    const token = ++runTokenRef.current;
    const mode = preferences.analysisMode;
    const modeConfig = ANALYSIS_MODE_CONFIG[mode];
    const originalNodes = getOriginalLine(tree);
    const accumulated: AnalysisByNode = { ...analysesRef.current };
    setEngineError(null);
    setPhase("quick");
    setPhaseLabel("Quick pass · every original position");
    setProgress({ complete: 0, total: originalNodes.length });

    const runNode = async (
      node: PositionNode,
      purpose: "game-fast-pass" | "game-deep-pass",
      depth: number,
      multiPv: number,
      index: number,
    ) => {
      const scheduled = scheduler.enqueue({
        id: `${token}-${purpose}-${node.id}-${depth}-${multiPv}`,
        fen: node.fen,
        purpose,
        priority: purpose === "game-deep-pass" ? 20 - index : -index,
        depth,
        multiPv,
        hashMb: preferences.hashMb,
        threads: 1,
        requestedAt: Date.now() + index,
      });
      const unsubscribe = scheduled.subscribe((event) => {
        if (runTokenRef.current !== token) return;
        if (event.analysis) updateAnalyses(node.id, event.analysis);
      });
      try {
        const result = await scheduled.promise;
        accumulated[node.id] = result;
        updateAnalyses(node.id, result);
        return result;
      } finally {
        unsubscribe();
        if (runTokenRef.current === token) {
          setProgress((current) => ({
            ...current,
            complete: current.complete + 1,
          }));
        }
      }
    };

    try {
      const quickResults = await Promise.allSettled(
        originalNodes.map((node, index) =>
          runNode(node, "game-fast-pass", 13, 1, index),
        ),
      );
      if (runTokenRef.current !== token) return;
      const fulfilled = quickResults.filter(
        (result) => result.status === "fulfilled",
      ).length;
      if (fulfilled === 0) {
        const reason = quickResults.find(
          (result) => result.status === "rejected",
        );
        throw reason && reason.status === "rejected"
          ? reason.reason
          : new Error("The local engine did not return an analysis.");
      }
      let nextReviews = buildMoveReviews(game, tree, accumulated);
      setReviews(nextReviews);

      if (mode !== "fast") {
        const deepIds = criticalNodeIds(nextReviews, tree);
        if (deepIds.length > 0) {
          setPhase("critical");
          setPhaseLabel(`Deep pass · ${deepIds.length} critical positions`);
          setProgress({ complete: 0, total: deepIds.length });
          const deepResults = await Promise.allSettled(
            deepIds.map((id, index) =>
              runNode(
                tree.nodes[id]!,
                "game-deep-pass",
                modeConfig.depth,
                modeConfig.criticalMultiPv,
                index,
              ),
            ),
          );
          if (runTokenRef.current !== token) return;
          if (deepResults.some((result) => result.status === "fulfilled")) {
            nextReviews = buildMoveReviews(game, tree, accumulated);
            setReviews(nextReviews);
          }
        }
      }
      setPhase("complete");
      setPhaseLabel("Review complete");
      setProgress((current) => ({ ...current, complete: current.total }));
    } catch (error) {
      if (runTokenRef.current !== token || isEngineCancellation(error)) return;
      setEngineError(getEngineRecoveryMessage(error));
      setPhase("error");
      setPhaseLabel("Analysis stopped");
    }
  }, [
    game,
    getScheduler,
    preferences.analysisMode,
    preferences.hashMb,
    tree,
    updateAnalyses,
  ]);

  useEffect(() => {
    if (!game || !tree || loading || autoStartedRef.current === game.id) return;
    if (phase === "complete" && reviews.length >= game.moves.length) {
      autoStartedRef.current = game.id;
      return;
    }
    const timeout = window.setTimeout(() => {
      if (autoStartedRef.current === game.id) return;
      autoStartedRef.current = game.id;
      void runFullAnalysis();
    }, 250);
    return () => window.clearTimeout(timeout);
  }, [game, loading, phase, reviews.length, runFullAnalysis, tree]);

  useEffect(() => {
    if (!tree || !activeNode || !game) return;
    const requiredDepth = ANALYSIS_MODE_CONFIG[preferences.analysisMode].depth;
    const requiredLines = preferences.lineCount;
    const cached = analysesRef.current[activeNode.id];
    if (
      cached?.status === "complete" &&
      cached.completedDepth >= requiredDepth &&
      cached.principalVariations.length >= requiredLines
    ) {
      return;
    }
    const scheduler = getScheduler();
    interactiveRef.current?.cancel("Position changed");
    const scheduled = scheduler.enqueue({
      id: `interactive-${activeNode.id}-${Date.now()}`,
      fen: activeNode.fen,
      purpose: "interactive",
      priority: 100,
      depth: requiredDepth,
      multiPv: requiredLines,
      hashMb: preferences.hashMb,
      threads: 1,
      requestedAt: Date.now(),
    });
    interactiveRef.current = scheduled;
    const unsubscribe = scheduled.subscribe((event) => {
      if (event.analysis) updateAnalyses(activeNode.id, event.analysis);
      if (event.error && !isEngineCancellation(event.error))
        setEngineError(event.error.recoveryMessage);
    });
    void scheduled.promise.catch((error) => {
      if (!isEngineCancellation(error))
        setEngineError(getEngineRecoveryMessage(error));
    });
    return () => {
      unsubscribe();
      scheduled.cancel("Position changed");
      if (interactiveRef.current === scheduled) {
        interactiveRef.current = null;
      }
    };
  }, [
    activeNode,
    game,
    getScheduler,
    preferences.analysisMode,
    preferences.hashMb,
    preferences.lineCount,
    tree,
    updateAnalyses,
  ]);

  const persistTree = useCallback(
    (nextTree: PositionTree) => {
      if (game && repository)
        void repository
          .saveVariationTree(game.id, nextTree)
          .catch(() => undefined);
    },
    [game],
  );

  const applyTree = useCallback(
    (nextTree: PositionTree) => {
      setTree(nextTree);
      persistTree(nextTree);
    },
    [persistTree],
  );

  const handleBoardMove = useCallback(
    (move: BoardMove) => {
      if (!tree || !activeNode) return false;
      const existingId = activeNode.childrenIds.find(
        (id) => tree.nodes[id]?.move?.uci === move.uci,
      );
      if (existingId) {
        applyTree(navigateToNode(tree, existingId));
        if (retryTargetPly !== null) setVariationIntent(true);
        return true;
      }
      try {
        const result = addVariationMove(tree, activeNode.id, move.uci, "user");
        applyTree(result.tree);
        setVariationIntent(true);
        setRevealRetryBest(false);
        return true;
      } catch (error) {
        setEngineError(
          error instanceof Error
            ? error.message
            : "That move could not be added.",
        );
        return false;
      }
    },
    [activeNode, applyTree, retryTargetPly, tree],
  );

  const goFirst = useCallback(
    () => tree && applyTree(navigateToNode(tree, tree.rootId)),
    [applyTree, tree],
  );
  const goPrevious = useCallback(() => {
    if (!tree || !activeNode?.parentId) return;
    applyTree(navigateToNode(tree, activeNode.parentId));
  }, [activeNode, applyTree, tree]);
  const goNext = useCallback(() => {
    if (!tree || !activeNode) return;
    const nextId = activeNode.selectedChildId ?? activeNode.childrenIds[0];
    if (nextId) applyTree(navigateToNode(tree, nextId));
  }, [activeNode, applyTree, tree]);
  const goLast = useCallback(() => {
    if (!tree) return;
    const line = getSelectedLine(tree);
    applyTree(navigateToNode(tree, line.at(-1)!.id));
  }, [applyTree, tree]);

  useEffect(() => {
    if (!autoplay || !activeNode?.childrenIds.length) return;
    const timeout = window.setTimeout(goNext, 900);
    return () => window.clearTimeout(timeout);
  }, [activeNode, autoplay, goNext]);

  useEffect(() => {
    function keyboard(event: globalThis.KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target?.matches("input, textarea, select, button")) return;
      if (event.key === "ArrowLeft") goPrevious();
      else if (event.key === "ArrowRight") goNext();
      else if (event.key === "Home") goFirst();
      else if (event.key === "End") goLast();
      else if (event.key === " ") {
        event.preventDefault();
        setAutoplay((value) => !value);
      } else if (event.key === "Escape") {
        if (tree && variationOverlay) applyTree(returnToOriginalLine(tree));
        setRetryTargetPly(null);
        setVariationIntent(false);
      }
    }
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, [applyTree, goFirst, goLast, goNext, goPrevious, tree, variationOverlay]);

  function navigateOriginal(ply: number) {
    if (!tree) return;
    const nodeId =
      tree.originalNodeIds[
        Math.max(0, Math.min(ply, tree.originalNodeIds.length - 1))
      ];
    if (nodeId) applyTree(navigateToNode(tree, nodeId));
  }

  function beginTryMove(retry = false) {
    if (!tree || !activeNode) return;
    const parentId =
      activeNode.move && activeNode.parentId
        ? activeNode.parentId
        : activeNode.id;
    applyTree(navigateToNode(tree, parentId));
    setVariationIntent(true);
    setRevealRetryBest(false);
    setRetryTargetPly(
      retry && activeNode.originalPly ? activeNode.originalPly : null,
    );
  }

  function returnToGame() {
    if (!tree) return;
    applyTree(returnToOriginalLine(tree));
    setVariationIntent(false);
    setRetryTargetPly(null);
  }

  function removeVariation() {
    if (!tree || !activeNode) return;
    const root = firstVariationRoot(tree, activeNode.id);
    if (!root) return;
    applyTree(deleteVariation(tree, root.id));
    setVariationIntent(false);
    setRetryTargetPly(null);
  }

  async function copyVariation() {
    if (!tree || !activeNode) return;
    const pgn = exportNodeLineAsPgn(tree, activeNode.id, game?.headers);
    await navigator.clipboard.writeText(pgn);
    setSaveState("saved");
    window.setTimeout(() => setSaveState("idle"), 1200);
  }

  function addEngineLine(variation: DisplayVariation, play = false) {
    if (!tree || !activeNode) return;
    let nextTree = tree;
    let parentId = activeNode.id;
    const addedIds: string[] = [];
    for (const move of variation.movesUci) {
      try {
        const result = addVariationMove(nextTree, parentId, move, "engine");
        nextTree = result.tree;
        parentId = result.node.id;
        addedIds.push(parentId);
      } catch {
        break;
      }
    }
    if (!addedIds.length) return;
    applyTree(
      play
        ? navigateToNode(nextTree, addedIds.at(-1)!)
        : navigateToNode(nextTree, addedIds[0]!),
    );
    setVariationIntent(true);
  }

  async function saveReview() {
    if (!repository || !game || !tree) return;
    setSaveState("saving");
    try {
      await Promise.all([
        repository.saveGame(game),
        repository.saveVariationTree(game.id, tree),
        repository.saveGameReview({
          gameId: game.id,
          status:
            phase === "complete"
              ? "complete"
              : phase === "cancelled"
                ? "cancelled"
                : "analyzing",
          engineVersion: STOCKFISH_ENGINE_IDENTITY.version,
          completedPlies: reviews.length,
          totalPlies: game.moves.length,
          review: { analyses, reviews, phase, mode: preferences.analysisMode },
        }),
      ]);
      setSaveState("saved");
      window.setTimeout(() => setSaveState("idle"), 1500);
    } catch {
      setSaveState("error");
    }
  }

  function exportPgn() {
    if (!game || !tree) return;
    const accuracy = calculateGameAccuracy(reviews);
    const pgn = exportAnnotatedPgn(game, {
      reviews,
      engine: STOCKFISH_ENGINE_IDENTITY,
      whiteAccuracy: accuracy.white.accuracy,
      blackAccuracy: accuracy.black.accuracy,
      variationTree: tree,
      includeVariations: "selected",
    });
    downloadText(
      `${game.white.username}-vs-${game.black.username}-openreview.pgn`,
      pgn,
    );
  }

  function cancelAnalysis() {
    runTokenRef.current += 1;
    schedulerRef.current?.cancelPurpose("game-fast-pass", "User cancelled");
    schedulerRef.current?.cancelPurpose("game-deep-pass", "User cancelled");
    setPhase("cancelled");
    setPhaseLabel("Analysis paused");
  }

  async function savePreferences(next: ReviewPreferences) {
    if (!repository) return;
    await repository
      .setPreference("review-settings", next)
      .catch(() => undefined);
  }

  function flipBoard() {
    const next: ReviewPreferences = {
      analysisMode: preferences.analysisMode,
      showBestArrow: preferences.showBestArrow,
      lineCount: preferences.lineCount,
      showClassifications: preferences.showClassifications,
      showCommentary: preferences.showCommentary,
      coordinates: preferences.coordinates,
      orientation: preferences.orientation === "white" ? "black" : "white",
      autoplayEngineLine: preferences.autoplayEngineLine,
      threads: preferences.threads,
      hashMb: preferences.hashMb,
      perspective: preferences.perspective,
    };
    preferences.patch({ orientation: next.orientation });
    void savePreferences(next);
  }

  const graphPoints = useMemo<GraphPoint[]>(() => {
    if (!game || !tree) return [];
    return tree.originalNodeIds.map((id, ply) => {
      const review = reviews.find((candidate) => candidate.ply === ply);
      return {
        ply,
        move: ply === 0 ? "Start" : (game.moves[ply - 1]?.san ?? ""),
        evaluation: scoreToPawns(analysisScore(analyses[id])),
        classification: perspectiveIncludes(review, preferences.perspective)
          ? (review?.classification as DisplayClassification | undefined)
          : undefined,
        expectedPointsLoss: perspectiveIncludes(review, preferences.perspective)
          ? review?.expectedPointsLoss
          : undefined,
      };
    });
  }, [analyses, game, preferences.perspective, reviews, tree]);

  const branchPoints = useMemo<GraphPoint[]>(() => {
    if (!variationOverlay) return [];
    const start: GraphPoint[] = [];
    if (tree) {
      const originalId = tree.originalNodeIds[variationOverlay.divergencePly];
      if (originalId) {
        start.push({
          ply: variationOverlay.divergencePly,
          move: "Divergence",
          evaluation: scoreToPawns(analysisScore(analyses[originalId])),
        });
      }
    }
    return [
      ...start,
      ...variationOverlay.nodes.map((node) => ({
        ply: node.ply,
        move: node.move?.san ?? "",
        evaluation: scoreToPawns(analysisScore(analyses[node.id])),
      })),
    ];
  }, [analyses, tree, variationOverlay]);

  const boardArrows = useMemo<BoardArrow[]>(() => {
    if (
      !activeAnalysis ||
      !preferences.showBestArrow ||
      (retryTargetPly !== null && !revealRetryBest)
    )
      return [];
    return activeAnalysis.principalVariations
      .slice(0, preferences.lineCount)
      .flatMap((variation, index) => {
        const move = variation.movesUci[0];
        if (!move || move.length < 4) return [];
        return [
          {
            from: move.slice(0, 2) as Square,
            to: move.slice(2, 4) as Square,
            tone: index === 0 ? ("best" as const) : ("candidate" as const),
            label: `Candidate ${index + 1}`,
          },
        ];
      });
  }, [
    activeAnalysis,
    preferences.lineCount,
    preferences.showBestArrow,
    retryTargetPly,
    revealRetryBest,
  ]);

  const displayVariations = useMemo<DisplayVariation[]>(
    () =>
      (activeAnalysis?.principalVariations ?? [])
        .slice(0, preferences.lineCount)
        .map((variation) => ({
          rank: variation.rank,
          score:
            variation.score.kind === "cp"
              ? { kind: "cp", whiteCp: variation.score.whiteCp }
              : { kind: "mate", whiteMate: variation.score.whiteMate },
          movesSan: variation.movesSan,
          movesUci: variation.movesUci,
        })),
    [activeAnalysis, preferences.lineCount],
  );

  const accuracy = useMemo(() => calculateGameAccuracy(reviews), [reviews]);
  const phaseReport = useMemo(
    () => calculatePhaseReport(game, reviews),
    [game, reviews],
  );
  const summary = useMemo(() => {
    const byColor = (color: "white" | "black") => {
      const sideReviews = reviews.filter(
        (review) => review.playerColor === color,
      );
      const biggest = [...sideReviews].sort(
        (left, right) => right.expectedPointsLoss - left.expectedPointsLoss,
      )[0];
      const specialPriority: Record<MoveReview["classification"], number> = {
        brilliant: 0,
        great: 1,
        best: 2,
        excellent: 3,
        forced: 4,
        book: 5,
        good: 6,
        inaccuracy: 7,
        mistake: 8,
        miss: 9,
        blunder: 10,
        unknown: 11,
      };
      const best = [...sideReviews].sort((left, right) => {
        const classDifference =
          specialPriority[left.classification] -
          specialPriority[right.classification];
        return (
          classDifference || left.expectedPointsLoss - right.expectedPointsLoss
        );
      })[0];
      return { biggest, best };
    };
    const turningPoint = [...reviews].sort(
      (left, right) => right.expectedPointsLoss - left.expectedPointsLoss,
    )[0];
    const maximumDepth = Object.values(analyses).reduce(
      (maximum, analysis) => Math.max(maximum, analysis?.completedDepth ?? 0),
      0,
    );
    return {
      white: byColor("white"),
      black: byColor("black"),
      turningPoint,
      bookMoves: reviews.filter((review) => review.classification === "book")
        .length,
      maximumDepth,
    };
  }, [analyses, reviews]);
  const whitePerformance =
    game?.white.rating !== undefined && accuracy.white.accuracy !== null
      ? estimateGamePerformance(
          game.white.rating,
          accuracy.white.accuracy,
          accuracy.white.reviewedMoves,
        )
      : null;
  const blackPerformance =
    game?.black.rating !== undefined && accuracy.black.accuracy !== null
      ? estimateGamePerformance(
          game.black.rating,
          accuracy.black.accuracy,
          accuracy.black.reviewedMoves,
        )
      : null;
  const moveItems = useMemo<MoveListItem[]>(
    () =>
      game?.moves.map((move) => ({
        ply: move.ply,
        san: move.san,
        classification: (() => {
          const review = reviews.find(
            (candidate) => candidate.ply === move.ply,
          );
          return perspectiveIncludes(review, preferences.perspective)
            ? (review?.classification as DisplayClassification | undefined)
            : undefined;
        })(),
        origin: "original",
      })) ?? [],
    [game, preferences.perspective, reviews],
  );

  if (loading) return <ReviewLoading />;
  if (loadError || !game || !tree || !activeNode) {
    return (
      <ReviewError
        message={loadError ?? "The game could not be reconstructed."}
      />
    );
  }

  const currentPly = activeNode.ply;
  const currentScore = toDisplayScore(activeAnalysis);
  const beforeScore = activeNode.parentId
    ? toDisplayScore(analyses[activeNode.parentId])
    : undefined;
  const percent = progress.total
    ? Math.round((progress.complete / progress.total) * 100)
    : 0;
  const retryVerdict =
    retryTargetPly !== null && variationOverlay
      ? verdictFor(variationReview)
      : null;
  const boardClassification =
    moveReview && preferences.showClassifications && activeNode.move
      ? {
          square: activeNode.move.to as Square,
          symbol: classificationMeta[moveReview.classification].symbol,
          label: classificationMeta[moveReview.classification].label,
          tone: moveReview.classification,
        }
      : undefined;

  return (
    <div className="review-page">
      <div className="site-width review-topbar">
        <div className="review-identity">
          <span className="review-source">
            {standalone
              ? "Analysis board"
              : game.source === "chess.com"
                ? "Public game"
                : "PGN import"}
          </span>
          <h1>
            {game.white.username} <span>vs</span> {game.black.username}
          </h1>
          <p>
            {resultLabel(game.result)}
            {game.openingName ? ` · ${game.openingName}` : ""}
            {game.timeClass ? ` · ${game.timeClass}` : ""}
          </p>
        </div>
        <div className="review-toolbar">
          {game.sourceUrl && (
            <a
              className="button-ghost"
              href={game.sourceUrl}
              target="_blank"
              rel="noreferrer"
            >
              Source <ExternalLink size={15} aria-hidden="true" />
            </a>
          )}
          <button className="button-ghost" type="button" onClick={exportPgn}>
            <Download size={16} aria-hidden="true" /> Export
          </button>
          <button
            className="button-secondary"
            type="button"
            onClick={() => void saveReview()}
          >
            {saveState === "saving" ? (
              <LoaderCircle className="spin" size={16} aria-hidden="true" />
            ) : saveState === "saved" ? (
              <Check size={16} aria-hidden="true" />
            ) : (
              <Save size={16} aria-hidden="true" />
            )}
            {saveState === "saved"
              ? "Saved"
              : saveState === "error"
                ? "Save failed"
                : "Save review"}
          </button>
          <button
            className="icon-button"
            type="button"
            onClick={flipBoard}
            aria-label="Flip board"
          >
            <FlipVertical2 aria-hidden="true" />
          </button>
          <button
            className="icon-button"
            type="button"
            onClick={() => setSettingsOpen(true)}
            aria-label="Open review settings"
          >
            <Settings aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="site-width review-workspace">
        <section className="board-column" aria-label="Interactive board">
          <div className="player-strip player-top">
            <span
              className={`player-color ${preferences.orientation === "white" ? "black" : "white"}`}
              aria-hidden="true"
            />
            <strong>
              {preferences.orientation === "white"
                ? formatPlayer(game.black)
                : formatPlayer(game.white)}
            </strong>
          </div>
          <div className="board-with-eval">
            <EvaluationBar
              score={currentScore}
              orientation={preferences.orientation}
              thinking={activeAnalysis?.status === "analyzing"}
            />
            <ChessBoard
              fen={activeNode.fen}
              orientation={preferences.orientation}
              coordinates={preferences.coordinates}
              lastMove={nodeLastMove(activeNode)}
              arrows={boardArrows}
              classification={boardClassification}
              onMove={handleBoardMove}
              onIllegalMove={(message) => setEngineError(message)}
            />
          </div>
          <div className="player-strip player-bottom">
            <span
              className={`player-color ${preferences.orientation === "white" ? "white" : "black"}`}
              aria-hidden="true"
            />
            <strong>
              {preferences.orientation === "white"
                ? formatPlayer(game.white)
                : formatPlayer(game.black)}
            </strong>
          </div>
          <ReviewControls
            current={currentPly}
            last={getSelectedLine(tree).at(-1)?.ply ?? game.moves.length}
            autoplay={autoplay}
            onFirst={goFirst}
            onPrevious={goPrevious}
            onNext={goNext}
            onLast={goLast}
            onToggleAutoplay={() => setAutoplay((value) => !value)}
          />

          {(variationIntent || variationOverlay || retryTargetPly !== null) && (
            <div className="variation-ribbon">
              <div>
                <GitBranch size={17} aria-hidden="true" />
                <span>
                  <strong>
                    {retryTargetPly !== null
                      ? "Retry mode"
                      : variationOverlay
                        ? "Variation"
                        : "Try another move"}
                  </strong>
                  {retryVerdict ??
                    (variationOverlay
                      ? `Alternate line from ply ${variationOverlay.divergencePly}`
                      : "Play any legal move on the board.")}
                </span>
              </div>
              <button type="button" onClick={returnToGame}>
                Return to game
              </button>
            </div>
          )}

          {variationOverlay && (
            <div className="variation-actions" aria-label="Variation actions">
              <button
                type="button"
                onClick={() =>
                  applyTree(makeMainVariation(tree, activeNode.id))
                }
              >
                <Sparkles size={15} aria-hidden="true" /> Make main
              </button>
              <button type="button" onClick={() => void copyVariation()}>
                <Copy size={15} aria-hidden="true" /> Copy PGN
              </button>
              <button type="button" onClick={goPrevious}>
                <Undo2 size={15} aria-hidden="true" /> Reset position
              </button>
              <button
                className="danger-action"
                type="button"
                onClick={removeVariation}
              >
                <Trash2 size={15} aria-hidden="true" /> Delete variation
              </button>
            </div>
          )}
        </section>

        <aside className="review-panel" aria-label="Game review">
          <div className="analysis-progress">
            <div className="progress-copy">
              <span className={`engine-indicator phase-${phase}`}>
                <i /> Stockfish 18 · {phaseLabel}
              </span>
              <strong>{phase === "complete" ? "100%" : `${percent}%`}</strong>
            </div>
            <div className="progress-track">
              <span
                style={{ width: `${phase === "complete" ? 100 : percent}%` }}
              />
            </div>
            <div className="progress-detail">
              <span>
                {progress.complete} / {progress.total || game.moves.length + 1}{" "}
                positions
              </span>
              {phase === "quick" || phase === "critical" ? (
                <button type="button" onClick={cancelAnalysis}>
                  <CircleStop size={13} aria-hidden="true" /> Cancel
                </button>
              ) : phase === "cancelled" || phase === "error" ? (
                <button type="button" onClick={() => void runFullAnalysis()}>
                  <RotateCcw size={13} aria-hidden="true" /> Resume
                </button>
              ) : null}
            </div>
          </div>

          {engineError && (
            <div className="engine-error" role="alert">
              <AlertTriangle size={18} aria-hidden="true" />
              <span>{engineError}</span>
              <button type="button" onClick={() => setEngineError(null)}>
                Dismiss
              </button>
            </div>
          )}

          <div className="review-tabs" role="tablist" aria-label="Review panel">
            <button
              id="review-tab-review"
              type="button"
              role="tab"
              aria-selected={activeTab === "review"}
              aria-controls="review-panel-review"
              tabIndex={activeTab === "review" ? 0 : -1}
              onKeyDown={handleReviewTabKeyDown}
              onClick={() => setActiveTab("review")}
            >
              <BookOpen size={15} aria-hidden="true" /> Review
            </button>
            <button
              id="review-tab-moves"
              type="button"
              role="tab"
              aria-selected={activeTab === "moves"}
              aria-controls="review-panel-moves"
              tabIndex={activeTab === "moves" ? 0 : -1}
              onKeyDown={handleReviewTabKeyDown}
              onClick={() => setActiveTab("moves")}
            >
              <ArrowLeftRight size={15} aria-hidden="true" /> Moves
            </button>
            <button
              id="review-tab-summary"
              type="button"
              role="tab"
              aria-selected={activeTab === "summary"}
              aria-controls="review-panel-summary"
              tabIndex={activeTab === "summary" ? 0 : -1}
              onKeyDown={handleReviewTabKeyDown}
              onClick={() => setActiveTab("summary")}
            >
              <BarChart3 size={15} aria-hidden="true" /> Report
            </button>
          </div>

          {activeTab === "review" && (
            <div
              id="review-panel-review"
              className="review-tab-panel"
              role="tabpanel"
              aria-labelledby="review-tab-review"
            >
              {activeNode.move ? (
                <>
                  <div className="move-review-heading">
                    {moveReview ? (
                      <ClassificationBadge
                        classification={moveReview.classification}
                      />
                    ) : (
                      <ClassificationBadge classification="unknown" />
                    )}
                    <div>
                      <strong>{activeNode.move.san}</strong>
                      <span>
                        Move {Math.ceil(activeNode.ply / 2)}
                        {activeNode.ply % 2 ? " · White" : " · Black"}
                      </span>
                    </div>
                  </div>
                  <div className="review-metrics">
                    <Metric
                      label="Before"
                      value={formatEvaluation(beforeScore)}
                    />
                    <Metric
                      label="After"
                      value={formatEvaluation(currentScore)}
                    />
                    <Metric
                      label="EP loss"
                      value={
                        moveReview
                          ? `${(moveReview.expectedPointsLoss * 100).toFixed(1)}%`
                          : "—"
                      }
                    />
                    <Metric
                      label="CP loss"
                      value={
                        moveReview?.centipawnLoss === undefined
                          ? "—"
                          : String(Math.round(moveReview.centipawnLoss))
                      }
                    />
                  </div>
                  {preferences.showCommentary && moveReview && (
                    <div className="commentary-card">
                      <strong>{moveReview.commentary.headline}</strong>
                      <p>{moveReview.commentary.summary}</p>
                      {moveReview.commentary.consequence && (
                        <p>{moveReview.commentary.consequence}</p>
                      )}
                      {moveReview.commentary.recommendation && (
                        <p className="recommendation">
                          {moveReview.commentary.recommendation}
                        </p>
                      )}
                    </div>
                  )}
                  <div className="move-review-actions">
                    <button
                      className="button-primary"
                      type="button"
                      onClick={() => beginTryMove(false)}
                    >
                      <GitBranch size={16} aria-hidden="true" /> Try another
                      move
                    </button>
                    {moveReview &&
                      ["inaccuracy", "mistake", "blunder", "miss"].includes(
                        moveReview.classification,
                      ) && (
                        <button
                          className="button-secondary"
                          type="button"
                          onClick={() => beginTryMove(true)}
                        >
                          <RotateCcw size={16} aria-hidden="true" /> Retry
                          position
                        </button>
                      )}
                    {retryTargetPly !== null && !revealRetryBest && (
                      <button
                        className="button-ghost"
                        type="button"
                        onClick={() => setRevealRetryBest(true)}
                      >
                        Reveal best move
                      </button>
                    )}
                  </div>
                  <div className="analysis-quality">
                    <span>Depth {activeAnalysis?.completedDepth ?? 0}</span>
                    <span>
                      {activeAnalysis?.nodes
                        ? `${activeAnalysis.nodes.toLocaleString()} nodes`
                        : "Nodes pending"}
                    </span>
                    <span>
                      {moveReview?.reanalyzedDeeply
                        ? "Deeply verified"
                        : "Progressive result"}
                    </span>
                  </div>
                </>
              ) : (
                <div className="start-position-card">
                  <span>◫</span>
                  <h2>Starting position</h2>
                  <p>
                    Select a move, use the arrow keys, or play a legal move to
                    begin a new branch.
                  </p>
                </div>
              )}

              <section className="panel-section">
                <header>
                  <h3>Engine lines</h3>
                  <span>
                    MultiPV{" "}
                    {activeAnalysis?.settings.multiPv ?? preferences.lineCount}
                  </span>
                </header>
                <PrincipalVariations
                  variations={displayVariations}
                  onPlay={(variation) => addEngineLine(variation, true)}
                  onAdd={(variation) => addEngineLine(variation)}
                />
              </section>
            </div>
          )}

          {activeTab === "moves" && (
            <div
              id="review-panel-moves"
              className="review-tab-panel moves-panel"
              role="tabpanel"
              aria-labelledby="review-tab-moves"
            >
              <MoveList
                moves={moveItems}
                currentPly={activeNode.origin === "original" ? currentPly : -1}
                onNavigate={navigateOriginal}
              />
              {variationOverlay && (
                <div className="branch-line">
                  <strong>
                    <GitBranch size={14} aria-hidden="true" /> Variation
                  </strong>
                  <div>
                    {variationOverlay.nodes.map((node) => (
                      <button
                        type="button"
                        key={node.id}
                        className={node.id === activeNode.id ? "active" : ""}
                        onClick={() => applyTree(navigateToNode(tree, node.id))}
                      >
                        {node.move?.san}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <BranchChoices
                tree={tree}
                node={activeNode}
                onSelect={(id) => applyTree(navigateToNode(tree, id))}
              />
            </div>
          )}

          {activeTab === "summary" && (
            <div
              id="review-panel-summary"
              className="review-tab-panel summary-panel"
              role="tabpanel"
              aria-labelledby="review-tab-summary"
            >
              <PlayerReportTable
                game={game}
                accuracy={accuracy}
                phaseReport={phaseReport}
                reviews={reviews}
                currentPly={currentPly}
                onNavigate={navigateOriginal}
                whitePerformance={whitePerformance}
                blackPerformance={blackPerformance}
              />
              <dl className="summary-list">
                <div>
                  <dt>Result</dt>
                  <dd>{resultLabel(game.result)}</dd>
                </div>
                <div>
                  <dt>Opening</dt>
                  <dd>
                    {game.openingName ?? "Outside local book"}
                    {game.eco ? ` · ${game.eco}` : ""}
                  </dd>
                </div>
                <div>
                  <dt>Average centipawn loss</dt>
                  <dd>
                    White{" "}
                    {accuracy.white.averageCentipawnLoss?.toFixed(1) ?? "—"} ·
                    Black{" "}
                    {accuracy.black.averageCentipawnLoss?.toFixed(1) ?? "—"}
                  </dd>
                </div>
                <div>
                  <dt>Biggest mistakes</dt>
                  <dd
                    title={`White: ${describeReview(summary.white.biggest)}; Black: ${describeReview(summary.black.biggest)}`}
                  >
                    White: {describeReview(summary.white.biggest)} · Black:{" "}
                    {describeReview(summary.black.biggest)}
                  </dd>
                </div>
                <div>
                  <dt>Best reviewed moves</dt>
                  <dd
                    title={`White: ${describeReview(summary.white.best)}; Black: ${describeReview(summary.black.best)}`}
                  >
                    White: {describeReview(summary.white.best)} · Black:{" "}
                    {describeReview(summary.black.best)}
                  </dd>
                </div>
                <div>
                  <dt>Key turning point</dt>
                  <dd>
                    {summary.turningPoint
                      ? `${Math.ceil(summary.turningPoint.ply / 2)}${summary.turningPoint.ply % 2 ? "." : "…"} ${describeReview(summary.turningPoint)}`
                      : "—"}
                  </dd>
                </div>
                <div>
                  <dt>Book moves</dt>
                  <dd>{summary.bookMoves}</dd>
                </div>
                <div>
                  <dt>Analysis</dt>
                  <dd>
                    {preferences.analysisMode} · Stockfish 18 · depth{" "}
                    {summary.maximumDepth || "pending"}
                  </dd>
                </div>
                <div>
                  <dt>Review confidence</dt>
                  <dd>
                    {reviews.length < 12
                      ? "Low"
                      : reviews.length < 30
                        ? "Medium"
                        : "High"}
                  </dd>
                </div>
              </dl>
              <KeyMoments reviews={reviews} onNavigate={navigateOriginal} />
            </div>
          )}

          <section className="graph-panel">
            <header>
              <h3>Evaluation</h3>
              <span>White + / Black −</span>
            </header>
            <EvaluationGraph
              points={graphPoints}
              variation={branchPoints}
              currentPly={currentPly}
              onNavigate={navigateOriginal}
            />
          </section>
        </aside>
      </div>

      <p className="sr-only" aria-live="polite">
        Move {currentPly}. Evaluation {formatEvaluation(currentScore)}.{" "}
        {moveReview
          ? classificationMeta[moveReview.classification].label
          : "Analysis pending"}
        .
      </p>

      <ReviewSettings
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onChange={(next) => void savePreferences(next)}
      />
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

type GameAccuracy = ReturnType<typeof calculateGameAccuracy>;

function metric(value: number | null, suffix = "") {
  return value === null ? "—" : `${value.toFixed(1)}${suffix}`;
}

function coachVerdict(value: number | null) {
  if (value === null) return "Analyzing";
  if (value >= 92) return "Outstanding";
  if (value >= 84) return "Excellent";
  if (value >= 74) return "Strong";
  if (value >= 62) return "Solid";
  if (value >= 48) return "Inconsistent";
  return "Needs review";
}

function PlayerReportTable({
  game,
  accuracy,
  phaseReport,
  reviews,
  currentPly,
  onNavigate,
  whitePerformance,
  blackPerformance,
}: {
  game: ImportedGame;
  accuracy: GameAccuracy;
  phaseReport: PhaseReport;
  reviews: MoveReview[];
  currentPly: number;
  onNavigate: (ply: number) => void;
  whitePerformance: ReturnType<typeof estimateGamePerformance> | null;
  blackPerformance: ReturnType<typeof estimateGamePerformance> | null;
}) {
  return (
    <div className="player-report">
      <table aria-label="Player analysis comparison">
        <thead>
          <tr>
            <th className="report-player" scope="col">
              <span>White</span>
              <strong>{game.white.username}</strong>
              <small>{game.white.rating ?? "Unrated"}</small>
            </th>
            <th className="report-heading" scope="col">
              Game report
            </th>
            <th className="report-player" scope="col">
              <span>Black</span>
              <strong>{game.black.username}</strong>
              <small>{game.black.rating ?? "Unrated"}</small>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr className="report-accuracy-row">
            <td>
              <strong>{metric(accuracy.white.accuracy)}</strong>
              <small>
                {accuracy.white.accuracy === null
                  ? "analysis pending"
                  : `${accuracy.white.confidence} confidence`}
              </small>
            </td>
            <th scope="row">Accuracy</th>
            <td>
              <strong>{metric(accuracy.black.accuracy)}</strong>
              <small>
                {accuracy.black.accuracy === null
                  ? "analysis pending"
                  : `${accuracy.black.confidence} confidence`}
              </small>
            </td>
          </tr>
          <ReportMetricRow
            label="Game performance"
            white={whitePerformance?.estimate ?? null}
            black={blackPerformance?.estimate ?? null}
            title="Transparent estimate based on known rating and review accuracy; it is not a rating update."
          />
          <ReportMetricRow
            label="Best move match"
            white={accuracy.white.bestMoveMatchPercentage}
            black={accuracy.black.bestMoveMatchPercentage}
            format={(value) => metric(value, "%")}
          />
          <ReportMetricRow
            label="Average centipawn loss"
            white={accuracy.white.averageCentipawnLoss}
            black={accuracy.black.averageCentipawnLoss}
            format={(value) => metric(value)}
          />
          <tr className="report-verdict-row">
            <td>{coachVerdict(accuracy.white.accuracy)}</td>
            <th scope="row">Coach review</th>
            <td>{coachVerdict(accuracy.black.accuracy)}</td>
          </tr>
          <tr className="report-section-row">
            <th colSpan={3}>Game phases</th>
          </tr>
          {GAME_PHASES.map((phase) => (
            <tr className="report-phase-row" key={phase}>
              <td>
                <strong>{phaseReport.white[phase].grade}</strong>
                <small>
                  {phaseReport.white[phase].averageCentipawnLoss === null
                    ? "No analyzed moves"
                    : `${phaseReport.white[phase].averageCentipawnLoss?.toFixed(0)} ACPL`}
                </small>
              </td>
              <th scope="row">{phase}</th>
              <td>
                <strong>{phaseReport.black[phase].grade}</strong>
                <small>
                  {phaseReport.black[phase].averageCentipawnLoss === null
                    ? "No analyzed moves"
                    : `${phaseReport.black[phase].averageCentipawnLoss?.toFixed(0)} ACPL`}
                </small>
              </td>
            </tr>
          ))}
          <tr className="report-section-row">
            <th colSpan={3}>Move classifications</th>
          </tr>
          {REPORT_CLASSIFICATIONS.map((classification) => (
            <tr className="report-classification-row" key={classification}>
              <td>
                <ClassificationCountButton
                  classification={classification}
                  color="white"
                  currentPly={currentPly}
                  reviews={reviews}
                  onNavigate={onNavigate}
                />
              </td>
              <th scope="row">
                <ClassificationBadge compact classification={classification} />
                <span>{classificationMeta[classification].label}</span>
              </th>
              <td>
                <ClassificationCountButton
                  classification={classification}
                  color="black"
                  currentPly={currentPly}
                  reviews={reviews}
                  onNavigate={onNavigate}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="report-disclaimer">
        Game performance is a transparent estimate based on the player&apos;s
        known rating and this review&apos;s accuracy—not a rating update.
      </p>
    </div>
  );
}

function ClassificationCountButton({
  classification,
  color,
  currentPly,
  reviews,
  onNavigate,
}: {
  classification: DisplayClassification;
  color: "white" | "black";
  currentPly: number;
  reviews: MoveReview[];
  onNavigate: (ply: number) => void;
}) {
  const matching = reviews.filter(
    (review) =>
      review.playerColor === color && review.classification === classification,
  );
  if (!matching.length) return <span>0</span>;

  return (
    <button
      type="button"
      aria-label={`Show next ${color} ${classificationMeta[classification].label.toLowerCase()} move`}
      title="Jump to the next matching move"
      onClick={() => {
        const next =
          matching.find((review) => review.ply > currentPly) ?? matching[0];
        onNavigate(next.ply);
      }}
    >
      {matching.length}
    </button>
  );
}

function ReportMetricRow({
  label,
  white,
  black,
  title,
  format = (value) => (value === null ? "—" : String(value)),
}: {
  label: string;
  white: number | null;
  black: number | null;
  title?: string;
  format?: (value: number | null) => string;
}) {
  return (
    <tr className="report-metric-row" title={title}>
      <td>{format(white)}</td>
      <th scope="row">{label}</th>
      <td>{format(black)}</td>
    </tr>
  );
}

function KeyMoments({
  reviews,
  onNavigate,
}: {
  reviews: MoveReview[];
  onNavigate: (ply: number) => void;
}) {
  const moments = [...reviews]
    .filter(
      (review) =>
        review.classification === "book" ||
        review.expectedPointsLoss >= 0.05 ||
        review.scoreAfter.kind === "mate",
    )
    .sort((left, right) => right.expectedPointsLoss - left.expectedPointsLoss)
    .slice(0, 5)
    .sort((left, right) => left.ply - right.ply);
  if (!moments.length) return null;
  return (
    <div className="key-moments">
      <h3>Key moments</h3>
      {moments.map((review) => (
        <button
          type="button"
          key={review.ply}
          onClick={() => onNavigate(review.ply)}
        >
          <span>
            {Math.ceil(review.ply / 2)}
            {review.ply % 2 ? "." : "…"}
          </span>
          <strong>{review.moveSan}</strong>
          <small>{classificationMeta[review.classification].label}</small>
        </button>
      ))}
    </div>
  );
}

function BranchChoices({
  tree,
  node,
  onSelect,
}: {
  tree: PositionTree;
  node: PositionNode;
  onSelect: (id: string) => void;
}) {
  const parent = node.parentId ? tree.nodes[node.parentId] : node;
  if (!parent || parent.childrenIds.length <= 1) return null;
  return (
    <div className="branch-choices">
      <strong>Branches from this position</strong>
      <div>
        {parent.childrenIds.map((id) => {
          const child = tree.nodes[id];
          if (!child?.move) return null;
          return (
            <button
              type="button"
              key={id}
              className={id === node.id ? "active" : ""}
              onClick={() => onSelect(id)}
            >
              <span>{child.move.san}</span>
              <small>
                {child.origin === "original" ? "Game" : child.origin}
              </small>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ReviewLoading() {
  return (
    <div className="site-width review-loading" aria-live="polite">
      <div className="skeleton loading-board" />
      <div className="skeleton loading-panel" />
      <p>Reconstructing the legal game line…</p>
    </div>
  );
}

function ReviewError({ message }: { message: string }) {
  return (
    <div className="site-width fatal-review-error">
      <AlertTriangle aria-hidden="true" />
      <h1>Review unavailable</h1>
      <p>{message}</p>
      <Link className="button-primary" href="/">
        Import a game
      </Link>
    </div>
  );
}
