"use client";

import Image from "next/image";
import {
  CalendarDays,
  ChevronDown,
  Clock3,
  LoaderCircle,
  Search,
  ShieldAlert,
  UserRound,
} from "lucide-react";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";

import { normalizePgn } from "@/chess/pgn-parser";
import {
  ChessComClientError,
  fetchChessComPlayer,
  fetchRecentChessComGames,
  loadNextChessComArchive,
} from "@/lib/chesscom/browser-client";
import type {
  ChessComGame,
  ChessComPlayerResponse,
  ChessComRecentGamesResponse,
} from "@/lib/chesscom/schemas";
import type { BoardOrientation } from "@/stores/preferences-store";
import type { ImportedGame } from "@/types";

type TimeClassFilter = "all" | ChessComGame["timeClass"];

const TIME_CLASSES: TimeClassFilter[] = [
  "all",
  "rapid",
  "blitz",
  "bullet",
  "daily",
];

const DRAW_RESULTS = new Set([
  "agreed",
  "stalemate",
  "repetition",
  "insufficient",
  "50move",
  "timevsinsufficient",
]);

const UNSUPPORTED_REASON: Record<string, string> = {
  unsupported_variant: "Variant not supported",
  active_daily: "Daily game still active",
  malformed_pgn: "PGN is unavailable",
  custom_starting_position: "Custom setup not supported",
};

function playerColor(
  game: ChessComGame,
  username: string,
): BoardOrientation | null {
  const normalized = username.toLowerCase();
  if (game.white.username.toLowerCase() === normalized) return "white";
  if (game.black.username.toLowerCase() === normalized) return "black";
  return null;
}

function relativeResult(game: ChessComGame, username: string) {
  const color = playerColor(game, username);
  if (!color) return "unknown";
  const result = game[color].result.toLowerCase();
  if (result === "win") return "win";
  if (DRAW_RESULTS.has(result)) return "draw";
  return "loss";
}

function timeControlLabel(raw: string | null) {
  if (!raw) return "Unknown control";
  if (raw.includes("+")) return raw;
  const seconds = Number(raw);
  if (!Number.isFinite(seconds)) return raw;
  if (seconds >= 60) return `${Math.round(seconds / 60)} min`;
  return `${seconds} sec`;
}

