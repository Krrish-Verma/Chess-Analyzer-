import type { ImportedGame, PositionTree } from "@/types";
import {
  addVariationMove,
  attachPositionAnalysis,
  createPositionTree,
  deleteVariation,
  getPathToNode,
  getSelectedLine,
  makeMainVariation,
  navigateToNode,
  returnToOriginalLine,
  selectVariationChild,
  type AddVariationResult,
  type VariationMoveInput,
} from "./position-tree";

/**
 * Stateful convenience wrapper around the pure position-tree operations. Store
 * integrations may use the pure functions directly for serializable updates.
 */
export class VariationManager<TAnalysis = unknown> {
  private tree: PositionTree<TAnalysis>;

  constructor(gameOrTree: ImportedGame | PositionTree<TAnalysis>) {
    this.tree =
      "moves" in gameOrTree
        ? createPositionTree<TAnalysis>(gameOrTree)
        : gameOrTree;
  }

  get snapshot(): PositionTree<TAnalysis> {
    return this.tree;
  }

  addMove(
    input: VariationMoveInput,
    origin: "user" | "engine" = "user",
    parentId = this.tree.activeNodeId,
  ): AddVariationResult<TAnalysis> {
    const result = addVariationMove(this.tree, parentId, input, origin);
    this.tree = result.tree;
    return result;
  }

  navigate(nodeId: string): PositionTree<TAnalysis> {
    this.tree = navigateToNode(this.tree, nodeId);
    return this.tree;
  }

  select(
    parentId: string,
    childId: string,
    navigate = true,
  ): PositionTree<TAnalysis> {
    this.tree = selectVariationChild(this.tree, parentId, childId, navigate);
    return this.tree;
  }

  makeMain(nodeId = this.tree.activeNodeId): PositionTree<TAnalysis> {
    this.tree = makeMainVariation(this.tree, nodeId);
    return this.tree;
  }

  delete(nodeId = this.tree.activeNodeId): PositionTree<TAnalysis> {
    this.tree = deleteVariation(this.tree, nodeId);
    return this.tree;
  }

  returnToGame(ply?: number): PositionTree<TAnalysis> {
    this.tree = returnToOriginalLine(this.tree, ply);
    return this.tree;
  }

  setAnalysis(nodeId: string, analysis: TAnalysis): PositionTree<TAnalysis> {
    this.tree = attachPositionAnalysis(this.tree, nodeId, analysis);
    return this.tree;
  }

  activePath() {
    return getPathToNode(this.tree);
  }

  selectedLine(startId?: string) {
    return getSelectedLine(this.tree, startId);
  }
}

export * from "./position-tree";
