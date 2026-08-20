import { Chess } from "chess.js";

import { shortHash } from "./hash";
import type {
  ImportedGame,
  PositionMove,
  PositionNode,
  PositionNodeOrigin,
  PositionTree,
} from "@/types";

export class VariationTreeError extends Error {
  readonly code:
    | "node-not-found"
    | "illegal-move"
    | "invalid-child"
    | "protected-original-line"
    | "invalid-origin";

  constructor(
    code: VariationTreeError["code"],
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "VariationTreeError";
    this.code = code;
  }
}

export type VariationMoveInput =
  string | { from: string; to: string; promotion?: string };

function requireNode<TAnalysis>(
  tree: PositionTree<TAnalysis>,
  id: string,
): PositionNode<TAnalysis> {
  const node = tree.nodes[id];
  if (!node) {
    throw new VariationTreeError(
      "node-not-found",
      `Position node ${id} does not exist.`,
    );
  }
  return node;
}

function moveUci(move: {
  from: string;
  to: string;
  promotion?: string;
}): string {
  return `${move.from}${move.to}${move.promotion ?? ""}`;
}

function parseMoveInput(input: VariationMoveInput): {
  from: string;
  to: string;
  promotion?: string;
} {
  if (typeof input !== "string") return input;
  const match = input
    .trim()
    .toLowerCase()
    .match(/^([a-h][1-8])([a-h][1-8])([qrbn])?$/);
  if (!match) {
    throw new VariationTreeError("illegal-move", `Invalid UCI move: ${input}.`);
  }
  return {
    from: match[1]!,
    to: match[2]!,
    ...(match[3] ? { promotion: match[3] } : {}),
  };
}

function legalPositionMove(
  fen: string,
  input: VariationMoveInput,
): {
  move: PositionMove;
  fen: string;
} {
  const chess = new Chess(fen);
  try {
    const played = chess.move(parseMoveInput(input));
    return {
      move: {
        san: played.san,
        uci: moveUci(played),
        from: played.from,
        to: played.to,
        ...(played.promotion ? { promotion: played.promotion } : {}),
      },
      fen: chess.fen(),
    };
  } catch (error) {
    const rendered = typeof input === "string" ? input : moveUci(input);
    throw new VariationTreeError(
      "illegal-move",
      `${rendered} is not legal in the selected position.`,
      { cause: error },
    );
  }
}

export function createPositionTree<TAnalysis = unknown>(
  game: ImportedGame,
): PositionTree<TAnalysis> {
  const rootId = `root_${shortHash(`${game.id}\u0000${game.initialFen}`)}`;
  const root: PositionNode<TAnalysis> = {
    id: rootId,
    parentId: null,
    childrenIds: [],
    origin: "root",
    ply: 0,
    fen: game.initialFen,
    originalPly: 0,
  };
  const nodes: Record<string, PositionNode<TAnalysis>> = { [rootId]: root };
  const originalNodeIds = [rootId];
  let parentId = rootId;

  for (const importedMove of game.moves) {
    const parent = nodes[parentId]!;
    if (parent.fen !== importedMove.fenBefore) {
      throw new VariationTreeError(
        "illegal-move",
        `Imported move ${importedMove.ply} does not continue from its parent position.`,
      );
    }
    const id = `original_${importedMove.ply}_${shortHash(
      `${game.id}\u0000${importedMove.ply}\u0000${importedMove.uci}`,
      12,
    )}`;
    const node: PositionNode<TAnalysis> = {
      id,
      parentId,
      childrenIds: [],
      origin: "original",
      ply: importedMove.ply,
      move: {
        san: importedMove.san,
        uci: importedMove.uci,
        from: importedMove.uci.slice(0, 2),
        to: importedMove.uci.slice(2, 4),
        ...(importedMove.uci.length === 5
          ? { promotion: importedMove.uci.slice(4, 5) }
          : {}),
      },
      fen: importedMove.fenAfter,
      ...(importedMove.comment ? { comment: importedMove.comment } : {}),
      originalPly: importedMove.ply,
    };
    nodes[id] = node;
    nodes[parentId] = {
      ...parent,
      childrenIds: [id],
      selectedChildId: id,
    };
    originalNodeIds.push(id);
    parentId = id;
  }

  return {
    version: 1,
    rootId,
    activeNodeId: rootId,
    originalLeafId: parentId,
    originalNodeIds,
    nodes,
  };
}

export type AddVariationResult<TAnalysis> = {
  tree: PositionTree<TAnalysis>;
  node: PositionNode<TAnalysis>;
  created: boolean;
};

