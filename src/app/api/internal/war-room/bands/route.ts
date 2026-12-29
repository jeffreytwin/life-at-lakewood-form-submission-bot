import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { dayFeedKey, METRICS, SITES } from "@/lib/site-metrics/parse-metric-report";
import { getSyncs, listDays } from "@/lib/site-metrics/store";
import {
  agentStandings,
  buildExpenseMonths,
  buildLocationDeals,
  buildPeopleMonths,
  buildSiteMonths,
  type AgentGoal,
  type FeedFreshness,
} from "@/lib/war-room/bands";
import { easternDate, projectExpenses } from "@/lib/war-room/metrics";
import { easternParts } from "@/lib/war-room/sample-metrics";
import { quickbooksRefreshConfigured } from "@/lib/war-room/quickbooks-refresh";
import {
  AD_SOURCE_LABELS,
  ALL_TIME_CLOSE_RATE_FEED,
  BOOKED_FEED,
  CLOSINGS_FEED,
  EXPENSES_FEED,
  GOOGLE_ADS_FEED,
  adSourceSyncs,
  adSpendForRows,
  getGoogleAdsRefreshToken,
  getSync,
  listAdSpendRows,
  listAgentGoals,
  listAgentRoster,
  listContracts,
  listExpenses,
  listSetAside,
  type AdSpendRow,
  type RosterAgent,
} from "@/lib/war-room/store";

export const dynamic = "force-dynamic";

/** The earliest of these times: a band is only as fresh as its stalest source. */
const earliest = (times: (string | null | undefined)[]): string | null => {
  const known = times.filter((t): t is string => !!t);
  return known.length === 0 ? null : known.reduce((a, b) => (Date.parse(b) < Date.parse(a) ? b : a));
};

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
    const quiet = async <T>(what: string, read: Promise<T>, fallback: T): Promise<T> => {
      try {
        return await read;
      } catch (error) {
        logger.warn(`War Room bands: reading ${what} failed`, { error: describeError(error) });
        return fallback;
      }
    };
    const dayFeeds = METRICS.flatMap((metric) => SITES.map((site) => dayFeedKey(metric, site)));
    const [contracts, stored, history, adRows, days, booked, quickbooks, daySyncs, setAside, roster, agentGoals, allTime, adsConnected, adsPull, schedule] = await Promise.all([
      quiet("contracts", listContracts(year), []),
      quiet("expenses", listExpenses(year), []),
      quiet("last year's expenses", listExpenses(year - 1), []),
      quiet("ad spend", listAdSpendRows(`${year - 1}-01`), [] as AdSpendRow[]),
      quiet("site joins and hand raises", listDays(`${year}-01-01`, `${year}-12-31`), []),
      quiet("the booked report's sync", getSync(BOOKED_FEED), null),
      quiet("the QuickBooks report's sync", getSync(EXPENSES_FEED), null),
      quiet("the site reports' syncs", getSyncs(dayFeeds), new Map()),
      listSetAside(year),
      quiet("the agents", listAgentRoster(), [] as RosterAgent[]),
      quiet("the agents' goals", listAgentGoals(year), [] as AgentGoal[]),
      quiet("the overall close rates' sync", getSync(ALL_TIME_CLOSE_RATE_FEED), null),
      quiet("the Google Ads sign-in", getGoogleAdsRefreshToken().then(Boolean), false),
      quiet("the Google Ads pull's sync", getSync(GOOGLE_ADS_FEED), null),
      quiet("the closing schedule's sync", getSync(CLOSINGS_FEED), null),
    ]);

    // The same estimates the page's main numbers use, so the bands add up to them.
    const { expenses, projections } = quickbooks?.syncedAt
      ? projectExpenses({ year, now, expenses: stored, history, ...adSpendForRows(adRows, now) })
      : { expenses: stored, projections: [] };

    const feeds: FeedFreshness[] = [
      { label: "Salesforce contracts", asOf: booked?.syncedAt ?? null, error: booked?.error ?? null },
      // What income is read from, and nothing else is (Jeff, 2026-12-29). Until its first send there is no income to show.
      { label: "Salesforce closings", asOf: schedule?.syncedAt ?? null, error: schedule?.error ?? null },
      { label: "QuickBooks", asOf: quickbooks?.syncedAt ?? null, error: quickbooks?.error ?? null },
      {
        label: "Site joins and hand raises",
        asOf: earliest(dayFeeds.map((f) => daySyncs.get(f)?.syncedAt)),
      },
      ...adSourceSyncs(adRows).map((s) => ({
        label: AD_SOURCE_LABELS[s.source],
        asOf: s.syncedAt,
        ...(s.source === "google_ads" && adsConnected ? { error: adsPull?.error ?? null } : {}),
      })),
    ];

    return NextResponse.json({
      year,
      sites: SITES,
      siteMonths: buildSiteMonths({ year, sites: SITES, contracts, days, adSpend: adRows }),
      locationDeals: buildLocationDeals(contracts, year),
      peopleMonths: buildPeopleMonths(contracts, year),
      agents: agentStandings(roster, easternDate(now), !!allTime?.syncedAt),
      agentGoals,
      expenseMonths: buildExpenseMonths(expenses, projections),
      setAsideMonths: setAside,
      feeds,
      googleAds: { connected: adsConnected, error: adsConnected ? (adsPull?.error ?? null) : null },
      quickbooksRefresh: quickbooksRefreshConfigured(),
    });
  } catch (error) {
    logger.error("War Room bands: loading failed", { year, error: describeError(error) });
    return NextResponse.json({ error: describeError(error) }, { status: 500 });
  }
}
