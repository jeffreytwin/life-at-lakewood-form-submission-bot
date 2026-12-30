import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { loadSummary } from "@/lib/war-room/load";
import { easternParts } from "@/lib/war-room/sample-metrics";

export const dynamic = "force-dynamic";

/**
 * GET /api/internal/war-room?year=2026
 * The year's goals, its month-by-month numbers, and today's form
 * submissions. `goalsError` says why the goals couldn't be read (the
 * rest still comes back).
 *
 * The months are built from the booked contracts the Salesforce report
 * sends (webhooks/war-room/booked-revenue) and the month's expenses
 * (QuickBooks, or typed in on the page), once the report has come through at least once. Until then they
 * are sample figures and `sample` is true. With real numbers:
 * - `syncedAt` is when the report last came through, `syncError` why the
 *   latest send was refused (shown even while the numbers are samples);
 * - `expensesThrough` is the last month with expenses entered ("2026-08",
 *   null: none yet): profit only counts up to it (metrics.ts);
 * - a month's `projectedExpenses` and `projectedAdSpend` are the part of
 *   its spending that is an estimate, used while QuickBooks looks behind
 *   for a steady expense (metrics.ts, projectExpenses);
 * - `expensesSyncedAt` is when QuickBooks' expenses last came through
 *   (webhooks/war-room/expenses; null: never), `expensesSyncError` why the
 *   latest send was refused;
 * - `bySite` and `bySalesperson` break the year's booked contracts down;
 * - a month's `realizedIncome` is the post-split on its closings that
 *   have closed, `expectedIncome` and `expectedClosings` its closings
 *   still to come, and `unmarkedIncome` and `unmarkedClosings` the part of
 *   the income from closings past their date that aren't marked Closed -
 *   Won (metrics.ts, closingsOutlook). Income is Salesforce's alone:
 *   QuickBooks is read for expenses, never for revenue (Jeff, 2026-12-29);
 * - `upcoming` are the months that haven't begun, through next December,
 *   each with the closings already on its calendar. Empty for a year
 *   other than this one.
 */
export async function GET(request: NextRequest) {
  const now = new Date();
  const year = Number(request.nextUrl.searchParams.get("year")) || easternParts(now).year;
  try {
    return NextResponse.json(await loadSummary(year, now));
  } catch (error) {
    logger.error("War Room: loading failed", { year, error: describeError(error) });
    return NextResponse.json({ error: describeError(error) }, { status: 500 });
  }
}
