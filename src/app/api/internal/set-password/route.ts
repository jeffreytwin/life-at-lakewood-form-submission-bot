import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, SESSION_MAX_AGE, signSession } from "@/lib/auth/session";
import { completeSetup, findSetup } from "@/lib/auth/users";
import { describeError } from "@/lib/shared/describe-error";
import { logger } from "@/lib/shared/logger";

export const dynamic = "force-dynamic";

const GONE = "This link has been used or has run out. Ask for a new one.";

/**
 * The page a one-time set-password link opens (2026-12-19). Open to a
 * browser that isn't signed in: the link's token is what is checked.
 *
 * GET /api/internal/set-password?token=…  whose link it is ({ name, email }),
 * or 410 for one that is wrong, used or has run out.
 */
export async function GET(request: NextRequest) {
  try {
    const who = await findSetup(request.nextUrl.searchParams.get("token") ?? "");
    return who ? NextResponse.json(who) : NextResponse.json({ error: GONE }, { status: 410 });
  } catch (error) {
    logger.error("Set password: reading the link failed", { error: describeError(error) });
    return NextResponse.json({ error: "Couldn't check this link. Try again in a minute." }, { status: 500 });
  }
}

/**
 * POST /api/internal/set-password  { token, password }
 * Sets the password, uses the link up, and signs the person in.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { token?: unknown; password?: unknown } | null;
  if (!body || typeof body.token !== "string" || typeof body.password !== "string") {
    return NextResponse.json({ error: "Choose a password" }, { status: 400 });
  }
  try {
    const result = await completeSetup(body.token, body.password);
    if (!result.ok) return NextResponse.json({ error: result.problem }, { status: result.gone ? 410 : 400 });
    const token = await signSession({ userId: result.userId });
    if (!token) {
      logger.error("Set password: SESSION_SECRET is missing, so no one can be signed in");
      return NextResponse.json({ error: "Sign-in is not configured on the server" }, { status: 500 });
    }
    const res = NextResponse.json({ ok: true });
    res.cookies.set(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_MAX_AGE,
      secure: process.env.NODE_ENV === "production",
    });
    return res;
  } catch (error) {
    logger.error("Set password: saving failed", { error: describeError(error) });
    return NextResponse.json({ error: "Couldn't save your password. Try again in a minute." }, { status: 500 });
  }
}
