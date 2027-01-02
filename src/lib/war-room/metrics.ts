/**
 * The War Room's arithmetic (Jeff, 2026-11-07): how far along each goal
 * is, whether it is on pace for the year, what a period's numbers add up
 * to, and the lines of the Mission Briefing. No database here.
 *
 * Since 2026-12-14 the months are built from booked contracts (the
 * Salesforce report) and the month's expenses, which come from QuickBooks
 * since 2026-12-15 (parse-quickbooks-pnl.ts); see buildMonthMetrics.
 * Expenses lag, so profit only counts the months up to the last one with
 * expenses entered.
 *
 * QuickBooks itself can lag: where a steady expense is far below its
 * usual figure for the latest months, the usual figure is used until the
 * books catch up, and everything it touches is marked as projected (Jeff,
 * 2026-12-15); see projectExpenses.
 */

import { daysInMonth, easternParts, type MonthMetrics } from "./sample-metrics";

export type GoalMetric = "transactions" | "pre_split" | "post_split" | "profit";

export const GOAL_METRICS: GoalMetric[] = ["transactions", "pre_split", "post_split", "profit"];

export const GOAL_LABELS: Record<GoalMetric, string> = {
  transactions: "Booked Contracts",
  pre_split: "Pre-Split Booked Revenue",
  post_split: "Post-Split Booked Revenue",
  // Measured on booked numbers; realized profit sits beside it in Mission Status (Jeff, 2026-12-15).
  profit: "Booked Profit",
};

/**
 * Which monthly figure a goal is measured against. The business tracks
 * booked numbers, so the transactions goal counts contracts booked, not
 * closings (Jeff, 2026-12-14); its key stays "transactions".
 */
const GOAL_SOURCE: Record<GoalMetric, "contracts" | "preSplit" | "postSplit" | "profit"> = {
  transactions: "contracts",
  pre_split: "preSplit",
  post_split: "postSplit",
  profit: "profit",
};

export interface GoalTarget {
  metric: GoalMetric;
  target: number;
  stretchTarget: number | null;
}

export type PaceStatus = "ahead" | "on_pace" | "behind";

export interface GoalProgress extends GoalTarget {
  label: string;
  actual: number;
  /** actual ÷ target, 0–1+ */
  progress: number;
  /** Share of the year gone, 0–1: where the bar should be today */
  expected: number;
  pace: PaceStatus;
  /** Year-end total at the current rate */
  projected: number;
  /**
   * Set on the profit goal when it is measured only through the months
   * with expenses entered: the last of them ("2026-08"), or null when none
   * are entered yet and the goal can't be measured. Absent otherwise.
   */
  countedThrough?: string | null;
  /**
   * Set on the profit goal when some of the expenses behind it are
   * projected (projectExpenses): how many dollars of them. Absent otherwise.
   */
  projectedExpenses?: number;
}

/** Within this much of the expected share counts as on pace. */
const ON_PACE_SLACK = 0.03;

/**
 * Share of `year` gone by `now`, counting today as done. 1 for a past
 * year, 0 for a future one.
 */
export function yearElapsed(year: number, now: Date): number {
  const t = easternParts(now);
  if (year < t.year) return 1;
  if (year > t.year) return 0;
  let dayOfYear = t.day;
  for (let m = 1; m < t.month; m++) dayOfYear += daysInMonth(year, m);
  const daysInYear = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 366 : 365;
  return dayOfYear / daysInYear;
}

export function paceStatus(progress: number, expected: number): PaceStatus {
  if (progress >= expected + ON_PACE_SLACK) return "ahead";
  if (progress >= expected - ON_PACE_SLACK) return "on_pace";
  return "behind";
}

/**
 * Share of the year gone by the end of `month` ("2026-08"), or by `now`
 * if that is sooner.
 */
export function yearElapsedThrough(month: string, now: Date): number {
  const [year, m] = month.split("-").map(Number);
  const endOfMonth = new Date(Date.UTC(year, m - 1, daysInMonth(year, m), 17));
  return Math.min(yearElapsed(year, now), yearElapsed(year, endOfMonth));
}

/** The months whose profit counts: those up to the last with expenses entered. */
export function monthsWithExpenses(months: MonthMetrics[], expensesThrough: string | null): MonthMetrics[] {
  return expensesThrough === null ? [] : months.filter((m) => m.month <= expensesThrough);
}

/**
 * Each goal against the year's months. With `profit`, the profit goal is
 * measured only through the months with expenses entered, and its pace
 * against the share of the year those months make up: booked post-split
 * for a month with no expenses yet is not profit. Without it (the sample
 * figures), every month's profit counts.
 */
export function goalProgress(
  goals: GoalTarget[],
  months: MonthMetrics[],
  expected: number,
  profit?: { expensesThrough: string | null; now: Date },
): GoalProgress[] {
  return goals.map((g) => {
    const key = GOAL_SOURCE[g.metric];
    const limited = g.metric === "profit" && profit !== undefined;
    const counted = limited ? monthsWithExpenses(months, profit.expensesThrough) : months;
    const share = !limited
      ? expected
      : profit.expensesThrough === null
        ? 0
        : Math.min(expected, yearElapsedThrough(profit.expensesThrough, profit.now));
    const actual = counted.reduce((sum, m) => sum + m[key], 0);
    const progress = g.target > 0 ? actual / g.target : 0;
    const projectedExpenses = limited ? counted.reduce((sum, m) => sum + (m.projectedExpenses ?? 0), 0) : 0;
    return {
      ...g,
      label: GOAL_LABELS[g.metric],
      actual,
      progress,
      expected: share,
      pace: paceStatus(progress, share),
      projected: share > 0 ? actual / share : 0,
      ...(limited ? { countedThrough: profit.expensesThrough } : {}),
      ...(projectedExpenses > 0 ? { projectedExpenses } : {}),
    };
  });
}

