import type { Metadata } from "next";
import { SavedReviews } from "@/components/saved/saved-reviews";
import "@/components/saved/saved-reviews.css";

export const metadata: Metadata = {
  title: "Saved reviews",
  description: "Reopen locally saved OpenReview Chess analyses and variations.",
};

export default function SavedPage() {
  return <SavedReviews />;
}
