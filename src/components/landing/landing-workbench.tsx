"use client";

import {
  ChangeEvent,
  FormEvent,
  KeyboardEvent,
  useId,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import { Chess } from "chess.js";
import { normalizePgn } from "@/chess/pgn-parser";
import { OpenReviewRepository } from "@/db";
import {
  AlertCircle,
  ArrowRight,
  Check,
  FileText,
  Search,
  Upload,
} from "lucide-react";

type Tab = "username" | "paste" | "upload" | "position";

const tabs: { id: Tab; label: string }[] = [
  { id: "username", label: "Chess.com username" },
  { id: "paste", label: "Paste PGN" },
  { id: "upload", label: "Upload PGN" },
  { id: "position", label: "Analyze position" },
];

const usernamePattern = /^[A-Za-z0-9_-]{1,50}$/;
const maxPgnBytes = 2 * 1024 * 1024;

function stableHash(value: string) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function splitPgnGames(value: string) {
  const starts = [...value.matchAll(/^\s*\[Event\s+/gm)].map(
    (match) => match.index ?? 0,
  );
  if (starts.length <= 1) return value.trim() ? [value.trim()] : [];
  return starts
    .map((start, index) =>
      value.slice(start, starts[index + 1] ?? value.length).trim(),
    )
    .filter(Boolean);
}

function pgnLabel(pgn: string, index: number) {
  const chess = new Chess();
  chess.loadPgn(pgn, { strict: false });
  const headers = chess.getHeaders();
  const players = [headers.White, headers.Black].filter(Boolean).join(" vs ");
  return players || headers.Event || `Game ${index + 1}`;
}

export function LandingWorkbench() {
  const router = useRouter();
  const tabId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<Tab>("username");
  const [username, setUsername] = useState("");
  const [pgn, setPgn] = useState("");
  const [fen, setFen] = useState("");
  const [positionTitle, setPositionTitle] = useState("");
  const [orientation, setOrientation] = useState<"white" | "black">("white");
  const [error, setError] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [games, setGames] = useState<{ pgn: string; label: string }[]>([]);

  function activate(next: Tab) {
    setTab(next);
    setError(null);
    setGames([]);
  }

  function moveTab(event: KeyboardEvent<HTMLButtonElement>, current: Tab) {
    const currentIndex = tabs.findIndex((item) => item.id === current);
    let nextIndex = currentIndex;
    if (event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    } else if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % tabs.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = tabs.length - 1;
    } else {
      return;
    }

    event.preventDefault();
    const next = tabs[nextIndex].id;
    activate(next);
    requestAnimationFrame(() =>
      document.getElementById(`${tabId}-${next}`)?.focus(),
    );
  }

  function submitUsername(event: FormEvent) {
    event.preventDefault();
    const normalized = username.trim().toLowerCase();
    if (!usernamePattern.test(normalized)) {
      setError("Use 1–50 letters, numbers, hyphens, or underscores.");
      return;
    }
    router.push(`/player/${encodeURIComponent(normalized)}`);
  }

  function validateGames(raw: string) {
    if (!raw.trim()) throw new Error("Paste a PGN before continuing.");
    if (new Blob([raw]).size > maxPgnBytes)
      throw new Error("PGN files must be 2 MB or smaller.");

    const parsed = splitPgnGames(raw).map((game, index) => {
      const chess = new Chess();
      try {
        chess.loadPgn(game, { strict: false });
      } catch (reason) {
        const detail =
          reason instanceof Error ? reason.message : "Illegal move sequence";
        throw new Error(`Game ${index + 1} could not be parsed: ${detail}`);
      }
      if (chess.history().length === 0)
        throw new Error(`Game ${index + 1} contains no moves.`);
      return { pgn: game, label: pgnLabel(game, index) };
    });
    if (!parsed.length) throw new Error("No PGN game was found.");
    return parsed;
  }

  async function openPgn(raw: string) {
    const game = normalizePgn(raw);
    sessionStorage.setItem(
      "openreview:pending-game",
      JSON.stringify({
        id: game.id,
        source: "pgn",
        pgn: raw,
        importedAt: Date.now(),
      }),
    );
    try {
      await new OpenReviewRepository().saveGame(game);
    } catch {
      // The review route can still use the session handoff and explain that saving is unavailable.
    }
    router.push(`/review/${game.id}`);
  }

  function submitPgn(event: FormEvent) {
    event.preventDefault();
    try {
      const parsed = validateGames(pgn);
      setError(null);
      if (parsed.length > 1) {
        setGames(parsed);
        return;
      }
      void openPgn(parsed[0].pgn);
    } catch (reason) {
      setGames([]);
      setError(
        reason instanceof Error ? reason.message : "The PGN could not be read.",
      );
    }
  }

  async function loadFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setError(null);
    setGames([]);
    if (file.size > maxPgnBytes) {
      setError("PGN files must be 2 MB or smaller.");
      return;
    }
    if (
      !file.name.toLowerCase().endsWith(".pgn") &&
      !file.type.startsWith("text/")
    ) {
      setError("Choose a .pgn or plain-text PGN file.");
      return;
    }
    const text = await file.text();
    setFileName(file.name);
    setPgn(text);
    try {
      const parsed = validateGames(text);
      if (parsed.length > 1) setGames(parsed);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "The PGN could not be read.",
      );
    }
  }

  function submitPosition(event: FormEvent) {
    event.preventDefault();
    try {
      const chess = new Chess(fen.trim());
      const id = `fen-${stableHash(chess.fen())}`;
      sessionStorage.setItem(
        "openreview:pending-position",
        JSON.stringify({
          id,
          fen: chess.fen(),
          orientation,
          title: positionTitle.trim(),
          savedAt: Date.now(),
        }),
      );
      setError(null);
      router.push(`/analysis?position=${encodeURIComponent(id)}`);
    } catch {
      setError("Enter a complete, legal FEN position.");
    }
  }

  return (
    <div className="paper-panel import-card">
      <div
        className="import-tabs"
        role="tablist"
        aria-label="Game import method"
      >
        {tabs.map((item) => (
          <button
            type="button"
            id={`${tabId}-${item.id}`}
            key={item.id}
            role="tab"
            aria-selected={tab === item.id}
            aria-controls={`${tabId}-${item.id}-panel`}
            tabIndex={tab === item.id ? 0 : -1}
            onKeyDown={(event) => moveTab(event, item.id)}
            onClick={() => activate(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div
        className="import-body"
        role="tabpanel"
        id={`${tabId}-${tab}-panel`}
        aria-labelledby={`${tabId}-${tab}`}
      >
        {tab === "username" && (
          <form onSubmit={submitUsername}>
            <label htmlFor="username">Public Chess.com username</label>
            <div className="joined-field">
              <span aria-hidden="true">
                <Search size={19} />
              </span>
              <input
                className="field"
                id="username"
                autoCapitalize="none"
                autoComplete="off"
                maxLength={50}
                placeholder="e.g. hikaru"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                aria-describedby={error ? "import-error" : "username-hint"}
              />
              <button className="button-primary" type="submit">
                Find games <ArrowRight size={17} aria-hidden="true" />
              </button>
            </div>
            <p id="username-hint" className="form-hint">
              We only request public profile and game archive data.
            </p>
          </form>
        )}

        {tab === "paste" && (
          <form onSubmit={submitPgn}>
            <label htmlFor="pgn-paste">Portable Game Notation</label>
            <textarea
              className="textarea"
              id="pgn-paste"
              placeholder={
                '[Event "Casual game"]\n[White "Player A"]\n[Black "Player B"]\n\n1. e4 e5 2. Nf3 Nc6'
              }
              value={pgn}
              onChange={(event) => setPgn(event.target.value)}
            />
            <div className="form-actions">
              <p className="form-hint">
                Comments and NAGs are accepted. Imported evaluations are
                ignored.
              </p>
              <button className="button-primary" type="submit">
                Review PGN <ArrowRight size={17} aria-hidden="true" />
              </button>
            </div>
          </form>
        )}

        {tab === "upload" && (
          <form onSubmit={submitPgn}>
            <input
              ref={fileInput}
              className="sr-only"
              id="pgn-file"
              type="file"
              accept=".pgn,text/plain,application/x-chess-pgn"
              onChange={loadFile}
            />
            <button
              className="upload-zone"
              type="button"
              onClick={() => fileInput.current?.click()}
            >
              {fileName ? (
                <Check size={28} aria-hidden="true" />
              ) : (
                <Upload size={28} aria-hidden="true" />
              )}
              <strong>{fileName ?? "Choose a PGN file"}</strong>
              <span>
                {fileName
                  ? "Ready to validate"
                  : "Plain-text .pgn · up to 2 MB"}
              </span>
            </button>
            <div className="form-actions">
              <p className="form-hint">
                Files with multiple games open a game picker.
              </p>
              <button className="button-primary" type="submit" disabled={!pgn}>
                Continue <ArrowRight size={17} aria-hidden="true" />
              </button>
            </div>
          </form>
        )}

        {tab === "position" && (
          <form onSubmit={submitPosition}>
            <label htmlFor="fen">Forsyth–Edwards Notation</label>
            <input
              className="field fen-field"
              id="fen"
              placeholder="8/8/8/8/8/8/8/K6k w - - 0 1"
              value={fen}
              onChange={(event) => setFen(event.target.value)}
            />
            <div className="position-options">
              <label>
                Position title <span>(optional)</span>
                <input
                  className="field"
                  value={positionTitle}
                  onChange={(event) => setPositionTitle(event.target.value)}
                  placeholder="Endgame study"
                />
              </label>
              <label>
                Board orientation
                <select
                  className="select"
                  value={orientation}
                  onChange={(event) =>
                    setOrientation(event.target.value as "white" | "black")
                  }
                >
                  <option value="white">White</option>
                  <option value="black">Black</option>
                </select>
              </label>
            </div>
            <div className="form-actions">
              <p className="form-hint">
                The position is validated by chess.js before analysis.
              </p>
              <button className="button-primary" type="submit">
                Open board <ArrowRight size={17} aria-hidden="true" />
              </button>
            </div>
          </form>
        )}

        {error && (
          <p className="form-error" id="import-error" role="alert">
            <AlertCircle size={17} aria-hidden="true" /> {error}
          </p>
        )}

        {games.length > 1 && (
          <div
            className="game-picker"
            role="region"
            aria-label="Games in PGN file"
          >
            <p>Choose one game to review</p>
            {games.map((game, index) => (
              <button
                type="button"
                key={`${game.label}-${index}`}
                onClick={() => void openPgn(game.pgn)}
              >
                <FileText size={18} aria-hidden="true" />
                <span>
                  <strong>{game.label}</strong>
                  Game {index + 1}
                </span>
                <ArrowRight size={17} aria-hidden="true" />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
