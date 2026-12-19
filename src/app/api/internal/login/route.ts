import { NextRequest, NextResponse } from "next/server";
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  constantTimeEqual,
  sessionConfigured,
  signSession,
} from "@/lib/auth/session";
import { checkLogin } from "@/lib/auth/users";
import { describeError } from "@/lib/shared/describe-error";
import { logger } from "@/lib/shared/logger";

/**
 * POST /api/internal/login  { username, password }
 *
 * The shared login first: its username and password come only from
 * LOGIN_USERNAME and LOGIN_PASSWORD, and the session is signed with
 * SESSION_SECRET: with any of them unset no one can sign in, rather than
 * the Hub falling back to something anyone could read.
 *
 * Then a person's own login (2026-12-19; lib/auth/users.ts): their email
 * as the username, and the password they chose. Their session names them.
 * 429 after too many wrong passwords in a row for one of them.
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
  let userId: string | undefined;
  if (!userOk || !passOk) {
    if (typeof username !== "string" || typeof password !== "string" || !username || !password) {
      return NextResponse.json({ error: "Invalid username or password" }, { status: 401 });
    }
    try {
      const own = await checkLogin(username, password);
      if (!own.ok) {
        return own.locked
          ? NextResponse.json({ error: "Too many wrong passwords. Try again in 15 minutes." }, { status: 429 })
          : NextResponse.json({ error: "Invalid username or password" }, { status: 401 });
      }
      userId = own.userId;
    } catch (error) {
      // The shared login above never depends on this read.
      logger.error("Login: checking a person's own login failed", { error: describeError(error) });
      return NextResponse.json({ error: "Invalid username or password" }, { status: 401 });
    }
  }

  const token = await signSession({ userId });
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