// Next year (Jeff, 2026-12-21) has nothing booked or spent in it yet: it shows the closings already on its calendar.
// Last quarter, and a range of months of one's own choosing, since 2026-12-29.
// Last year (Jeff, 2027-01-01: "so I can see 2026"): the whole of the year just ended, once a new one begins.
export type StatusPeriod = "month" | "last_month" | "quarter" | "last_quarter" | "ytd" | "last_year" | "next_year" | "custom";

/** In the order the list offers them. */
export const PERIOD_LABELS: Record<StatusPeriod, string> = {
  month: "This Month",
  last_month: "Last Month",
  quarter: "This Quarter",
  last_quarter: "Last Quarter",
  // It was Year to Date (Jeff, 2026-12-29): the year so far, as before.
  ytd: "This Year",
  last_year: "Last Year",
  next_year: "Next Year",
  custom: "Custom",
};

/**
 * A range of months of one's own choosing, first and last ("2026-10" to
 * "2027-02"). Months, not days: booked contracts and QuickBooks' expenses
 * are kept by the month, so a part of a month can't be told apart.
 */
export interface CustomRange {
  from: string;
  to: string;
}

/** "2026-12" some months before or after "2026-10". */
export function shiftMonth(month: string, by: number): string {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + by;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** The first month of the quarter a month is in. */
const quarterStart = (month: string) => `${month.slice(0, 4)}-${String(Math.floor((Number(month.slice(5, 7)) - 1) / 3) * 3 + 1).padStart(2, "0")}`;

/** A range the right way round. */
const ordered = (range: CustomRange): CustomRange => (range.from <= range.to ? range : { from: range.to, to: range.from });

export interface PeriodTotals {
  contracts: number;
  closings: number;
  preSplit: number;
  postSplit: number;
  adSpend: number;
  /** Ad spend and every other expense, over the period's months with expenses entered */
  expenses: number;
  /**
   * postSplit less spending, over the period's months with expenses
   * entered; null when none of them has expenses yet.
   */
  profit: number | null;
  /**
   * Set when the period runs past the months with expenses entered: the
   * last month that profit (and ROAS) counts. Null when profit covers the
   * whole period.
   */
  profitThrough: string | null;
  /**
   * postSplit ÷ adSpend over the months with expenses entered, null with no
   * spend. Post-split, since that is the revenue that reaches the business
   * (Jeff, 2026-12-15: the 50/50 split isn't changing).
   */
  roas: number | null;
  /** The part of the counted months' ad spend that is projected (projectExpenses); 0 when none */
  projectedAdSpend: number;
  /** The part of the counted months' expenses, ad spend included, that is projected; 0 when none */
  projectedExpenses: number;
  /** The counted months with any projected expense, in order */
  projectedMonths: string[];
  /**
   * Post-split on the counted months' closings that have closed, as
   * Salesforce has them (closingsOutlook): money in. Never QuickBooks'
   * income (Jeff, 2026-12-29: revenue is only ever Salesforce's). Null
   * until the closings are known (and for the sample figures).
   */
  realizedIncome: number | null;
  /**
   * The income still expected in the counted months, from the closings to
   * come in the month in progress: realizedProfit counts it, realizedIncome
   * doesn't. 0 when none.
   */
  realizedExpected: number;
  /**
   * realizedIncome and realizedExpected less the same expenses that profit
   * takes off. Profit is booked: it counts a contract when it is signed.
   * This counts it when it closes, and for the month in progress what is
   * still expected by its end. Null when realizedIncome is.
   */
  realizedProfit: number | null;
}

/**
 * The months a period covers, of the ones given, for a year in progress
 * up to `now`. Next year's are the months to come (buildUpcomingMonths),
 * when `months` has them. Last month and last quarter reach into last
 * year in its first months, last year is all of it, and a custom range
 * may reach there too: they cover what `months` holds of it, which is
 * nothing unless last year's are given.
 */
export function monthsInPeriod(months: MonthMetrics[], period: StatusPeriod, now: Date, custom?: CustomRange | null): MonthMetrics[] {
  const { year, month } = easternParts(now);
  const key = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}`;
  const current = key(year, month);
  const between = (from: string, to: string) => months.filter((m) => m.month >= from && m.month <= to);
  switch (period) {
    case "month":
      return between(current, current);
    case "last_month":
      return between(shiftMonth(current, -1), shiftMonth(current, -1));
    case "quarter":
      return between(quarterStart(current), current);
    case "last_quarter":
      return between(shiftMonth(quarterStart(current), -3), shiftMonth(quarterStart(current), -1));
    case "ytd":
      return between(key(year, 1), current);
    case "last_year":
      return between(key(year - 1, 1), key(year - 1, 12));
    case "next_year":
      return between(key(year + 1, 1), key(year + 1, 12));
    case "custom":
      return custom ? between(ordered(custom).from, ordered(custom).to) : [];
  }
}

/**
 * The months the chart draws for a period (Jeff, 2027-01-01: the income
 * expected later on, "for forecasting purposes"): the period's own, and
 * for this quarter and this year the ones in it that haven't begun, each
 * with only the closings on its calendar (buildUpcomingMonths). The tiles
 * and the bands below still count the period's own months alone. The
 * other periods are drawn as they are: this month has no month to come,
 * the ones gone by are over, next year is all months to come, and a
 * custom range already reaches as far ahead as it is set to.
 */
export function chartMonthsInPeriod(months: MonthMetrics[], period: StatusPeriod, now: Date, custom?: CustomRange | null): MonthMetrics[] {
  const own = monthsInPeriod(months, period, now, custom);
  if (period !== "quarter" && period !== "ytd") return own;
  const { year, month } = easternParts(now);
  const current = `${year}-${String(month).padStart(2, "0")}`;
  const end = period === "quarter" ? shiftMonth(quarterStart(current), 2) : `${year}-12`;
  return [...own, ...months.filter((m) => m.upcoming && m.month > current && m.month <= end)];
}

/** What a period still expects from the closings on the calendar, and what it counts as closed without Salesforce saying so. */
export interface PeriodOutlook {
  /** Post-split on the closings still to come, from today to the end of the period's span */
  expectedIncome: number;
  expectedClosings: number;
  /** The months those closings fall in, in order */
  expectedMonths: string[];
  /** "2026-12-31": the last day counted to; null for a period that is over */
  through: string | null;
  /** Post-split on the period's closings whose date has gone by without being marked Closed - Won: counted as closed */
  unmarkedIncome: number;
  unmarkedClosings: number;
  unmarkedMonths: string[];
}

/**
 * The income a period still expects (Jeff, 2026-12-21): the closings
 * dated from today to the end of this month, this quarter, this year or
 * next year, whichever the period is, or to the end of a custom range
 * that hasn't ended. Last month, last quarter and last year are over, so
 * they expect nothing. `months` are the year's so far and the ones to come
 * (buildMonthMetrics, buildUpcomingMonths).
 */
export function periodOutlook(months: MonthMetrics[], period: StatusPeriod, now: Date, custom?: CustomRange | null): PeriodOutlook {
  const { year, month } = easternParts(now);
  const key = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}`;
  const lastDay = (y: number, m: number) => `${key(y, m)}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
  const lastDayOf = (m: string) => lastDay(Number(m.slice(0, 4)), Number(m.slice(5, 7)));
  const quarterEnd = Math.floor((month - 1) / 3) * 3 + 3;
  const current = key(year, month);
  const range = custom ? ordered(custom) : null;
  // The months a closing still to come can fall in, and the last day of them.
  const [from, to, through] =
    period === "month"
      ? [current, current, lastDay(year, month)]
      : period === "quarter"
        ? [current, key(year, quarterEnd), lastDay(year, quarterEnd)]
        : period === "ytd"
          ? [current, key(year, 12), lastDay(year, 12)]
          : period === "next_year"
            ? [key(year + 1, 1), key(year + 1, 12), lastDay(year + 1, 12)]
            : period === "custom" && range && range.to >= current
              ? [range.from > current ? range.from : current, range.to, lastDayOf(range.to)]
              : [null, null, null];
  const ahead = from === null ? [] : months.filter((m) => m.month >= from && m.month <= to && (m.expectedClosings ?? 0) > 0);
  const behind = monthsInPeriod(months, period, now, custom).filter((m) => (m.unmarkedClosings ?? 0) > 0);
  return {
    expectedIncome: ahead.reduce((s, m) => s + (m.expectedIncome ?? 0), 0),
    expectedClosings: ahead.reduce((s, m) => s + (m.expectedClosings ?? 0), 0),
    expectedMonths: ahead.map((m) => m.month),
    through,
    unmarkedIncome: behind.reduce((s, m) => s + (m.unmarkedIncome ?? 0), 0),
    unmarkedClosings: behind.reduce((s, m) => s + (m.unmarkedClosings ?? 0), 0),
    unmarkedMonths: behind.map((m) => m.month),
  };
}

/**
 * A period's numbers. `expensesThrough` is the last month with expenses
 * entered (null: none yet); left out, as for the sample figures, every
 * month's expenses count as entered.
 */
type MonthFigure = "contracts" | "closings" | "preSplit" | "postSplit" | "adSpend" | "otherExpenses" | "profit";

export function periodTotals(months: MonthMetrics[], expensesThrough?: string | null): PeriodTotals {
  const sum = (k: MonthFigure, of = months) => of.reduce((s, m) => s + m[k], 0);
  const counted = expensesThrough === undefined ? months : monthsWithExpenses(months, expensesThrough);
  const countedPostSplit = sum("postSplit", counted);
  const countedAdSpend = sum("adSpend", counted);
  const partial = counted.length < months.length;
  return {
    contracts: sum("contracts"),
    closings: sum("closings"),
    preSplit: sum("preSplit"),
    postSplit: sum("postSplit"),
    adSpend: sum("adSpend"),
    expenses: sum("adSpend", counted) + sum("otherExpenses", counted),
    profit: months.length > 0 && counted.length === 0 ? null : sum("profit", counted),
    profitThrough: partial && counted.length > 0 ? counted[counted.length - 1].month : null,
    // Revenue from months with no spend entered yet would flatter it.
    roas: countedAdSpend > 0 ? countedPostSplit / countedAdSpend : null,
    projectedAdSpend: counted.reduce((s, m) => s + (m.projectedAdSpend ?? 0), 0),
    projectedExpenses: counted.reduce((s, m) => s + (m.projectedExpenses ?? 0), 0),
    projectedMonths: counted.filter((m) => (m.projectedExpenses ?? 0) > 0).map((m) => m.month),
    ...realized(counted),
  };
}

/**
 * Money in and what is left of it after expenses, over months whose
 * closings are known. The month in progress counts whole on both sides
 * (Jeff, 2026-12-21): its income still expected with what has come in, as
 * its expenses still expected are already with what has been spent.
 */
function realized(counted: MonthMetrics[]): Pick<PeriodTotals, "realizedIncome" | "realizedExpected" | "realizedProfit"> {
  if (counted.length === 0 || counted.every((m) => m.realizedIncome === undefined)) {
    return { realizedIncome: null, realizedExpected: 0, realizedProfit: null };
  }
  const income = counted.reduce((s, m) => s + (m.realizedIncome ?? 0), 0);
  const expected = counted.reduce((s, m) => s + (m.expectedIncome ?? 0), 0);
  const spent = counted.reduce((s, m) => s + m.adSpend + m.otherExpenses, 0);
  return { realizedIncome: income, realizedExpected: expected, realizedProfit: income + expected - spent };
}

// ============================================================
// BOOKED CONTRACTS AND EXPENSES
// ============================================================

export const EXPENSE_CATEGORIES = [
  "marketing",
  "software",
  "contractors",
  "payroll",
  "travel",
  // Food while working or travelling: its own line, not travel (Jeff, 2026-12-15).
  "meals",
  "gifts",
  "charity",
  "auto",
  "recruitment",
  // What a brokerage service charges for a listing (Jeff, 2026-12-15).
  "real_estate",
  "misc",
] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const EXPENSE_LABELS: Record<ExpenseCategory, string> = {
  marketing: "Marketing (ad spend)",
  software: "Software",
  contractors: "Contractors",
  payroll: "Payroll",
  travel: "Travel",
  meals: "Meals",
  gifts: "Closing Gifts",
  charity: "Charitable Giving",
  auto: "Auto",
  recruitment: "Recruitment",
  real_estate: "Real Estate Services",
  misc: "Misc",
};

/** A booked contract's figures (a wr_contracts row). */
export interface BookedFigures {
  /** "2026-03": when the contract was executed */
  contractMonth: string;
  /** "2026-05-20" */
  closingDate: string | null;
  /** "2027-02-15": when the closing is expected (Estimated Close Date in Salesforce); null or left out when Salesforce has none */
  estimatedCloseDate?: string | null;
  stage: string | null;
  leadSource: string | null;
  ownerName: string | null;
  revenue: number;
  ownerCommission: number;
  /** The home's price ("Offering Amount" in Salesforce); null or left out when Salesforce has none */
  offeringAmount?: number | null;
  /** Commission to the agent; null or left out when Salesforce has none, or the report hasn't carried it yet */
  agentCommission?: number | null;
}

/** A wr_expenses row: one category's spending for a month. */
export interface ExpenseEntry {
  month: string;
  category: ExpenseCategory;
  amount: number;
}

const CLOSED_WON = "closed - won";

const monthKey = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}`;

/** Whether Salesforce has the contract down as closed. */
export const isClosedWon = (stage: string | null | undefined) => stage?.trim().toLowerCase() === CLOSED_WON;

/**
 * When a contract is expected to close: its Estimated Close Date, which
 * every contract has from the day it is signed, and its Closing Date only
 * without one (Jeff, 2026-12-21: a closing to come needs no closing date
 * yet, and the months should read as Salesforce's Commission Check
 * Schedule report does, which goes by Estimated Close Date).
 */
export const expectedCloseDate = (c: { estimatedCloseDate?: string | null; closingDate: string | null }): string | null =>
  c.estimatedCloseDate ?? c.closingDate;

/**
 * Whether a closing has closed: Salesforce has it down as Closed - Won, or
 * its expected date (expectedCloseDate) has gone by. Stages aren't always
 * kept up, so a closing past its date is taken as closed whatever its
 * stage says (Jeff, 2026-12-29: "assume that everything on here is closed
 * if it's past the date of closing"). Today's is still to come.
 */
export const hasClosed = (c: { stage?: string | null; estimatedCloseDate?: string | null; closingDate: string | null }, today: string): boolean => {
  const date = expectedCloseDate(c);
  return isClosedWon(c.stage) || (date !== null && date < today);
};

/**
 * A month's closings, by where each stands (Jeff, 2026-12-21: the income
 * to expect before it is received; 2026-12-29: the income itself, which
 * is Salesforce's and never QuickBooks'). The month is the one of the
 * expected date, as Salesforce's Commission Check Schedule report has it,
 * so the three add up to that report's figure for the month:
 * - closed (hasClosed): `realizedIncome`, the post-split that has come in;
 * - of those, the ones past their date that Salesforce doesn't have as
 *   Closed - Won: `unmarkedIncome`, counted as closed all the same;
 * - still to come, today's included: `expectedIncome`.
 * A contract with neither date is in no month.
 */
export function closingsOutlook(
  closings: BookedFigures[],
  month: string,
  today: string,
): { realizedIncome: number } & Pick<MonthMetrics, "expectedIncome" | "expectedClosings" | "unmarkedIncome" | "unmarkedClosings"> {
  const dated = closings.filter((c) => expectedCloseDate(c)?.startsWith(`${month}-`));
  const closed = dated.filter((c) => hasClosed(c, today));
  const unmarked = closed.filter((c) => !isClosedWon(c.stage));
  const toCome = dated.filter((c) => !hasClosed(c, today));
  const postSplit = (of: BookedFigures[]) => cents(of.reduce((s, c) => s + c.ownerCommission, 0));
  return {
    realizedIncome: postSplit(closed),
    ...(toCome.length > 0 ? { expectedIncome: postSplit(toCome), expectedClosings: toCome.length } : {}),
    ...(unmarked.length > 0 ? { unmarkedIncome: postSplit(unmarked), unmarkedClosings: unmarked.length } : {}),
  };
}

/**
 * The months that haven't begun, from the one after this through next
 * December: nothing is booked or spent in them, so each carries only the
 * closings already on its calendar. What Next Year shows, and what the
 * rest of this quarter and this year still expect.
 */
export function buildUpcomingMonths(input: { now: Date; closings: BookedFigures[] }): MonthMetrics[] {
  const today = easternParts(input.now);
  const date = easternDate(input.now);
  const months: MonthMetrics[] = [];
  for (let y = today.year; y <= today.year + 1; y++) {
    for (let m = y === today.year ? today.month + 1 : 1; m <= 12; m++) {
      const key = monthKey(y, m);
      // Only what is still to come: one already Closed - Won counts when its month begins.
      const { expectedIncome, expectedClosings } = closingsOutlook(input.closings, key, date);
      months.push({
        month: key,
        contracts: 0,
        closings: 0,
        preSplit: 0,
        postSplit: 0,
        adSpend: 0,
        otherExpenses: 0,
        profit: 0,
        upcoming: true,
        ...(expectedClosings ? { expectedIncome, expectedClosings } : {}),
      });
    }
  }
  return months;
}

/** "Aug 2026" from "2026-08". */
export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
}

