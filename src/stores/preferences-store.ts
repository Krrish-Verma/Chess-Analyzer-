"use client";

import { create } from "zustand";
import type { AnalysisMode } from "@/config/analysis";

export type ReviewPerspective = "both" | "white" | "black";
export type BoardOrientation = "white" | "black";

export type ReviewPreferences = {
  analysisMode: AnalysisMode;
  showBestArrow: boolean;
  lineCount: 1 | 3;
  showClassifications: boolean;
  showCommentary: boolean;
  coordinates: boolean;
  orientation: BoardOrientation;
  autoplayEngineLine: boolean;
  threads: number;
  hashMb: number;
  perspective: ReviewPerspective;
};

export const DEFAULT_REVIEW_PREFERENCES: ReviewPreferences = {
  analysisMode: "standard",
  showBestArrow: true,
  lineCount: 3,
  showClassifications: true,
  showCommentary: true,
  coordinates: true,
  orientation: "white",
  autoplayEngineLine: false,
  threads: 1,
  hashMb: 64,
  perspective: "both",
};

type PreferencesState = ReviewPreferences & {
  hydrated: boolean;
  patch: (preferences: Partial<ReviewPreferences>) => void;
  hydrate: (preferences: ReviewPreferences) => void;
  reset: () => void;
};

export const usePreferencesStore = create<PreferencesState>((set) => ({
  ...DEFAULT_REVIEW_PREFERENCES,
  hydrated: false,
  patch: (preferences) => set(preferences),
  hydrate: (preferences) => set({ ...preferences, hydrated: true }),
  reset: () => set({ ...DEFAULT_REVIEW_PREFERENCES, hydrated: true }),
}));
