import { DEFAULT_POSITION } from "chess.js";

import type {
  EngineIdentity,
  ImportedGame,
  MoveClassification,
  MoveReview,
  PositionNode,
  PositionTree,
} from "@/types";
import { createPositionTree, getPathToNode } from "./position-tree";

const CLASSIFICATION_NAGS: Partial<Record<MoveClassification, string>> = {
  brilliant: "$3",
  great: "$3",
  best: "$1",
  excellent: "$1",
  inaccuracy: "$6",
  mistake: "$2",
  blunder: "$4",
  miss: "$6",
};

export type AnnotatedPgnOptions<TAnalysis = unknown> = {
  reviews: readonly MoveReview[];
  engine?: EngineIdentity;
  whiteAccuracy?: number | null;
  blackAccuracy?: number | null;
  variationTree?: PositionTree<TAnalysis>;
  includeVariations?: "none" | "selected" | "all";
  /** Explicit roots are included even when they are no longer selected. */
  variationRootIds?: readonly string[];
};

function escapeHeader(value: string): string {
  return value
    .replaceAll("\\", "\\\\")
    .replaceAll('"', '\\"')
    .replaceAll(/\r?\n/g, " ");
}

function sanitizeComment(value: string): string {
  return value
    .replaceAll("{", "(")
    .replaceAll("}", ")")
    .replaceAll(/\r?\n/g, " ")
    .replaceAll(/\s+/g, " ")
    .trim();
}

function renderHeaders(headers: Record<string, string>): string {
  const roster = ["Event", "Site", "Date", "Round", "White", "Black", "Result"];
  const ordered = [
    ...roster.filter((key) => headers[key] !== undefined),
    ...Object.keys(headers)
      .filter((key) => !roster.includes(key))
      .sort(),
  ];
  return ordered
    .map((key) => `[${key} "${escapeHeader(headers[key]!)}"]`)
    .join("\n");
}

function movePrefix(fenBefore: string): string {
  const fields = fenBefore.split(/\s+/);
  const color = fields[1];
  const moveNumber = fields[5] ?? "1";
  return color === "b" ? `${moveNumber}...` : `${moveNumber}.`;
}

function annotationForNode(
  node: PositionNode<unknown>,
  review: MoveReview | undefined,
): string {
  const comments: string[] = [];
  if (node.comment) comments.push(sanitizeComment(node.comment));
  if (review) {
    const evaluation =
      review.scoreAfter.kind === "cp"
        ? (review.scoreAfter.whiteCp / 100).toFixed(2)
        : `${review.scoreAfter.whiteMate < 0 ? "-" : ""}#${Math.abs(review.scoreAfter.whiteMate)}`;
    comments.push(
      `[%eval ${evaluation}] ${review.classification}. ${sanitizeComment(review.commentary.summary)}`,
    );
  }
  return comments.length > 0 ? `{${comments.join(" ")}}` : "";
}

function nodeToken(
  tree: PositionTree<unknown>,
  node: PositionNode<unknown>,
  reviewByPly: Map<number, MoveReview>,
): string {
  if (!node.parentId || !node.move) return "";
  const parent = tree.nodes[node.parentId]!;
  const review = node.originalPly
    ? reviewByPly.get(node.originalPly)
    : undefined;
  const nag = review ? CLASSIFICATION_NAGS[review.classification] : undefined;
  const annotation = annotationForNode(node, review);
  return [movePrefix(parent.fen), node.move.san, nag, annotation]
    .filter(Boolean)
    .join(" ");
}

function selectedAlternativeIds(
  tree: PositionTree<unknown>,
  parent: PositionNode<unknown>,
  mainId: string,
  mode: "none" | "selected" | "all",
  explicit: Set<string>,
): string[] {
  return parent.childrenIds.filter((childId) => {
    if (childId === mainId || tree.nodes[childId]?.origin === "original")
      return false;
    if (explicit.has(childId)) return true;
    if (mode === "all") return true;
    return mode === "selected" && parent.selectedChildId === childId;
  });
}

