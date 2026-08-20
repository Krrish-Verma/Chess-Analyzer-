import type { Metadata } from "next";
import { PlayerGamesBrowser } from "@/components/games/player-games-browser";
import "@/components/games/player-games.css";

export const metadata: Metadata = {
  title: "Recent public games",
};

export default async function PlayerPage({
  params,
}: PageProps<"/player/[username]">) {
  const { username } = await params;
  return <PlayerGamesBrowser username={username} />;
}
