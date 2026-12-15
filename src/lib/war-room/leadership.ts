/**
 * Leadership pay on the War Room (Jeff, 2026-12-15). There is no payroll
 * system yet: QuickBooks books what the leadership team is paid as
 * contractor payments, which is right for taxes. Inside the business it is
 * payroll, so payments in the Contractors accounts to the people named here
 * count under Payroll instead.
 *
 * Lynn's $5,000 a month counts too. She owns the company, and when her pay
 * isn't among QuickBooks' expenses for a month (an owner's draw is not an
 * expense), it is added to Payroll for that month.
 */

import type { ExpenseEntry } from "./metrics";
import type { PnlPayment } from "./parse-quickbooks-detail";

/** Who a payee is, by the name QuickBooks has on the payment. */
export const LEADERSHIP: { person: string; payee: RegExp }[] = [
  { person: "Jeff", payee: /\bjeff(rey|ery)?\b/i },
  { person: "Lynn", payee: /\blynn\b|\bbeverly\b/i },
  // QuickBooks has him as "Stephan Ryder".
  { person: "Steve", payee: /\bstev(e|en)\b|\bsteph[ae]n\b/i },
];

/** Pay counted for a month it isn't found among QuickBooks' expenses. */
export const PAY_OUTSIDE_EXPENSES: { person: string; monthly: number }[] = [{ person: "Lynn", monthly: 5000 }];

export const leaderFor = (payee: string): string | null => LEADERSHIP.find((l) => l.payee.test(payee))?.person ?? null;

const cents = (n: number) => Math.round(n * 100) / 100;

export interface LeadershipSplit {
  /** The expenses with leadership pay under Payroll */
  expenses: ExpenseEntry[];
  /** What moved from Contractors to Payroll, by person, over every month */
  moved: { person: string; amount: number }[];
  /** What was added for pay outside QuickBooks' expenses, by person */
  added: { person: string; months: number; amount: number }[];
  /** Everyone paid from the Contractors accounts, biggest first, for checking the names */
  contractorPayees: { payee: string; total: number; person: string | null }[];
  problems: string[];
}

/**
 * `expenses` as the summary report sorts them; `payments` from the detail
 * report (null: it didn't come or couldn't be read, so nothing is moved).
 * `months` are the months to add outside pay for: those with expenses in
 * QuickBooks, to the month in progress.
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
  const added = new Map<string, { months: number; amount: number }>();
  const payees = new Map<string, { total: number; person: string | null }>();
  const wanted = new Set(input.months);

  if (input.payments) {
    // Leadership pay found in the Contractors accounts, by month.
    const byMonth = new Map<string, number>();
    for (const p of input.payments) {
      if (p.sorting !== "contractors") continue;
      const person = leaderFor(p.payee);
      const held = payees.get(p.payee || "(no name)") ?? { total: 0, person };
      held.total += p.amount;
      payees.set(p.payee || "(no name)", held);
      if (!person || !wanted.has(p.month)) continue;
      byMonth.set(p.month, (byMonth.get(p.month) ?? 0) + p.amount);
      moved.set(person, (moved.get(person) ?? 0) + p.amount);
    }
    for (const [month, n] of byMonth) {
      add(month, "contractors", -n);
      add(month, "payroll", n);
    }

    // Pay that isn't among the expenses at all, for the months it is missing.
    for (const outside of PAY_OUTSIDE_EXPENSES) {
      const paidIn = new Set(input.payments.filter((p) => leaderFor(p.payee) === outside.person).map((p) => p.month));
      for (const month of input.months) {
        if (paidIn.has(month)) continue;
        add(month, "payroll", outside.monthly);
        const held = added.get(outside.person) ?? { months: 0, amount: 0 };
        added.set(outside.person, { months: held.months + 1, amount: held.amount + outside.monthly });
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
    added: [...added.entries()].map(([person, a]) => ({ person, months: a.months, amount: a.amount })),
    contractorPayees: [...payees.entries()]
      .map(([payee, p]) => ({ payee, total: cents(p.total), person: p.person }))
      .sort((a, b) => b.total - a.total),
    problems,
  };
}
