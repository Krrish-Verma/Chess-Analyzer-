import type { CSSProperties } from "react";
import type { Color, PieceSymbol } from "chess.js";
import clsx from "clsx";
import "./chess-piece.css";

const pieceAssets: Record<Color, Record<PieceSymbol, string>> = {
  w: {
    p: "/pieces/chessnut/wP.svg",
    n: "/pieces/chessnut/wN.svg",
    b: "/pieces/chessnut/wB.svg",
    r: "/pieces/chessnut/wR.svg",
    q: "/pieces/chessnut/wQ.svg",
    k: "/pieces/chessnut/wK.svg",
  },
  b: {
    p: "/pieces/chessnut/bP.svg",
    n: "/pieces/chessnut/bN.svg",
    b: "/pieces/chessnut/bB.svg",
    r: "/pieces/chessnut/bR.svg",
    q: "/pieces/chessnut/bQ.svg",
    k: "/pieces/chessnut/bK.svg",
  },
};

export function ChessPiece({
  color,
  type,
  className,
}: {
  color: Color;
  type: PieceSymbol;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={clsx(
        "chess-piece",
        color === "w" ? "piece-white" : "piece-black",
        className,
      )}
      style={
        { "--piece-image": `url(${pieceAssets[color][type]})` } as CSSProperties
      }
    />
  );
}
