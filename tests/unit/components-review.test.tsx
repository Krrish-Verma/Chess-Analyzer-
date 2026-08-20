import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ChessBoard, type BoardMove } from "@/components/board/chess-board";
import {
  ClassificationBadge,
  classificationMeta,
} from "@/components/review/classification-badge";
import {
  EvaluationBar,
  formatEvaluation,
} from "@/components/review/evaluation-bar";
import { MoveList } from "@/components/review/move-list";
import { ReviewWorkspace } from "@/components/review/review-workspace";
import {
  PrincipalVariations,
  type DisplayVariation,
} from "@/components/review/principal-variations";
import { normalizePgn } from "@/chess/pgn-parser";

const startingFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

describe("ChessBoard", () => {
  it("selects a side-to-move piece and emits a complete legal move", async () => {
    const user = userEvent.setup();
    const onMove = vi.fn<(move: BoardMove) => void>();

    render(<ChessBoard fen={startingFen} onMove={onMove} />);

    const e2 = screen.getByRole("button", { name: "e2, White pawn" });
    expect(e2.querySelector(".chess-piece")?.getAttribute("style")).toContain(
      "/pieces/chessnut/wP.svg",
    );
    await user.click(e2);

    expect(e2).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "e4, empty" })).toHaveClass(
      "is-legal",
    );
    expect(screen.getByText(/2 legal moves/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "e4, empty" }));

    expect(onMove).toHaveBeenCalledTimes(1);
    expect(onMove).toHaveBeenCalledWith(
      expect.objectContaining({
        from: "e2",
        to: "e4",
        san: "e4",
        uci: "e2e4",
        fen: expect.stringContaining(" b "),
      }),
    );
    expect(
      screen.getByText(/e4 played\. Black to move\./i),
    ).toBeInTheDocument();
  });

  it("keeps an out-of-turn piece unselected and explains whose turn it is", async () => {
    const user = userEvent.setup();
    const onMove = vi.fn();

    render(<ChessBoard fen={startingFen} onMove={onMove} />);
    const e7 = screen.getByRole("button", { name: "e7, Black pawn" });
    await user.click(e7);

    expect(e7).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText(/Select a White piece/i)).toBeInTheDocument();
    expect(onMove).not.toHaveBeenCalled();
  });
});