export function addVariationMove<TAnalysis>(
  tree: PositionTree<TAnalysis>,
  parentId: string,
  input: VariationMoveInput,
  origin: Exclude<PositionNodeOrigin, "root" | "original"> = "user",
): AddVariationResult<TAnalysis> {
  if (origin !== "user" && origin !== "engine") {
    throw new VariationTreeError(
      "invalid-origin",
      "Only user or engine moves can be added as variations.",
    );
  }
  const parent = requireNode(tree, parentId);
  const legal = legalPositionMove(parent.fen, input);
  const existingId = parent.childrenIds.find(
    (childId) => tree.nodes[childId]?.move?.uci === legal.move.uci,
  );
  if (existingId) {
    return {
      tree: selectVariationChild(tree, parentId, existingId, true),
      node: tree.nodes[existingId]!,
      created: false,
    };
  }

  const id = `${origin}_${shortHash(`${parentId}\u0000${legal.move.uci}`, 20)}`;
  const node: PositionNode<TAnalysis> = {
    id,
    parentId,
    childrenIds: [],
    origin,
    ply: parent.ply + 1,
    move: legal.move,
    fen: legal.fen,
  };
  const updatedParent: PositionNode<TAnalysis> = {
    ...parent,
    childrenIds: [...parent.childrenIds, id],
    selectedChildId: id,
  };
  const nextTree: PositionTree<TAnalysis> = {
    ...tree,
    activeNodeId: id,
    nodes: { ...tree.nodes, [parentId]: updatedParent, [id]: node },
  };
  return { tree: nextTree, node, created: true };
}

export function selectVariationChild<TAnalysis>(
  tree: PositionTree<TAnalysis>,
  parentId: string,
  childId: string,
  navigate = false,
): PositionTree<TAnalysis> {
  const parent = requireNode(tree, parentId);
  if (!parent.childrenIds.includes(childId)) {
    throw new VariationTreeError(
      "invalid-child",
      `${childId} is not a child of position ${parentId}.`,
    );
  }
  requireNode(tree, childId);
  return {
    ...tree,
    ...(navigate ? { activeNodeId: childId } : {}),
    nodes: {
      ...tree.nodes,
      [parentId]: { ...parent, selectedChildId: childId },
    },
  };
}

/** "Main" means preferred analysis continuation; the protected imported spine remains unchanged. */
export function makeMainVariation<TAnalysis>(
  tree: PositionTree<TAnalysis>,
  nodeId: string,
): PositionTree<TAnalysis> {
  const node = requireNode(tree, nodeId);
  if (!node.parentId) return tree;
  return selectVariationChild(tree, node.parentId, nodeId, true);
}

export function navigateToNode<TAnalysis>(
  tree: PositionTree<TAnalysis>,
  nodeId: string,
): PositionTree<TAnalysis> {
  requireNode(tree, nodeId);
  return tree.activeNodeId === nodeId
    ? tree
    : { ...tree, activeNodeId: nodeId };
}

export function getPathToNode<TAnalysis>(
  tree: PositionTree<TAnalysis>,
  nodeId = tree.activeNodeId,
): PositionNode<TAnalysis>[] {
  const reversed: PositionNode<TAnalysis>[] = [];
  const visited = new Set<string>();
  let current: PositionNode<TAnalysis> | undefined = requireNode(tree, nodeId);
  while (current) {
    if (visited.has(current.id)) {
      throw new VariationTreeError(
        "invalid-child",
        "The variation tree contains a cycle.",
      );
    }
    visited.add(current.id);
    reversed.push(current);
    current = current.parentId
      ? requireNode(tree, current.parentId)
      : undefined;
  }
  return reversed.reverse();
}

export function getSelectedLine<TAnalysis>(
  tree: PositionTree<TAnalysis>,
  startId = tree.rootId,
): PositionNode<TAnalysis>[] {
  const line: PositionNode<TAnalysis>[] = [requireNode(tree, startId)];
  const visited = new Set([startId]);
  let current = line[0]!;
  while (current.selectedChildId) {
    if (visited.has(current.selectedChildId)) {
      throw new VariationTreeError(
        "invalid-child",
        "The variation tree contains a cycle.",
      );
    }
    const child = requireNode(tree, current.selectedChildId);
    if (child.parentId !== current.id) {
      throw new VariationTreeError(
        "invalid-child",
        "A selected child has the wrong parent.",
      );
    }
    line.push(child);
    visited.add(child.id);
    current = child;
  }
  return line;
}

export function getOriginalLine<TAnalysis>(
  tree: PositionTree<TAnalysis>,
): PositionNode<TAnalysis>[] {
  return tree.originalNodeIds.map((id) => requireNode(tree, id));
}

export function getVariationOverlay<TAnalysis>(
  tree: PositionTree<TAnalysis>,
  nodeId = tree.activeNodeId,
): { divergencePly: number; nodes: PositionNode<TAnalysis>[] } | null {
  const path = getPathToNode(tree, nodeId);
  const firstVariationIndex = path.findIndex(
    (node) => node.origin === "user" || node.origin === "engine",
  );
  if (firstVariationIndex < 0) return null;
  return {
    divergencePly: path[firstVariationIndex]!.ply - 1,
    nodes: path.slice(firstVariationIndex),
  };
}

