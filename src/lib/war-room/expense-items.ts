/**
 * The individual QuickBooks entries behind each line of Where The Money
 * Goes (Jeff, 2026-12-15: "build the click-through for individual
 * expenses"). The pull already carries every payment; each one is given
 * the same line the totals put it under, by the same rules: its account
 * (parse-quickbooks-pnl.ts), who it was paid to when it is leadership pay
 * (leadership.ts), and its payee when QuickBooks filed it under
 * Advertising & Marketing (payee-sorting.ts). Giving, taxes and
 * distributions are kept too, under their own kinds. An entry that isn't a
 * real payment is not kept at all, nor is an agent's commission split.
 *
 * The lines themselves still come from QuickBooks' summary report. These
 * entries are for looking at what is behind a line, and `itemGaps` says
 * where the two don't agree.
 */

import type { SetAsideKind } from "./bands";
import { decideLeadershipPayment, isCommissionSplit, type LeadershipSplit } from "./leadership";
import type { ExpenseCategory, ExpenseEntry } from "./metrics";
import type { PnlPayment } from "./parse-quickbooks-detail";
import { leftOffKind } from "./parse-quickbooks-pnl";
import { sortingForMarketingPayee } from "./payee-sorting";

export interface ExpenseItem {
  /** "2026-10" */
  month: string;
  /** "2026-10-03" */
  date: string;
  /** The line it is counted under: an expense category, or a set-aside kind */
  line: ExpenseCategory | SetAsideKind;
  /** Who it was paid to; "" when QuickBooks has no name on it */
  payee: string;
  memo: string;
  /** The QuickBooks account it is filed under: "Car & Truck: Vehicle Insurance" */
  account: string;
  amount: number;
}

const cents = (n: number) => Math.round(n * 100) / 100;

/** Where one payment is counted; null for an entry that is counted nowhere. */
export function lineForPayment(p: PnlPayment): ExpenseItem["line"] | null {
  if (p.sorting === "left_off") return leftOffKind(p.account.join(": "));
  if (isCommissionSplit(p)) return null;
  const leadership = decideLeadershipPayment(p);
  if (leadership) return leadership.outcome === "payroll" ? "payroll" : leadership.outcome === "distribution" ? "distributions" : null;
  if (p.sorting === "marketing") return sortingForMarketingPayee(p.payee, p.memo).to;
  return p.sorting;
}

/** Every entry of `months`, oldest first: the payments, then the owner's draws that count. */
export function buildExpenseItems(input: {
  payments: PnlPayment[];
  ownerItems: LeadershipSplit["ownerItems"];
  months: string[];
}): ExpenseItem[] {
  const wanted = new Set(input.months);
  const items: ExpenseItem[] = [];
  for (const p of input.payments) {
    if (!wanted.has(p.month)) continue;
    const line = lineForPayment(p);
    if (!line) continue;
    items.push({ month: p.month, date: p.date, line, payee: p.payee, memo: p.memo ?? "", account: p.account.join(": "), amount: cents(p.amount) });
  }
  for (const o of input.ownerItems) {
    if (!wanted.has(o.month)) continue;
    items.push({ month: o.month, date: o.date, line: o.kind, payee: o.person, memo: o.memo, account: o.account, amount: o.amount });
  }
  return items.sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);
}

/**
 * Where the entries don't add up to the line QuickBooks' summary gives,
 * by month: a sign the two reports disagree, or that a rule sorts one and
 * not the other.
 */
export function itemGaps(items: ExpenseItem[], expenses: ExpenseEntry[]): { month: string; line: string; entries: number; total: number }[] {
  const sums = new Map<string, number>();
  for (const i of items) sums.set(`${i.month}|${i.line}`, (sums.get(`${i.month}|${i.line}`) ?? 0) + i.amount);
  const gaps: { month: string; line: string; entries: number; total: number }[] = [];
  const seen = new Set<string>();
  for (const e of expenses) {
    const key = `${e.month}|${e.category}`;
    seen.add(key);
    const entries = cents(sums.get(key) ?? 0);
    if (Math.abs(entries - e.amount) > 0.05) gaps.push({ month: e.month, line: e.category, entries, total: e.amount });
  }
  for (const [key, n] of sums) {
    const [month, line] = key.split("|");
    if (seen.has(key) || ["distributions", "taxes", "charity"].includes(line) || Math.abs(n) <= 0.05) continue;
    gaps.push({ month, line, entries: cents(n), total: 0 });
  }
  return gaps.sort((a, b) => a.month.localeCompare(b.month) || a.line.localeCompare(b.line));
}
