import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { requestReports, SITE_METRIC_DAY_REPORTS } from "@/lib/salesforce-reports/relay";

export const dynamic = "force-dynamic";

/**
 * GET /api/cron/site-metrics
 *
 * Every half hour (Jeff, 2026-12-18), as often as the hand raise
 * distribution chart above them is synced: asks the relay Zap for each
 * site's Site Joins and Hand Raises report by day (relay.ts), which is
 * what the Overview page's two cards read. The Zap posts each one to
 * /api/webhooks/site-metrics a few seconds later.
 *
 * Only the daily reports: they answer every date range the cards offer,
 * and each report asked for is a Zap run. The monthly ones, which stand in
 * for a site whose daily report has never come through, are still asked
 * for once a day (cron/salesforce-reports).
 */
export async function GET(request: NextRequest) {
  const authHeader = request.headers.get("authorization");
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const outcome = await requestReports(SITE_METRIC_DAY_REPORTS);
    if (outcome.failed.length > 0) {
      logger.error("Site metrics: some daily reports could not be requested", { failed: outcome.failed });
    }
    return NextResponse.json(outcome);
  } catch (error) {
    logger.error("Site metrics: requesting the daily reports failed", { error: describeError(error) });
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