/** The last month of `year` with any expense entered, or null. */
export function lastExpenseMonth(expenses: ExpenseEntry[], year: number): string | null {
  const months = expenses.map((e) => e.month).filter((m) => m.startsWith(`${year}-`));
  return months.length === 0 ? null : months.reduce((a, b) => (b > a ? b : a));
}

// ============================================================
// PROJECTED EXPENSES, WHILE QUICKBOOKS IS BEHIND
// ============================================================

/**
 * The categories steady enough from month to month that a figure far below
 * usual means the books are behind, not that spending stopped. Travel,
 * meals, real estate services, gifts, charity, auto, recruitment and misc come and go, so they are
 * always taken as QuickBooks has them. So are contractors, since
 * leadership pay moved out of them to Payroll (leadership.ts): what is left
 * is occasional work, a few hundred dollars one month and thousands the
 * next.
 */
export const STEADY_CATEGORIES: ExpenseCategory[] = ["marketing", "software", "payroll"];

/** Below this share of its usual figure, a steady expense is taken as not entered yet. */
const BEHIND_SHARE = 0.5;
/** How many earlier months the usual figure is taken from. */
const USUAL_MONTHS = 3;
/** Within a tenth of its usual figure, the month in progress is taken as entered whole: nothing more is expected of it. */
const NEARLY_WHOLE = 0.9;
/** From this day of the month, the ad spend so far says how the whole month is running; before it there is too little to go by. */
const RUN_RATE_FROM_DAY = 4;

