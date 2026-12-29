import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import {
  allTimeCloseRateReport,
  CLOSING_SCHEDULE_REPORT,
  requestReports,
  SITE_METRIC_DAY_REPORTS,
  SITE_METRIC_REPORTS,
  type RelayReport,
} from "@/lib/salesforce-reports/relay";
import { getSavedReportIds } from "@/lib/war-room/store";
import { pullGoogleAdsSpend } from "@/lib/google-ads/pull";

export const dynamic = "force-dynamic";

/**
 * GET /api/cron/salesforce-reports
 *
 * Once a day: asks the relay Zap for each site's Site Joins and Hand
 * Raises report, monthly and daily (relay.ts). The Zap posts each one to
 * /api/webhooks/site-metrics a few seconds later, which is what the
 * Overview page's two cards read. The daily ones, which the cards go by,
 * are also asked for every half hour (cron/site-metrics).
 *
 * With them, once that report exists, the agents' overall close rates for
 * the War Room (relay.ts, allTimeCloseRateReport): they move slowly, so
 * once a day is plenty.
 *
 * And the Commission Check Schedule, which the War Room's income is read
 * from (Jeff, 2026-12-29; relay.ts, CLOSING_SCHEDULE_REPORT), to
 * /api/webhooks/war-room/closings.
 *
 * And each site's Google Ads spend (Jeff, 2026-12-28), which the hub reads
 * from Google Ads itself, not through the Zap (lib/google-ads/pull.ts):
 * nothing is asked for until someone has connected Google Ads on the War
 * Room, and a failure there never holds up the Salesforce reports.
 */
export async function GET(request: NextRequest) {
  const authHeader = request.headers.get("authorization");
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    // Not being able to read which report it is doesn't hold up the site reports.
    const closeRates: RelayReport[] = await getSavedReportIds()
      .then((ids) => (ids.allTimeCloseRate ? [allTimeCloseRateReport(ids.allTimeCloseRate)] : []))
      .catch((error) => {
        logger.warn("Salesforce reports: reading the close rate report's id failed", { error: describeError(error) });
        return [];
      });
    const [outcome, googleAds] = await Promise.all([
      requestReports([...SITE_METRIC_REPORTS, ...SITE_METRIC_DAY_REPORTS, ...closeRates, CLOSING_SCHEDULE_REPORT]),
      pullGoogleAdsSpend(),
    ]);
    if (outcome.failed.length > 0) {
      logger.error("Salesforce reports: some could not be requested", { failed: outcome.failed });
    }
    return NextResponse.json({ ...outcome, googleAds });
  } catch (error) {
    logger.error("Salesforce reports: requesting failed", { error: describeError(error) });
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
