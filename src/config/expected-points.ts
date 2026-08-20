/** Independent, transparent calibration. These values are not Chess.com data. */
export const EXPECTED_POINTS_CONFIG = {
  /** Evaluation (centipawns) around the logistic curve's steepest region. */
  baseScaleCp: 235,
  /** Keep non-terminal engine forecasts away from unjustified certainty. */
  nonTerminalFloor: 0.002,
  nonTerminalCeiling: 0.998,
  mateFloor: 0.001,
  mateCeiling: 0.999,
  minRating: 600,
  maxRating: 2600,
  /** Stronger play converts small advantages slightly more reliably. */
  ratingScaleAdjustment: 0.12,
  bands: {
    winningMin: 0.8,
    advantageMin: 0.62,
    equalMin: 0.38,
    disadvantageMin: 0.2,
  },
} as const;
