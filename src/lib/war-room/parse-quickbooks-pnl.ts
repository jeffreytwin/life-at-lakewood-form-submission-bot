/**
 * Reads QuickBooks' Profit and Loss report as its API returns it, with a
 * column per month (summarize_column_by=Month), and sorts each expense
 * account into one of the War Room's expense categories (Jeff, 2026-12-15).
 * QuickBooks is the source for all expenses.
 *
 * Where an account goes is the list below. An account with no entry takes
 * its parent account's (Vehicle Insurance under Car & Truck is Auto); one
 * with none anywhere goes to Misc and is named in `unmapped`, so a new
 * QuickBooks account is counted from its first day and can be sorted
 * properly later. Taxes and charitable contributions are left off the
 * dashboard on purpose.
 *
 * Every dollar is accounted for: what is sorted plus what is left off has
 * to add up to QuickBooks' own "Total Expenses" for each month. If it
 * doesn't, the report has changed shape and the result is an error and no
 * amounts, so the War Room keeps its last good numbers.
 */

import { asRecord, norm } from "@/lib/reviews/parse-closings-report";
import type { ExpenseCategory, ExpenseEntry } from "./metrics";
import { monthOf } from "./parse-booked-report";

/** Where an account's spending goes: a category, or off the dashboard. */
export type Sorting = ExpenseCategory | "left_off";

/**
 * QuickBooks account names (lower case, punctuation as spaces) and where
 * each goes. Sorted with Jeff 2026-12-15: Gifts is closing gifts only, no
 * taxes are shown, and charitable contributions don't count toward profit.
 */
const ACCOUNT_SORTING: Record<string, Sorting> = {
  "advertising marketing": "marketing",
  "office supplies software": "software",
  contractors: "contractors",
  travel: "travel",
  meals: "meals",
  "car truck": "auto",
  // Giving comes out of profit; it is not a cost of running the business (Jeff, 2026-12-15).
  "charitable contributions": "left_off",
  // Dental and health sit under it: what the business pays for its people.
  insurance: "payroll",
  "taxes paid": "left_off",
  "taxes licenses": "left_off",
  "ask my accountant": "misc",
  "bank charges fees": "misc",
  "continuing education": "misc",
  "legal professional services": "misc",
  utilities: "misc",
  // Not in QuickBooks today; here so they land right if they are added.
  payroll: "payroll",
  "payroll expenses": "payroll",
  "salaries wages": "payroll",
  wages: "payroll",
  recruiting: "recruitment",
  recruitment: "recruitment",
  gifts: "gifts",
  "client gifts": "gifts",
  "closing gifts": "gifts",
};

/**
 * Where an account goes, given it and its parents (["Car & Truck", "Vehicle
 * Insurance"]): its own entry, else the nearest parent's, else Misc.
 */
export function sortingForAccount(path: string[]): Sorting {
  for (let i = path.length - 1; i >= 0; i--) {
    const own = ACCOUNT_SORTING[norm(path[i])];
    if (own) return own;
  }
  return "misc";
}

/** What a left-off account is: giving or taxes. Both are shown apart from expenses. */
export type LeftOffKind = "charity" | "taxes";
export const leftOffKind = (account: string): LeftOffKind => (/charit|donat/i.test(account) ? "charity" : "taxes");

/** The report's sections that are money in. */
const INCOME_GROUPS = new Set(["income", "otherincome"]);
/** The report's sections that are spending. */
const EXPENSE_GROUPS = new Set(["expenses", "otherexpenses"]);
/** Cost of goods sold: agent splits would sit here, and post-split revenue is already net of them. */
const COGS_GROUPS = new Set(["cogs", "costofgoodssold"]);

export interface PnlAccount {
  /** "Car & Truck: Vehicle Insurance" */
  account: string;
  sorting: Sorting;
  /** Over every month in the report */
  total: number;
}

export interface ParsedPnl {
  /** Every month the report has a column for, "2026-01" on, sorted. */
  months: string[];
  /** One amount per month and category, in cents-rounded dollars; zero amounts left out. */
  expenses: ExpenseEntry[];
  /**
   * QuickBooks' total income for each month that has any ("Total Income",
   * and other income if there is some): the money in behind realized profit.
   */
  income: { month: string; amount: number }[];
  /** What the left-off accounts hold, by month: giving and taxes, shown apart from expenses. */
  leftOff: { month: string; kind: LeftOffKind; amount: number }[];
  /** Every account with any amount, and where it went. */
  accounts: PnlAccount[];
  /** Accounts not in the list, counted under Misc. */
  unmapped: string[];
  /** Things worth knowing that didn't stop the report being read. */
  problems: string[];
  /** Why the report can't be used; expenses and months are empty when set. */
  error: string | null;
}

