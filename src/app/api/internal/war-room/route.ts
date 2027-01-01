import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { breakdown, buildMonthMetrics, buildUpcomingMonths, easternDate, shownExpenses, type BookedFigures, type BreakdownRow } from "@/lib/war-room/metrics";
import { easternParts, monthlyMetrics, type MonthMetrics } from "@/lib/war-room/sample-metrics";
import {
  BOOKED_FEED,
  EXPENSES_FEED,
  adSpendForEstimates,
  countLeadsToday,
  getGoals,
  getSync,
  listClosings,
  listContracts,
  listExpenses,
  type FeedSync,
} from "@/lib/war-room/store";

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
  const thisYear = easternParts(now).year;
  const year = Number(request.nextUrl.searchParams.get("year")) || thisYear;
  try {
    let goalsError: string | null = null;
    const [goals, leadsToday, sync, expensesSync] = await Promise.all([
      // A goals failure is shown on the Big Goals card; the rest of the page still loads.
      getGoals(year).catch((error) => {
        logger.error("War Room: loading goals failed", { year, error: describeError(error) });
        goalsError = describeError(error);
        return [];
      }),
      // The briefing's count is a nice-to-have: a failure here doesn't take the page down.
      countLeadsToday(easternDate(now)).catch((error) => {
        logger.error("War Room: counting today's form submissions failed", { error: describeError(error) });
        return null;
      }),
      // Unreadable (say, before migration 099 is applied): the sample figures show.
      getSync(BOOKED_FEED).catch((error): FeedSync | null => {
        logger.warn("War Room: reading the booked report's sync failed", { error: describeError(error) });
        return null;
      }),
      getSync(EXPENSES_FEED).catch((error): FeedSync | null => {
        logger.warn("War Room: reading the QuickBooks report's sync failed", { error: describeError(error) });
        return null;
      }),
    ]);

    const live = !!sync?.syncedAt;
    let months: MonthMetrics[];
    let upcoming: MonthMetrics[] = [];
    let expensesThrough: string | null = null;
    let bySite: BreakdownRow[] = [];
    let bySalesperson: BreakdownRow[] = [];
    if (live) {
      const [contracts, closings, stored, history, ads] = await Promise.all([
        listContracts(year),
        // Income, closed and still to come, from the Commission Check Schedule alone. Null until that report
        // has come through once, and on a failure here: the months are then left without income.
        listClosings(`${year}-01-01`, `${year + 1}-12-31`).catch((error): BookedFigures[] | null => {
          logger.error("War Room: reading the closings on the calendar failed", { year, error: describeError(error) });
          return null;
        }),
        listExpenses(year),
        // Last year's, for what is usual in this year's first months.
        expensesSync?.syncedAt ? listExpenses(year - 1) : Promise.resolve([]),
        // The ad accounts' own spend, a better guide for Marketing than its past.
        adSpendForEstimates(year, now),
      ]);
      // Estimates only stand in for QuickBooks: figures typed in are taken as they are. None are made while
      // EXPENSE_ESTIMATES is off (Jeff, 2027-01-01): shownExpenses then hands back what is stored.
      const { expenses, projections } = expensesSync?.syncedAt
        ? shownExpenses({ year, now, expenses: stored, history, ...ads })
        : { expenses: stored, projections: [] };
      ({ months, expensesThrough } = buildMonthMetrics({ year, now, contracts, expenses, projections, closings: closings ?? undefined }));
      if (closings && year === thisYear) upcoming = buildUpcomingMonths({ now, closings });
      bySite = breakdown(contracts, year, "leadSource");
      bySalesperson = breakdown(contracts, year, "ownerName");
    } else {
      months = monthlyMetrics(year, now);
    }

    return NextResponse.json({
      year,
      now: now.toISOString(),
      goals,
      goalsError,
      months,
      upcoming,
      sample: !live,
      syncedAt: sync?.syncedAt ?? null,
      syncError: sync?.error ?? null,
      expensesThrough,
      expensesSyncedAt: expensesSync?.syncedAt ?? null,
      expensesSyncError: expensesSync?.error ?? null,
      bySite,
      bySalesperson,
      leadsToday,
    });
  } catch (error) {
    logger.error("War Room: loading failed", { year, error: describeError(error) });
    return NextResponse.json({ error: describeError(error) }, { status: 500 });
  }
}
