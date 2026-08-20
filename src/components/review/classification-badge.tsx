import clsx from "clsx";

export type DisplayClassification =
  | "book"
  | "brilliant"
  | "great"
  | "best"
  | "excellent"
  | "good"
  | "inaccuracy"
  | "mistake"
  | "blunder"
  | "miss"
  | "forced"
  | "unknown";

export const classificationMeta: Record<
  DisplayClassification,
  { label: string; symbol: string; tone: string }
> = {
  book: { label: "Book", symbol: "B", tone: "book" },
  brilliant: { label: "Brilliant", symbol: "◆", tone: "special" },
  great: { label: "Great", symbol: "↗", tone: "special" },
  best: { label: "Best", symbol: "★", tone: "strong" },
  excellent: { label: "Excellent", symbol: "≋", tone: "strong" },
  good: { label: "Good", symbol: "•", tone: "good" },
  inaccuracy: { label: "Inaccuracy", symbol: "~", tone: "warning" },
  mistake: { label: "Mistake", symbol: "△", tone: "error" },
  blunder: { label: "Blunder", symbol: "⊘", tone: "severe" },
  miss: { label: "Miss", symbol: "◎", tone: "error" },
  forced: { label: "Forced", symbol: "┃", tone: "neutral" },
  unknown: { label: "Pending", symbol: "·", tone: "neutral" },
};

export function ClassificationBadge({
  classification,
  compact = false,
  className,
}: {
  classification: DisplayClassification;
  compact?: boolean;
  className?: string;
}) {
  const meta = classificationMeta[classification];
  return (
    <span
      className={clsx(
        "classification-badge",
        `classification-${meta.tone}`,
        `classification-kind-${classification}`,
        compact && "is-compact",
        className,
      )}
      title={meta.label}
      aria-label={meta.label}
    >
      <span aria-hidden="true">{meta.symbol}</span>
      {!compact && <strong>{meta.label}</strong>}
    </span>
  );
}
