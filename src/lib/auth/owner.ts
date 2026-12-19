import type { NextRequest } from "next/server";
import { SESSION_COOKIE, readSession } from "./session";

export const OWNER_ONLY = "Only the owner's login can manage who has access";

/**
 * Whether the request comes from the shared login, which is the owner's
 * (2026-12-19): the only one that adds people, removes them or sends them
 * a new set-password link. A person's own session names them and is not it.
 */
export async function isOwnerRequest(request: NextRequest): Promise<boolean> {
  const session = await readSession(request.cookies.get(SESSION_COOKIE)?.value);
  return session !== null && session.userId === null;
}
