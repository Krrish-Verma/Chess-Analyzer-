export type AnalysisMode = "fast" | "standard" | "deep";

export const ANALYSIS_MODE_CONFIG = {
  fast: { depth: 13, multiPv: 1, criticalMultiPv: 3 },
  standard: { depth: 17, multiPv: 2, criticalMultiPv: 3 },
  deep: { depth: 21, multiPv: 3, criticalMultiPv: 3 },
} as const satisfies Record<
  AnalysisMode,
  { depth: number; multiPv: number; criticalMultiPv: number }
>;
