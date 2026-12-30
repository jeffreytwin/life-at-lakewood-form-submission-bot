/**
 * What the AI Recommendations are written from (Jeff, 2026-12-29): every
 * number in the War Room, worked out by the same arithmetic the page uses,
 * with the form submissions' and the emails' (front-line-facts.ts).
 * Last year's months come along so that January has something to go by.
 */

import {
  CLOSE_RATE_MARK,
  agentPerformance,
  locationPerformance,
  monthsFromFirstFigure,
  sumExpenses,
  sumPeople,
  sumSites,
  personKey,
} from "./bands";
import { closeRateMedians } from "./close-rate-medians";
import { WINDOW_DAYS, loadFrontLine, type FrontLineFigures } from "./front-line-facts";
import { loadBands, loadSummary, type WarRoomBands, type WarRoomSummary } from "./load";
import { EXPENSE_LABELS, GOAL_LABELS, easternDate, goalProgress, periodTotals, shiftMonth, yearElapsed, type GoalTarget } from "./metrics";
import { easternParts } from "./sample-metrics";
import { getGoals } from "./store";

const whole = (n: number | null | undefined) => (n === null || n === undefined ? null : Math.round(n));
const tenths = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);
const pct = (share: number | null) => (share === null ? null : Math.round(share * 1000) / 10);

export interface FactsInput {
  now: Date;
  summary: WarRoomSummary;
  bands: WarRoomBands;
  /** Null when last year couldn't be read */
  lastYear: { summary: WarRoomSummary; bands: WarRoomBands } | null;
  nextYearGoals: GoalTarget[];
  /** Null when the form submissions and emails couldn't be read */
  frontLine: FrontLineFigures | null;
}

