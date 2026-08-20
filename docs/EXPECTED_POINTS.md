# Expected points and OpenReview Accuracy

OpenReview Chess converts a White-normalized engine evaluation into an independent estimate of the expected game result for a specified player. This model is transparent and configurable. It is not Chess.com's formula, CAPS2, or an official rating model.

The implementation lives in `src/analysis/expected-points.ts`, with constants in `src/config/expected-points.ts`. Accuracy aggregation lives in `src/analysis/accuracy.ts`.

## Score orientation

Engine scores are normalized before reaching this model:

- A positive `whiteCp` means White is better.
- A negative `whiteCp` means Black is better.
- A positive `whiteMate` means White has forced mate.
- A negative `whiteMate` means Black has forced mate.

For a requested player color, the model first applies an orientation value:

```text
orientation = +1 for White, -1 for Black
playerCp = whiteCp × orientation
```

Both the position before a move and the position after it are converted from the same mover's perspective. The calculation never subtracts alternating side-to-move scores directly.

## Rating-adjusted logistic curve

When a finite player rating is available, it is clamped to 600–2600. The scale used by the logistic curve is:

```text
normalizedRating = (clamp(rating, 600, 2600) - 1600) / 1000
scaleCp = 235 × (1 - 0.12 × normalizedRating)
```

This gives a scale of 263.2 centipawns at rating 600, 235 at rating 1600, and 206.8 at rating 2600. A missing or non-finite rating uses 235.

The expected result for a centipawn score is:

```text
rawExpectedPoints = 1 / (1 + exp(-playerCp / scaleCp))
expectedPoints = clamp(rawExpectedPoints, 0.002, 0.998)
```

The exponent passed to `exp` is clamped to `[-40, 40]` for numerical stability. The final clamp deliberately avoids claiming literal certainty from a non-terminal centipawn evaluation.

The output is in `[0, 1]` from the requested player's perspective:

- `0.5` represents an approximately balanced expected result.
- Values above `0.5` favor the requested player.
- Values below `0.5` favor the opponent.

Rating changes the curve's steepness only. It does not change the engine evaluation itself.

## Mate scores

Mate scores bypass the logistic curve:

| Situation from the requested player's perspective | Expected points |
| ------------------------------------------------- | --------------: |
| Forced mate for the player                        |           0.999 |
| Forced mate against the player                    |           0.001 |
| Zero-distance/indeterminate mate value            |             0.5 |

These values remain slightly inside the endpoints because an engine's mate report is still an analysis result rather than a recorded game result.

## Expected-points loss

For the player who made a move:

```text
before = expectedPoints(scoreBefore, moverColor, rating)
after = expectedPoints(scoreAfter, moverColor, rating)
loss = max(0, before - after)
```

An improving move therefore has zero loss rather than a negative loss. Move classification uses this value, not raw centipawn loss.

Centipawn loss is still reported when both endpoints are ordinary centipawn scores:

```text
cpLoss = max(0, (before.whiteCp - after.whiteCp) × orientation)
```

It is omitted when either endpoint is a mate score.

## Expected-result bands

Bands are based on expected points from the player perspective:

| Expected points        | Band                |
| ---------------------- | ------------------- |
| `>= 0.80`              | Winning             |
| `>= 0.62` and `< 0.80` | Advantage           |
| `>= 0.38` and `< 0.62` | Approximately equal |
| `>= 0.20` and `< 0.38` | Disadvantage        |
| `< 0.20`               | Losing              |

When `evaluationToBand` receives any mate score, it returns the separate `forced-mate` band. The current band type does not distinguish "mating" from "being mated"; callers must inspect the mate sign for that distinction.

These bands support critical-position, Great, Miss, and commentary decisions. They are not claims that a specific centipawn value always has the same practical meaning.

## Per-move OpenReview Accuracy

Per-move accuracy applies a smooth nonlinear penalty to expected-points loss `L`:

```text
boundedLoss = clamp(L, 0, 1)
moveAccuracy = clamp(100 × exp(-3.35 × boundedLoss^0.82), 0, 100)
```

An equivalent-best move receives 100. Increasing losses receive increasingly meaningful penalties, while the result remains within 0–100.

## Move weights

The game score is not an unweighted mean. Each reviewed move receives this weight:

| Move state                                                             | Weight |
| ---------------------------------------------------------------------- | -----: |
| Forced                                                                 |      0 |
| Book                                                                   |    0.2 |
| Unknown/unclassified                                                   |      0 |
| Position already nearly decided (`before <= 0.03` or `before >= 0.97`) |   0.35 |
| All other reviewed moves                                               |      1 |

The checks occur in that order. For example, a forced move has weight zero even in a decided position.

## Player and game aggregation

White and Black are calculated separately using the stored `playerColor` on each review, which also supports games starting from a FEN where Black moves first.

```text
playerAccuracy = Σ(moveAccuracy × moveWeight) / Σ(moveWeight)
```

The result is `null` when the total weight is zero. Otherwise it is clamped to 0–100.

The summary also reports:

- `reviewedMoves`: number of reviews belonging to that color, including zero-weight moves.
- `weightedMoves`: sum of weights, rounded to two decimals.
- Average centipawn loss across moves that have a finite centipawn-loss value.
- Classification counts across all reviewed moves for that color.
- Best-move match percentage across moves with an engine rank or known best move.

A best-move match is counted when any of these is true:

- Engine rank is 1.
- Played UCI equals the stored best-move UCI.
- Expected-points loss is at most 0.002 and the underlying standard classification is `best`.

Accuracy confidence is based on effective weighted moves:

| Effective weighted moves | Confidence |
| -----------------------: | ---------- |
|                    `< 6` | Low        |
|        `>= 6` and `< 15` | Medium     |
|                  `>= 15` | High       |

## Estimated game performance

The optional estimated performance display is explicitly an approximation, not a performance rating calculation:

```text
boundedAccuracy = clamp(accuracy, 0, 100)
estimate = max(100, round(knownRating + (boundedAccuracy - 75) × 12))
```

Its confidence uses the unweighted reviewed-move count: fewer than 6 is low, fewer than 15 is medium, and 15 or more is high. The UI must label this value **Estimated Game Performance** and expose the formula.

## Calibration and limitations

- Constants are hand-configured MVP calibration values, not fitted coefficients from a large validation dataset.
- Expected points approximate expected game outcome; they are not a guarantee, a literal win probability, or a tablebase result.
- The rating adjustment is deliberately small and one-dimensional. It does not model time control, position complexity, color-specific tendencies, or rating uncertainty.
- Deeper engine analysis can change both endpoint evaluations and therefore the loss, classification, and accuracy.
- Mate values are intentionally near 0 or 1 rather than literal certainty. Terminal game results are handled elsewhere.
- The accuracy formula can be recalibrated later without changing the stored raw engine scores and expected-points losses.
- OpenReview Accuracy is independently calculated and may differ materially from any other platform's metric.
