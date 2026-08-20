import { Chess } from "chess.js";

/**
 * Canonical engine-cache FEN. The fullmove counter does not change a position's
 * evaluation, while the halfmove clock is retained because of the 50-move rule.
 */
export function normalizeFenForAnalysis(fen: string): string {
  const canonical = new Chess(fen).fen();
  const fields = canonical.split(/\s+/);
  fields[5] = "1";
  return fields.join(" ");
}
