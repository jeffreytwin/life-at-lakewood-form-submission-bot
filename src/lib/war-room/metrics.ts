/**
 * The War Room's arithmetic (Jeff, 2026-11-07): how far along each goal
 * is, whether it is on pace for the year, what a period's numbers add up
 * to, and the lines of the Mission Briefing. No database here.
 *
 * Since 2026-12-14 the months are built from booked contracts (the
 * Salesforce report) and the month's expenses, which come from QuickBooks
 * since 2026-12-15 (parse-quickbooks-pnl.ts); see buildMonthMetrics. Expenses lag, so profit only counts the months up to
 * the last one with expenses entered.
 */

import { daysInMonth, easternParts, type MonthMetrics } from "./sample-metrics";

export type GoalMetric = "transactions" | "pre_split" | "post_split" | "profit";

export const GOAL_METRICS: GoalMetric[] = ["transactions", "pre_split", "post_split", "profit"];

export const GOAL_LABELS: Record<GoalMetric, string> = {
  transactions: "Booked Contracts",
  pre_split: "Pre-Split Revenue",
  post_split: "Post-Split Revenue",
  profit: "Profit",
};

/**
 * Which monthly figure a goal is measured against. The business tracks
 * booked numbers, so the transactions goal counts contracts booked, not
 * closings (Jeff, 2026-12-14); its key stays "transactions".
 */
const GOAL_SOURCE: Record<GoalMetric, keyof Omit<MonthMetrics, "month">> = {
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
    return {
      ...g,
      label: GOAL_LABELS[g.metric],
      actual,
      progress,
      expected: share,
      pace: paceStatus(progress, share),
      projected: share > 0 ? actual / share : 0,
      ...(limited ? { countedThrough: profit.expensesThrough } : {}),
    };
  });
}

export type StatusPeriod = "month" | "last_month" | "quarter" | "ytd";

export const PERIOD_LABELS: Record<StatusPeriod, string> = {
  month: "This Month",
  last_month: "Last Month",
  quarter: "This Quarter",
  ytd: "Year to Date",
};

export interface PeriodTotals {
  contracts: number;
  closings: number;
  preSplit: number;
  postSplit: number;
  adSpend: number;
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
  /** preSplit ÷ adSpend over the months with expenses entered, null with no spend */
  roas: number | null;
}

/** The months a period covers, for a year in progress up to `now`. */
export function monthsInPeriod(months: MonthMetrics[], period: StatusPeriod, now: Date): MonthMetrics[] {
  const { year, month } = easternParts(now);
  const key = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}`;
  switch (period) {
    case "month":
      return months.filter((m) => m.month === key(year, month));
    case "last_month":
      // January's last month is last December, which is another year's numbers.
      return month === 1 ? [] : months.filter((m) => m.month === key(year, month - 1));
    case "quarter": {
      const first = Math.floor((month - 1) / 3) * 3 + 1;
      return months.filter((m) => m.month >= key(year, first) && m.month <= key(year, month));
    }
    case "ytd":
      return months.filter((m) => m.month.startsWith(`${year}-`) && m.month <= key(year, month));
  }
}

/**
 * A period's numbers. `expensesThrough` is the last month with expenses
 * entered (null: none yet); left out, as for the sample figures, every
 * month's expenses count as entered.
 */
export function periodTotals(months: MonthMetrics[], expensesThrough?: string | null): PeriodTotals {
  const sum = (k: keyof Omit<MonthMetrics, "month">, of = months) => of.reduce((s, m) => s + m[k], 0);
  const counted = expensesThrough === undefined ? months : monthsWithExpenses(months, expensesThrough);
  const countedPreSplit = sum("preSplit", counted);
  const countedAdSpend = sum("adSpend", counted);
  const partial = counted.length < months.length;
  return {
    contracts: sum("contracts"),
    closings: sum("closings"),
    preSplit: sum("preSplit"),
    postSplit: sum("postSplit"),
    adSpend: sum("adSpend"),
    profit: months.length > 0 && counted.length === 0 ? null : sum("profit", counted),
    profitThrough: partial && counted.length > 0 ? counted[counted.length - 1].month : null,
    // Revenue from months with no spend entered yet would flatter it.
    roas: countedAdSpend > 0 ? countedPreSplit / countedAdSpend : null,
  };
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
  "gifts",
  "charity",
  "auto",
  "recruitment",
  "misc",
] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const EXPENSE_LABELS: Record<ExpenseCategory, string> = {
  marketing: "Marketing (ad spend)",
  software: "Software",
  contractors: "Contractors",
  payroll: "Payroll",
  travel: "Travel",
  gifts: "Closing Gifts",
  charity: "Charitable Giving",
  auto: "Auto",
  recruitment: "Recruitment",
  misc: "Misc",
};

/** A booked contract's figures (a wr_contracts row). */
export interface BookedFigures {
  /** "2026-03": when the contract was executed */
  contractMonth: string;
  /** "2026-05-20" */
  closingDate: string | null;
  stage: string | null;
  leadSource: string | null;
  ownerName: string | null;
  revenue: number;
  ownerCommission: number;
}

/** A wr_expenses row: one category's spending for a month. */
export interface ExpenseEntry {
  month: string;
  category: ExpenseCategory;
  amount: number;
}

const CLOSED_WON = "closed - won";

const monthKey = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}`;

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

/**
 * The year's months up to `now` from booked contracts and entered
 * expenses: contracts booked in the month, their revenue (pre-split) and
 * owner commission (post-split), marketing as ad spend and the other
 * categories as other expenses.
 *
 * Closings are the contracts marked Closed - Won whose closing date falls
 * in the month. The report only lists contracts booked this year, so a
 * closing this year of a contract booked last year is not counted.
 */
export function buildMonthMetrics(input: {
  year: number;
  now: Date;
  contracts: BookedFigures[];
  expenses: ExpenseEntry[];
}): { months: MonthMetrics[]; expensesThrough: string | null } {
  const { year, now } = input;
  const today = easternParts(now);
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
    months.push({
      month: key,
      contracts: booked.length,
      closings: input.contracts.filter(
        (c) => c.closingDate?.startsWith(`${key}-`) && c.stage?.trim().toLowerCase() === CLOSED_WON,
      ).length,
      preSplit,
      postSplit,
      adSpend,
      otherExpenses,
      profit: postSplit - adSpend - otherExpenses,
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
  tasks: BriefingTask[];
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

  return lines;
}
