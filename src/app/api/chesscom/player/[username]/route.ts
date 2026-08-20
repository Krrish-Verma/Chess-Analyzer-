import { ZodError } from "zod";

import { getChessComPlayer } from "@/lib/chesscom/service";
import { normalizedUsernameSchema } from "@/lib/chesscom/schemas";
import {
  invalidUsernameResponse,
  runChessComRoute,
} from "@/lib/chesscom/route-helpers";

export const dynamic = "force-dynamic";

type PlayerRouteContext = {
  params: Promise<{ username: string }>;
};

export async function GET(request: Request, context: PlayerRouteContext) {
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
    () => getChessComPlayer(username, request.signal),
    { notFoundCode: "PLAYER_NOT_FOUND" },
  );
}
