import { ZodError } from "zod";

import {
  invalidArchiveResponse,
  invalidUsernameResponse,
  runChessComRoute,
} from "@/lib/chesscom/route-helpers";
import {
  archiveParamsSchema,
  normalizedUsernameSchema,
} from "@/lib/chesscom/schemas";
import { getChessComMonth } from "@/lib/chesscom/service";

export const dynamic = "force-dynamic";

type MonthRouteContext = {
  params: Promise<{ username: string; year: string; month: string }>;
};

export async function GET(request: Request, context: MonthRouteContext) {
  const params = await context.params;
  let username: string;
  try {
    username = normalizedUsernameSchema.parse(params.username);
  } catch (error) {
    if (error instanceof ZodError) return invalidUsernameResponse(error);
    throw error;
  }

  const archive = archiveParamsSchema.safeParse({
    year: params.year,
    month: params.month,
  });
  if (!archive.success) return invalidArchiveResponse(archive.error);

  return runChessComRoute(
    request,
    () => getChessComMonth(username, archive.data, request.signal),
    { notFoundCode: "ARCHIVE_NOT_FOUND" },
  );
}
