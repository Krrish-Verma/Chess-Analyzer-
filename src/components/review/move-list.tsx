"use client";

import { useEffect, useMemo, useRef } from "react";
import clsx from "clsx";
import {
  ClassificationBadge,
  DisplayClassification,
} from "./classification-badge";

export type MoveListItem = {
  ply: number;
  san: string;
  classification?: DisplayClassification;
  origin?: "original" | "user" | "engine";
};

export function MoveList({
  moves,
  currentPly,
  onNavigate,
}: {
  moves: MoveListItem[];
  currentPly: number;
  onNavigate: (ply: number) => void;
}) {
  const activeRef = useRef<HTMLButtonElement>(null);
  const rows = useMemo(() => {
    const byMove = new Map<
      number,
      { white?: MoveListItem; black?: MoveListItem }
    >();
    moves.forEach((move) => {
      const moveNumber = Math.ceil(move.ply / 2);
      const row = byMove.get(moveNumber) ?? {};
      if (move.ply % 2) row.white = move;
      else row.black = move;
      byMove.set(moveNumber, row);
    });
    return [...byMove.entries()];
  }, [moves]);

  useEffect(() => {
    activeRef.current?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: "smooth",
    });
  }, [currentPly]);

  function moveButton(move?: MoveListItem) {
    if (!move) return <span />;
    const active = move.ply === currentPly;
    return (
      <button
        ref={active ? activeRef : undefined}
        type="button"
        className={clsx(
          "move-cell",
          active && "is-current",
          move.origin && `origin-${move.origin}`,
        )}
        onClick={() => onNavigate(move.ply)}
        aria-current={active ? "step" : undefined}
        aria-label={`Go to move ${Math.ceil(move.ply / 2)}${move.ply % 2 ? " White" : " Black"}: ${move.san}${move.classification ? `, ${move.classification}` : ""}`}
      >
        <span>{move.san}</span>
        {move.classification && (
          <ClassificationBadge compact classification={move.classification} />
        )}
      </button>
    );
  }

  return (
    <div className="move-list" aria-label="Game moves">
      {rows.map(([moveNumber, row]) => (
        <div className="move-row" key={moveNumber}>
          <span className="move-number">{moveNumber}.</span>
          {moveButton(row.white)}
          {moveButton(row.black)}
        </div>
      ))}
    </div>
  );
}
