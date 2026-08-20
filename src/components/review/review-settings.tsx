"use client";

import { useEffect, useRef } from "react";
import { RotateCcw, X } from "lucide-react";
import {
  DEFAULT_REVIEW_PREFERENCES,
  ReviewPreferences,
  usePreferencesStore,
} from "@/stores/preferences-store";

export function ReviewSettings({
  open,
  onClose,
  onChange,
}: {
  open: boolean;
  onClose: () => void;
  onChange?: (settings: ReviewPreferences) => void;
}) {
  const settings = usePreferencesStore();
  const dialogRef = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);

  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const frame = requestAnimationFrame(() =>
      dialogRef.current?.querySelector<HTMLElement>("button")?.focus(),
    );
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") closeRef.current();
    };
    document.addEventListener("keydown", closeOnEscape);

    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", closeOnEscape);
      previouslyFocused?.focus();
    };
  }, [open]);

  function patch(update: Partial<ReviewPreferences>) {
    const next = {
      analysisMode: settings.analysisMode,
      showBestArrow: settings.showBestArrow,
      lineCount: settings.lineCount,
      showClassifications: settings.showClassifications,
      showCommentary: settings.showCommentary,
      coordinates: settings.coordinates,
      orientation: settings.orientation,
      autoplayEngineLine: settings.autoplayEngineLine,
      threads: settings.threads,
      hashMb: settings.hashMb,
      perspective: settings.perspective,
      ...update,
    };
    settings.patch(update);
    onChange?.(next);
  }

  if (!open) return null;
  return (
    <div
      className="settings-backdrop"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <section
        ref={dialogRef}
        className="settings-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
      >
        <header>
          <div>
            <span className="eyebrow">Review preferences</span>
            <h2 id="settings-title">Analysis settings</h2>
          </div>
          <button
            className="icon-button"
            type="button"
            onClick={onClose}
            aria-label="Close settings"
          >
            <X aria-hidden="true" />
          </button>
        </header>

        <div className="settings-content">
          <fieldset>
            <legend>Analysis quality</legend>
            <div className="segment-control">
              {(["fast", "standard", "deep"] as const).map((mode) => (
                <button
                  type="button"
                  key={mode}
                  aria-pressed={settings.analysisMode === mode}
                  onClick={() => patch({ analysisMode: mode })}
                >
                  {mode}
                </button>
              ))}
            </div>
            <p>Deep analysis may take several minutes on slower devices.</p>
          </fieldset>

          <fieldset>
            <legend>Review perspective</legend>
            <select
              className="settings-select"
              value={settings.perspective}
              onChange={(event) =>
                patch({
                  perspective: event.target
                    .value as ReviewPreferences["perspective"],
                })
              }
            >
              <option value="both">Both sides</option>
              <option value="white">White only</option>
              <option value="black">Black only</option>
            </select>
          </fieldset>

          <fieldset>
            <legend>Board</legend>
            <label className="setting-row">
              <span>
                <strong>Orientation</strong>
                <small>Choose the side shown nearest you.</small>
              </span>
              <select
                value={settings.orientation}
                onChange={(event) =>
                  patch({
                    orientation: event.target
                      .value as ReviewPreferences["orientation"],
                  })
                }
              >
                <option value="white">White</option>
                <option value="black">Black</option>
              </select>
            </label>
            <Toggle
              label="Coordinates"
              description="Show file and rank labels."
              checked={settings.coordinates}
              onChange={(value) => patch({ coordinates: value })}
            />
            <Toggle
              label="Move classifications"
              description="Show the move symbol on the board."
              checked={settings.showClassifications}
              onChange={(value) => patch({ showClassifications: value })}
            />
          </fieldset>

          <fieldset>
            <legend>Engine display</legend>
            <Toggle
              label="Best-move arrow"
              description="Point to the top engine choice."
              checked={settings.showBestArrow}
              onChange={(value) => patch({ showBestArrow: value })}
            />
            <Toggle
              label="Commentary"
              description="Show deterministic move explanations."
              checked={settings.showCommentary}
              onChange={(value) => patch({ showCommentary: value })}
            />
            <Toggle
              label="Autoplay engine lines"
              description="Continue a selected candidate automatically."
              checked={settings.autoplayEngineLine}
              onChange={(value) => patch({ autoplayEngineLine: value })}
            />
            <label className="setting-row">
              <span>
                <strong>Candidate lines</strong>
                <small>One or three principal variations.</small>
              </span>
              <select
                value={settings.lineCount}
                onChange={(event) =>
                  patch({ lineCount: Number(event.target.value) as 1 | 3 })
                }
              >
                <option value={1}>One</option>
                <option value={3}>Three</option>
              </select>
            </label>
            <label className="setting-row">
              <span>
                <strong>Hash memory</strong>
                <small>Engine transposition table size.</small>
              </span>
              <select
                value={settings.hashMb}
                onChange={(event) =>
                  patch({ hashMb: Number(event.target.value) })
                }
              >
                <option value={16}>16 MB</option>
                <option value={32}>32 MB</option>
                <option value={64}>64 MB</option>
                <option value={128}>128 MB</option>
                <option value={256}>256 MB</option>
              </select>
            </label>
            <p>
              This Stockfish build is single-threaded. Multi-worker support can
              be added later.
            </p>
          </fieldset>
        </div>

        <footer>
          <button
            className="button-ghost"
            type="button"
            onClick={() => {
              settings.reset();
              onChange?.(DEFAULT_REVIEW_PREFERENCES);
            }}
          >
            <RotateCcw size={15} aria-hidden="true" /> Reset settings
          </button>
          <button className="button-primary" type="button" onClick={onClose}>
            Done
          </button>
        </footer>
      </section>
    </div>
  );
}

function Toggle({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="setting-row">
      <span>
        <strong>{label}</strong>
        <small>{description}</small>
      </span>
      <input
        className="toggle-input"
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  );
}
