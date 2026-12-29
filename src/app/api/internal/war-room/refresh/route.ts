import { NextResponse } from "next/server";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { CLOSING_SCHEDULE_REPORT, requestReports, savedReports } from "@/lib/salesforce-reports/relay";
import { getSavedReportIds } from "@/lib/war-room/store";
import { pullGoogleAdsSpend } from "@/lib/google-ads/pull";
import { requestQuickbooksRefresh } from "@/lib/war-room/quickbooks-refresh";

export const dynamic = "force-dynamic";

/**
 * POST /api/internal/war-room/refresh
 * The War Room's Refresh button (Jeff, 2026-12-18): asks the relay Zap for
 * the Salesforce report "Booked Commission This Year - Owner" now, rather
 * than waiting for its nightly send, and with it the Commission Check
 * Schedule its income is read from (Jeff, 2026-12-29) and the agents'
 * overall close rates once that report exists. Each arrives a few
 * seconds later at its webhook (webhooks/war-room/booked-revenue,
 * webhooks/war-room/closings, webhooks/war-room/close-rates),
 * so the page reads its numbers again shortly after. Signed-in browsers
 * only (middleware.ts): each press is a Zap run per report.
 *
 * With them, each site's Google Ads spend (Jeff, 2026-12-28), which the hub
 * reads from Google Ads itself and has written by the time this answers
 * (lib/google-ads/pull.ts): `googleAds` says how that went, and is
 * `connected: false` with nothing asked for until Google Ads is connected.
 *
 * And QuickBooks' expenses (Jeff, 2026-12-29), through a Zap of their own
 * (lib/war-room/quickbooks-refresh.ts): `quickbooks` says whether that Zap
 * took the request, and is `configured: false` with nothing asked for
 * until its hook address is set. They arrive some seconds later at
 * webhooks/war-room/expenses.
 *
 * 409 while the booked report's Salesforce id isn't known: it is kept from
 * the report each time it comes through, so the first press works after
 * the next nightly send. The ad spend is still pulled, and QuickBooks
 * still asked.
 */
export async function POST() {
  // Started first, so they run beside the Salesforce asks; neither throws.
  const adSpend = pullGoogleAdsSpend();
  const expenses = requestQuickbooksRefresh();
  const others = async () => ({ googleAds: await adSpend, quickbooks: await expenses });
  try {
    const ids = await getSavedReportIds();
    if (!ids.booked) {
      return NextResponse.json(
        {
          error: "Available after tonight's Salesforce send: the hub learns which report to ask for from it",
          ...(await others()),
        },
        { status: 409 },
      );
    }
    const outcome = await requestReports([...savedReports(ids), CLOSING_SCHEDULE_REPORT]);
    if (outcome.failed.length > 0) {
      logger.error("War Room refresh: some reports could not be requested", { failed: outcome.failed });
    }
    return NextResponse.json({ ...outcome, ...(await others()) }, { status: outcome.requested > 0 ? 200 : 502 });
  } catch (error) {
    logger.error("War Room refresh failed", { error: describeError(error) });
    return NextResponse.json({ error: describeError(error), ...(await others()) }, { status: 500 });
  }
}
