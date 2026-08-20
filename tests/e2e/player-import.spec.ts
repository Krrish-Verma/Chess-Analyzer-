import { expect, test, type Page, type Route } from "@playwright/test";

const publicPgn = `[Event "Live Chess"]
[Site "Chess.com"]
[Date "2026.07.31"]
[Round "-"]
[White "testuser"]
[Black "friendly-opponent"]
[Result "1-0"]

1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0`;

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
}

async function mockSuccessfulChessCom(page: Page) {
  await page.route(
    /\/api\/chesscom\/player\/testuser(?:\/.*)?$/,
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 650));
      const pathname = new URL(route.request().url()).pathname;

      if (pathname.endsWith("/games")) {
        return json(route, {
          ok: true,
          data: {
            username: "testuser",
            archives: [{ year: 2026, month: 7 }],
            fetchedArchives: [{ year: 2026, month: 7 }],
            games: [
              {
                id: "openreview-public-game-1",
                sourceUrl: "https://www.chess.com/game/live/123456789",
                pgn: publicPgn,
                uuid: "openreview-public-game-1",
                rated: true,
                timeControl: "600",
                timeClass: "rapid",
                endTime: 1_754_000_000,
                rules: "chess",
                white: { username: "testuser", rating: 1642, result: "win" },
                black: {
                  username: "friendly-opponent",
                  rating: 1601,
                  result: "checkmated",
                },
                supported: true,
                unsupportedReason: null,
              },
            ],
            nextArchive: null,
            hasOlder: false,
          },
        });
      }

      return json(route, {
        ok: true,
        data: {
          username: "testuser",
          player: {
            username: "testuser",
            displayName: "Test User",
            profileUrl: "https://www.chess.com/member/testuser",
            avatarUrl: null,
            countryUrl: null,
            followers: 42,
            joinedAt: 1_500_000_000,
            lastOnlineAt: 1_754_000_000,
            status: "premium",
            streamer: false,
            verified: true,
            league: null,
          },
        },
      });
    },
  );
}

test("username import shows loading, renders the public envelope, and opens the selected game", async ({
  page,
}) => {
  await mockSuccessfulChessCom(page);
  await page.goto("/");

  // Toggle tabs before submitting so this test proves the client workbench has hydrated.
  const pasteTab = page.getByRole("tab", { name: "Paste PGN" });
  await pasteTab.click();
  await expect(pasteTab).toHaveAttribute("aria-selected", "true");
  const usernameTab = page.getByRole("tab", { name: "Chess.com username" });
  await usernameTab.click();
  await expect(usernameTab).toHaveAttribute("aria-selected", "true");

  await page.getByLabel("Public Chess.com username").fill("TestUser");
  const gamesResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname ===
      "/api/chesscom/player/testuser/games",
  );
  await page.getByRole("button", { name: /Find games/i }).click();

  await expect(page).toHaveURL(/\/player\/testuser$/, { timeout: 15_000 });
  await expect(page.locator(".player-skeleton")).toBeVisible();
  await gamesResponse;
  await expect(page.getByRole("heading", { name: "Test User" })).toBeVisible({
    timeout: 15_000,
  });
  await expect(
    page.getByLabel("Ratings from most recently loaded games"),
  ).toContainText("1642");
  await expect(
    page.getByRole("article").filter({ hasText: "friendly-opponent" }),
  ).toContainText("win");

  await page.getByRole("button", { name: "Analyze", exact: true }).click();
  await expect(page).toHaveURL(/\/review\/[^/?#]+$/);
  await expect(
    page.getByRole("heading", { name: /testuser.*friendly-opponent/i }),
  ).toBeVisible();
  await expect(page.getByText("Public game", { exact: true })).toBeVisible();
});

test("the analysis popup fetches a username and opens the game in place", async ({
  page,
}) => {
  await mockSuccessfulChessCom(page);
  await page.goto("/analysis");

  const importButton = page.getByRole("button", { name: "Import game" });
  await importButton.click();
  const dialog = page.getByRole("dialog", {
    name: "Choose a game to analyze",
  });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("tab", { name: "Chess.com" })).toHaveAttribute(
    "aria-selected",
    "true",
  );

  await dialog.getByLabel("Chess.com username").fill("TestUser");
  await dialog.getByRole("button", { name: "Find games" }).click();
  await expect(dialog.getByText("Test User", { exact: true })).toBeVisible({
    timeout: 15_000,
  });
  await expect(dialog.getByLabel("Recent ratings")).toContainText("1642");
  await expect(dialog.getByLabel("Played as white")).toBeVisible();

  await dialog.getByRole("button", { name: "Analyze", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/analysis$/);
  await expect(
    page.getByRole("heading", { name: /testuser.*friendly-opponent/i }),
  ).toBeVisible();
  await expect(page.getByText(/White won/)).toBeVisible();

  await importButton.click();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(importButton).toBeFocused();

  if ((page.viewportSize()?.width ?? 0) <= 900) {
    const board = await page.locator(".chess-board").boundingBox();
    const reviewPanel = await page.locator(".review-panel").boundingBox();
    expect(board).not.toBeNull();
    expect(reviewPanel).not.toBeNull();
    expect(reviewPanel!.y).toBeGreaterThanOrEqual(board!.y + board!.height);
  }
});

test("a public API error envelope leaves a recoverable player page", async ({
  page,
}) => {
  await page.route(
    /\/api\/chesscom\/player\/missing-player(?:\/.*)?$/,
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 350));
      return json(
        route,
        {
          ok: false,
          error: {
            code: "PLAYER_NOT_FOUND",
            message: "No public Chess.com player matched that username.",
          },
        },
        404,
      );
    },
  );

  const apiResponse = page.waitForResponse((response) =>
    new URL(response.url()).pathname.startsWith(
      "/api/chesscom/player/missing-player",
    ),
  );
  await page.goto("/player/missing-player");
  await expect(page.locator(".player-skeleton")).toBeVisible();
  await apiResponse;
  await expect(
    page.getByRole("heading", { name: "Player not found" }),
  ).toBeVisible({
    timeout: 15_000,
  });
  await expect(
    page.getByText("No public Chess.com player matched that username."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeEnabled();
  await expect(
    page.getByRole("link", { name: "Import PGN instead" }),
  ).toHaveAttribute("href", "/analysis");
});