const failed = (error: string, problems: string[] = []): ParsedPnl => ({
  months: [],
  expenses: [],
  income: [],
  leftOff: [],
  accounts: [],
  unmapped: [],
  problems,
  error,
});

const cents = (n: number) => Math.round(n * 100) / 100;

const looksLikePnl = (r: Record<string, unknown>) => !!(asRecord(r.Rows) && asRecord(r.Columns));

/** The report itself, wherever in a Zap's envelope it sits. */
function findPnl(value: unknown, depth: number): Record<string, unknown> | null {
  let inner = value;
  if (typeof inner === "string") {
    const text = inner.trim();
    if (!text.startsWith("{")) return null;
    try {
      inner = JSON.parse(text);
    } catch {
      return null;
    }
  }
  const record = asRecord(inner);
  if (!record) return null;
  if (looksLikePnl(record)) return record;
  if (depth >= 4) return null;
  for (const key of ["data", "response", "result", "report", "body", "content"]) {
    if (key in record) {
      const found = findPnl(record[key], depth + 1);
      if (found) return found;
    }
  }
  return null;
}

const rowsOf = (holder: unknown): unknown[] => {
  const rows = asRecord(asRecord(holder)?.Rows)?.Row;
  return Array.isArray(rows) ? rows : [];
};

const colData = (holder: unknown): Record<string, unknown>[] => {
  const cells = asRecord(holder)?.ColData;
  return Array.isArray(cells) ? cells.map((c) => asRecord(c) ?? {}) : [];
};

const text = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");

/** A column's month ("2026-03"), null for the account name and Total columns, or "wide" for one spanning months. */
function columnMonth(column: Record<string, unknown>): string | "wide" | null {
  const meta = Array.isArray(column.MetaData) ? column.MetaData.map((m) => asRecord(m) ?? {}) : [];
  const metaValue = (name: string) => text(meta.find((m) => text(m.Name).toLowerCase() === name)?.Value);
  const start = monthOf(metaValue("startdate"), null);
  const end = monthOf(metaValue("enddate"), null);
  if (start && end) return start === end ? start : "wide";
  return start ?? monthOf(null, text(column.ColTitle));
}