export function buildRecommendationFacts(input: FactsInput) {
  const { now, summary, bands, lastYear } = input;
  const year = summary.year;
  const current = easternDate(now).slice(0, 7);
  const monthsBack = (count: number, before = current) => Array.from({ length: count }, (_, i) => shiftMonth(before, i - count + 1));
  const lastFull = shiftMonth(current, -1);
  const last12 = monthsBack(12);
  const last3 = monthsBack(3, lastFull);
  const prior3 = monthsBack(3, shiftMonth(lastFull, -3));

  const earlier = lastYear && !lastYear.summary.sample ? monthsFromFirstFigure(lastYear.summary.months) : [];
  const months = [...earlier, ...summary.months];
  const both = <T>(rows: (b: WarRoomBands) => T[]): T[] => [...(lastYear ? rows(lastYear.bands) : []), ...rows(bands)];
  const siteMonths = both((b) => b.siteMonths);
  const people = both((b) => b.peopleMonths);
  const expenseMonths = both((b) => b.expenseMonths);
  const yearShare = yearElapsed(year, now);
  const ytd = periodTotals(summary.months, summary.expensesThrough);

  const sites = (window: string[]) => {
    const { sites: each, total } = sumSites(siteMonths, window, bands.sites);
    return [...each, total].map((s) => ({
      site: s.site,
      adSpend: whole(s.adSpend),
      newSiteJoins: s.joins,
      positiveHandRaises: s.handRaises,
      contracts: s.contracts,
      postSplit: whole(s.postSplit),
      costPerJoin: tenths(s.costPerJoin),
      costPerHandRaise: whole(s.costPerHandRaise),
      roas: tenths(s.roas),
    }));
  };
  const spending = (window: string[], before: string[]) =>
    sumExpenses(expenseMonths, window, before).map((e) => ({
      line: EXPENSE_LABELS[e.category],
      amount: whole(e.amount),
      ...(before.length > 0 ? { periodBefore: whole(e.previous) } : {}),
      // Which months hold an estimate; how much of each is in company.byMonth.
      ...(e.estimated
        ? { monthsPartlyEstimated: [...new Set(expenseMonths.filter((r) => r.estimated && r.category === e.category && window.includes(r.month)).map((r) => r.month))].sort() }
        : {}),
    }));
  const daysBack = (days: number) => easternDate(new Date(now.getTime() - days * 86_400_000));
  const recent = new Map(sumPeople(people, last3).map((p) => [personKey(p.name), p.contracts]));
  const located = locationPerformance({ deals: both((b) => b.locationDeals), siteMonths, months: last12, order: bands.sites });
  const medians = closeRateMedians(bands.agents);

  return {
    today: easternDate(now),
    monthInProgress: current,
    windows: { last12Months: `${last12[0]} to ${current}`, last3FullMonths: `${last3[0]} to ${last3[2]}`, the3MonthsBefore: `${prior3[0]} to ${prior3[2]}`, last28Days: `${daysBack(WINDOW_DAYS)} to ${daysBack(0)}`, the28DaysBefore: `${daysBack(WINDOW_DAYS * 2)} to ${daysBack(WINDOW_DAYS)}` },
    firstMonthWithFigures: months[0]?.month ?? null,
    company: {
      year,
      shareOfYearGonePct: pct(yearShare),
      goals: goalProgress(summary.goals, summary.months, yearShare, { expensesThrough: summary.expensesThrough, now }).map((g) => ({
        goal: g.label,
        target: g.target,
        stretchTarget: g.stretchTarget,
        actual: whole(g.actual),
        progressPct: pct(g.progress),
        pace: g.pace.replace("_", " "),
        yearEndAtThisRate: whole(g.projected),
      })),
      nextYearGoals: input.nextYearGoals.map((g) => ({ goal: GOAL_LABELS[g.metric], target: g.target, stretchTarget: g.stretchTarget })),
      yearToDate: {
        contracts: ytd.contracts,
        preSplit: whole(ytd.preSplit),
        postSplit: whole(ytd.postSplit),
        adSpend: whole(ytd.adSpend),
        expenses: whole(ytd.expenses),
        expensesThatAreEstimates: whole(ytd.projectedExpenses),
        bookedProfit: whole(ytd.profit),
        realizedIncome: whole(ytd.realizedIncome),
        realizedProfit: whole(ytd.realizedProfit),
        roas: tenths(ytd.roas),
      },
      byMonth: months.slice(-13).map((m) => ({
        month: m.month,
        contracts: m.contracts,
        postSplit: whole(m.postSplit),
        adSpend: whole(m.adSpend),
        otherExpenses: whole(m.otherExpenses),
        bookedProfit: whole(m.profit),
        realizedIncome: whole(m.realizedIncome),
        ...(m.projectedExpenses ? { expensesThatAreEstimates: whole(m.projectedExpenses) } : {}),
        ...(m.month === current ? { inProgress: true } : {}),
      })),
      closingsExpectedByMonth: [...summary.months.filter((m) => m.month === current), ...summary.upcoming]
        .filter((m) => (m.expectedClosings ?? 0) > 0)
        .map((m) => ({ month: m.month, closings: m.expectedClosings, postSplit: whole(m.expectedIncome) })),
    },
    sites: { last12Months: sites(last12), last3FullMonths: sites(last3), the3MonthsBefore: sites(prior3), monthInProgress: sites([current]) },
    locationsLast12Months: [...located.rows, located.total].map((l) => ({
      location: l.location,
      contracts: l.contracts,
      medianDealSize: whole(l.medianDealSize),
      medianPostSplitPerContract: whole(l.medianPostSplit),
      medianCommissionToAgent: whole(l.medianAgentCommission),
      postSplit: whole(l.postSplit),
      adSpend: whole(l.adSpend),
      postSplitLessAds: whole(l.profit),
    })),
    expenses: { last3FullMonthsAgainstThe3Before: spending(last3, prior3), last12Months: spending(last12, []) },
    agents: {
      closeRateMarkPct: CLOSE_RATE_MARK * 100,
      medianCloseRate12MonthsPct: { allActive: pct(medians.all.rate12m), rookies: pct(medians.rookies.rate12m), veterans: pct(medians.veterans.rate12m) },
      last12Months: agentPerformance({ people, months: last12, yearMonths: summary.months.map((m) => m.month), agents: bands.agents, goals: bands.agentGoals, yearShare }).map((a) => ({
        name: a.name,
        status: !a.standing ? "not on the Agents page" : a.standing.inactive ? "has left the team" : a.standing.rookie ? "rookie" : "veteran",
        contracts: a.contracts,
        contractsLast3FullMonths: recent.get(personKey(a.name)) ?? 0,
        postSplit: whole(a.postSplit),
        commissionToAgent: whole(a.agentCommission),
        averageDealSize: whole(a.avgDealSize),
        closeRate12MonthsPct: pct(a.closeRate12m),
        closeRateAllTimePct: pct(a.closeRateAllTime),
        goalThisYear: a.goal ? { counts: a.goal.kind === "commission" ? "dollars of commission to the agent" : "contracts", target: a.goal.target } : null,
        goalProgressPct: a.pace ? pct(a.pace.progress) : null,
      })),
    },
    ...(input.frontLine ?? { formSubmissions: "could not be read this time", email: "could not be read this time" }),
    // How far to trust each source: when it last came through, and whether its latest send failed.
    sources: bands.feeds.map((f) => ({
      source: f.label,
      lastCameThrough: f.asOf ? easternDate(new Date(f.asOf)) : null,
      daysAgo: f.asOf ? Math.max(0, Math.floor((now.getTime() - Date.parse(f.asOf)) / 86_400_000)) : null,
      ...(f.error ? { latestSendFailed: true } : {}),
    })),
  };
}

export type RecommendationFacts = ReturnType<typeof buildRecommendationFacts>;

/** Null while the War Room has only sample figures: there is nothing real to advise on. */
export async function loadRecommendationFacts(now: Date, onProblem: (what: string, error: unknown) => void): Promise<RecommendationFacts | null> {
  const { year } = easternParts(now);
  const missing = (what: string) => (error: unknown) => {
    onProblem(what, error);
    return null;
  };
  const [summary, bands, lastSummary, lastBands, nextYearGoals, frontLine] = await Promise.all([
    loadSummary(year, now),
    loadBands(year, now),
    loadSummary(year - 1, now).catch(missing("last year's months")),
    loadBands(year - 1, now).catch(missing("last year's bands")),
    getGoals(year + 1).catch(missing("next year's goals")),
    loadFrontLine(now).catch(missing("the form submissions and emails")),
  ]);
  if (summary.sample) return null;
  return buildRecommendationFacts({
    now,
    summary,
    bands,
    lastYear: lastSummary && lastBands ? { summary: lastSummary, bands: lastBands } : null,
    nextYearGoals: nextYearGoals ?? [],
    frontLine,
  });
}
