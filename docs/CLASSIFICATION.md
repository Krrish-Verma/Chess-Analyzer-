# Move classification

OpenReview Chess classifies moves from independently generated engine analysis, legal board reconstruction, and a position-based opening subset. It does not request or reproduce Chess.com review data. The special labels Brilliant, Great, and Miss are documented approximations and may change when analysis depth or MultiPV coverage changes.

The public thresholds and precedence live in `src/config/classification.ts`. The main pipeline is `src/analysis/classify-move.ts`.

## Pipeline overview

For each move, the classifier:

1. Converts the before and after White-normalized scores into expected points from the mover's perspective.
2. Calculates non-negative expected-points loss and, when possible, centipawn loss.
3. Determines whether the played move is confirmed best or evaluation-equivalent.
4. Assigns an underlying standard expected-points category.
5. Evaluates Book, Forced, Brilliant, Great, and Miss evidence.
6. Resolves competing candidates using configured precedence.
7. Records the underlying category, final category, confidence, reasons, tactical themes, and deterministic commentary.

The underlying standard category is retained even when a special label overrides it. This makes classification decisions inspectable.

## Best confirmation

A move is considered best or equivalent when at least one of these is true:

- Its engine rank is 1.
- Its UCI move exactly matches the stored best-move UCI.
- The caller supplies an explicit `evaluationEquivalentToBest` verification.

Low loss by itself does not confirm Best. A zero-loss move without one of these confirmations falls into Excellent.

## Standard expected-points thresholds

The input loss is clamped to at least zero. A non-finite value produces `unknown`. Boundary comparisons include an epsilon of `1e-9`.

| Classification | Implemented rule                                               |
| -------------- | -------------------------------------------------------------- |
| Best           | Loss `<= 0.002 + epsilon` **and** best/equivalent is confirmed |
| Excellent      | Loss `<= 0.02 + epsilon`                                       |
| Good           | Loss `<= 0.05 + epsilon`                                       |
| Inaccuracy     | Loss `<= 0.10 + epsilon`                                       |
| Mistake        | Loss `<= 0.20 + epsilon`                                       |
| Blunder        | Loss `> 0.20 + epsilon`                                        |

The `0.002` Best tolerance permits materially equivalent engine choices. The standard boundary tests explicitly cover values immediately below, at, and above 0.02, 0.05, 0.10, and 0.20.

## Precedence

When more than one label is eligible, the first candidate in this order wins:

1. Book
2. Forced
3. Brilliant
4. Great
5. Miss
6. Best
7. Excellent
8. Good
9. Inaccuracy
10. Mistake
11. Blunder

Miss is only added as an override candidate when the underlying standard category is Good, Inaccuracy, Mistake, or Blunder. It does not replace Best or Excellent in the current implementation.

## Book

A move is Book only when:

- The position key before the move is present in the embedded opening subset.
- The played UCI is a known continuation for that position.
- The ply is at most 20.
- The sequential game state has not already left book.

Position keys use piece placement, side to move, castling rights, and en-passant rights; move counters are excluded. This permits ordinary transpositions. Once a game leaves the embedded book it does not re-enter later, even if it reaches another known position.

Book uses a compact subset derived from `lichess-org/chess-openings`, licensed CC0-1.0. It is not a complete ECO database. A match receives high confidence because it is a direct data lookup, but a non-match does not prove a move is unknown to broader opening theory.

## Forced

Forced has two paths:

### Exactly one legal move

When `legalMoveCount === 1`, Forced is assigned with high confidence. Engine alternatives are unnecessary.

### Effectively mandatory move

The played move must be the stored best move, and all of the following must be supplied:

- At least two legal moves exist.
- Every legal alternative has been analyzed deeply enough.
- The alternative set covers at least `legalMoveCount - 1` unique non-played moves.
- Every alternative loses at least 0.25 expected points relative to the played move.

This path receives medium confidence. Missing candidate coverage produces no Forced classification.

## Great

Great requires a confirmed best/equivalent move and rejects Book, Brilliant, Forced, and trivial recaptures.

The base maximum expected-points loss is 0.02. A player below 1400 receives this additional tolerance:

```text
ratingBonus = 0.025 × min(1, (1400 - rating) / 800)
allowedLoss = 0.02 + ratingBonus
```

No bonus is applied when rating is absent or at least 1400. The maximum bonus is 0.025 at rating 600 or below.

At least one criticality condition must also hold:

- The expected-result band improves by at least one step.
- With sufficiently analyzed alternatives, the played move's expected points exceed the second choice by at least `max(0.08, 0.14 - ratingBonus)`.
- Expected points move from below 0.38 to at least 0.38, identifying a defensive resource that leaves the losing band.

Great receives medium confidence when alternatives are sufficiently analyzed and low confidence otherwise. The band-improvement and defensive-resource paths can therefore produce a low-confidence Great without complete MultiPV coverage.

## Brilliant

Brilliant is intentionally difficult to award. It requires a confirmed best/equivalent move with expected-points loss at most 0.02 and rejects all of these cases:

- Book or Forced move.
- Trivial recapture.
- Promotion.
- Expected points before the move at or above 0.94.
- No verified material sacrifice.
- Sacrifice smaller than 1.75 pawn units.
- Compensation below 0.48 expected points.
- Immediate forced material recovery.
- Missing verification that alternatives do not all win easily.

`alternativesAlsoWinEasily` must be explicitly verified as `false`. Missing this field is treated as insufficient evidence and rejects Brilliant.

The sacrifice evidence must also establish:

- The moved piece or another valuable piece is legally en prise.
- The opponent can legally accept the material.
- Acceptance is the first move of the top engine response.
- That first response captures at least a minor piece.
- At least three legal PV plies are successfully replayed.

`verifySacrificeCandidate` only runs on a completed resulting-position analysis at depth 12 or greater by default. It legally replays up to 10 PV plies, tracks mover-oriented material balance, checks promotions and attacking checks, and identifies mate, material-recovery, promotion, or attack compensation where possible.

The verifier marks immediate recovery when the accepted sacrifice loses more than one pawn of balance and that balance returns to within half a pawn of its starting value within the next two plies. Such simple forced recovery is excluded from Brilliant.

A Brilliant result has medium confidence when a compensation kind is verified and low confidence when compensation rests only on the engine expected-points floor. The classifier does not currently emit high-confidence Brilliant.

## Miss

Miss uses three positions, always converted from the current player's perspective:

- `P0`: before the opponent's previous move.
- `P1`: after that opponent move and before the current move.
- `P2`: after the current move.

The detector calculates:

```text
temporaryGain = EP(P1) - EP(P0)
failureLoss = EP(P1) - EP(P2)
retainedOpportunity = max(0, EP(P2) - EP(P0))
```

Miss requires all of the following:

- A strong punishment is independently known to exist at P1.
- The played move did not use that punishment.
- `temporaryGain >= 0.12`.
- `failureLoss >= 0.10`.
- `retainedOpportunity <= temporaryGain × 0.5 + 0.04`.
- The underlying standard category is Good or worse, excluding Excellent and Best.

Confidence is medium when the missed best line is stored and low otherwise. Ordinary bad moves do not become Miss without the temporary-opportunity pattern.

## Confidence

Ordinary classifications derive confidence from both endpoint depths:

| Completed depth before and after | Confidence |
| -------------------------------: | ---------- |
|                 Both at least 16 | High       |
|                 Both at least 12 | Medium     |
|                        Otherwise | Low        |

Book always receives high confidence. A selected special classification uses its detector's confidence rather than upgrading from the depth table:

- Exact one-legal-move Forced: high.
- Fully covered effective Forced: medium.
- Great: medium with sufficient alternatives, otherwise low.
- Brilliant: medium with a verified compensation kind, otherwise low.
- Miss: medium with a stored missed line, otherwise low.

Confidence describes the evidence available to the heuristic. It is not a probability that another analysis service will use the same label.

## Verified facts and commentary

Commentary is deterministic and does not require a paid language model. It combines:

- The final classification and expected-points change.
- The legal before/after board states.
- A legally replayed best move or opponent reply when supplied.
- Conservative material and tactical facts.
- The supplied principal variation.

The board-fact detector can report direct captures, hanging or exposed pieces, forks, double attacks, pins, skewers, discovered attacks, removed or overloaded defenders, back-rank geometry, checkmate, engine-reported forced mate, missed checks or mates, castling, development, center control, passed pawns, promotion threats, open rook files, repetition, stalemate, and simplifying exchanges.

Claims that need an opponent response—such as a moved piece being lost or a simplifying exchange—are only produced when that response is supplied and can be replayed legally. Geometric facts are described narrowly; for example, a direct alignment can be reported without claiming that every tactical continuation wins.

When no verified motif exists, commentary falls back to the measured expected-points change and the engine's named top alternative. It does not invent a tactical explanation.

## Critical-position selection

A reviewed move is marked critical when any configured trigger is present:

| Trigger                    | Current condition                                    | Priority weight |
| -------------------------- | ---------------------------------------------------- | --------------: |
| Large expected-points drop | Loss `>= 0.10`                                       |               4 |
| Swing near equality        | Before in `[0.38, 0.62]` and loss `>= 0.05`          |               3 |
| Mate transition            | CP/mate kind changes, or mate sign changes           |               5 |
| Only-move candidate        | Forced detector matched                              |               3 |
| Sacrifice candidate        | Sacrifice evidence was supplied or Brilliant matched |               3 |
| Missed opportunity         | Miss detector matched                                |               4 |
| Result-band crossing       | Before and after bands differ                        |               3 |
| Large candidate gap        | Supplied gap `>= 0.14`                               |               2 |
| Provisional error          | Final classification is Mistake or Blunder           |               3 |

Priority is the sum of all matching weights. Critical positions are sorted by descending priority and then ascending ply.

## Accuracy relationship

Classification and OpenReview Accuracy share expected-points loss but are separate outputs. Classification uses discrete thresholds and precedence; accuracy applies a continuous nonlinear penalty and per-move weights. See `docs/EXPECTED_POINTS.md` for the formulas.

## Limitations

- Engine depth, MultiPV count, cache quality, and browser hardware can change a label.
- The special heuristics are intentionally conservative and can miss genuine human concepts when legal or engine evidence is incomplete.
- The compact opening subset produces false negatives relative to a complete opening database.
- Best equivalence depends on engine rank, exact UCI equality, or a caller-supplied equivalence verification; it does not compare every legal move automatically.
- Great's rating adjustment is a simple tolerance curve, not an empirically calibrated difficulty model.
- Brilliant sacrifice verification follows one top response for a limited number of plies and does not constitute a proof over the full game tree.
- Miss requires P0/P1/P2 analysis and a verified punishment; missing any input suppresses the label.
- Tactical geometry can establish direct relationships but not every strategic consequence. The system favors omission over speculative commentary.
- These independent labels are not expected to match Chess.com or any other review product.
