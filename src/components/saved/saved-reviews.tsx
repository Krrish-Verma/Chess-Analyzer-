"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  Check,
  Database,
  Download,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { calculateGameAccuracy } from "@/analysis/accuracy";
import { exportAnnotatedPgn } from "@/chess/annotated-pgn";
import { OpenReviewRepository } from "@/db";
import { STOCKFISH_ENGINE_IDENTITY } from "@/engine";
import type { GameRecord, GameReviewRecord } from "@/db/schemas";
import type { MoveReview } from "@/types";

type SavedItem = { game: GameRecord; review?: GameReviewRecord };
type SourceFilter = "all" | "chess.com" | "pgn";
type Sort = "updated" | "game-date" | "player";

function makeRepository() {
  try {
    return new OpenReviewRepository();
  } catch {
    return null;
  }
}

function download(fileName: string, text: string) {
  const url = URL.createObjectURL(
    new Blob([text], { type: "application/x-chess-pgn;charset=utf-8" }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function SavedReviews() {
  const [items, setItems] = useState<SavedItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [source, setSource] = useState<SourceFilter>("all");
  const [sort, setSort] = useState<Sort>("updated");
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [clearOpen, setClearOpen] = useState(false);
  const repository = useMemo(() => makeRepository(), []);

  const load = useCallback(async () => {
    if (!repository) {
      setError(
        "IndexedDB is unavailable in this browser, so local reviews cannot be opened.",
      );
      setLoading(false);
      return;
    }
    try {
      const [games, reviews] = await Promise.all([
        repository.listGames(),
        repository.listGameReviews(),
      ]);
      const reviewsById = new Map(
        reviews.map((review) => [review.gameId, review]),
      );
      setItems(
        games.map((game) => ({ game, review: reviewsById.get(game.id) })),
      );
      setError(null);
    } catch {
      setError(
        "Saved data could not be read. Corrupted records can be cleared from this page.",
      );
    } finally {
      setLoading(false);
    }
  }, [repository]);

  useEffect(() => {
    const timeout = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timeout);
  }, [load]);

  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return items
      .filter((item) => source === "all" || item.game.source === source)
      .filter(
        (item) =>
          !normalized ||
          `${item.game.white.username} ${item.game.black.username} ${item.game.openingName ?? ""}`
            .toLowerCase()
            .includes(normalized),
      )
      .sort((left, right) => {
        if (sort === "game-date")
          return (right.game.endTime ?? 0) - (left.game.endTime ?? 0);
        if (sort === "player")
          return left.game.white.username.localeCompare(
            right.game.white.username,
          );
        return (
          (right.review?.updatedAt ?? right.game.updatedAt) -
          (left.review?.updatedAt ?? left.game.updatedAt)
        );
      });
  }, [items, query, sort, source]);

  async function remove(id: string) {
    if (!repository) return;
    await repository.deleteGame(id);
    setItems((current) => current.filter((item) => item.game.id !== id));
    setDeleteId(null);
  }

  async function clearAll() {
    if (!repository) return;
    await repository.clearAllLocalData();
    setItems([]);
    setClearOpen(false);
  }

  async function exportSaved(item: SavedItem) {
    if (!repository) return;
    const [treeRecord, reviewRecord] = await Promise.all([
      repository.getVariationTree(item.game.id),
      repository.getGameReview(item.game.id),
    ]);
    const payload = reviewRecord?.review as
      { reviews?: MoveReview[] } | undefined;
    const reviews = Array.isArray(payload?.reviews) ? payload.reviews : [];
    const accuracy = calculateGameAccuracy(reviews);
    const pgn = exportAnnotatedPgn(item.game, {
      reviews,
      engine: STOCKFISH_ENGINE_IDENTITY,
      whiteAccuracy: accuracy.white.accuracy,
      blackAccuracy: accuracy.black.accuracy,
      variationTree: treeRecord?.tree,
      includeVariations: "selected",
    });
    download(
      `${item.game.white.username}-vs-${item.game.black.username}-openreview.pgn`,
      pgn,
    );
  }

  return (
    <div className="saved-page site-width">
      <header className="saved-header">
        <div>
          <span className="eyebrow">On this device</span>
          <h1>Saved reviews</h1>
          <p>
            Games, engine results, and variation trees stay in your browser’s
            IndexedDB.
          </p>
        </div>
        <button
          className="button-ghost"
          type="button"
          disabled={!items.length}
          onClick={() => setClearOpen(true)}
        >
          <Trash2 size={15} aria-hidden="true" /> Clear local data
        </button>
      </header>

      <div className="saved-filters panel">
        <label>
          <Search size={15} aria-hidden="true" />
          <span className="sr-only">Search saved reviews</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search players or opening"
          />
        </label>
        <select
          aria-label="Filter by source"
          value={source}
          onChange={(event) => setSource(event.target.value as SourceFilter)}
        >
          <option value="all">All sources</option>
          <option value="chess.com">Chess.com</option>
          <option value="pgn">PGN</option>
        </select>
        <select
          aria-label="Sort saved reviews"
          value={sort}
          onChange={(event) => setSort(event.target.value as Sort)}
        >
          <option value="updated">Recently updated</option>
          <option value="game-date">Game date</option>
          <option value="player">Player name</option>
        </select>
      </div>

      {error && (
        <div className="saved-error" role="alert">
          <AlertTriangle aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}
      {loading ? (
        <div className="saved-loading">
          {[0, 1, 2].map((item) => (
            <div className="skeleton" key={item} />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="saved-empty">
          <Database aria-hidden="true" />
          <h2>
            {items.length ? "No saved reviews match" : "No saved reviews yet"}
          </h2>
          <p>
            {items.length
              ? "Try a different search or source filter."
              : "Analyze a public game or import a PGN, then choose Save review."}
          </p>
          <Link className="button-primary" href="/">
            Start a review
          </Link>
        </div>
      ) : (
        <div className="saved-list">
          {filtered.map((item) => {
            const updated = item.review?.updatedAt ?? item.game.updatedAt;
            const complete = item.review?.status === "complete";
            return (
              <article key={item.game.id}>
                <div className="saved-game-icon">
                  <BookOpen aria-hidden="true" />
                </div>
                <div className="saved-game-copy">
                  <span>
                    {item.game.source === "chess.com"
                      ? "Chess.com public game"
                      : "PGN import"}
                  </span>
                  <h2>
                    {item.game.white.username} <i>vs</i>{" "}
                    {item.game.black.username}
                  </h2>
                  <p>
                    {item.game.openingName ?? "Opening not tagged"} ·{" "}
                    {new Date(updated).toLocaleDateString()}
                  </p>
                </div>
                <div className="saved-status">
                  <span className={complete ? "complete" : "incomplete"}>
                    <i /> {complete ? "Complete" : "In progress"}
                  </span>
                  <strong>
                    {item.review
                      ? `${item.review.completedPlies} / ${item.review.totalPlies} plies`
                      : "Not analyzed"}
                  </strong>
                </div>
                <div className="saved-actions">
                  <button
                    type="button"
                    aria-label="Export annotated PGN"
                    onClick={() => void exportSaved(item)}
                  >
                    <Download size={16} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label="Delete saved review"
                    onClick={() => setDeleteId(item.game.id)}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                  <Link
                    className="button-primary"
                    href={`/review/${item.game.id}`}
                  >
                    {complete ? "Open review" : "Resume"}
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {(deleteId || clearOpen) && (
        <div
          className="confirm-backdrop"
          role="presentation"
          onMouseDown={(event) =>
            event.target === event.currentTarget &&
            (setDeleteId(null), setClearOpen(false))
          }
        >
          <section
            className="paper-panel confirm-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-title"
          >
            <button
              type="button"
              aria-label="Close confirmation"
              onClick={() => (setDeleteId(null), setClearOpen(false))}
            >
              <X aria-hidden="true" />
            </button>
            <AlertTriangle aria-hidden="true" />
            <h2 id="confirm-title">
              {clearOpen
                ? "Clear all local analysis data?"
                : "Delete this saved review?"}
            </h2>
            <p>
              {clearOpen
                ? "This removes every imported game, engine result, preference, and variation tree from this browser. This cannot be undone."
                : "The imported game, analysis, and all alternate lines will be removed from this browser."}
            </p>
            <div>
              <button
                className="button-ghost"
                type="button"
                onClick={() => (setDeleteId(null), setClearOpen(false))}
              >
                Cancel
              </button>
              <button
                className="button-primary destructive"
                type="button"
                onClick={() =>
                  clearOpen
                    ? void clearAll()
                    : deleteId && void remove(deleteId)
                }
              >
                <Check size={15} aria-hidden="true" />{" "}
                {clearOpen ? "Clear everything" : "Delete review"}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
