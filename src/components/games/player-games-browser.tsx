"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Chess } from "chess.js";
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  CalendarDays,
  ExternalLink,
  Filter,
  LoaderCircle,
  RefreshCw,
  Search,
  Swords,
  Trophy,
  UserRound,
} from "lucide-react";
import { normalizePgn } from "@/chess/pgn-parser";
import { OpenReviewRepository } from "@/db";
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

type ResultFilter = "all" | "win" | "loss" | "draw";
type ColorFilter = "either" | "white" | "black";
type RatedFilter = "either" | "rated" | "unrated";
type SortOrder = "newest" | "oldest";

const drawResults = new Set([
  "agreed",
  "stalemate",
  "repetition",
  "insufficient",
  "50move",
  "timevsinsufficient",
]);

function relativeResult(game: ChessComGame, username: string): ResultFilter {
  const side =
    game.white.username.toLowerCase() === username.toLowerCase()
      ? game.white
      : game.black;
  if (side.result === "win") return "win";
  if (drawResults.has(side.result)) return "draw";
  return "loss";
}

function playerColor(game: ChessComGame, username: string): "white" | "black" {
  return game.white.username.toLowerCase() === username.toLowerCase()
    ? "white"
    : "black";
}

function gameDetails(game: ChessComGame) {
  try {
    const chess = new Chess();
    chess.loadPgn(game.pgn, { strict: false });
    const headers = chess.getHeaders();
    return {
      moveCount: Math.ceil(chess.history().length / 2),
      opening: headers.Opening ?? headers.ECO ?? "Opening not tagged",
    };
  } catch {
    return { moveCount: 0, opening: "Unreadable PGN" };
  }
}

function timeControlLabel(raw: string | null) {
  if (!raw) return "Unknown control";
  if (raw.includes("+")) return raw;
  const seconds = Number(raw);
  if (!Number.isFinite(seconds)) return raw;
  if (seconds >= 60) return `${Math.round(seconds / 60)} min`;
  return `${seconds} sec`;
}

