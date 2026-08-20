import type { Metadata } from "next";
import { ReviewWorkspace } from "@/components/review/review-workspace";

export const metadata: Metadata = {
  title: "Game review",
  description:
    "Review every move with local Stockfish analysis and explore legal variations.",
};

export default async function ReviewPage({
  params,
}: PageProps<"/review/[gameId]">) {
  const { gameId } = await params;
  return <ReviewWorkspace gameId={gameId} />;
}
