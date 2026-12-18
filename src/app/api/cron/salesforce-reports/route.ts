import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { requestReports, SITE_METRIC_DAY_REPORTS, SITE_METRIC_REPORTS } from "@/lib/salesforce-reports/relay";

export const dynamic = "force-dynamic";

/**
 * GET /api/cron/salesforce-reports
 *
 * Once a day: asks the relay Zap for each site's Site Joins and Hand
 * Raises report, monthly and daily (relay.ts). The Zap posts each one to
 * /api/webhooks/site-metrics a few seconds later, which is what the
 * Overview page's two cards read. The daily ones, which the cards go by,
 * are also asked for every half hour (cron/site-metrics).
 */
export async function GET(request: NextRequest) {
  const authHeader = request.headers.get("authorization");
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const outcome = await requestReports([...SITE_METRIC_REPORTS, ...SITE_METRIC_DAY_REPORTS]);
    if (outcome.failed.length > 0) {
      logger.error("Salesforce reports: some could not be requested", { failed: outcome.failed });
    }
    return NextResponse.json(outcome);
  } catch (error) {
    logger.error("Salesforce reports: requesting failed", { error: describeError(error) });
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
