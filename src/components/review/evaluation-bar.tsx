"use client";

export type EvaluationScore =
  { kind: "cp"; whiteCp: number } | { kind: "mate"; whiteMate: number };

function whiteShare(score?: EvaluationScore) {
  if (!score) return 50;
  if (score.kind === "mate") return score.whiteMate > 0 ? 98 : 2;
  const pawns = score.whiteCp / 100;
  return Math.max(3, Math.min(97, 50 + 47 * Math.tanh(pawns / 4)));
}

export function formatEvaluation(score?: EvaluationScore) {
  if (!score) return "—";
  if (score.kind === "mate")
    return `${score.whiteMate > 0 ? "+" : "−"}M${Math.abs(score.whiteMate)}`;
  const value = score.whiteCp / 100;
  if (Math.abs(value) < 0.005) return "0.00";
  return `${value > 0 ? "+" : "−"}${Math.abs(value).toFixed(2)}`;
}

export function EvaluationBar({
  score,
  orientation = "white",
  thinking = false,
}: {
  score?: EvaluationScore;
  orientation?: "white" | "black";
  thinking?: boolean;
}) {
  const share = whiteShare(score);
  const label = formatEvaluation(score);
  return (
    <div
      className={`evaluation-bar ${orientation === "black" ? "is-flipped" : ""} ${thinking ? "is-thinking" : ""}`}
      role="meter"
      aria-label={`Evaluation ${label}. Positive values favor White.`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(share)}
    >
      <div className="evaluation-white" style={{ height: `${share}%` }} />
      <span className="eval-label eval-white-label">
        {share >= 50 ? label : "W"}
      </span>
      <span className="eval-label eval-black-label">
        {share < 50 ? label : "B"}
      </span>
      {thinking && <span className="eval-pulse" aria-hidden="true" />}
    </div>
  );
}
