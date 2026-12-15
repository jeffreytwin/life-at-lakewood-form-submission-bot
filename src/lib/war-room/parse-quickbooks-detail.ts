/**
 * Reads QuickBooks' Profit and Loss Detail report as its API returns it
 * (columns tx_date, txn_type, name, memo, subt_nat_amount): every transaction
 * under its account, with who it was paid to. The War Room uses it for one
 * thing the summary report can't tell: which payments in an account went to
 * the leadership team (Jeff, 2026-12-15). QuickBooks books their pay as
 * contractor payments, which is right for taxes; inside the business it is
 * payroll (leadership.ts).
 *
 * Only the expense accounts are read. A report that can't be read gives an
 * error and no payments, and the expenses are then stored as the summary
 * has them.
 */

import { asRecord } from "@/lib/reviews/parse-closings-report";
import { sortingForAccount, type Sorting } from "./parse-quickbooks-pnl";

export interface PnlPayment {
  /** "2026-10" */
  month: string;
  /** "2026-10-03" */
  date: string;
  /** The account and its parents: ["Car & Truck", "Vehicle Insurance"] */
  account: string[];
  /** Where that account's spending goes on the War Room */
  sorting: Sorting;
  /** Who it was paid to; "" when QuickBooks has no name on it */
  payee: string;
  /** The bank's line for it ("Zelle payment to ..."), when the report carries the memo column */
  memo?: string;
  amount: number;
}

export interface ParsedPnlDetail {
  payments: PnlPayment[];
  error: string | null;
}

const text = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");

const rowsOf = (holder: unknown): unknown[] => {
  const rows = asRecord(asRecord(holder)?.Rows)?.Row;
  return Array.isArray(rows) ? rows : [];
};

const colData = (holder: unknown): Record<string, unknown>[] => {
  const cells = asRecord(holder)?.ColData;
  return Array.isArray(cells) ? cells.map((c) => asRecord(c) ?? {}) : [];
};

const looksLikeDetail = (r: Record<string, unknown>) =>
  !!(asRecord(r.Rows) && asRecord(r.Columns)) && /detail/i.test(text(asRecord(r.Header)?.ReportName));

/** The report itself, wherever in a Zap's envelope it sits. */
function findDetail(value: unknown, depth: number): Record<string, unknown> | null {
  let inner = value;
  if (typeof inner === "string") {
    const t = inner.trim();
    if (!t.startsWith("{")) return null;
    try {
      inner = JSON.parse(t);
    } catch {
      return null;
    }
  }
  const record = asRecord(inner);
  if (!record) return null;
  if (looksLikeDetail(record)) return record;
  if (depth >= 4) return null;
  for (const key of ["data", "response", "result", "report", "detail", "body", "content"]) {
    if (key in record) {
      const found = findDetail(record[key], depth + 1);
      if (found) return found;
    }
  }
  return null;
}

/** The sections that hold spending, by their headings. */
const EXPENSE_HEADINGS = new Set(["expenses", "other expenses", "expense", "other expense"]);

export function parseQuickbooksDetail(input: unknown): ParsedPnlDetail {
  const report = findDetail(input, 0);
  if (!report) return { payments: [], error: "No QuickBooks Profit and Loss Detail report found in the payload" };

  const columns = Array.isArray(asRecord(report.Columns)?.Column)
    ? (asRecord(report.Columns)!.Column as unknown[]).map((c) => asRecord(c) ?? {})
    : [];
  const keyOf = (c: Record<string, unknown>) => {
    const meta = Array.isArray(c.MetaData) ? c.MetaData.map((m) => asRecord(m) ?? {}) : [];
    return text(meta.find((m) => text(m.Name).toLowerCase() === "colkey")?.Value).toLowerCase();
  };
  const find = (key: string, title: RegExp) => {
    const byKey = columns.findIndex((c) => keyOf(c) === key);
    return byKey !== -1 ? byKey : columns.findIndex((c) => title.test(text(c.ColTitle)));
  };
  const dateAt = find("tx_date", /^date$/i);
  const nameAt = find("name", /^name$/i);
  const amountAt = find("subt_nat_amount", /^amount$/i);
  // Optional: an older pull doesn't ask for it.
  const memoAt = find("memo", /^memo/i);
  if (dateAt === -1 || nameAt === -1 || amountAt === -1) {
    return { payments: [], error: "The detail report is missing its Date, Name or Amount column" };
  }

  const payments: PnlPayment[] = [];
  /** Every transaction under an account section, with the accounts above it. */
  const takeAccount = (rows: unknown[], path: string[]) => {
    for (const r of rows) {
      const row = asRecord(r);
      if (!row) continue;
      if (asRecord(row.Rows) || asRecord(row.Header)) {
        const name = text(colData(row.Header)[0]?.value);
        takeAccount(rowsOf(row), name ? [...path, name] : path);
        continue;
      }
      const cells = colData(row);
      const date = text(cells[dateAt]?.value);
      const amount = Number(text(cells[amountAt]?.value).replace(/,/g, ""));
      // A line that isn't a dated transaction (a carried balance, a blank) says nothing about who was paid.
      if (!/^\d{4}-\d{2}-\d{2}/.test(date) || !Number.isFinite(amount) || amount === 0 || path.length === 0) continue;
      payments.push({
        month: date.slice(0, 7),
        date: date.slice(0, 10),
        account: path,
        sorting: sortingForAccount(path),
        payee: text(cells[nameAt]?.value),
        ...(memoAt === -1 ? {} : { memo: text(cells[memoAt]?.value) }),
        amount,
      });
    }
  };
  /** Down through the report's groupings to the sections that hold spending. */
  const walk = (rows: unknown[]) => {
    for (const r of rows) {
      const row = asRecord(r);
      if (!row || !asRecord(row.Rows)) continue;
      const heading = text(colData(row.Header)[0]?.value).toLowerCase();
      const group = text(row.group).toLowerCase();
      if (EXPENSE_HEADINGS.has(heading) || group === "expenses" || group === "otherexpenses") takeAccount(rowsOf(row), []);
      else walk(rowsOf(row));
    }
  };
  walk(rowsOf(report));
  return { payments, error: null };
}
