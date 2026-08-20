"use client";

import { useSearchParams } from "next/navigation";
import { Chess } from "chess.js";
import { AlertCircle, FileUp, Plus, X } from "lucide-react";
import {
  ChangeEvent,
  FormEvent,
  KeyboardEvent,
  useEffect,
  useRef,
  useState,
} from "react";

import { normalizePgn } from "@/chess/pgn-parser";
import { AnalysisChessComImport } from "@/components/analysis/chesscom-game-import";
import { ReviewWorkspace } from "@/components/review/review-workspace";
import { OpenReviewRepository } from "@/db";
import {
  usePreferencesStore,
  type BoardOrientation,
  type ReviewPreferences,
} from "@/stores/preferences-store";
import type { ImportedGame } from "@/types";

type ImportMode = "chesscom" | "pgn" | "fen";

const IMPORT_MODES: { id: ImportMode; label: string }[] = [
  { id: "chesscom", label: "Chess.com" },
  { id: "pgn", label: "PGN" },
  { id: "fen", label: "FEN" },
];

function positionPgn(fen: string, title = "Analysis position") {
  const escapedTitle = title
    .replaceAll("\\", "\\\\")
    .replaceAll('"', '\\"')
    .replaceAll(/\r?\n/g, " ");
  return `[Event "${escapedTitle}"]\n[Site "OpenReview Chess"]\n[Date "????.??.??"]\n[Round "?"]\n[White "White"]\n[Black "Black"]\n[Result "*"]\n[SetUp "1"]\n[FEN "${fen}"]\n\n*`;
}

function defaultGame() {
  return normalizePgn(positionPgn(new Chess().fen(), "Free analysis"));
}

function preferencesWithOrientation(
  orientation: BoardOrientation,
): ReviewPreferences {
  const current = usePreferencesStore.getState();
  return {
    analysisMode: current.analysisMode,
    showBestArrow: current.showBestArrow,
    lineCount: current.lineCount,
    showClassifications: current.showClassifications,
    showCommentary: current.showCommentary,
    coordinates: current.coordinates,
    orientation,
    autoplayEngineLine: current.autoplayEngineLine,
    threads: current.threads,
    hashMb: current.hashMb,
    perspective: current.perspective,
  };
}

