import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import {
  collectReports,
  parseMetricReport,
  type Granularity,
  type Metric,
  type Site,
} from "@/lib/site-metrics/parse-metric-report";
import {
  countStoredDays,
  countStoredMonths,
  dayFeedKey,
  feedKey,
  replaceDays,
  replaceMonths,
} from "@/lib/site-metrics/store";
import { recordSyncError, recordSyncSuccess } from "@/lib/war-room/store";

export const dynamic = "force-dynamic";

interface ReportResult {
  metric: Metric | null;
  site: Site | null;
  /** Whether it was a monthly or a daily report; null when that couldn't be told */
  granularity: Granularity | null;
  /** Months a monthly report has a count for */
  months: number;
  /** Days a daily report has a count for */
  days: number;
  /** Its counts added up */
  total: number;
  /** Why it wasn't stored; null when it was */
  error: string | null;
}

/** Kept on the homepage; a failure to keep it is only logged. */
async function noteFailure(feed: string, message: string): Promise<void> {
  try {
    await recordSyncError(feed, message);
  } catch (error) {
    logger.error("Site metrics: recording a report failure failed", { feed, message, error: describeError(error) });
  }
}

/** One report: stored, or refused with the reason kept for its feed. */
async function handle(report: unknown): Promise<ReportResult> {
  const parsed = parseMetricReport(report);
  const { metric, site, granularity } = parsed;
  const counts = granularity === "day" ? parsed.days : parsed.months;
  const total = counts.reduce((n, c) => n + c.count, 0);
  const out = (error: string | null): ReportResult => ({
    metric,
    site,
    granularity,
    months: error ? 0 : parsed.months.length,
    days: error ? 0 : parsed.days.length,
    total: error ? 0 : total,
    error,
  });

  if (parsed.error || !metric || !site || !granularity) {
    const error = parsed.error ?? "The report couldn't be read";
    logger.error("Site metrics: report refused", { report: parsed.reportName, error, problems: parsed.problems });
    // A report refused before its grouping was read goes by its name: a
    // "by Day" report's trouble is shown against the daily feed.
    if (metric && site) {
      const daily = granularity === "day" || (!granularity && /\bby day\b/i.test(parsed.reportName ?? ""));
      await noteFailure(daily ? dayFeedKey(metric, site) : feedKey(metric, site), error);
    }
    return out(error);
  }

  const daily = granularity === "day";
  const feed = daily ? dayFeedKey(metric, site) : feedKey(metric, site);
  const unit = daily ? "days" : "months";
  try {
    // A brand-new site's report is rightly empty; one that has had numbers
    // and comes back with none is more likely broken than its leads gone.
    if (counts.length === 0) {
      const held = daily ? await countStoredDays(metric, site) : await countStoredMonths(metric, site);
      if (held > 0) {
        const error = `The report has no ${unit}, but ${held} are held for ${site}; kept them`;
        logger.error("Site metrics: empty report refused", { metric, site, granularity, held });
        await noteFailure(feed, error);
        return out(error);
      }
    }
    const { removed } = daily
      ? await replaceDays(metric, site, parsed.dayWindow, parsed.days)
      : await replaceMonths(metric, site, parsed.window, parsed.months);
    await recordSyncSuccess(feed, counts.length);
    logger.info("Site metrics: report synced", {
      metric,
      site,
      granularity,
      [unit]: counts.length,
      total,
      removed,
      problems: parsed.problems,
    });
    return out(null);
  } catch (error) {
    logger.error("Site metrics: saving a report failed", { metric, site, granularity, error: describeError(error) });
    await noteFailure(feed, `Saving the report failed: ${describeError(error)}`);
    return out(`Saving the report failed: ${describeError(error)}`);
  }
}

/**
 * POST /api/webhooks/site-metrics
 *
 * The homepage's Salesforce reports, "Site Joins - <site>" and "Hand
 * Raises - <site>", sent by a Zap exactly as the Analytics API returns
 * them, run without details (Jeff, 2026-12-14). The secret is the
 * upcoming-closings Zap's, as for the War Room's booked report. The body
 * is { webhook_secret } and either:
 * - `report`: one report, as JSON or text, or inside Zapier's envelope;
 * - `reports`: a list of them, or the list's JSON as text;
 * or in either, Salesforce's batch response holding them
 * ({ hasErrors, results: [{ statusCode, result }] }).
 *
 * Each report is its own: its number and site come from the report
 * (parse-metric-report.ts), and every send is the whole picture for the
 * months from its first to its last (store.ts, replaceMonths). The daily
 * copies ("Site Joins by Day - <site>", grouped by calendar day) are kept
 * the same way, day by day (replaceDays), under their own feed
 * ("site_joins_days:<site>"). One that can't be read, or comes back empty
 * while months (or days) are held for its site, is refused, what is stored
 * kept and the reason shown on the homepage; the others still go through.
 *
 * 200 with { results: [{ metric, site, granularity, months, days, total,
 * error }] } when at least one report was stored; 422 with the same when
 * none was.
 */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);

  const secret = String(body?.webhook_secret || "").trim();
  const envSecret = String(process.env.ZAPIER_UPCOMING_CLOSINGS_WEBHOOK_SECRET || "").trim();
  if (!secret || !envSecret || secret !== envSecret) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const sent = [body.reports, body.report].filter((v) => v !== undefined && v !== null && v !== "");
  if (sent.length === 0) {
    return NextResponse.json(
      { error: "Invalid payload: send the Salesforce report as `report`, or several as `reports`" },
      { status: 400 },
    );
  }

  const results: ReportResult[] = [];
  // One at a time: two sends of the same report never write over each other.
  for (const item of sent.flatMap((v) => collectReports(v))) {
    if ("error" in item) {
      logger.error("Site metrics: item refused", { error: item.error });
      results.push({ metric: null, site: null, granularity: null, months: 0, days: 0, total: 0, error: item.error });
    } else {
      results.push(await handle(item.report));
    }
  }

  const stored = results.filter((r) => !r.error).length;
  return NextResponse.json({ results }, { status: stored > 0 ? 200 : 422 });
}