describe("review primitives", () => {
  beforeEach(() => {
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value: vi.fn(),
    });
  });

  it("formats centipawn and mate scores and exposes evaluation as a meter", () => {
    expect(formatEvaluation({ kind: "cp", whiteCp: 153 })).toBe("+1.53");
    expect(formatEvaluation({ kind: "cp", whiteCp: 0 })).toBe("0.00");
    expect(formatEvaluation({ kind: "mate", whiteMate: -3 })).toMatch(/M3$/);

    render(<EvaluationBar score={{ kind: "cp", whiteCp: 153 }} thinking />);

    const meter = screen.getByRole("meter", { name: /Evaluation \+1\.53/i });
    expect(meter).toHaveAttribute("aria-valuemin", "0");
    expect(meter).toHaveAttribute("aria-valuemax", "100");
    expect(Number(meter.getAttribute("aria-valuenow"))).toBeGreaterThan(50);
    expect(meter).toHaveClass("is-thinking");
  });

  it("renders classification metadata consistently in regular and compact modes", () => {
    const { rerender } = render(
      <ClassificationBadge classification="blunder" />,
    );

    expect(screen.getByLabelText("Blunder")).toHaveTextContent("Blunder");
    expect(screen.getByLabelText("Blunder")).toHaveClass(
      "classification-kind-blunder",
    );
    expect(classificationMeta.blunder.tone).toBe("severe");

    rerender(<ClassificationBadge classification="best" compact />);
    expect(screen.getByLabelText("Best")).toHaveClass("is-compact");
    expect(screen.getByLabelText("Best")).toHaveClass(
      "classification-kind-best",
    );
    expect(screen.getByLabelText("Best")).not.toHaveTextContent("Best");
  });

  it("navigates from the move list and identifies the active ply", async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();

    render(
      <MoveList
        currentPly={2}
        onNavigate={onNavigate}
        moves={[
          { ply: 1, san: "e4", classification: "best", origin: "original" },
          {
            ply: 2,
            san: "c5",
            classification: "excellent",
            origin: "original",
          },
        ]}
      />,
    );

    const active = screen.getByRole("button", {
      name: /move 1 Black: c5, excellent/i,
    });
    expect(active).toHaveAttribute("aria-current", "step");

    await user.click(
      screen.getByRole("button", { name: /move 1 White: e4, best/i }),
    );
    expect(onNavigate).toHaveBeenCalledWith(1);
  });

  it("plays, adds, and copies a real principal-variation payload", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const onPlay = vi.fn();
    const onAdd = vi.fn();
    const variation: DisplayVariation = {
      rank: 1,
      score: { kind: "cp", whiteCp: 34 },
      movesSan: ["e4", "c5", "Nf3"],
      movesUci: ["e2e4", "c7c5", "g1f3"],
    };

    render(
      <PrincipalVariations
        variations={[variation]}
        onPlay={onPlay}
        onAdd={onAdd}
      />,
    );

    expect(screen.getByText("+0.34")).toBeInTheDocument();
    expect(screen.getByText("Nf3")).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Play candidate line 1" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Add candidate line 1 as variation" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Copy candidate line 1" }),
    );

    expect(onPlay).toHaveBeenCalledWith(variation);
    expect(onAdd).toHaveBeenCalledWith(variation);
    expect(writeText).toHaveBeenCalledWith("e4 c5 Nf3");
  });

  it("shows a progress-safe empty state before any engine line arrives", () => {
    render(<PrincipalVariations variations={[]} />);

    expect(
      screen.getByText("Waiting for a principal variation"),
    ).toBeInTheDocument();
    expect(screen.getByText(/as soon as search begins/i)).toBeInTheDocument();
  });
});

describe("ReviewWorkspace lifecycle", () => {
  it("survives Strict Mode effect replay and supports keyboard tab navigation", async () => {
    const user = userEvent.setup();
    const game = normalizePgn(`[Event "Strict Mode"]
[White "Ada"]
[Black "Grace"]
[Result "*"]

1. e4 *`);

    const view = render(<ReviewWorkspace initialGame={game} standalone />, {
      reactStrictMode: true,
    });

    expect(
      screen.getByRole("heading", { name: /Ada\s+vs\s+Grace/i }),
    ).toBeVisible();

    const reviewTab = screen.getByRole("tab", { name: "Review" });
    await user.click(reviewTab);
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Moves" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tabpanel")).toHaveAttribute(
      "aria-labelledby",
      "review-tab-moves",
    );
    view.unmount();
  });

  it("shows a side-by-side report with ratings and stable classification rows", async () => {
    const user = userEvent.setup();
    const game = normalizePgn(`[Event "Report"]
[White "Ada"]
[WhiteElo "1512"]
[Black "Grace"]
[BlackElo "1588"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0`);

    const view = render(<ReviewWorkspace initialGame={game} standalone />);
    await user.click(screen.getByRole("tab", { name: "Report" }));

    const report = screen.getByRole("table", {
      name: "Player analysis comparison",
    });
    expect(report).toHaveTextContent("Ada");
    expect(report).toHaveTextContent("1512");
    expect(report).toHaveTextContent("Grace");
    expect(report).toHaveTextContent("1588");
    expect(report).toHaveTextContent("Accuracy");
    expect(report).toHaveTextContent("Game performance");
    expect(report).toHaveTextContent("Game phases");
    expect(report).toHaveTextContent("opening");
    expect(report).toHaveTextContent("middlegame");
    expect(report).toHaveTextContent("endgame");
    expect(report).toHaveTextContent("Brilliant");
    expect(report).toHaveTextContent("Blunder");
    view.unmount();
  });
});
