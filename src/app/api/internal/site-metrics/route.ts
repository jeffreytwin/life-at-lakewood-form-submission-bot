import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { dayFeedKey, feedKey, METRICS, SITES } from "@/lib/site-metrics/parse-metric-report";
import { getSyncs, listDays, listMonths, type StoredDay, type StoredMonth } from "@/lib/site-metrics/store";
import { hasDaily, resolveRange, summarizeSiteMetrics, wholeMonths } from "@/lib/site-metrics/summary";

export const dynamic = "force-dynamic";

/**
 * GET /api/internal/site-metrics?range=<range>&from=YYYY-MM-DD&to=YYYY-MM-DD
 * The homepage's site joins and positive hand raises for a date range,
 * Eastern time (Jeff, 2026-12-14): for each number, one count per site and
 * all sites together (summary.ts). They come from the Salesforce reports
 * the Zap sends to webhooks/site-metrics.
 * - `range` is today, yesterday, last_7_days, last_30_days, this_month,
 *   last_month, this_year, or custom with `from` and `to` (inclusive; 400
 *   when they aren't real dates or run backwards). Without it: today once
 *   any daily report has come through (`daily`), else this month;
 * - a site's count is from its daily report once that has come through,
 *   else from its monthly one for a range of whole months, else null;
 * - `ready` is false until a report for that number has come through;
 * - `syncedAt` is the oldest last sync among the reports used, so "as of"
 *   never says fresher than every number is;
 * - `errors` are the reports whose latest send was refused, and why.
 */
export async function GET(request: NextRequest) {
  const now = new Date();
  const params = request.nextUrl.searchParams;
  try {
    const feeds = METRICS.flatMap((metric) => SITES.flatMap((site) => [feedKey(metric, site), dayFeedKey(metric, site)]));
    const syncs = await getSyncs(feeds);
    const daily = hasDaily(syncs);

    const range = resolveRange({
      now,
      range: params.get("range"),
      from: params.get("from"),
      to: params.get("to"),
      daily,
    });
    if ("error" in range) return NextResponse.json({ error: range.error }, { status: 400 });

    // The day table is only read once a daily report has come through, so
    // this page works before migration 101 is applied.
    const covered = wholeMonths(range, now);
    const [months, days] = await Promise.all([
      covered ? listMonths(covered.from, covered.to) : Promise.resolve<StoredMonth[]>([]),
      daily ? listDays(range.from, range.to) : Promise.resolve<StoredDay[]>([]),
    ]);
    return NextResponse.json(summarizeSiteMetrics({ now, range, months, days, syncs }));
  } catch (error) {
    logger.error("Site metrics: loading failed", { error: describeError(error) });
    return NextResponse.json({ error: describeError(error) }, { status: 500 });
  }
}
