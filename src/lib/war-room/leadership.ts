/**
 * Leadership pay on the War Room (Jeff, 2026-12-15). There is no payroll
 * system yet: QuickBooks books what the leadership team is paid as
 * contractor payments, which is right for taxes. Inside the business it is
 * payroll, so payments in the Contractors accounts to the people named here
 * count under Payroll instead.
 *
 * Two rules from Jeff the same day:
 * - Nothing is added that QuickBooks' expenses don't have. Lynn's monthly
 *   pay is an owner's draw there, not an expense, and stays out.
 * - A distribution to someone on the leadership team is a bonus out of
 *   profit, not an expense. One booked among the contractor payments is
 *   left off the dashboard. It is told from pay by its size: a single
 *   payment larger than the person's whole monthly pay.
 */

import type { ExpenseEntry } from "./metrics";
import type { PnlPayment } from "./parse-quickbooks-detail";

/** Who a payee is, by the name QuickBooks has on the payment, and what they are paid a month. */
export const LEADERSHIP: { person: string; payee: RegExp; monthlyPay: number }[] = [
  { person: "Jeff", payee: /\bjeff(rey|ery)?\b/i, monthlyPay: 10000 },
  { person: "Lynn", payee: /\blynn\b|\bbeverly\b/i, monthlyPay: 5000 },
  // QuickBooks has him as "Stephan Ryder".
  { person: "Steve", payee: /\bstev(e|en)\b|\bsteph[ae]n\b/i, monthlyPay: 4000 },
];

const leader = (payee: string) => LEADERSHIP.find((l) => l.payee.test(payee)) ?? null;

export const leaderFor = (payee: string): string | null => leader(payee)?.person ?? null;

const cents = (n: number) => Math.round(n * 100) / 100;

export interface LeadershipSplit {
  /** The expenses with leadership pay under Payroll and distributions left off */
  expenses: ExpenseEntry[];
  /** What moved from Contractors to Payroll, by person, over every month */
  moved: { person: string; amount: number }[];
  /** Distributions found among the contractor payments and left off the dashboard */
  distributions: { person: string; date: string; amount: number }[];
  /** Everyone paid from the Contractors accounts, biggest first, for checking the names */
  contractorPayees: { payee: string; total: number; person: string | null }[];
  problems: string[];
}

/**
 * `expenses` as the summary report sorts them; `payments` from the detail
 * report (null: it didn't come or couldn't be read, so nothing is moved).
 * Only `months` are touched: the ones being stored.
 */
export function splitLeadershipPay(input: {
  expenses: ExpenseEntry[];
  payments: PnlPayment[] | null;
  months: string[];
}): LeadershipSplit {
  const amounts = new Map(input.expenses.map((e) => [`${e.month}|${e.category}`, e.amount]));
  const add = (month: string, category: ExpenseEntry["category"], n: number) =>
    amounts.set(`${month}|${category}`, (amounts.get(`${month}|${category}`) ?? 0) + n);
  const problems: string[] = [];
  const moved = new Map<string, number>();
  const distributions: LeadershipSplit["distributions"] = [];
  const payees = new Map<string, { total: number; person: string | null }>();
  const wanted = new Set(input.months);

  if (input.payments) {
    for (const p of input.payments) {
      if (p.sorting !== "contractors") continue;
      const who = leader(p.payee);
      const held = payees.get(p.payee || "(no name)") ?? { total: 0, person: who?.person ?? null };
      held.total += p.amount;
      payees.set(p.payee || "(no name)", held);
      if (!who || !wanted.has(p.month)) continue;
      // Out of Contractors either way.
      add(p.month, "contractors", -p.amount);
      if (p.amount > who.monthlyPay) {
        // A distribution: a bonus out of profit, not an expense.
        distributions.push({ person: who.person, date: p.date, amount: cents(p.amount) });
      } else {
        add(p.month, "payroll", p.amount);
        moved.set(who.person, (moved.get(who.person) ?? 0) + p.amount);
      }
    }
  } else {
    problems.push("The payment detail didn't come through, so leadership pay is still under Contractors");
  }

  const expenses: ExpenseEntry[] = [];
  for (const [key, n] of amounts) {
    const [month, category] = key.split("|") as [string, ExpenseEntry["category"]];
    const amount = cents(n);
    if (amount !== 0) expenses.push({ month, category, amount });
  }
  expenses.sort((a, b) => a.month.localeCompare(b.month) || a.category.localeCompare(b.category));

  return {
    expenses,
    moved: [...moved.entries()].map(([person, amount]) => ({ person, amount: cents(amount) })),
    distributions: distributions.sort((a, b) => a.date.localeCompare(b.date)),
    contractorPayees: [...payees.entries()]
      .map(([payee, p]) => ({ payee, total: cents(p.total), person: p.person }))
      .sort((a, b) => b.total - a.total),
    problems,
  };
}