/** One expense the War Room is estimating until QuickBooks catches up. */
export interface ExpenseProjection {
  /** "2026-10" */
  month: string;
  category: ExpenseCategory;
  /** What QuickBooks has for it */
  actual: number;
  /** What the War Room uses instead */
  estimate: number;
  /**
   * Set on a Marketing estimate built from the ad platforms' own spend for
   * the month (plus the usual other marketing): that spend, in dollars.
   * Absent when the estimate is the recent usual figure.
   */
  adSpend?: number;
  /**
   * Set for the month in progress: the estimate is of the whole month, so
   * the part beyond `actual` is spending still expected by its end, not
   * only what QuickBooks is behind on.
   */
  wholeMonth?: true;
}

/** A month's spend across the ad accounts, as the ad platform reports it. */
export interface AdSpend {
  /** "2026-10" */
  month: string;
  /** Dollars, to date for the month in progress */
  cost: number;
}

const cents = (n: number) => Math.round(n * 100) / 100;

/** The middle of three, or the average of two. */
function usual(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length % 2 === 1 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
}

/**
 * The year's expenses with estimates where QuickBooks looks behind (Jeff,
 * 2026-12-15: "push in projections in the meantime and mark it as such").
 * Nothing stored changes: this runs when the page loads, so an estimate
 * drops away by itself once QuickBooks has the real figure.
 *
 * For each steady category, a month's usual figure is the middle one of
 * its last three earlier months that weren't themselves estimated (the
 * average if there are only two; with fewer there is nothing to go on).
 * For a month that is over, a figure under half of usual is taken as not
 * entered yet and the usual figure is used instead.
 *
 * The month in progress is estimated whole (Jeff, 2026-12-21: as the
 * income still expected runs to the end of the month, so do the
 * expenses): whatever QuickBooks has so far, a steady category counts at
 * its usual full-month figure until what is entered comes within a tenth
 * of it. The part beyond what QuickBooks has is the spending still
 * expected.
 *
 * Books are done in order, so only the unbroken run of months ending with
 * the current one can be estimated: a dip months ago, with complete months
 * after it, was real and is left alone. `history` is last year's expenses,
 * for the usual figures of a year's first months.
 *
 * The year in progress is estimated, and the year just ended (Jeff,
 * 2027-01-01, looking back at 2026 with October to December still short
 * of the Google Ads charges): its books are finished in the new year, so
 * the run of its months ending with December that still look behind keeps
 * its estimates, every one of them a month that is over. A December that
 * is complete means the year's books are done, and nothing is estimated.
 * Years before that are taken as they stand.
 *
 * Marketing has a better guide than its own past (Jeff, 2026-12-15):
 * Google Ads is most of it and is always up to date. With `adSpend`, a
 * month's Marketing is expected to be the ad accounts' spend for that month
 * plus the usual rest of marketing (what QuickBooks had beyond the ad
 * spend in the last three complete months). For the month in progress the
 * ad spend so far is carried to the end of the month at the rate it is
 * running, which needs the ad accounts to have reported lately
 * (`adSpendCurrent`) and a few days of the month to go by. Without ad
 * spend for a month, Marketing falls back to its usual figure like the
 * others.
 */
