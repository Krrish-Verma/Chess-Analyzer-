"use client";

import {
  CSSProperties,
  DragEvent,
  KeyboardEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { Chess, PieceSymbol, Square } from "chess.js";
import clsx from "clsx";
import { ChessPiece } from "./chess-piece";
import "./chess-board.css";

export type BoardArrow = {
  from: Square;
  to: Square;
  tone?: "best" | "candidate" | "variation";
  label?: string;
};

export type BoardMove = {
  from: Square;
  to: Square;
  promotion?: PieceSymbol;
  san: string;
  uci: string;
  fen: string;
};

type PromotionRequest = {
  from: Square;
  to: Square;
  choices: PieceSymbol[];
};

type FenScoped<T> = {
  fen: string;
  value: T;
};

type Props = {
  fen: string;
  orientation?: "white" | "black";
  coordinates?: boolean;
  interactive?: boolean;
  lastMove?: { from: Square; to: Square };
  arrows?: BoardArrow[];
  classification?: {
    square: Square;
    symbol: string;
    label: string;
    tone?: string;
  };
  onMove?: (move: BoardMove) => boolean | void;
  onIllegalMove?: (message: string) => void;
};

const files = ["a", "b", "c", "d", "e", "f", "g", "h"] as const;
const ranks = ["8", "7", "6", "5", "4", "3", "2", "1"] as const;

const pieceNames: Record<PieceSymbol, string> = {
  p: "pawn",
  n: "knight",
  b: "bishop",
  r: "rook",
  q: "queen",
  k: "king",
};

function boardSquares(orientation: "white" | "black") {
  const orderedFiles = orientation === "white" ? files : [...files].reverse();
  const orderedRanks = orientation === "white" ? ranks : [...ranks].reverse();
  return orderedRanks.flatMap((rank) =>
    orderedFiles.map((file) => `${file}${rank}` as Square),
  );
}

function moveLabel(chess: Chess, square: Square) {
  const piece = chess.get(square);
  if (!piece) return `${square}, empty`;
  return `${square}, ${piece.color === "w" ? "White" : "Black"} ${pieceNames[piece.type]}`;
}

function tryMove(
  chess: Chess,
  from: Square,
  to: Square,
  promotion?: PieceSymbol,
) {
  try {
    return chess.move({ from, to, promotion });
  } catch {
    return null;
  }
}

function squarePoint(square: Square, orientation: "white" | "black") {
  const file = files.indexOf(square[0] as (typeof files)[number]);
  const rank = Number(square[1]);
  const x = orientation === "white" ? file : 7 - file;
  const y = orientation === "white" ? 8 - rank : rank - 1;
  return { x: (x + 0.5) * 12.5, y: (y + 0.5) * 12.5 };
}

export function ChessBoard({
  fen,
  orientation = "white",
  coordinates = true,
  interactive = true,
  lastMove,
  arrows = [],
  classification,
  onMove,
  onIllegalMove,
}: Props) {
  const chess = useMemo(() => {
    try {
      return new Chess(fen);
    } catch {
      return new Chess();
    }
  }, [fen]);
  const squares = useMemo(() => boardSquares(orientation), [orientation]);
  const [selection, setSelection] = useState<FenScoped<Square> | null>(null);
  const [focusedIndex, setFocusedIndex] = useState(
    orientation === "white" ? 56 : 0,
  );
  const [promotionState, setPromotionState] =
    useState<FenScoped<PromotionRequest> | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const boardRef = useRef<HTMLDivElement>(null);
  const selected = selection?.fen === fen ? selection.value : null;
  const promotion = promotionState?.fen === fen ? promotionState.value : null;

  function setSelected(square: Square | null) {
    setSelection(square ? { fen, value: square } : null);
  }

  function setPromotion(request: PromotionRequest | null) {
    setPromotionState(request ? { fen, value: request } : null);
  }

  const legalTargets = useMemo(() => {
    if (!selected) return new Set<Square>();
    return new Set(
      chess
        .moves({ square: selected, verbose: true })
        .map((move) => move.to as Square),
    );
  }, [chess, selected]);

  function completeMove(
    from: Square,
    to: Square,
    promotionPiece?: PieceSymbol,
  ) {
    const next = new Chess(fen);
    const move = tryMove(next, from, to, promotionPiece);
    if (!move) {
      const message = `${from} to ${to} is not legal in this position.`;
      setAnnouncement(message);
      onIllegalMove?.(message);
      setSelected(null);
      return false;
    }

    const payload: BoardMove = {
      from,
      to,
      promotion: move.promotion,
      san: move.san,
      uci: `${move.from}${move.to}${move.promotion ?? ""}`,
      fen: next.fen(),
    };
    if (onMove?.(payload) === false) return false;
    setAnnouncement(
      `${move.san} played. ${next.turn() === "w" ? "White" : "Black"} to move.`,
    );
    setSelected(null);
    setPromotion(null);
    return true;
  }

  function requestMove(from: Square, to: Square) {
    const candidates = chess
      .moves({ square: from, verbose: true })
      .filter((move) => move.to === to);
    if (!candidates.length) return completeMove(from, to);
    const promotions = candidates
      .map((move) => move.promotion)
      .filter((piece): piece is PieceSymbol => Boolean(piece));
    if (promotions.length > 1) {
      setPromotion({ from, to, choices: [...new Set(promotions)] });
      return true;
    }
    return completeMove(from, to, promotions[0]);
  }

  function selectSquare(square: Square) {
    if (!interactive) return;
    if (selected) {
      if (selected === square) {
        setSelected(null);
        setAnnouncement("Selection cleared.");
        return;
      }
      if (legalTargets.has(square)) {
        requestMove(selected, square);
        return;
      }
    }
    const piece = chess.get(square);
    if (piece?.color === chess.turn()) {
      setSelected(square);
      const moves = chess.moves({ square, verbose: true });
      setAnnouncement(
        `${moveLabel(chess, square)} selected. ${moves.length} legal moves.`,
      );
    } else {
      setSelected(null);
      setAnnouncement(
        `${moveLabel(chess, square)}. Select a ${chess.turn() === "w" ? "White" : "Black"} piece.`,
      );
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next = index;
    if (event.key === "ArrowLeft") next = Math.max(0, index - 1);
    else if (event.key === "ArrowRight") next = Math.min(63, index + 1);
    else if (event.key === "ArrowUp") next = Math.max(0, index - 8);
    else if (event.key === "ArrowDown") next = Math.min(63, index + 8);
    else if (event.key === "Home") next = Math.floor(index / 8) * 8;
    else if (event.key === "End") next = Math.floor(index / 8) * 8 + 7;
    else if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      selectSquare(squares[index]);
      return;
    } else return;

    event.preventDefault();
    setFocusedIndex(next);
    const buttons =
      boardRef.current?.querySelectorAll<HTMLButtonElement>(".board-square");
    buttons?.[next]?.focus();
  }

  function onDragStart(event: DragEvent<HTMLButtonElement>, square: Square) {
    if (!interactive || chess.get(square)?.color !== chess.turn()) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("application/x-openreview-square", square);
    setSelected(square);
  }

  function onDrop(event: DragEvent<HTMLButtonElement>, square: Square) {
    event.preventDefault();
    const from = event.dataTransfer.getData(
      "application/x-openreview-square",
    ) as Square;
    if (from) requestMove(from, square);
  }

  return (
    <div className="board-shell">
      <div
        ref={boardRef}
        className="chess-board"
        role="grid"
        aria-label={`Chessboard, ${orientation} orientation. ${chess.turn() === "w" ? "White" : "Black"} to move.`}
      >
        {squares.map((square, index) => {
          const piece = chess.get(square);
          const isLight =
            (files.indexOf(square[0] as (typeof files)[number]) +
              Number(square[1])) %
              2 ===
            1;
          const isLast = lastMove?.from === square || lastMove?.to === square;
          const legal = legalTargets.has(square);
          const capture = legal && Boolean(piece);
          const showFile = coordinates && index >= 56;
          const showRank = coordinates && index % 8 === 0;
          return (
            <button
              key={square}
              type="button"
              className={clsx(
                "board-square",
                isLight ? "board-light" : "board-dark",
                {
                  "is-selected": selected === square,
                  "is-last": isLast,
                  "is-legal": legal,
                  "is-capture": capture,
                },
              )}
              aria-label={moveLabel(chess, square)}
              aria-pressed={selected === square}
              tabIndex={focusedIndex === index ? 0 : -1}
              draggable={interactive && piece?.color === chess.turn()}
              onClick={() => selectSquare(square)}
              onFocus={() => setFocusedIndex(index)}
              onKeyDown={(event) => onKeyDown(event, index)}
              onDragStart={(event) => onDragStart(event, square)}
              onDragOver={(event) => {
                if (interactive) event.preventDefault();
              }}
              onDrop={(event) => onDrop(event, square)}
            >
              {showRank && <span className="rank-label">{square[1]}</span>}
              {showFile && <span className="file-label">{square[0]}</span>}
              {piece && <ChessPiece color={piece.color} type={piece.type} />}
              {legal && <span className="legal-marker" aria-hidden="true" />}
            </button>
          );
        })}

        <div className="board-arrows" aria-hidden="true">
          {arrows.map((arrow, index) => {
            const from = squarePoint(arrow.from, orientation);
            const to = squarePoint(arrow.to, orientation);
            const dx = to.x - from.x;
            const dy = to.y - from.y;
            const length = Math.sqrt(dx * dx + dy * dy) - 3.2;
            const angle = Math.atan2(dy, dx) * (180 / Math.PI);
            const style = {
              "--arrow-x": `${from.x}%`,
              "--arrow-y": `${from.y}%`,
              "--arrow-length": `${length}%`,
              "--arrow-angle": `${angle}deg`,
            } as CSSProperties;
            return (
              <span
                key={`${arrow.from}-${arrow.to}-${index}`}
                className={`board-arrow arrow-${arrow.tone ?? "candidate"}`}
                style={style}
              />
            );
          })}
        </div>

        {classification && (
          <span
            className={`classification-pin tone-${classification.tone ?? "best"}`}
            style={
              {
                "--pin-x": `${squarePoint(classification.square, orientation).x}%`,
                "--pin-y": `${squarePoint(classification.square, orientation).y}%`,
              } as CSSProperties
            }
            title={classification.label}
            aria-hidden="true"
          >
            {classification.symbol}
          </span>
        )}

        {promotion && (
          <div className="promotion-backdrop" role="presentation">
            <div
              className="promotion-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="promotion-title"
            >
              <strong id="promotion-title">Choose promotion piece</strong>
              <div>
                {promotion.choices.map((piece) => (
                  <button
                    type="button"
                    key={piece}
                    onClick={() =>
                      completeMove(promotion.from, promotion.to, piece)
                    }
                    aria-label={`Promote to ${pieceNames[piece]}`}
                  >
                    <ChessPiece color={chess.turn()} type={piece} />
                  </button>
                ))}
              </div>
              <button
                className="promotion-cancel"
                type="button"
                onClick={() => setPromotion(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
    </div>
  );
}
