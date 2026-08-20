import type { Metadata } from "next";
import { Suspense } from "react";
import { AnalysisPageClient } from "@/components/analysis/analysis-page-client";
import "@/components/analysis/analysis-page.css";

export const metadata: Metadata = {
  title: "Analysis board",
  description:
    "Analyze a PGN or any legal FEN with Stockfish running locally in your browser.",
};

export default function AnalysisPage() {
  return (
    <Suspense
      fallback={
        <div className="site-width analysis-route" aria-busy="true">
          Opening the local analysis board…
        </div>
      }
    >
      <AnalysisPageClient />
    </Suspense>
  );
}