export function projectExpenses(input: {
  year: number;
  now: Date;
  expenses: ExpenseEntry[];
  history?: ExpenseEntry[];
  /** Spend by month across the ad accounts, last year's included */
  adSpend?: AdSpend[];
  /** Every ad account has reported recently, so the month in progress can be trusted */
  adSpendCurrent?: boolean;
}): { expenses: ExpenseEntry[]; projections: ExpenseProjection[] } {
  const { year, now } = input;
  const today = easternParts(now);
  const own = input.expenses.filter((e) => e.month.startsWith(`${year}-`));
  // The year just ended: all twelve months, each of them over.
  const ended = year === today.year - 1;
  if (year !== today.year && !ended) return { expenses: own, projections: [] };

  const all = [...(input.history ?? []).filter((e) => e.month < `${year}-01`), ...own];
  const amount = new Map(all.map((e) => [`${e.month}|${e.category}`, e.amount]));
  // A month QuickBooks has nothing at all for says nothing about what is usual.
  const hasData = new Set(all.map((e) => e.month));
  const yearMonths = Array.from({ length: ended ? 12 : today.month }, (_, i) => monthKey(year, i + 1));
  const earlier = [...hasData].filter((m) => m < yearMonths[0]).sort();
  const timeline = [...earlier, ...yearMonths];
  const share = ended ? 1 : today.day / daysInMonth(year, today.month);
  const ads = new Map((input.adSpend ?? []).map((a) => [a.month, a.cost]));

  /** Estimates for the year's months from `from` on, every month before it taken as it stands. */
  const pass = (from: number): ExpenseProjection[] => {
    const found: ExpenseProjection[] = [];
    for (const category of STEADY_CATEGORIES) {
      const estimated = new Set<string>();
      for (let i = from; i < yearMonths.length; i++) {
        const month = yearMonths[i];
        const inProgress = !ended && i === yearMonths.length - 1;
        const actual = amount.get(`${month}|${category}`) ?? 0;

        // What is below the estimate: anything short of a whole month for the one in progress, a figure far below usual for one that is over.
        const short = (expected: number) => expected > 0 && actual < expected * (inProgress ? NEARLY_WHOLE : BEHIND_SHARE);
        const whole = inProgress ? ({ wholeMonth: true } as const) : {};

        // Marketing from the ad accounts' own spend, where there is some to go by.
        const reported = category === "marketing" && (!inProgress || (input.adSpendCurrent && today.day >= RUN_RATE_FROM_DAY)) ? ads.get(month) : undefined;
        // The month in progress at the rate it is running.
        const spent = reported === undefined ? undefined : inProgress ? reported / share : reported;
        if (spent !== undefined) {
          // The usual rest of marketing: what QuickBooks had beyond the ad spend.
          const rest: number[] = [];
          for (let j = timeline.indexOf(month) - 1; j >= 0 && rest.length < USUAL_MONTHS; j--) {
            const m = timeline[j];
            if (hasData.has(m) && !estimated.has(m) && ads.has(m)) {
              rest.push((amount.get(`${m}|${category}`) ?? 0) - ads.get(m)!);
            }
          }
          if (rest.length >= 2) {
            const expected = spent + Math.max(0, usual(rest));
            if (short(expected)) {
              estimated.add(month);
              found.push({ month, category, actual, estimate: cents(expected), adSpend: cents(spent), ...whole });
            }
            continue;
          }
        }

        const base: number[] = [];
        for (let j = timeline.indexOf(month) - 1; j >= 0 && base.length < USUAL_MONTHS; j--) {
          const m = timeline[j];
          if (hasData.has(m) && !estimated.has(m)) base.push(amount.get(`${m}|${category}`) ?? 0);
        }
        if (base.length < 2) continue;
        const expected = usual(base);
        if (short(expected)) {
          estimated.add(month);
          found.push({ month, category, actual, estimate: cents(expected), ...whole });
        }
      }
    }
    return found;
  };

  // Where the open run begins: back from the current month while each month has something behind.
  const first = new Set(pass(0).map((p) => p.month));
  let start = yearMonths.length - 1;
  // An ended year's run has to reach its December: with that month complete, its books are done.
  if (ended && !first.has(yearMonths[start])) return { expenses: own, projections: [] };
  while (start > 0 && first.has(yearMonths[start - 1])) start--;

  const projections = pass(start).sort(
    (a, b) => a.month.localeCompare(b.month) || EXPENSE_CATEGORIES.indexOf(a.category) - EXPENSE_CATEGORIES.indexOf(b.category),
  );
  if (projections.length === 0) return { expenses: own, projections };

  const estimate = new Map(projections.map((p) => [`${p.month}|${p.category}`, p.estimate]));
  const expenses = own.filter((e) => !estimate.has(`${e.month}|${e.category}`));
  for (const p of projections) expenses.push({ month: p.month, category: p.category, amount: p.estimate });
  return { expenses, projections };
}