function renderAnnotatedMovetext(
  tree: PositionTree<unknown>,
  reviews: readonly MoveReview[],
  mode: "none" | "selected" | "all",
  explicitRoots: readonly string[],
): string {
  const reviewByPly = new Map(
    reviews.map((review) => [review.ply, review] as const),
  );
  const explicit = new Set(explicitRoots);

  const renderFrom = (
    parentId: string,
    preferOriginal: boolean,
    ancestors: ReadonlySet<string>,
  ): string => {
    const parent = tree.nodes[parentId];
    if (!parent || parent.childrenIds.length === 0) return "";
    const originalChild = parent.childrenIds.find(
      (childId) => tree.nodes[childId]?.origin === "original",
    );
    const mainId =
      (preferOriginal ? originalChild : undefined) ??
      (parent.selectedChildId &&
      parent.childrenIds.includes(parent.selectedChildId)
        ? parent.selectedChildId
        : parent.childrenIds[0]);
    if (!mainId || ancestors.has(mainId)) return "";
    const main = tree.nodes[mainId];
    if (!main) return "";
    const nextAncestors = new Set(ancestors).add(mainId);
    const alternatives = selectedAlternativeIds(
      tree,
      parent,
      mainId,
      mode,
      explicit,
    )
      .map((alternativeId) => {
        const alternative = tree.nodes[alternativeId];
        if (!alternative || ancestors.has(alternativeId)) return "";
        const continuation = renderFrom(
          alternativeId,
          false,
          new Set(ancestors).add(alternativeId),
        );
        return `(${[nodeToken(tree, alternative, reviewByPly), continuation]
          .filter(Boolean)
          .join(" ")})`;
      })
      .filter(Boolean);
    const continuation = renderFrom(
      mainId,
      preferOriginal && main.origin === "original",
      nextAncestors,
    );
    return [nodeToken(tree, main, reviewByPly), ...alternatives, continuation]
      .filter(Boolean)
      .join(" ");
  };

  return renderFrom(tree.rootId, true, new Set([tree.rootId]));
}

function treeFromImportedGame(game: ImportedGame): PositionTree<unknown> {
  return createPositionTree(game);
}

export function exportAnnotatedPgn<TAnalysis = unknown>(
  game: ImportedGame,
  options: AnnotatedPgnOptions<TAnalysis>,
): string {
  const headers: Record<string, string> = { ...game.headers };
  headers.Result = game.result;
  headers.Annotator = "OpenReview Chess";
  if (options.engine) {
    headers.Engine = `${options.engine.name} ${options.engine.version}`.trim();
    if (options.engine.network) headers.EngineNetwork = options.engine.network;
  }
  if (options.whiteAccuracy !== undefined && options.whiteAccuracy !== null) {
    headers.OpenReviewAccuracyWhite = options.whiteAccuracy.toFixed(2);
  }
  if (options.blackAccuracy !== undefined && options.blackAccuracy !== null) {
    headers.OpenReviewAccuracyBlack = options.blackAccuracy.toFixed(2);
  }
  const tree = (options.variationTree ??
    treeFromImportedGame(game)) as PositionTree<unknown>;
  const movetext = renderAnnotatedMovetext(
    tree,
    options.reviews,
    options.includeVariations ?? "selected",
    options.variationRootIds ?? [],
  );
  return `${renderHeaders(headers)}\n\n${[movetext, game.result].filter(Boolean).join(" ")}\n`;
}

export function exportNodeLineAsPgn<TAnalysis>(
  tree: PositionTree<TAnalysis>,
  nodeId: string,
  headers: Record<string, string> = {},
): string {
  const path = getPathToNode(tree, nodeId);
  const root = path[0]!;
  const exportHeaders: Record<string, string> = {
    Event: headers.Event ?? "OpenReview Chess variation",
    Site: headers.Site ?? "?",
    Date: headers.Date ?? "????.??.??",
    Round: headers.Round ?? "?",
    White: headers.White ?? "?",
    Black: headers.Black ?? "?",
    ...headers,
    Result: "*",
  };
  if (root.fen !== DEFAULT_POSITION) {
    exportHeaders.SetUp = "1";
    exportHeaders.FEN = root.fen;
  }
  const tokens = path.slice(1).map((node, index) => {
    const parent = path[index]!;
    const comment = node.comment ? `{${sanitizeComment(node.comment)}}` : "";
    return [movePrefix(parent.fen), node.move?.san, comment]
      .filter(Boolean)
      .join(" ");
  });
  return `${renderHeaders(exportHeaders)}\n\n${tokens.join(" ")} *\n`;
}
