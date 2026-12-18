import { NextResponse } from "next/server";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { requestReports, savedReports } from "@/lib/salesforce-reports/relay";
import { getSavedReportIds } from "@/lib/war-room/store";

export const dynamic = "force-dynamic";

/**
 * POST /api/internal/war-room/refresh
 * The War Room's Refresh button (Jeff, 2026-12-18): asks the relay Zap for
 * the Salesforce report "Booked Commission This Year - Owner" now, rather
 * than waiting for its nightly send, and with it the agents' overall close
 * rates once that report exists. Each arrives a few seconds later at its
 * webhook (webhooks/war-room/booked-revenue, webhooks/war-room/close-rates),
 * so the page reads its numbers again shortly after. Signed-in browsers
 * only (middleware.ts): each press is a Zap run per report.
 *
 * 409 while the booked report's Salesforce id isn't known: it is kept from
 * the report each time it comes through, so the first press works after
 * the next nightly send.
 */
export async function POST() {
  try {
    const ids = await getSavedReportIds();
    if (!ids.booked) {
      return NextResponse.json(
        { error: "Available after tonight's Salesforce send: the hub learns which report to ask for from it" },
        { status: 409 },
      );
    }
    const outcome = await requestReports(savedReports(ids));
    if (outcome.failed.length > 0) {
      logger.error("War Room refresh: some reports could not be requested", { failed: outcome.failed });
    }
    return NextResponse.json(outcome, { status: outcome.requested > 0 ? 200 : 502 });
  } catch (error) {
    logger.error("War Room refresh failed", { error: describeError(error) });
    return NextResponse.json({ error: describeError(error) }, { status: 500 });
  }
}
