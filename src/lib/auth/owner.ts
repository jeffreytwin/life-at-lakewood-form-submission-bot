import type { NextRequest } from "next/server";
import { describeError } from "@/lib/shared/describe-error";
import { logger } from "@/lib/shared/logger";
import { SESSION_COOKIE, readSession } from "./session";
import { isActiveAdmin } from "./users";

export const ADMINS_ONLY = "Only an admin can manage who has access";

/** Who is managing Hub Access in a request. */
export interface AccessManager {
  /** The shared login, which is the owner's */
  owner: boolean;
  /** Their hub_users id; null for the owner's login */
  userId: string | null;
}

/**
 * Who may manage Hub Access with this request, or null for no one
 * (2026-12-19): the shared login, which is the owner's, and anyone with a
 * login of their own who is an admin, so that access to the Hub does not
 * hang on one person (Jeff, 2026-12-19). Whether someone is an admin is
 * read from the table each time, so taking it away holds at once. If it
 * can't be read, they are not let in on a guess.
 */
export async function accessManager(request: NextRequest): Promise<AccessManager | null> {
  const session = await readSession(request.cookies.get(SESSION_COOKIE)?.value);
  if (session === null) return null;
  if (session.userId === null) return { owner: true, userId: null };
  try {
    return (await isActiveAdmin(session.userId)) ? { owner: false, userId: session.userId } : null;
  } catch (error) {
    logger.error("Hub Access: checking whether someone is an admin failed", { error: describeError(error) });
    return null;
  }
}
