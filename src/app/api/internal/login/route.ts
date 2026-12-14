import { NextRequest, NextResponse } from "next/server";
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  constantTimeEqual,
  sessionConfigured,
  signSession,
} from "@/lib/auth/session";
import { logger } from "@/lib/shared/logger";

/**
 * POST /api/internal/login  { username, password }
 *
 * The team's one shared login. The username and password come only from
 * LOGIN_USERNAME and LOGIN_PASSWORD, and the session is signed with
 * SESSION_SECRET: with any of them unset no one can sign in, rather than
 * the Hub falling back to something anyone could read.
 */
export async function POST(request: NextRequest) {
  const validUser = process.env.LOGIN_USERNAME;
  const validPass = process.env.LOGIN_PASSWORD;
  if (!validUser || !validPass || !sessionConfigured()) {
    logger.error("Login is not configured: LOGIN_USERNAME, LOGIN_PASSWORD or SESSION_SECRET is missing");
    return NextResponse.json({ error: "Sign-in is not configured on the server" }, { status: 500 });
  }

  let username: unknown;
  let password: unknown;
  try {
    ({ username, password } = await request.json());
  } catch {
    return NextResponse.json({ error: "Invalid username or password" }, { status: 401 });
  }

  // Both are compared, in constant time, whether or not the first matches.
  const [userOk, passOk] = await Promise.all([
    constantTimeEqual(typeof username === "string" ? username : "", validUser),
    constantTimeEqual(typeof password === "string" ? password : "", validPass),
  ]);
  if (!userOk || !passOk) {
    return NextResponse.json({ error: "Invalid username or password" }, { status: 401 });
  }

  const token = await signSession();
  if (!token) {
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
}