/**
 * Whether the War Room estimates expenses at all. Off since 2027-01-01:
 * once the card that pays Google Ads was feeding QuickBooks and the books
 * had caught up, Jeff asked for every estimated expense to come out, the
 * rest of the month in progress included ("All of them"). Expenses are
 * what QuickBooks holds and nothing else. projectExpenses is kept, with
 * its tests, should estimates be wanted again: turn this back on.
 */
export const EXPENSE_ESTIMATES: boolean = false;

/**
 * The year's expenses as the War Room shows them: QuickBooks' own while
 * EXPENSE_ESTIMATES is off, projectExpenses' otherwise. The page's main
 * numbers, the bands and the expenses window all go through here, so they
 * agree.
 */
export function shownExpenses(
  input: Parameters<typeof projectExpenses>[0],
  estimate: boolean = EXPENSE_ESTIMATES,
): ReturnType<typeof projectExpenses> {
  if (estimate) return projectExpenses(input);
  return { expenses: input.expenses.filter((e) => e.month.startsWith(`${input.year}-`)), projections: [] };
}

/** "Oct 2026", "Oct–Dec 2026" for months in a row, or each one named. */
export function monthRangeLabel(months: string[]): string {
  const sorted = [...new Set(months)].sort();
  if (sorted.length === 0) return "";
  if (sorted.length === 1) return monthLabel(sorted[0]);
  const index = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7));
  const inARow = sorted.every((m, i) => i === 0 || index(m) === index(sorted[i - 1]) + 1);
  if (!inARow) return sorted.map(monthLabel).join(", ");
  const [from, to] = [sorted[0], sorted[sorted.length - 1]];
  const short = (m: string) =>
    new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 15)).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
  return from.slice(0, 4) === to.slice(0, 4) ? `${short(from)}–${monthLabel(to)}` : `${monthLabel(from)}–${monthLabel(to)}`;
}

