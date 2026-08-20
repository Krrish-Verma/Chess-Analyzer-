import { ZodError } from "zod";

import {
  invalidUsernameResponse,
  runChessComRoute,
} from "@/lib/chesscom/route-helpers";
import { normalizedUsernameSchema } from "@/lib/chesscom/schemas";
import { getRecentChessComGames } from "@/lib/chesscom/service";

export const dynamic = "force-dynamic";

type GamesRouteContext = {
  params: Promise<{ username: string }>;
};

export async function GET(request: Request, context: GamesRouteContext) {
  const { username: usernameInput } = await context.params;
  let username: string;
  try {
    username = normalizedUsernameSchema.parse(usernameInput);
  } catch (error) {
    if (error instanceof ZodError) return invalidUsernameResponse(error);
    throw error;
  }

  return runChessComRoute(
    request,
    () => getRecentChessComGames(username, { signal: request.signal }),
    { notFoundCode: "PLAYER_NOT_FOUND" },
  );
}
