/**
 * Reads QuickBooks' General Ledger report for the owner's accounts
 * ("Owner's Pay & Personal Expenses", "Owner's Draw") as its API returns
 * it (columns tx_date, txn_type, name, memo, subt_nat_amount): every entry
 * under its account. The War Room uses it for the owner's monthly pay,
 * which QuickBooks books as a draw, not an expense, so the Profit and Loss
 * report never shows it (Jeff, 2026-12-15; leadership.ts).
 *
 * Money taken out shows as a negative amount; it is returned positive.
 * Money put back in is left out.
 */

import { asRecord } from "@/lib/reviews/parse-closings-report";

export interface OwnerDraw {
  /** "2026-10" */
  month: string;
  /** "2026-10-01" */
  date: string;
  /** "Owner's Pay & Personal Expenses" */
  account: string;
  memo: string;
  /** Dollars taken out, positive */
  amount: number;
}

export interface ParsedLedger {
  draws: OwnerDraw[];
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

const looksLikeLedger = (r: Record<string, unknown>) =>
  !!(asRecord(r.Rows) && asRecord(r.Columns)) && /ledger/i.test(text(asRecord(r.Header)?.ReportName));

/** The report itself, wherever in a Zap's envelope it sits. */
function findLedger(value: unknown, depth: number): Record<string, unknown> | null {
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
  if (looksLikeLedger(record)) return record;
  if (depth >= 4) return null;
  for (const key of ["data", "response", "result", "report", "draws", "body", "content"]) {
    if (key in record) {
      const found = findLedger(record[key], depth + 1);
      if (found) return found;
    }
  }
  return null;
}

export function parseQuickbooksLedger(input: unknown): ParsedLedger {
  const report = findLedger(input, 0);
  if (!report) return { draws: [], error: "No QuickBooks General Ledger report found in the payload" };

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
  const memoAt = find("memo", /^memo/i);
  const amountAt = find("subt_nat_amount", /^amount$/i);
  if (dateAt === -1 || amountAt === -1) {
    return { draws: [], error: "The ledger report is missing its Date or Amount column" };
  }

  const draws: OwnerDraw[] = [];
  const walk = (rows: unknown[], account: string) => {
    for (const r of rows) {
      const row = asRecord(r);
      if (!row) continue;
      if (asRecord(row.Rows) || asRecord(row.Header)) {
        walk(rowsOf(row), text(colData(row.Header)[0]?.value) || account);
        continue;
      }
      const cells = colData(row);
      const date = text(cells[dateAt]?.value);
      const amount = Number(text(cells[amountAt]?.value).replace(/,/g, ""));
      // Only dated entries that take money out: a balance line or a deposit back in says nothing of pay.
      if (!/^\d{4}-\d{2}-\d{2}/.test(date) || !Number.isFinite(amount) || amount >= 0 || !account) continue;
      draws.push({
        month: date.slice(0, 7),
        date: date.slice(0, 10),
        account,
        memo: memoAt === -1 ? "" : text(cells[memoAt]?.value),
        amount: -amount,
      });
    }
  };
  walk(rowsOf(report), "");
  return { draws, error: null };
}
