/**
 * What the War Room shows, read and worked out in one place: the page's
 * two feeds (api/internal/war-room and its bands) answer with these, and
 * the AI Recommendations (recommendation-facts.ts) are written from them,
 * so the commander is never looking at different numbers from the page.
 */

import { describeError } from "@/lib/shared/describe-error";
import { logger } from "@/lib/shared/logger";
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
} from "./bands";
import { breakdown, buildMonthMetrics, buildUpcomingMonths, easternDate, projectExpenses, type BookedFigures, type BreakdownRow } from "./metrics";
import { quickbooksRefreshConfigured } from "./quickbooks-refresh";
import { easternParts, monthlyMetrics, type MonthMetrics } from "./sample-metrics";
import {
  AD_SOURCE_LABELS,
  ALL_TIME_CLOSE_RATE_FEED,
  BOOKED_FEED,
  CLOSINGS_FEED,
  EXPENSES_FEED,
  GOOGLE_ADS_FEED,
  adSourceSyncs,
  adSpendForEstimates,
  adSpendForRows,
  countLeadsToday,
  getGoals,
  getGoogleAdsRefreshToken,
  getSync,
  listAdSpendRows,
  listAgentGoals,
  listAgentRoster,
  listClosings,
  listContracts,
  listExpenses,
  listSetAside,
  type AdSpendRow,
  type FeedSync,
  type RosterAgent,
} from "./store";

/** The year's goals and months (GET /api/internal/war-room, whose notes say what each part is). */
export async function loadSummary(year: number, now: Date) {
  const thisYear = easternParts(now).year;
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
    // Estimates only stand in for QuickBooks: figures typed in are taken as they are.
    const { expenses, projections } = expensesSync?.syncedAt
      ? projectExpenses({ year, now, expenses: stored, history, ...ads })
      : { expenses: stored, projections: [] };
    ({ months, expensesThrough } = buildMonthMetrics({ year, now, contracts, expenses, projections, closings: closings ?? undefined }));
    if (closings && year === thisYear) upcoming = buildUpcomingMonths({ now, closings });
    bySite = breakdown(contracts, year, "leadSource");
    bySalesperson = breakdown(contracts, year, "ownerName");
  } else {
    months = monthlyMetrics(year, now);
  }

  return {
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
  };
}

export type WarRoomSummary = Awaited<ReturnType<typeof loadSummary>>;

/** The earliest of these times: a band is only as fresh as its stalest source. */
const earliest = (times: (string | null | undefined)[]): string | null => {
  const known = times.filter((t): t is string => !!t);
  return known.length === 0 ? null : known.reduce((a, b) => (Date.parse(b) < Date.parse(a) ? b : a));
};

/** The lower bands' rows (GET /api/internal/war-room/bands, whose notes say what each part is). */
export async function loadBands(year: number, now: Date) {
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

  return {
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
  };
}

export type WarRoomBands = Awaited<ReturnType<typeof loadBands>>;
