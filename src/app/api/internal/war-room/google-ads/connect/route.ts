import { NextRequest } from "next/server";
import { startGoogleAdsConnect } from "@/lib/google-ads/connect";

export const dynamic = "force-dynamic";

/**
 * GET /api/internal/war-room/google-ads/connect
 * The War Room's Connect Google Ads button (Jeff, 2026-12-28): sends the
 * browser to Google's sign-in, asking for Google Ads. Google returns to
 * the Gmail sign-in's address (email-hub/gmail/callback), which hands the
 * return to lib/google-ads/connect.ts. Signed-in browsers only
 * (middleware.ts).
 */
export function GET(request: NextRequest) {
  return startGoogleAdsConnect(request);
}
