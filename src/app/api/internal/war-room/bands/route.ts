import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { loadBands } from "@/lib/war-room/load";
import { easternParts } from "@/lib/war-room/sample-metrics";

export const dynamic = "force-dynamic";

/**
 * GET /api/internal/war-room/bands?year=2026
 * The War Room's lower bands, month by month so the page can add up the
 * period picked (Jeff, 2026-12-15):
 * - `siteMonths`: each site's ad spend (every platform), site joins, hand
 *   raises and booked contracts;
 * - `locationDeals`: the year's booked contracts one by one, with where
 *   each client came from, the home's price and what it is worth, for
 *   Location Performance (a typical deal is a median, which the page has
 *   to work out for whichever period is picked);
 * - `peopleMonths`: each salesperson's booked contracts, with their
 *   offering amounts and commission to the agent;
 * - `agents`: the Agents page's salespeople, with their picture, their
 *   close rates from Salesforce (the overall one null until its report has
 *   come through), and whether each is no longer active or in their first
 *   twelve months;
 * - `agentGoals`: each salesperson's goal for the year, in contracts or in
 *   commission to the agent;
 * - `expenseMonths`: spending by category, with the estimates that stand
 *   in while QuickBooks is behind marked;
 * - `setAsideMonths`: giving, taxes and distributions, which are not
 *   expenses;
 * - `feeds`: when each source last came through;
 * - `googleAds`: whether the hub is signed in to Google Ads, which it reads
 *   itself (lib/google-ads/pull.ts), and why its latest pull failed if it did;
 * - `quickbooksRefresh`: whether the Refresh button can ask for QuickBooks'
 *   expenses too (lib/war-room/quickbooks-refresh.ts).
 * Heavier than the page's main read (a year of daily site numbers), so the
 * page asks for it less often. A source that can't be read leaves its part
 * empty rather than failing the rest.
 */
export async function GET(request: NextRequest) {
  const now = new Date();
  const year = Number(request.nextUrl.searchParams.get("year")) || easternParts(now).year;
  try {
    return NextResponse.json(await loadBands(year, now));
  } catch (error) {
    logger.error("War Room bands: loading failed", { year, error: describeError(error) });
    return NextResponse.json({ error: describeError(error) }, { status: 500 });
  }
}
