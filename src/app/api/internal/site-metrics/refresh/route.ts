import { NextResponse } from "next/server";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { requestReports, SITE_METRIC_DAY_REPORTS, SITE_METRIC_REPORTS } from "@/lib/salesforce-reports/relay";

export const dynamic = "force-dynamic";

/**
 * POST /api/internal/site-metrics/refresh
 * The Overview page's Refresh button (Jeff, 2026-12-14): asks the relay
 * Zap for every site's Site Joins and Hand Raises report now, monthly and
 * (once they exist) daily, rather than waiting for the daily pull. The numbers arrive a few seconds later, so
 * the page reads them again shortly after. Signed-in browsers only
 * (middleware.ts): each press costs Zap runs.
 */
export async function POST() {
  try {
    const outcome = await requestReports([...SITE_METRIC_REPORTS, ...SITE_METRIC_DAY_REPORTS]);
    if (outcome.failed.length > 0) {
      logger.error("Site metrics refresh: some reports could not be requested", { failed: outcome.failed });
    }
    return NextResponse.json(outcome, { status: outcome.requested > 0 ? 200 : 502 });
  } catch (error) {
    logger.error("Site metrics refresh failed", { error: describeError(error) });
    return NextResponse.json({ error: describeError(error) }, { status: 500 });
  }
}
