import { NextResponse } from "next/server";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { feedKey, METRICS, SITES } from "@/lib/site-metrics/parse-metric-report";
import { getSyncs, listMonths } from "@/lib/site-metrics/store";
import { monthRange, summarizeSiteMetrics } from "@/lib/site-metrics/summary";

export const dynamic = "force-dynamic";

/**
 * GET /api/internal/site-metrics
 * The homepage's site joins and positive hand raises for this year, Eastern
 * time (Jeff, 2026-12-14): for each number, every site's this month, last
 * month and year to date, and all sites together (summary.ts). They come
 * from the Salesforce reports the Zap sends to webhooks/site-metrics.
 * - `ready` is false until a report for that number has come through;
 * - `syncedAt` is the oldest last sync among its sites, so "as of" never
 *   says fresher than every number is;
 * - `errors` are the reports whose latest send was refused, and why.
 */
export async function GET() {
  const now = new Date();
  try {
    const { from, to } = monthRange(now);
    const feeds = METRICS.flatMap((metric) => SITES.map((site) => feedKey(metric, site)));
    const [rows, syncs] = await Promise.all([listMonths(from, to), getSyncs(feeds)]);
    return NextResponse.json(summarizeSiteMetrics({ now, rows, syncs }));
  } catch (error) {
    logger.error("Site metrics: loading failed", { error: describeError(error) });
    return NextResponse.json({ error: describeError(error) }, { status: 500 });
  }
}
