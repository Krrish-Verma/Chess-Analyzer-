import { expect, test } from "@playwright/test";

const shortPgn = `[Event "OpenReview E2E"]
[Site "Local"]
[Date "2026.08.02"]
[Round "1"]
[White "Ada"]
[Black "Grace"]
[Result "*"]

1. e4 e5 2. Nf3 Nc6 *`;

test("pasted PGN opens a local review, produces an engine PV, and preserves a new branch", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name === "mobile",
    "The real Stockfish smoke path runs once on desktop.",
  );
  test.setTimeout(120_000);

  await page.goto("/");
  await page.getByRole("tab", { name: "Paste PGN" }).click();
  await page.getByLabel("Portable Game Notation").fill(shortPgn);
  await page.getByRole("button", { name: "Review PGN" }).click();

  await expect(page).toHaveURL(/\/review\/[^/?#]+$/);
  await expect(
    page.getByRole("heading", { name: /Ada.*Grace/i }),
  ).toBeVisible();
  await expect(page.getByText(/Stockfish 18/).first()).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Engine lines" }),
  ).toBeVisible();

  const firstPv = page.locator(".pv-line").first();
  await expect(firstPv).toBeVisible({ timeout: 90_000 });
  await expect(
    firstPv.getByRole("button", { name: "Play candidate line 1" }),
  ).toBeVisible();
  await expect(firstPv.locator(".pv-score")).not.toHaveText("");

  await page.getByRole("button", { name: "Next move" }).click();
  await expect(
    page.locator(".move-review-heading").getByText("e4", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Try another move" }).click();
  await expect(page.locator(".variation-ribbon")).toContainText(
    "Play any legal move",
  );

  await page.getByRole("button", { name: "d2, White pawn" }).click();
  await page.getByRole("button", { name: "d4, empty" }).click();

  await expect(
    page.getByText("Variation", { exact: true }).first(),
  ).toBeVisible();
  await expect(page.locator('[aria-label="Variation actions"]')).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Return to game/i }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Save review" }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeVisible();

  await page.reload();
  await expect(
    page.getByRole("heading", { name: /Ada.*Grace/i }),
  ).toBeVisible();
  await expect(page.locator('[aria-label="Variation actions"]')).toBeVisible();
  await expect(
    page.getByText("Variation", { exact: true }).first(),
  ).toBeVisible();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export" }).click();
  await expect((await download).suggestedFilename()).toMatch(
    /openreview\.pgn$/,
  );
});
