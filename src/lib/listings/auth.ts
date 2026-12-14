// Who may drive the listings engine by hand: the dashboard session (the
// Hub's own UI), the admin API key, or the cron secret. Mutating internal
// routes check this; the cron route checks the secret alone.

import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/shared/logger";
import { errorMessage } from "@/lib/shared/errors";
import { HubError } from "@/lib/listings/hub";
import { SESSION_COOKIE, hasMachineCredential, verifySession } from "@/lib/auth/session";

/** A HubError keeps its status and message; anything else is a logged 500. */
export function engineErrorResponse(error: unknown, context: string): NextResponse {
  if (error instanceof HubError) {
    if (error.status >= 500) logger.error(context, { error: error.message });
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  logger.error(context, { error: errorMessage(error) });
  return NextResponse.json({ error: "Internal server error" }, { status: 500 });
}

export async function authorizeEngineRequest(request: NextRequest): Promise<NextResponse | null> {
  // The session is the signed token (lib/auth/session.ts); the middleware
  // checks the same, this is the second look.
  if (await verifySession(request.cookies.get(SESSION_COOKIE)?.value)) return null;
  if (await hasMachineCredential(request.headers)) return null;
  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}
