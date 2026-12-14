import { NextRequest, NextResponse } from "next/server";

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const signedIn = request.cookies.get("session")?.value === "authenticated";

  // Only protect dashboard routes
  if (pathname.startsWith("/dashboard")) {
    if (!signedIn) {
      return NextResponse.redirect(new URL("/login", request.url));
    }
  }

  // The War Room's numbers are the company's revenue, expenses and profit
  // (Jeff, 2026-12-14): its API answers only a signed-in browser, the same
  // session the page itself needs.
  if (pathname.startsWith("/api/internal/war-room")) {
    if (!signedIn) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  }

  // The Overview page's site joins and hand raises, and its Refresh button,
  // which costs Zap runs each press: signed-in browsers only.
  if (pathname.startsWith("/api/internal/site-metrics")) {
    if (!signedIn) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/api/internal/war-room/:path*",
    "/api/internal/war-room",
    "/api/internal/site-metrics/:path*",
    "/api/internal/site-metrics",
  ],
};
