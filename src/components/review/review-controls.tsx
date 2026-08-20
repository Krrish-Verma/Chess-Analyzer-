"use client";

import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Pause,
  Play,
} from "lucide-react";

export function ReviewControls({
  current,
  last,
  autoplay,
  onFirst,
  onPrevious,
  onNext,
  onLast,
  onToggleAutoplay,
}: {
  current: number;
  last: number;
  autoplay: boolean;
  onFirst: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onLast: () => void;
  onToggleAutoplay: () => void;
}) {
  return (
    <div className="review-controls" aria-label="Move navigation controls">
      <button
        type="button"
        onClick={onFirst}
        disabled={current === 0}
        aria-label="First position"
      >
        <ChevronsLeft aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={onPrevious}
        disabled={current === 0}
        aria-label="Previous move"
      >
        <ChevronLeft aria-hidden="true" />
      </button>
      <button
        className="play-control"
        type="button"
        onClick={onToggleAutoplay}
        aria-label={autoplay ? "Pause autoplay" : "Start autoplay"}
      >
        {autoplay ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
      </button>
      <button
        type="button"
        onClick={onNext}
        disabled={current >= last}
        aria-label="Next move"
      >
        <ChevronRight aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={onLast}
        disabled={current >= last}
        aria-label="Last position"
      >
        <ChevronsRight aria-hidden="true" />
      </button>
    </div>
  );
}