export function AnalysisPageClient() {
  const searchParams = useSearchParams();
  const fileInput = useRef<HTMLInputElement>(null);
  const importDialog = useRef<HTMLDivElement>(null);
  const importTrigger = useRef<HTMLButtonElement>(null);
  const [game, setGame] = useState<ImportedGame>(() => defaultGame());
  const [importOpen, setImportOpen] = useState(false);
  const [mode, setMode] = useState<ImportMode>("chesscom");
  const [value, setValue] = useState("");
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const patchPreferences = usePreferencesStore((state) => state.patch);

  useEffect(() => {
    if (!importOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const previouslyFocused =
      importTrigger.current ?? (document.activeElement as HTMLElement | null);
    const frame = requestAnimationFrame(() =>
      importDialog.current
        ?.querySelector<HTMLElement>(
          ".analysis-username-field, .textarea, .field, button",
        )
        ?.focus(),
    );
    const handleDialogKeys = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setImportOpen(false);
        return;
      }
      if (event.key !== "Tab" || !importDialog.current) return;
      const focusable = [
        ...importDialog.current.querySelectorAll<HTMLElement>(
          "button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href]",
        ),
      ].filter((element) => element.getClientRects().length > 0);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable.at(-1)!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleDialogKeys);

    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", handleDialogKeys);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus();
    };
  }, [importOpen]);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      const requested = searchParams.get("position");
      if (!requested) return;
      const raw = sessionStorage.getItem("openreview:pending-position");
      if (!raw) return;
      try {
        const position = JSON.parse(raw) as {
          id?: unknown;
          fen?: unknown;
          title?: unknown;
          orientation?: unknown;
        };
        if (position.id !== requested || typeof position.fen !== "string")
          return;
        const legal = new Chess(position.fen).fen();
        setGame(
          normalizePgn(
            positionPgn(
              legal,
              typeof position.title === "string" && position.title
                ? position.title
                : "Analysis position",
            ),
          ),
        );
        if (
          position.orientation === "black" ||
          position.orientation === "white"
        )
          patchPreferences({ orientation: position.orientation });
      } catch {
        setError(
          "The saved FEN handoff was invalid. A fresh starting board is open instead.",
        );
      }
    }, 0);
    return () => window.clearTimeout(timeout);
  }, [patchPreferences, searchParams]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mode === "chesscom") return;
    try {
      const next =
        mode === "pgn"
          ? normalizePgn(value)
          : normalizePgn(
              positionPgn(
                new Chess(value.trim()).fen(),
                title.trim() || "Analysis position",
              ),
            );
      setGame(next);
      setError(null);
      setImportOpen(false);
      setValue("");
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The chess data could not be imported.",
      );
    }
  }

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setError("PGN files must be 2 MB or smaller.");
      return;
    }
    setMode("pgn");
    setValue(await file.text());
    setError(null);
    setImportOpen(true);
  }

  function handleTabKeyDown(
    event: KeyboardEvent<HTMLButtonElement>,
    currentIndex: number,
  ) {
    let nextIndex = currentIndex;
    if (event.key === "ArrowLeft") {
      nextIndex =
        (currentIndex - 1 + IMPORT_MODES.length) % IMPORT_MODES.length;
    } else if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % IMPORT_MODES.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = IMPORT_MODES.length - 1;
    } else {
      return;
    }
    event.preventDefault();
    const nextMode = IMPORT_MODES[nextIndex].id;
    setMode(nextMode);
    requestAnimationFrame(() =>
      document.getElementById(`analysis-import-tab-${nextMode}`)?.focus(),
    );
  }

  async function openChessComGame(
    nextGame: ImportedGame,
    orientation: BoardOrientation,
  ) {
    const nextPreferences = preferencesWithOrientation(orientation);
    patchPreferences({ orientation });
    try {
      const repository = new OpenReviewRepository();
      await Promise.allSettled([
        repository.saveGame(nextGame),
        repository.setPreference("review-settings", nextPreferences),
      ]);
    } catch {
      // The in-memory analysis remains usable when browser persistence is off.
    }
    setGame(nextGame);
    setError(null);
    setImportOpen(false);
  }

  return (
    <div className="analysis-route">
      <div className="site-width analysis-route-tools">
        <div>
          <span className="eyebrow">Standalone board</span>
          <p>Start fresh without changing any imported game.</p>
        </div>
        <div>
          <input
            ref={fileInput}
            className="sr-only"
            type="file"
            accept=".pgn,text/plain"
            onChange={upload}
          />
          <button
            className="button-ghost"
            type="button"
            onClick={(event) => {
              importTrigger.current = event.currentTarget;
              fileInput.current?.click();
            }}
          >
            <FileUp size={16} aria-hidden="true" /> Upload PGN
          </button>
          <button
            className="button-primary"
            type="button"
            onClick={(event) => {
              importTrigger.current = event.currentTarget;
              setMode("chesscom");
              setError(null);
              setImportOpen(true);
            }}
          >
            <Plus size={16} aria-hidden="true" /> Import game
          </button>
        </div>
      </div>
      {error && !importOpen && (
        <div className="site-width analysis-import-error" role="alert">
          <AlertCircle size={17} aria-hidden="true" />
          {error}
          <button type="button" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}
      <ReviewWorkspace key={game.id} initialGame={game} standalone />
      {importOpen && (
        <div
          className="analysis-import-backdrop"
          role="presentation"
          onMouseDown={(event) =>
            event.target === event.currentTarget && setImportOpen(false)
          }
        >
          <div
            ref={importDialog}
            className="paper-panel analysis-import-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="analysis-import-title"
          >
            <header>
              <div>
                <span className="eyebrow">New analysis</span>
                <h2 id="analysis-import-title">Choose a game to analyze</h2>
              </div>
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                aria-label="Close import dialog"
              >
                <X aria-hidden="true" />
              </button>
            </header>
            <div
              className="analysis-mode-tabs"
              role="tablist"
              aria-label="Import method"
            >
              {IMPORT_MODES.map((item, index) => (
                <button
                  id={`analysis-import-tab-${item.id}`}
                  type="button"
                  role="tab"
                  key={item.id}
                  tabIndex={mode === item.id ? 0 : -1}
                  aria-selected={mode === item.id}
                  aria-controls="analysis-import-panel"
                  onClick={() => {
                    setMode(item.id);
                    setError(null);
                  }}
                  onKeyDown={(event) => handleTabKeyDown(event, index)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <div
              id="analysis-import-panel"
              role="tabpanel"
              aria-labelledby={`analysis-import-tab-${mode}`}
            >
              {mode === "chesscom" ? (
                <AnalysisChessComImport onSelect={openChessComGame} />
              ) : (
                <form className="analysis-manual-import" onSubmit={submit}>
                  {mode === "pgn" ? (
                    <label>
                      Portable Game Notation
                      <textarea
                        className="textarea"
                        value={value}
                        onChange={(event) => setValue(event.target.value)}
                        placeholder={'[Event "My game"]\n\n1. e4 e5 2. Nf3'}
                      />
                    </label>
                  ) : (
                    <>
                      <label>
                        Forsyth–Edwards Notation
                        <input
                          className="field"
                          value={value}
                          onChange={(event) => setValue(event.target.value)}
                          placeholder="8/8/8/8/8/8/8/K6k w - - 0 1"
                        />
                      </label>
                      <label>
                        Position title <span>(optional)</span>
                        <input
                          className="field"
                          value={title}
                          onChange={(event) => setTitle(event.target.value)}
                          placeholder="Endgame study"
                        />
                      </label>
                    </>
                  )}
                  {error && (
                    <div className="analysis-dialog-error" role="alert">
                      <AlertCircle size={17} aria-hidden="true" />
                      <span>{error}</span>
                      <button type="button" onClick={() => setError(null)}>
                        Dismiss
                      </button>
                    </div>
                  )}
                  <footer>
                    <button
                      className="button-ghost"
                      type="button"
                      onClick={() => setImportOpen(false)}
                    >
                      Cancel
                    </button>
                    <button className="button-primary" type="submit">
                      Open analysis
                    </button>
                  </footer>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
