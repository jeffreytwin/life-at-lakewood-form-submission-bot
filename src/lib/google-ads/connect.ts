/**
 * Signing the hub in to Google Ads (Jeff, 2026-12-28): the two ends of the
 * trip to Google's sign-in page that the War Room's Connect button starts.
 *
 * - `startGoogleAdsConnect` sends the browser to Google
 *   (GET /api/internal/war-room/google-ads/connect).
 * - `finishGoogleAdsConnect` is where it comes back: Google returns to the
 *   Gmail sign-in's address, the only one the hub's Google app allows, and
 *   that route hands over any return whose `state` is one of ours
 *   (`isGoogleAdsState`). The sign-in is kept, the spend is pulled at once,
 *   and the browser lands on the War Room with a word on how it went.
 *
 * `state` is a random value also left in a cookie on the way out, and the
 * two must match on the way back: a sign-in someone else started can't be
 * finished in this browser.
 */

import { randomBytes, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { saveGoogleAdsRefreshToken } from "@/lib/war-room/store";
import { buildConnectUrl, exchangeCode, oauthRedirectUri } from "./client";
import { pullGoogleAdsSpend, type GoogleAdsPull } from "./pull";

const STATE_PREFIX = "google-ads.";
const STATE_COOKIE = "wr_google_ads_state";

/** A return from Google's sign-in that the Connect button started, not a Gmail one. */
export const isGoogleAdsState = (state: string | null): boolean => !!state && state.startsWith(STATE_PREFIX);

/** How connecting went, for the War Room: ?google_ads=connected|denied|error&detail=… */
function backToWarRoom(request: NextRequest, result: "connected" | "denied" | "error", detail?: string): NextResponse {
  const url = new URL("/dashboard/war-room", request.url);
  url.searchParams.set("google_ads", result);
  if (detail) url.searchParams.set("detail", detail.slice(0, 400));
  const response = NextResponse.redirect(url);
  response.cookies.delete(STATE_COOKIE);
  return response;
}

export function startGoogleAdsConnect(request: NextRequest): NextResponse {
  try {
    const state = `${STATE_PREFIX}${randomBytes(24).toString("hex")}`;
    const response = NextResponse.redirect(buildConnectUrl(oauthRedirectUri(request.url), state));
    response.cookies.set(STATE_COOKIE, state, {
      httpOnly: true,
      secure: new URL(request.url).protocol === "https:",
      sameSite: "lax",
      path: "/",
      maxAge: 600,
    });
    return response;
  } catch (error) {
    return backToWarRoom(request, "error", describeError(error));
  }
}

/** What the first pull brought, in a sentence. */
export function connectedNote(pull: GoogleAdsPull): string {
  if (pull.error) return `Signed in, but the spend couldn't be read: ${pull.error}`;
  const parts = [`Spend read for ${pull.synced.map((s) => s.site).join(", ")}.`];
  if (pull.unmatched.length > 0) parts.push(`Not named for a site, so left out: ${pull.unmatched.join(", ")}.`);
  const short = pull.failed.filter((f) => !pull.synced.some((s) => s.site === f.account));
  if (short.length > 0) parts.push(`Couldn't be read: ${short.map((f) => f.account).join(", ")}.`);
  return parts.join(" ");
}

export async function finishGoogleAdsConnect(request: NextRequest): Promise<NextResponse> {
  const { searchParams } = new URL(request.url);
  const state = searchParams.get("state") ?? "";
  const expected = request.cookies.get(STATE_COOKIE)?.value ?? "";
  const a = Buffer.from(state);
  const b = Buffer.from(expected);
  if (!expected || a.length !== b.length || !timingSafeEqual(a, b)) {
    return backToWarRoom(request, "error", "The sign-in didn't start from this browser, or took too long. Try Connect again.");
  }
  if (searchParams.get("error")) return backToWarRoom(request, "denied");
  const code = searchParams.get("code");
  if (!code) return backToWarRoom(request, "error", "Google sent no sign-in code back");
  try {
    await saveGoogleAdsRefreshToken(await exchangeCode(code, oauthRedirectUri(request.url)));
    logger.info("Google Ads connected");
    const pull = await pullGoogleAdsSpend();
    return backToWarRoom(request, pull.error ? "error" : "connected", connectedNote(pull));
  } catch (error) {
    logger.error("Google Ads connect failed", { error: describeError(error) });
    return backToWarRoom(request, "error", describeError(error));
  }
}