function dateLabel(endTime: number | null) {
  if (!endTime) return "Date unknown";
  return new Date(endTime * 1000).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function errorMessage(reason: unknown) {
  if (!(reason instanceof ChessComClientError)) {
    return "Public games could not be loaded. Try again shortly.";
  }
  if (reason.code === "PLAYER_NOT_FOUND") {
    return "That Chess.com username was not found.";
  }
  if (
    reason.code === "RATE_LIMITED" ||
    reason.code === "CHESSCOM_RATE_LIMITED"
  ) {
    return "Chess.com is receiving too many requests. Wait a moment and try again.";
  }
  if (reason.code === "CHESSCOM_TIMEOUT") {
    return "Chess.com took too long to respond. Try the search again.";
  }
  return reason.message;
}

export function AnalysisChessComImport({
  onSelect,
}: {
  onSelect: (
    game: ImportedGame,
    orientation: BoardOrientation,
  ) => void | Promise<void>;
}) {
  const [username, setUsername] = useState("");
  const [profile, setProfile] = useState<ChessComPlayerResponse | null>(null);
  const [gamesData, setGamesData] =
    useState<ChessComRecentGamesResponse | null>(null);
  const [timeClass, setTimeClass] = useState<TimeClassFilter>("all");
  const [loading, setLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [openingGameId, setOpeningGameId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const olderRequestRef = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      requestRef.current?.abort();
      olderRequestRef.current?.abort();
    },
    [],
  );

  async function searchPlayer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    requestRef.current?.abort();
    olderRequestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(true);
    setLoadingOlder(false);
    setError(null);
    setProfile(null);
    setGamesData(null);
    setTimeClass("all");

    try {
      const [nextProfile, nextGames] = await Promise.all([
        fetchChessComPlayer(username, controller.signal),
        fetchRecentChessComGames(username, controller.signal),
      ]);
      if (controller.signal.aborted) return;
      setProfile(nextProfile);
      setGamesData(nextGames);
      setUsername(nextProfile.username);
    } catch (reason) {
      if (!controller.signal.aborted) setError(errorMessage(reason));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  async function loadOlder() {
    if (!gamesData?.hasOlder || loadingOlder) return;
    olderRequestRef.current?.abort();
    const controller = new AbortController();
    olderRequestRef.current = controller;
    setLoadingOlder(true);
    setError(null);
    try {
      const next = await loadNextChessComArchive(gamesData, controller.signal);
      if (!controller.signal.aborted) setGamesData(next);
    } catch (reason) {
      if (!controller.signal.aborted) {
        setError(
          reason instanceof Error
            ? reason.message
            : "The older archive could not be loaded.",
        );
      }
    } finally {
      if (!controller.signal.aborted) setLoadingOlder(false);
    }
  }

  async function openGame(game: ChessComGame) {
    const orientation = gamesData
      ? playerColor(game, gamesData.username)
      : null;
    if (!game.supported || !orientation || openingGameId) return;
    setOpeningGameId(game.id);
    setError(null);
    try {
      const imported = normalizePgn(game.pgn, {
        source: "chess.com",
        sourceUrl: game.sourceUrl,
        rated: game.rated ?? undefined,
        endTime: game.endTime ?? undefined,
        timeClass: game.timeClass,
      });
      await onSelect(imported, orientation);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "This game could not be opened for analysis.",
      );
    } finally {
      setOpeningGameId(null);
    }
  }

  const filteredGames = useMemo(
    () =>
      gamesData?.games.filter(
        (game) => timeClass === "all" || game.timeClass === timeClass,
      ) ?? [],
    [gamesData, timeClass],
  );

  const recentRatings = useMemo(() => {
    const ratings = new Map<string, number>();
    gamesData?.games.forEach((game) => {
      if (ratings.has(game.timeClass)) return;
      const color = playerColor(game, gamesData.username);
      const rating = color ? game[color].rating : null;
      if (rating !== null) ratings.set(game.timeClass, rating);
    });
    return ["rapid", "blitz", "bullet", "daily"]
      .flatMap((label) => {
        const rating = ratings.get(label);
        return rating === undefined ? [] : [[label, rating] as const];
      })
      .slice(0, 4);
  }, [gamesData]);

  return (
    <div className="analysis-player-import">
      <form className="analysis-player-search" onSubmit={searchPlayer}>
        <label htmlFor="analysis-chesscom-username">Chess.com username</label>
        <div>
          <Search size={17} aria-hidden="true" />
          <input
            id="analysis-chesscom-username"
            className="field analysis-username-field"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            placeholder="Enter a username"
            autoComplete="off"
            spellCheck={false}
            disabled={loading}
          />
          <button
            className="button-primary"
            type="submit"
            disabled={loading || !username.trim()}
          >
            {loading ? (
              <LoaderCircle className="spin" size={16} aria-hidden="true" />
            ) : (
              <Search size={16} aria-hidden="true" />
            )}
            {loading ? "Finding games" : "Find games"}
          </button>
        </div>
        <p>Search the player&apos;s public archive and open a game here.</p>
      </form>

      <div className="analysis-player-results" aria-live="polite">
        {error && (
          <div className="analysis-player-error" role="alert">
            <ShieldAlert size={18} aria-hidden="true" />
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)}>
              Dismiss
            </button>
          </div>
        )}

        {loading ? (
          <div className="analysis-player-loading" role="status">
            <LoaderCircle className="spin" aria-hidden="true" />
            <strong>Fetching public games</strong>
            <span>Checking the latest Chess.com archives…</span>
          </div>
        ) : profile && gamesData ? (
          <>
            <section className="analysis-player-profile">
              <div className="analysis-player-avatar">
                {profile.player.avatarUrl ? (
                  <Image
                    src={profile.player.avatarUrl}
                    alt=""
                    width={52}
                    height={52}
                    unoptimized
                  />
                ) : (
                  <UserRound aria-hidden="true" />
                )}
              </div>
              <div className="analysis-player-identity">
                <strong>
                  {profile.player.displayName || profile.player.username}
                </strong>
                <span>
                  @{profile.player.username}
                  {profile.player.verified ? " · Verified" : ""}
                </span>
              </div>
              {recentRatings.length > 0 && (
                <div
                  className="analysis-recent-ratings"
                  aria-label="Recent ratings"
                >
                  {recentRatings.map(([label, rating]) => (
                    <div key={label}>
                      <span>{label}</span>
                      <strong>{rating}</strong>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <div className="analysis-game-toolbar">
              <div
                className="analysis-time-filters"
                role="group"
                aria-label="Filter games by time class"
              >
                {TIME_CLASSES.map((filter) => (
                  <button
                    type="button"
                    key={filter}
                    aria-pressed={timeClass === filter}
                    onClick={() => setTimeClass(filter)}
                  >
                    {filter}
                  </button>
                ))}
              </div>
              <span>
                {filteredGames.length} game
                {filteredGames.length === 1 ? "" : "s"}
              </span>
            </div>

            {filteredGames.length > 0 ? (
              <div className="analysis-game-list">
                {filteredGames.map((game) => {
                  const color = playerColor(game, gamesData.username);
                  const opponent = color === "white" ? game.black : game.white;
                  const me = color ? game[color] : null;
                  const result = relativeResult(game, gamesData.username);
                  const canOpen = game.supported && color !== null;
                  return (
                    <article
                      className={`analysis-game-card result-${result}`}
                      key={game.id}
                    >
                      <span
                        className={`analysis-game-side is-${color ?? "unknown"}`}
                        aria-label={
                          color ? `Played as ${color}` : "Player side unknown"
                        }
                      >
                        {color === "white"
                          ? "W"
                          : color === "black"
                            ? "B"
                            : "?"}
                      </span>
                      <div className="analysis-game-opponent">
                        <span>{result}</span>
                        <strong>{opponent.username}</strong>
                        <small>
                          {me?.rating ?? "—"} vs {opponent.rating ?? "—"}
                        </small>
                      </div>
                      <div className="analysis-game-meta">
                        <span>
                          <Clock3 size={13} aria-hidden="true" />
                          {game.timeClass} ·{" "}
                          {timeControlLabel(game.timeControl)}
                        </span>
                        <span>
                          <CalendarDays size={13} aria-hidden="true" />
                          {dateLabel(game.endTime)}
                        </span>
                      </div>
                      <button
                        className={canOpen ? "button-primary" : "button-ghost"}
                        type="button"
                        disabled={!canOpen || openingGameId !== null}
                        title={
                          canOpen
                            ? `Analyze game against ${opponent.username}`
                            : (UNSUPPORTED_REASON[
                                game.unsupportedReason ?? ""
                              ] ?? "This game is not supported")
                        }
                        onClick={() => void openGame(game)}
                      >
                        {openingGameId === game.id ? (
                          <>
                            <LoaderCircle
                              className="spin"
                              size={15}
                              aria-hidden="true"
                            />
                            Opening
                          </>
                        ) : canOpen ? (
                          "Analyze"
                        ) : (
                          "Unsupported"
                        )}
                      </button>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="analysis-games-empty">
                <strong>No games in this time class</strong>
                <span>Choose another filter or load an older archive.</span>
              </div>
            )}

            {gamesData.hasOlder && (
              <button
                className="analysis-load-older button-secondary"
                type="button"
                disabled={loadingOlder}
                onClick={() => void loadOlder()}
              >
                {loadingOlder ? (
                  <LoaderCircle className="spin" size={15} aria-hidden="true" />
                ) : (
                  <ChevronDown size={15} aria-hidden="true" />
                )}
                {loadingOlder ? "Loading archive" : "Load older games"}
              </button>
            )}
          </>
        ) : (
          !error && (
            <div className="analysis-player-empty">
              <Search aria-hidden="true" />
              <strong>Find a Chess.com game</strong>
              <span>
                Enter a public username to browse recent rapid, blitz, bullet,
                and daily games.
              </span>
            </div>
          )
        )}
      </div>
    </div>
  );
}