export function returnToOriginalLine<TAnalysis>(
  tree: PositionTree<TAnalysis>,
  requestedPly = requireNode(tree, tree.activeNodeId).ply,
): PositionTree<TAnalysis> {
  const index = Math.max(
    0,
    Math.min(Math.trunc(requestedPly), tree.originalNodeIds.length - 1),
  );
  const originalId = tree.originalNodeIds[index]!;
  return { ...tree, activeNodeId: originalId };
}

/** UI-friendly alias that maps the selected node to the same ply on the game line. */
export function returnToOriginal<TAnalysis>(
  tree: PositionTree<TAnalysis>,
  currentNodeId = tree.activeNodeId,
): PositionTree<TAnalysis> {
  return returnToOriginalLine(tree, requireNode(tree, currentNodeId).ply);
}

export const buildOriginalPositionTree = createPositionTree;
export const selectBranch = selectVariationChild;
export const getNodeLine = getPathToNode;

function collectSubtreeIds<TAnalysis>(
  tree: PositionTree<TAnalysis>,
  nodeId: string,
): Set<string> {
  const result = new Set<string>();
  const pending = [nodeId];
  while (pending.length > 0) {
    const id = pending.pop()!;
    if (result.has(id)) continue;
    const node = requireNode(tree, id);
    result.add(id);
    pending.push(...node.childrenIds);
  }
  return result;
}

export function deleteVariation<TAnalysis>(
  tree: PositionTree<TAnalysis>,
  nodeId: string,
): PositionTree<TAnalysis> {
  const node = requireNode(tree, nodeId);
  if (!node.parentId) {
    throw new VariationTreeError(
      "protected-original-line",
      "The root cannot be deleted.",
    );
  }
  const deletedIds = collectSubtreeIds(tree, nodeId);
  if (tree.originalNodeIds.some((id) => deletedIds.has(id))) {
    throw new VariationTreeError(
      "protected-original-line",
      "The imported game line is immutable and cannot be deleted.",
    );
  }

  const parent = requireNode(tree, node.parentId);
  const remainingChildren = parent.childrenIds.filter(
    (id) => !deletedIds.has(id),
  );
  const originalChild = remainingChildren.find(
    (id) => tree.nodes[id]?.origin === "original",
  );
  const selectedChildId =
    parent.selectedChildId && !deletedIds.has(parent.selectedChildId)
      ? parent.selectedChildId
      : (originalChild ?? remainingChildren[0]);
  const nodes = { ...tree.nodes };
  for (const id of deletedIds) delete nodes[id];
  nodes[parent.id] = {
    ...parent,
    childrenIds: remainingChildren,
    ...(selectedChildId ? { selectedChildId } : { selectedChildId: undefined }),
  };

  return {
    ...tree,
    nodes,
    activeNodeId: deletedIds.has(tree.activeNodeId)
      ? parent.id
      : tree.activeNodeId,
  };
}

export function attachPositionAnalysis<TAnalysis>(
  tree: PositionTree<TAnalysis>,
  nodeId: string,
  analysis: TAnalysis,
): PositionTree<TAnalysis> {
  const node = requireNode(tree, nodeId);
  return {
    ...tree,
    nodes: { ...tree.nodes, [nodeId]: { ...node, analysis } },
  };
}

export function setPositionComment<TAnalysis>(
  tree: PositionTree<TAnalysis>,
  nodeId: string,
  comment: string | undefined,
): PositionTree<TAnalysis> {
  const node = requireNode(tree, nodeId);
  return {
    ...tree,
    nodes: { ...tree.nodes, [nodeId]: { ...node, comment } },
  };
}

export function assertValidPositionTree<TAnalysis>(
  tree: PositionTree<TAnalysis>,
): void {
  const root = requireNode(tree, tree.rootId);
  if (root.parentId !== null || root.origin !== "root") {
    throw new VariationTreeError("invalid-child", "The tree root is invalid.");
  }
  requireNode(tree, tree.activeNodeId);
  const original = getOriginalLine(tree);
  original.forEach((node, index) => {
    if (index === 0) return;
    if (
      node.origin !== "original" ||
      node.parentId !== original[index - 1]!.id
    ) {
      throw new VariationTreeError(
        "invalid-child",
        "The immutable original line is invalid.",
      );
    }
  });
  for (const node of Object.values(tree.nodes)) {
    for (const childId of node.childrenIds) {
      if (requireNode(tree, childId).parentId !== node.id) {
        throw new VariationTreeError(
          "invalid-child",
          `${childId} has the wrong parent.`,
        );
      }
    }
  }
}