/**
 * The year's months up to `now` from booked contracts and entered
 * expenses: contracts booked in the month, their revenue (pre-split) and
 * owner commission (post-split), marketing as ad spend and the other
 * categories as other expenses.
 *
 * Closings are the contracts marked Closed - Won whose closing date falls
 * in the month. The report only lists contracts booked this year, so a
 * closing this year of a contract booked last year is not counted.
 *
 * Given projectExpenses' adjusted expenses and its projections, each month
 * also says how much of its spending is an estimate. Given `closings`
 * (the Commission Check Schedule's, whenever each contract was
 * booked), each month also says what its closings have brought in, what
 * the ones still to come are worth, and which are counted as closed
 * without being marked so (closingsOutlook).
 */
export function buildMonthMetrics(input: {
  year: number;
  now: Date;
  contracts: BookedFigures[];
  /** As stored, or as projectExpenses adjusted them */
  expenses: ExpenseEntry[];
  /** What projectExpenses estimated, when `expenses` are its adjusted ones */
  projections?: ExpenseProjection[];
  /** The Commission Check Schedule's closings (store.ts, listClosings): with them, each month carries its income (realizedIncome) and what is still expected */
  closings?: BookedFigures[];
}): { months: MonthMetrics[]; expensesThrough: string | null } {
  const { year, now } = input;
  const today = easternParts(now);
  const date = easternDate(now);
  const lastMonth = year < today.year ? 12 : year === today.year ? today.month : 0;
  const months: MonthMetrics[] = [];
  for (let m = 1; m <= lastMonth; m++) {
    const key = monthKey(year, m);
    const booked = input.contracts.filter((c) => c.contractMonth === key);
    const spent = input.expenses.filter((e) => e.month === key);
    const preSplit = booked.reduce((s, c) => s + c.revenue, 0);
    const postSplit = booked.reduce((s, c) => s + c.ownerCommission, 0);
    const adSpend = spent.filter((e) => e.category === "marketing").reduce((s, e) => s + e.amount, 0);
    const otherExpenses = spent.filter((e) => e.category !== "marketing").reduce((s, e) => s + e.amount, 0);
    const estimated = (input.projections ?? []).filter((p) => p.month === key);
    const added = (of: ExpenseProjection[]) => cents(of.reduce((s, p) => s + p.estimate - p.actual, 0));
    months.push({
      month: key,
      contracts: booked.length,
      closings: input.contracts.filter((c) => c.closingDate?.startsWith(`${key}-`) && isClosedWon(c.stage)).length,
      preSplit,
      postSplit,
      adSpend,
      otherExpenses,
      profit: postSplit - adSpend - otherExpenses,
      ...(estimated.length > 0
        ? {
            projectedAdSpend: added(estimated.filter((p) => p.category === "marketing")),
            projectedExpenses: added(estimated),
          }
        : {}),
      ...(input.closings ? closingsOutlook(input.closings, key, date) : {}),
    });
  }
  return { months, expensesThrough: lastExpenseMonth(input.expenses, year) };
}

