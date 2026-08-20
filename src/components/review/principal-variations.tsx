"use client";

import { Check, Clipboard, GitBranch, Play } from "lucide-react";
import { useState } from "react";
import { EvaluationScore, formatEvaluation } from "./evaluation-bar";

export type DisplayVariation = {
  rank: number;
  score: EvaluationScore;
  movesSan: string[];
  movesUci: string[];
};

export function PrincipalVariations({
  variations,
  onPlay,
  onAdd,
}: {
  variations: DisplayVariation[];
  onPlay?: (variation: DisplayVariation) => void;
  onAdd?: (variation: DisplayVariation) => void;
}) {
  const [copied, setCopied] = useState<number | null>(null);

  async function copyLine(variation: DisplayVariation) {
    await navigator.clipboard.writeText(variation.movesSan.join(" "));
    setCopied(variation.rank);
    window.setTimeout(() => setCopied(null), 1300);
  }

  if (!variations.length) {
    return (
      <div className="pv-empty">
        <span className="analysis-spinner" aria-hidden="true" />
        <div>
          <strong>Waiting for a principal variation</strong>
          <p>
            The local engine will show legal candidate lines as soon as search
            begins.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="pv-list">
      {variations.map((variation) => (
        <article className="pv-line" key={variation.rank}>
          <div className="pv-rank">{variation.rank}</div>
          <div className="pv-score">{formatEvaluation(variation.score)}</div>
          <p>
            {variation.movesSan.map((move, index) => (
              <span
                key={`${move}-${index}`}
                className={index === 0 ? "pv-first" : undefined}
              >
                {move}
              </span>
            ))}
          </p>
          <div className="pv-actions">
            <button
              type="button"
              aria-label={`Play candidate line ${variation.rank}`}
              onClick={() => onPlay?.(variation)}
            >
              <Play size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label={`Add candidate line ${variation.rank} as variation`}
              onClick={() => onAdd?.(variation)}
            >
              <GitBranch size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label={`Copy candidate line ${variation.rank}`}
              onClick={() => copyLine(variation)}
            >
              {copied === variation.rank ? (
                <Check size={14} aria-hidden="true" />
              ) : (
                <Clipboard size={14} aria-hidden="true" />
              )}
            </button>
          </div>
        </article>
      ))}
    </div>
  );
}
