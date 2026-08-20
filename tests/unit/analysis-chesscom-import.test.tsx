import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AnalysisChessComImport } from "@/components/analysis/chesscom-game-import";
import { ChessComClientError } from "@/lib/chesscom/browser-client";
import type {
  ChessComGame,
  ChessComPlayerResponse,
  ChessComRecentGamesResponse,
} from "@/lib/chesscom/schemas";

const api = vi.hoisted(() => ({
  fetchPlayer: vi.fn(),
  fetchRecent: vi.fn(),
  loadOlder: vi.fn(),
}));

vi.mock("@/lib/chesscom/browser-client", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/chesscom/browser-client")>();
  return {
    ...actual,
    fetchChessComPlayer: api.fetchPlayer,
    fetchRecentChessComGames: api.fetchRecent,
    loadNextChessComArchive: api.loadOlder,
  };
});

const profile: ChessComPlayerResponse = {
  username: "caseuser",
  player: {
    username: "caseuser",
    displayName: "Case Player",
    profileUrl: "https://www.chess.com/member/caseuser",
    avatarUrl: null,
    countryUrl: null,
    followers: 7,
    joinedAt: 1_700_000_000,
    lastOnlineAt: 1_700_000_100,
    status: "premium",
    streamer: false,
    verified: true,
    league: "Elite",
  },
};

function game(
  id: string,
  timeClass: ChessComGame["timeClass"],
  opponent: string,
  options: { supported?: boolean; endTime?: number } = {},
): ChessComGame {
  const supported = options.supported ?? true;
  return {
    id,
    sourceUrl: `https://www.chess.com/game/live/${id}`,
    pgn: `[Event "Public game"]
[Site "https://www.chess.com/game/live/${id}"]
[Date "2026.08.12"]
[White "${opponent}"]
[Black "caseuser"]
[WhiteElo "1532"]
[BlackElo "1510"]
[TimeControl "600"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 1-0`,
    uuid: null,
    rated: true,
    timeControl: "600",
    timeClass,
    endTime: options.endTime ?? 1_755_000_000,
    rules: "chess",
    white: { username: opponent, rating: 1532, result: "win" },
    black: { username: "caseuser", rating: 1510, result: "checkmated" },
    supported,
    unsupportedReason: supported ? null : "unsupported_variant",
  };
}

const rapidGame = game("recent-rapid", "rapid", "RapidOpponent");
const blitzGame = game("recent-blitz", "blitz", "BlitzOpponent", {
  endTime: 1_754_000_000,
});
const olderGame = game("older-bullet", "bullet", "OlderOpponent", {
  endTime: 1_700_000_000,
});

const recent: ChessComRecentGamesResponse = {
  username: "caseuser",
  archives: [
    { year: 2026, month: 8 },
    { year: 2026, month: 7 },
  ],
  fetchedArchives: [{ year: 2026, month: 8 }],
  games: [rapidGame, blitzGame],
  nextArchive: { year: 2026, month: 7 },
  hasOlder: true,
};

const withOlder: ChessComRecentGamesResponse = {
  ...recent,
  fetchedArchives: [
    { year: 2026, month: 8 },
    { year: 2026, month: 7 },
  ],
  games: [...recent.games, olderGame],
  nextArchive: null,
  hasOlder: false,
};

describe("AnalysisChessComImport", () => {
  beforeEach(() => {
    api.fetchPlayer.mockReset().mockResolvedValue(profile);
    api.fetchRecent.mockReset().mockResolvedValue(recent);
    api.loadOlder.mockReset().mockResolvedValue(withOlder);
  });

  it("searches, filters, loads an older archive, and selects in place", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn().mockResolvedValue(undefined);
    render(<AnalysisChessComImport onSelect={onSelect} />);

    await user.type(
      screen.getByRole("textbox", { name: "Chess.com username" }),
      "CaseUser",
    );
    await user.click(screen.getByRole("button", { name: "Find games" }));

    expect(await screen.findByText("Case Player")).toBeVisible();
    expect(screen.getByText("@caseuser · Verified")).toBeVisible();
    expect(
      within(screen.getByLabelText("Recent ratings")).getAllByText("1510"),
    ).toHaveLength(2);
    expect(screen.getByText("RapidOpponent")).toBeVisible();
    expect(screen.getAllByText("1510 vs 1532")).toHaveLength(2);
    expect(screen.getByText(/rapid · 10 min/i)).toBeVisible();

    await user.click(screen.getByRole("button", { name: "blitz" }));
    expect(screen.getByText("BlitzOpponent")).toBeVisible();
    expect(screen.queryByText("RapidOpponent")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Analyze" }));
    await waitFor(() => expect(onSelect).toHaveBeenCalledOnce());
    expect(onSelect.mock.calls[0][0]).toMatchObject({
      source: "chess.com",
      sourceUrl: blitzGame.sourceUrl,
      timeClass: "blitz",
    });
    expect(onSelect.mock.calls[0][1]).toBe("black");

    await user.click(screen.getByRole("button", { name: "Load older games" }));
    expect(api.loadOlder).toHaveBeenCalledWith(recent, expect.any(AbortSignal));
    await user.click(screen.getByRole("button", { name: "bullet" }));
    expect(await screen.findByText("OlderOpponent")).toBeVisible();
  });

  it("shows a useful player-not-found error without leaving the importer", async () => {
    const user = userEvent.setup();
    api.fetchPlayer.mockRejectedValue(
      new ChessComClientError(
        "PLAYER_NOT_FOUND",
        "The requested player was not found.",
        { status: 404 },
      ),
    );

    render(<AnalysisChessComImport onSelect={vi.fn()} />);
    await user.type(
      screen.getByRole("textbox", { name: "Chess.com username" }),
      "missing-player",
    );
    await user.click(screen.getByRole("button", { name: "Find games" }));

    expect(await screen.findByRole("alert", { name: "" })).toHaveTextContent(
      "That Chess.com username was not found.",
    );
    expect(
      screen.getByRole("textbox", { name: "Chess.com username" }),
    ).toBeVisible();
  });
});
