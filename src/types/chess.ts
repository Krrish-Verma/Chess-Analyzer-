export type ChessColor = "white" | "black";

export type GameResult = "1-0" | "0-1" | "1/2-1/2" | "*";

export type TimeClass = "bullet" | "blitz" | "rapid" | "daily" | "unknown";

export type PlayerSide = {
  username: string;
  rating?: number;
  result?: string;
};

export type ImportedMove = {
  ply: number;
  san: string;
  uci: string;
  fenBefore: string;
  fenAfter: string;
  clockSeconds?: number;
  comment?: string;
  moveNumber: number;
  color: ChessColor;
};

export type ImportedGame = {
  id: string;
  source: "chess.com" | "pgn";
  sourceUrl?: string;
  /** The exact, unmodified input. Use `normalizedPgn` for identity/comparison. */
  pgn: string;
  normalizedPgn: string;
  headers: Record<string, string>;
  initialFen: string;
  variant: "standard";
  white: PlayerSide;
  black: PlayerSide;
  result: GameResult;
  timeControlRaw?: string;
  timeClass?: TimeClass;
  rated?: boolean;
  endTime?: number;
  termination?: string;
  eco?: string;
  openingName?: string;
  moves: ImportedMove[];
};

export type PositionMove = {
  san: string;
  uci: string;
  from: string;
  to: string;
  promotion?: string;
};

export type PositionNodeOrigin = "root" | "original" | "user" | "engine";

export type PositionNode<TAnalysis = unknown> = {
  id: string;
  parentId: string | null;
  childrenIds: string[];
  selectedChildId?: string;
  origin: PositionNodeOrigin;
  ply: number;
  move?: PositionMove;
  fen: string;
  comment?: string;
  originalPly?: number;
  analysis?: TAnalysis;
};

/**
 * Serializable variation state. `originalNodeIds` is the immutable spine and is
 * never rewritten by branch operations. `activeNodeId` is navigation state.
 */
export type PositionTree<TAnalysis = unknown> = {
  version: 1;
  rootId: string;
  activeNodeId: string;
  originalLeafId: string;
  originalNodeIds: string[];
  nodes: Record<string, PositionNode<TAnalysis>>;
};