export interface BreakdownRow {
  /** The site or salesperson; "Not set" when Salesforce has none */
  name: string;
  contracts: number;
  preSplit: number;
  postSplit: number;
}

/** The year's booked contracts by site (lead source) or salesperson, biggest post-split first. */
export function breakdown(contracts: BookedFigures[], year: number, by: "leadSource" | "ownerName"): BreakdownRow[] {
  const rows = new Map<string, BreakdownRow>();
  for (const c of contracts) {
    if (!c.contractMonth.startsWith(`${year}-`)) continue;
    const name = c[by]?.trim() || "Not set";
    const row = rows.get(name) ?? { name, contracts: 0, preSplit: 0, postSplit: 0 };
    row.contracts++;
    row.preSplit += c.revenue;
    row.postSplit += c.ownerCommission;
    rows.set(name, row);
  }
  return [...rows.values()].sort((a, b) => b.postSplit - a.postSplit || b.contracts - a.contracts || a.name.localeCompare(b.name));
}

// ============================================================
// MISSION BRIEFING
// ============================================================

export interface BriefingTask {
  title: string;
  /** "2026-11-10" or null */
  dueDate: string | null;
  done: boolean;
}

export type BriefingTone = "ok" | "warn" | "danger" | "next";

export interface BriefingLine {
  tone: BriefingTone;
  text: string;
}

/** "2026-11-07" in Eastern time. */
export function easternDate(now: Date): string {
  return now.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}

/** "2026-11-07" plus `days`. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** "Nov 10" */
export function shortDate(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Up to four lines, in the order the art's panel shows them: goals, form
 * submissions, tasks, and the next task coming due.
 */
export function buildBriefing(input: {
  goals: GoalProgress[];
  leadsToday: number | null;
  /** The to-do list; left out since the War Room dropped it (Jeff, 2026-12-15) */
  tasks?: BriefingTask[];
  /** Lines of the page's own to close with: estimates standing in, a source that failed */
  notes?: BriefingLine[];
  now: Date;
}): BriefingLine[] {
  const lines: BriefingLine[] = [];

  // A profit goal with no expenses entered yet can't be measured.
  const measured = input.goals.filter((g) => g.countedThrough !== null);
  if (measured.length > 0) {
    const behind = measured
      .filter((g) => g.pace === "behind")
      .sort((a, b) => a.progress - a.expected - (b.progress - b.expected));
    if (behind.length === 0) {
      lines.push({ tone: "ok", text: "All goals on pace for the year" });
    } else {
      // Short enough for the art's screen; the Big Goals card has the numbers.
      const more = behind.length > 1 ? ` & ${behind.length - 1} more` : "";
      lines.push({ tone: "warn", text: `${behind[0].label}${more} behind pace` });
    }
  }

  if (input.leadsToday !== null) {
    lines.push(
      input.leadsToday > 0
        ? { tone: "ok", text: `${plural(input.leadsToday, "new form submission")} today` }
        : { tone: "next", text: "No form submissions yet today" },
    );
  }

  if (!input.tasks) return [...lines, ...(input.notes ?? [])];

  const today = easternDate(input.now);
  const weekEnd = addDays(today, 6);
  const open = input.tasks.filter((t) => !t.done);
  const overdue = open.filter((t) => t.dueDate !== null && t.dueDate < today);
  const dueThisWeek = open.filter((t) => t.dueDate !== null && t.dueDate >= today && t.dueDate <= weekEnd);
  if (overdue.length > 0) {
    const also = dueThisWeek.length > 0 ? `, ${dueThisWeek.length} more this week` : "";
    lines.push({ tone: "danger", text: `${plural(overdue.length, "task")} overdue${also}` });
  } else if (dueThisWeek.length > 0) {
    lines.push({ tone: "warn", text: `${plural(dueThisWeek.length, "task")} due this week` });
  } else {
    lines.push({ tone: "ok", text: "No tasks due this week" });
  }

  const next = open
    .filter((t) => t.dueDate !== null && t.dueDate >= today)
    .sort((a, b) => (a.dueDate! < b.dueDate! ? -1 : a.dueDate! > b.dueDate! ? 1 : 0))[0];
  if (next) {
    // The date first: a long title is cut short on the art's screen.
    const when = next.dueDate === today ? "Due today" : shortDate(next.dueDate!);
    lines.push({ tone: "next", text: `${when}: ${next.title}` });
  }

  return [...lines, ...(input.notes ?? [])];
}
