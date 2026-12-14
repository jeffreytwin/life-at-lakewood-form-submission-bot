import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, hasMachineCredential, verifySession } from "@/lib/auth/session";

/**
 * Internal API routes that answer without a session. Each one is here on
 * purpose; anything not listed needs the signed-in cookie.
 */
const OPEN_INTERNAL_ROUTES = new Set([
  // Signing in is how the session is got.
  "/api/internal/login",
  // Signing out only clears the cookie, and must work with an expired one.
  "/api/internal/logout",
]);

/**
 * Internal routes that have always also taken the admin API key or the
 * cron secret, for running the listings engine and the village ranges by
 * hand (docs/LISTINGS_ENGINE_PLAN.md, docs/VILLAGE_RANGES.md). They are let
 * through with either credential and check it again themselves
 * (lib/listings/auth.ts).
 */
const MACHINE_CREDENTIAL_PREFIXES = ["/api/internal/listings/", "/api/internal/villages/"];

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const signedIn = await verifySession(request.cookies.get(SESSION_COOKIE)?.value);

  if (pathname.startsWith("/dashboard")) {
    if (!signedIn) {
      return NextResponse.redirect(new URL("/login", request.url));
    }
    return NextResponse.next();
  }

  // The internal API carries leads' and clients' details and changes things
  // (2026-12-14): it answers only a signed-in browser, with the exceptions
  // above.
  if (pathname === "/api/internal" || pathname.startsWith("/api/internal/")) {
    if (signedIn || OPEN_INTERNAL_ROUTES.has(pathname.replace(/\/+$/, ""))) {
      return NextResponse.next();
    }
    if (
      MACHINE_CREDENTIAL_PREFIXES.some((prefix) => pathname.startsWith(prefix)) &&
      (await hasMachineCredential(request.headers))
    ) {
      return NextResponse.next();
    }
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/dashboard/:path*", "/api/internal/:path*"],
};