export function parseQuickbooksPnl(input: unknown): ParsedPnl {
  const report = findPnl(input, 0);
  if (!report) return failed("No QuickBooks Profit and Loss report found in the payload");

  const columns = Array.isArray(asRecord(report.Columns)?.Column)
    ? (asRecord(report.Columns)!.Column as unknown[]).map((c) => asRecord(c) ?? {})
    : [];
  const columnMonths = columns.map(columnMonth);
  // Column index → month, for the month columns only.
  const monthAt = new Map<number, string>();
  columnMonths.forEach((m, i) => {
    if (m && m !== "wide" && ![...monthAt.values()].includes(m)) monthAt.set(i, m);
  });
  if (monthAt.size === 0) {
    return failed(
      columnMonths.includes("wide")
        ? "The report isn't broken out by month: ask QuickBooks for it with summarize_column_by=Month"
        : "The report has no month columns: ask QuickBooks for it with summarize_column_by=Month",
    );
  }

  const problems: string[] = [];
  const unmapped: string[] = [];
  /** month → category → dollars */
  const sorted = new Map<string, Map<ExpenseCategory, number>>();
  const accounts: PnlAccount[] = [];
  /** "month|kind" → dollars left off */
  const leftOff = new Map<string, number>();
  let unreadable = 0;

  /** The row's dollars by month. */
  const amounts = (cells: Record<string, unknown>[]): Map<string, number> => {
    const out = new Map<string, number>();
    for (const [i, month] of monthAt) {
      const raw = text(cells[i]?.value);
      if (raw === "") continue;
      const n = Number(raw.replace(/,/g, ""));
      if (!Number.isFinite(n)) {
        unreadable++;
        continue;
      }
      if (n !== 0) out.set(month, n);
    }
    return out;
  };

  /** Every dollar read from a spending section, by month: checked against QuickBooks' own total. */
  const counted = new Map<string, number>();

  const take = (name: string, path: string[], inherited: Sorting | null, cells: Record<string, unknown>[]) => {
    const byMonth = amounts(cells);
    if (byMonth.size === 0) return;
    const own = ACCOUNT_SORTING[norm(name)];
    const sorting = own ?? inherited ?? "misc";
    const account = [...path, name].join(": ");
    if (!own && !inherited) unmapped.push(account);
    let total = 0;
    for (const [month, n] of byMonth) {
      total += n;
      counted.set(month, (counted.get(month) ?? 0) + n);
      if (sorting === "left_off") {
        const key = `${month}|${leftOffKind(account)}`;
        leftOff.set(key, (leftOff.get(key) ?? 0) + n);
        continue;
      }
      const categories = sorted.get(month) ?? new Map<ExpenseCategory, number>();
      categories.set(sorting, (categories.get(sorting) ?? 0) + n);
      sorted.set(month, categories);
    }
    accounts.push({ account, sorting, total: cents(total) });
  };

  const walk = (rows: unknown[], path: string[], inherited: Sorting | null) => {
    for (const r of rows) {
      const row = asRecord(r);
      if (!row) continue;
      if (asRecord(row.Rows) || asRecord(row.Header)) {
        // A parent account: its own amounts are on its header, its sub-accounts inside.
        const header = colData(row.Header);
        const name = text(header[0]?.value) || "Unnamed account";
        take(name, path, inherited, header);
        walk(rowsOf(row), [...path, name], ACCOUNT_SORTING[norm(name)] ?? inherited);
      } else {
        const cells = colData(row);
        if (cells.length === 0) continue;
        take(text(cells[0]?.value) || "Unnamed account", path, inherited, cells);
      }
    }
  };

  let sections = 0;
  let cogs = 0;
  /** QuickBooks' own income totals, by month. */
  const income = new Map<string, number>();
  /** QuickBooks' own totals for the spending sections, by month. */
  const stated = new Map<string, number>();
  let statedSections = 0;
  for (const s of rowsOf(report)) {
    const section = asRecord(s);
    if (!section) continue;
    const group = text(section.group).toLowerCase() || norm(text(colData(section.Header)[0]?.value)).replace(/ /g, "");
    if (COGS_GROUPS.has(group)) {
      for (const n of amounts(colData(section.Summary)).values()) cogs += n;
      continue;
    }
    if (INCOME_GROUPS.has(group)) {
      for (const [month, n] of amounts(colData(section.Summary))) income.set(month, (income.get(month) ?? 0) + n);
      continue;
    }
    if (!EXPENSE_GROUPS.has(group)) continue;
    sections++;
    walk(rowsOf(section), [], null);
    const summary = colData(section.Summary);
    if (summary.length > 0) {
      statedSections++;
      for (const [month, n] of amounts(summary)) stated.set(month, (stated.get(month) ?? 0) + n);
    }
  }

  if (sections === 0) {
    // A year with nothing spent yet still has its Expenses section; none at all is another report.
    return failed("The report has no Expenses section: it should be QuickBooks' Profit and Loss");
  }
  if (unreadable > 0) {
    return failed(`${unreadable} amount${unreadable === 1 ? "" : "s"} in the report couldn't be read as dollars`);
  }

  // Every dollar accounted for, month by month.
  if (statedSections === sections) {
    for (const month of new Set([...counted.keys(), ...stated.keys()])) {
      const mine = counted.get(month) ?? 0;
      const theirs = stated.get(month) ?? 0;
      if (Math.abs(mine - theirs) > 0.05) {
        return failed(
          `The accounts for ${month} add up to ${mine.toFixed(2)}, but QuickBooks' total expenses say ${theirs.toFixed(2)}: the report has changed shape`,
        );
      }
    }
  } else {
    problems.push("The report has no Total Expenses line to check the accounts against");
  }

  if (cogs !== 0) problems.push(`Cost of Goods Sold of ${cents(cogs).toFixed(2)} is in the report and not counted as an expense`);
  if (unmapped.length > 0) {
    problems.push(`New QuickBooks account${unmapped.length === 1 ? "" : "s"} counted under Misc: ${unmapped.join(", ")}`);
  }

  const expenses: ExpenseEntry[] = [];
  for (const [month, categories] of sorted) {
    for (const [category, n] of categories) {
      const amount = cents(n);
      if (amount !== 0) expenses.push({ month, category, amount });
    }
  }
  expenses.sort((a, b) => a.month.localeCompare(b.month) || a.category.localeCompare(b.category));

  return {
    months: [...monthAt.values()].sort(),
    expenses,
    income: [...income.entries()]
      .map(([month, n]) => ({ month, amount: cents(n) }))
      .filter((i) => i.amount !== 0)
      .sort((a, b) => a.month.localeCompare(b.month)),
    leftOff: [...leftOff.entries()]
      .map(([key, n]) => ({ month: key.split("|")[0], kind: key.split("|")[1] as LeftOffKind, amount: cents(n) }))
      .filter((l) => l.amount !== 0)
      .sort((a, b) => a.month.localeCompare(b.month) || a.kind.localeCompare(b.kind)),
    accounts,
    unmapped,
    problems,
    error: null,
  };
}