export function PlayerGamesBrowser({ username }: { username: string }) {
  const router = useRouter();
  const [profile, setProfile] = useState<ChessComPlayerResponse | null>(null);
  const [gamesData, setGamesData] =
    useState<ChessComRecentGamesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState<{ title: string; message: string } | null>(
    null,
  );
  const [refreshKey, setRefreshKey] = useState(0);
  const [timeClass, setTimeClass] = useState<"all" | ChessComGame["timeClass"]>(
    "all",
  );
  const [result, setResult] = useState<ResultFilter>("all");
  const [color, setColor] = useState<ColorFilter>("either");
  const [rated, setRated] = useState<RatedFilter>("either");
  const [opponent, setOpponent] = useState("");
  const [sortOrder, setSortOrder] = useState<SortOrder>("newest");
  const [minMoves, setMinMoves] = useState(0);

  const load = useCallback(
    async (signal: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const [nextProfile, nextGames] = await Promise.all([
          fetchChessComPlayer(username, signal),
          fetchRecentChessComGames(username, signal),
        ]);
        setProfile(nextProfile);
        setGamesData(nextGames);
      } catch (reason) {
        if (signal.aborted) return;
        const clientError =
          reason instanceof ChessComClientError ? reason : null;
        const title =
          clientError?.code === "PLAYER_NOT_FOUND"
            ? "Player not found"
            : clientError?.code === "CHESSCOM_RATE_LIMITED" ||
                clientError?.code === "RATE_LIMITED"
              ? "Requests are temporarily limited"
              : clientError?.code === "CHESSCOM_TIMEOUT"
                ? "Chess.com took too long to respond"
                : "Public games are unavailable";
        setError({
          title,
          message:
            clientError?.message ??
            "Try again shortly or import a PGN instead.",
        });
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    },
    [username],
  );

  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => void load(controller.signal), 0);
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [load, refreshKey]);

  const filtered = useMemo(() => {
    if (!gamesData) return [];
    const query = opponent.trim().toLowerCase();
    return gamesData.games
      .filter((game) => timeClass === "all" || game.timeClass === timeClass)
      .filter(
        (game) => result === "all" || relativeResult(game, username) === result,
      )
      .filter(
        (game) => color === "either" || playerColor(game, username) === color,
      )
      .filter(
        (game) =>
          rated === "either" ||
          (rated === "rated" ? game.rated === true : game.rated === false),
      )
      .filter((game) => {
        const other =
          playerColor(game, username) === "white"
            ? game.black.username
            : game.white.username;
        return !query || other.toLowerCase().includes(query);
      })
      .filter((game) => gameDetails(game).moveCount >= minMoves)
      .sort((left, right) =>
        sortOrder === "newest"
          ? (right.endTime ?? 0) - (left.endTime ?? 0)
          : (left.endTime ?? 0) - (right.endTime ?? 0),
      );
  }, [
    color,
    gamesData,
    minMoves,
    opponent,
    rated,
    result,
    sortOrder,
    timeClass,
    username,
  ]);

  const recentRatings = useMemo(() => {
    const ratings = new Map<string, number>();
    gamesData?.games.forEach((game) => {
      if (ratings.has(game.timeClass)) return;
      const side =
        playerColor(game, username) === "white" ? game.white : game.black;
      if (side.rating !== null) ratings.set(game.timeClass, side.rating);
    });
    return [...ratings.entries()]
      .filter(([key]) => key !== "unknown")
      .slice(0, 4);
  }, [gamesData, username]);

  async function analyze(game: ChessComGame) {
    if (!game.supported) return;
    try {
      const imported = normalizePgn(game.pgn, {
        source: "chess.com",
        sourceUrl: game.sourceUrl,
        rated: game.rated ?? undefined,
        endTime: game.endTime ?? undefined,
        timeClass: game.timeClass,
      });
      sessionStorage.setItem(
        "openreview:pending-game",
        JSON.stringify({
          id: imported.id,
          source: "chess.com",
          sourceUrl: game.sourceUrl,
          pgn: game.pgn,
          importedAt: Date.now(),
        }),
      );
      try {
        await new OpenReviewRepository().saveGame(imported);
      } catch {
        // Session handoff keeps the review usable when IndexedDB is unavailable.
      }
      router.push(`/review/${imported.id}`);
    } catch {
      setError({
        title: "This PGN could not be normalized",
        message:
          "The public record contains an illegal move or unsupported setup.",
      });
    }
  }

  async function loadOlder() {
    if (!gamesData || !gamesData.hasOlder) return;
    setLoadingOlder(true);
    try {
      setGamesData(await loadNextChessComArchive(gamesData));
    } catch (reason) {
      setError({
        title: "Older games could not be loaded",
        message:
          reason instanceof Error ? reason.message : "Try again shortly.",
      });
    } finally {
      setLoadingOlder(false);
    }
  }

  if (loading) return <PlayerSkeleton />;
  if (error && !profile)
    return (
      <PlayerError
        error={error}
        onRetry={() => setRefreshKey((key) => key + 1)}
      />
    );
  if (!profile || !gamesData)
    return (
      <PlayerError
        error={{
          title: "Player unavailable",
          message: "No public profile data was returned.",
        }}
        onRetry={() => setRefreshKey((key) => key + 1)}
      />
    );

  const latestSupported = gamesData.games.find((game) => game.supported);
  return (
    <div className="player-page">
      <section className="site-width player-hero">
        <div className="player-profile">
          <div className="player-avatar">
            {profile.player.avatarUrl ? (
              <Image
                src={profile.player.avatarUrl}
                alt=""
                width={92}
                height={92}
                unoptimized
              />
            ) : (
              <UserRound aria-hidden="true" />
            )}
          </div>
          <div>
            <span className="eyebrow">Public game archive</span>
            <h1>{profile.player.displayName || profile.player.username}</h1>
            <p>
              @{profile.player.username}
              {profile.player.verified ? " · Verified profile" : ""}
            </p>
          </div>
        </div>
        <div className="player-actions">
          {profile.player.profileUrl && (
            <a
              className="button-ghost"
              href={profile.player.profileUrl}
              target="_blank"
              rel="noreferrer"
            >
              View profile <ExternalLink size={15} aria-hidden="true" />
            </a>
          )}
          <button
            className="button-secondary"
            type="button"
            onClick={() => setRefreshKey((key) => key + 1)}
          >
            <RefreshCw size={15} aria-hidden="true" /> Refresh
          </button>
          <button
            className="button-primary"
            type="button"
            disabled={!latestSupported}
            onClick={() => latestSupported && void analyze(latestSupported)}
          >
            Analyze latest game <ArrowRight size={16} aria-hidden="true" />
          </button>
        </div>
        {recentRatings.length > 0 && (
          <div
            className="ratings-row"
            aria-label="Ratings from most recently loaded games"
          >
            {recentRatings.map(([label, value]) => (
              <div key={label}>
                <span>{label}</span>
                <strong>{value}</strong>
                <small>recent</small>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="site-width game-browser">
        <div className="filters-panel panel">
          <div className="filter-heading">
            <Filter size={16} aria-hidden="true" />
            <strong>Filter games</strong>
            <span>{filtered.length} shown</span>
          </div>
          <FilterButtons
            label="Time class"
            value={timeClass}
            options={["all", "rapid", "blitz", "bullet", "daily"]}
            onChange={(value) => setTimeClass(value as typeof timeClass)}
          />
          <FilterButtons
            label="Result"
            value={result}
            options={["all", "win", "loss", "draw"]}
            onChange={(value) => setResult(value as ResultFilter)}
          />
          <div className="filter-grid">
            <label>
              Color
              <select
                value={color}
                onChange={(event) =>
                  setColor(event.target.value as ColorFilter)
                }
              >
                <option value="either">Either</option>
                <option value="white">White</option>
                <option value="black">Black</option>
              </select>
            </label>
            <label>
              Rating status
              <select
                value={rated}
                onChange={(event) =>
                  setRated(event.target.value as RatedFilter)
                }
              >
                <option value="either">Either</option>
                <option value="rated">Rated</option>
                <option value="unrated">Unrated</option>
              </select>
            </label>
            <label>
              Order
              <select
                value={sortOrder}
                onChange={(event) =>
                  setSortOrder(event.target.value as SortOrder)
                }
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
              </select>
            </label>
            <label>
              Minimum moves
              <input
                type="number"
                min={0}
                max={500}
                value={minMoves}
                onChange={(event) =>
                  setMinMoves(Math.max(0, Number(event.target.value)))
                }
              />
            </label>
          </div>
          <label className="opponent-search">
            <Search size={15} aria-hidden="true" />
            <span className="sr-only">Opponent search</span>
            <input
              value={opponent}
              onChange={(event) => setOpponent(event.target.value)}
              placeholder="Search opponent"
            />
          </label>
        </div>

        <div className="games-column">
          {error && (
            <div className="inline-player-error" role="alert">
              <AlertTriangle size={17} aria-hidden="true" />
              <span>
                <strong>{error.title}</strong>
                {error.message}
              </span>
              <button type="button" onClick={() => setError(null)}>
                Dismiss
              </button>
            </div>
          )}
          {gamesData.games.length === 0 ? (
            <EmptyGames
              title="No public games found"
              message="This player has no supported public archive months yet."
            />
          ) : filtered.length === 0 ? (
            <EmptyGames
              title="No games match these filters"
              message="Try widening the time class, result, color, or move-count filters."
            />
          ) : (
            <div className="game-card-list">
              {filtered.map((game) => (
                <GameCard
                  key={game.id}
                  game={game}
                  username={username}
                  onAnalyze={() => void analyze(game)}
                />
              ))}
            </div>
          )}
          {gamesData.hasOlder && (
            <button
              className="load-older button-secondary"
              type="button"
              disabled={loadingOlder}
              onClick={() => void loadOlder()}
            >
              {loadingOlder ? (
                <LoaderCircle className="spin" size={16} aria-hidden="true" />
              ) : (
                <ArrowDown size={16} aria-hidden="true" />
              )}{" "}
              Load older games
            </button>
          )}
        </div>
      </section>
    </div>
  );
}

function FilterButtons({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
}) {
  return (
    <div className="filter-buttons">
      <span>{label}</span>
      <div>
        {options.map((option) => (
          <button
            type="button"
            key={option}
            aria-pressed={value === option}
            onClick={() => onChange(option)}
          >
            {option}
          </button>
        ))}
      </div>
    </div>
  );
}

function GameCard({
  game,
  username,
  onAnalyze,
}: {
  game: ChessComGame;
  username: string;
  onAnalyze: () => void;
}) {
  const color = playerColor(game, username);
  const opponent = color === "white" ? game.black : game.white;
  const me = color === "white" ? game.white : game.black;
  const outcome = relativeResult(game, username);
  const details = gameDetails(game);
  return (
    <article className={`game-card result-${outcome}`}>
      <div className="game-outcome">
        <span
          className={`side-token ${color}`}
          aria-label={`Played as ${color}`}
        >
          {color === "white" ? "W" : "B"}
        </span>
        <div>
          <strong>{outcome}</strong>
          <span>{game.timeClass}</span>
        </div>
      </div>
      <div className="game-matchup">
        <span>
          {me.username} <small>{me.rating ?? "—"}</small>
        </span>
        <i>vs</i>
        <span>
          {opponent.username} <small>{opponent.rating ?? "—"}</small>
        </span>
        <p>{details.opening}</p>
      </div>
      <div className="game-facts">
        <span>
          <Swords size={13} aria-hidden="true" /> {details.moveCount} moves
        </span>
        <span>
          <Trophy size={13} aria-hidden="true" />{" "}
          {game.rated ? "Rated" : "Unrated"}
        </span>
        <span>
          <CalendarDays size={13} aria-hidden="true" />{" "}
          {game.endTime
            ? new Date(game.endTime * 1000).toLocaleDateString(undefined, {
                month: "short",
                day: "numeric",
                year: "numeric",
              })
            : "Date unknown"}
        </span>
        <span>{timeControlLabel(game.timeControl)}</span>
      </div>
      <div className="game-action">
        {game.supported ? (
          <button className="button-primary" type="button" onClick={onAnalyze}>
            Analyze <ArrowRight size={15} aria-hidden="true" />
          </button>
        ) : (
          <span title={game.unsupportedReason ?? "Unsupported"}>
            Unsupported game
          </span>
        )}
      </div>
    </article>
  );
}

function PlayerSkeleton() {
  return (
    <div className="site-width player-skeleton">
      <div className="skeleton skeleton-profile" />
      <div className="skeleton skeleton-filters" />
      <div>
        {[0, 1, 2, 3].map((item) => (
          <div className="skeleton skeleton-game" key={item} />
        ))}
      </div>
    </div>
  );
}

function PlayerError({
  error,
  onRetry,
}: {
  error: { title: string; message: string };
  onRetry: () => void;
}) {
  return (
    <div className="site-width player-fatal">
      <AlertTriangle aria-hidden="true" />
      <h1>{error.title}</h1>
      <p>{error.message}</p>
      <div>
        <button className="button-primary" type="button" onClick={onRetry}>
          Try again
        </button>
        <LinkButton />
      </div>
    </div>
  );
}

function LinkButton() {
  return (
    <a className="button-secondary" href="/analysis">
      Import PGN instead
    </a>
  );
}

function EmptyGames({ title, message }: { title: string; message: string }) {
  return (
    <div className="games-empty">
      <Swords aria-hidden="true" />
      <h2>{title}</h2>
      <p>{message}</p>
    </div>
  );
}
