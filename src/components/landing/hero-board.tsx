import type { Color, PieceSymbol } from "chess.js";
import { ChessPiece } from "@/components/board/chess-piece";

type PreviewPiece = { color: Color; type: PieceSymbol } | null;

const pieces: PreviewPiece[] = [
  { color: "b", type: "r" },
  null,
  { color: "b", type: "b" },
  { color: "b", type: "q" },
  null,
  { color: "b", type: "r" },
  { color: "b", type: "k" },
  null,
  { color: "b", type: "p" },
  { color: "b", type: "p" },
  null,
  null,
  { color: "b", type: "b" },
  { color: "b", type: "p" },
  { color: "b", type: "p" },
  { color: "b", type: "p" },
  null,
  null,
  { color: "b", type: "n" },
  { color: "b", type: "p" },
  null,
  { color: "b", type: "n" },
  null,
  null,
  null,
  null,
  null,
  null,
  { color: "b", type: "p" },
  null,
  null,
  null,
  null,
  null,
  { color: "w", type: "b" },
  { color: "w", type: "p" },
  { color: "w", type: "p" },
  null,
  null,
  null,
  null,
  null,
  { color: "w", type: "n" },
  null,
  null,
  { color: "w", type: "n" },
  null,
  null,
  { color: "w", type: "p" },
  { color: "w", type: "p" },
  { color: "w", type: "p" },
  null,
  { color: "w", type: "b" },
  { color: "w", type: "p" },
  { color: "w", type: "p" },
  { color: "w", type: "p" },
  { color: "w", type: "r" },
  null,
  { color: "w", type: "b" },
  { color: "w", type: "q" },
  null,
  { color: "w", type: "r" },
  { color: "w", type: "k" },
  null,
];

export function HeroBoard() {
  return (
    <div className="hero-visual" aria-hidden="true">
      <div className="orbit orbit-one" />
      <div className="orbit orbit-two" />
      <div className="preview-card">
        <div className="preview-topline">
          <span>Local analysis</span>
          <span className="engine-ready">
            <i /> Engine ready
          </span>
        </div>
        <div className="preview-board-wrap">
          <div className="mini-eval">
            <span />
          </div>
          <div className="preview-board">
            {pieces.map((piece, index) => (
              <span
                key={index}
                className={
                  (Math.floor(index / 8) + index) % 2 ? "dark" : "light"
                }
              >
                {piece && <ChessPiece color={piece.color} type={piece.type} />}
              </span>
            ))}
          </div>
        </div>
        <div className="preview-note">
          <span className="note-symbol">↗</span>
          <span>
            <strong>Explore from any move</strong>
            Your original game always stays intact.
          </span>
        </div>
      </div>
    </div>
  );
}
