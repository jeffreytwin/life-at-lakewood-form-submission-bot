/**
 * Leadership pay on the War Room (Jeff, 2026-12-15). There is no payroll
 * system yet: QuickBooks books what the leadership team is paid as
 * contractor payments, which is right for taxes. Inside the business it is
 * payroll, so payments in the Contractors accounts to the people named here
 * count under Payroll instead. So do payments to them that QuickBooks filed
 * under Advertising & Marketing (Jeff, about one to Steve).
 *
 * People are known by the payee name on the payment. One saved without a
 * name is known by the bank's memo instead ("Zelle payment to ..."), which
 * is how one of Jeff's own went missing from Payroll (2026-12-15).
 *
 * Rules from Jeff the same day:
 * - Nothing goes on the dashboard that QuickBooks doesn't hold. Lynn owns
 *   the company, so QuickBooks books her monthly pay as a draw, not an
 *   expense. It counts as Payroll, read from her draw account
 *   (parse-quickbooks-ledger.ts): each month, the draws no bigger than her
 *   monthly pay, up to that pay. A month with no such draw counts nothing.
 * - A distribution to someone on the leadership team is a bonus out of
 *   profit, not an expense. One booked among the contractor payments is
 *   left off the dashboard, and the owner's larger draws are never counted.
 *   A distribution is told from pay by its size: a single payment larger
 *   than the person's whole monthly pay. A smaller one that Jeff has named
 *   as a distribution is listed in NAMED_DISTRIBUTIONS.
 * - The owner's larger draws are mostly her commission splits as an agent,
 *   paid to the cent, and post-split revenue is already net of those. One
 *   that is a round number of thousands is a distribution to her (Jeff
 *   named a $50,000 one). Distributions are shown on the War Room in their
 *   own section, outside expenses and profit.
 */

import type { ExpenseEntry } from "./metrics";
import type { PnlPayment } from "./parse-quickbooks-detail";
import type { OwnerDraw } from "./parse-quickbooks-ledger";

/** Who a payee is, by the name QuickBooks has on the payment, and what they are paid a month. */
export const LEADERSHIP: { person: string; payee: RegExp; monthlyPay: number }[] = [
  { person: "Jeff", payee: /\bjeff(rey|ery)?\b/i, monthlyPay: 10000 },
  { person: "Lynn", payee: /\blynn\b|\bbeverly\b/i, monthlyPay: 5000 },
  // QuickBooks has him as "Stephan Ryder".
  { person: "Steve", payee: /\bstev(e|en)\b|\bsteph[ae]n\b/i, monthlyPay: 4000 },
];

/** Where QuickBooks files what the leadership team is paid. A payment to one of them from any other account stays where it is. */
const PAY_ACCOUNTS = new Set<string>(["contractors", "marketing"]);

/**
 * Payments Jeff has named as distributions though they are no bigger than
 * the person's monthly pay, by the date QuickBooks has on them.
 */
export const NAMED_DISTRIBUTIONS: { person: string; date: string }[] = [
  // Jeff, 2026-12-15: this one was a distribution to him, not pay.
  { person: "Jeff", date: "2026-01-13" },
];

/**
 * Entries QuickBooks holds that are not real payments, left out of the War
 * Room altogether until they are removed from the books. Jeff, 2026-12-15,
 * after checking with Lynn and Steve: the entry dated the 1st of every
 * month of 2026 under Advertising & Marketing in Steve's name is "a phantom
 * expense". It has no bank memo, where every real payment to him has the
 * bank's own line, so one with a memo is never taken for it.
 *
 * The same entry turned up again dated 2027-01-01, once the Zaps read the
 * new year: Jeff, 2027-01-01, "leave the $2,000 out for 2027". It recurs
 * in QuickBooks until it is stopped there; each year is his to name.
 */
export const PHANTOM_ENTRIES: { person: string; sorting: string; amount: number; year: string }[] = [
  { person: "Steve", sorting: "marketing", amount: 2000, year: "2026" },
  { person: "Steve", sorting: "marketing", amount: 2000, year: "2027" },
];

/**
 * Agents whose payments from the Contractors accounts are commission
 * splits, not what the business spends (Jeff, 2026-12-16, about Michael
 * Dailey: "It's a commission split"). Post-split revenue is already net of
 * what agents are paid, so these are left out of the War Room altogether,
 * the same as the owner's own splits.
 */
export const COMMISSION_SPLIT_PAYEES: RegExp[] = [/\bmichael\s+dailey\b/i];

/** Whether a payment is an agent's commission split booked among the contractor payments. */
export const isCommissionSplit = (p: { payee: string; sorting: string }): boolean =>
  p.sorting === "contractors" && COMMISSION_SPLIT_PAYEES.some((payee) => payee.test(p.payee));

/**
 * What a payment to one of the leadership team is: pay, a distribution, or
 * an entry that isn't a real payment. Null for a payment that isn't theirs,
 * or is theirs from an account their pay isn't filed under.
 */
export function decideLeadershipPayment(p: {
  payee: string;
  memo?: string;
  sorting: string;
  month: string;
  date: string;
  amount: number;
}): { person: string; outcome: "payroll" | "distribution" | "phantom" } | null {
  const who = leader(p.payee) ?? (p.payee ? null : leaderFromMemo(p.memo));
  if (!who || !PAY_ACCOUNTS.has(p.sorting)) return null;
  const phantom = PHANTOM_ENTRIES.some(
    (x) => x.person === who.person && x.sorting === p.sorting && x.amount === p.amount && p.month.startsWith(`${x.year}-`) && !p.memo,
  );
  if (phantom) return { person: who.person, outcome: "phantom" };
  const named = NAMED_DISTRIBUTIONS.some((d) => d.person === who.person && d.date === p.date);
  return { person: who.person, outcome: named || p.amount > who.monthlyPay ? "distribution" : "payroll" };
}

/** Whose pay the owner's draw accounts hold. */
export const OWNER = "Lynn";

const leader = (payee: string) => LEADERSHIP.find((l) => l.payee.test(payee)) ?? null;

/** Who a nameless payment went to, from a memo that says who it was paid to. */
const leaderFromMemo = (memo: string | undefined) => {
  const to = /\bto\s+(.+)$/i.exec(memo ?? "");
  return to ? leader(to[1]) : null;
};

export const leaderFor = (payee: string): string | null => leader(payee)?.person ?? null;

/** Whether a payment went to one of them, by its name or, with no name, its memo. */
export const isLeadershipPayment = (p: { payee: string; memo?: string }): boolean =>
  !!(leader(p.payee) ?? (p.payee ? null : leaderFromMemo(p.memo)));

const cents = (n: number) => Math.round(n * 100) / 100;

export interface LeadershipSplit {
  /** The expenses with leadership pay under Payroll and distributions left off */
  expenses: ExpenseEntry[];
  /** What moved to Payroll, by person, over every month */
  moved: { person: string; amount: number }[];
  /** Distributions: found among those payments and left out of expenses, and the owner's round-thousand draws */
  distributions: { person: string; date: string; amount: number }[];
  /** Every payment to the leadership team by where QuickBooks filed it, moved or not, for checking */
  byAccount: { person: string; sorting: string; count: number; amount: number; moved: boolean }[];
  /** Entries left out as not real payments (PHANTOM_ENTRIES): how many, and their total */
  phantoms: { person: string; count: number; amount: number }[];
  /** Agents' commission splits left out of Contractors (COMMISSION_SPLIT_PAYEES): how many, and their total */
  commissionSplits: { payee: string; count: number; amount: number }[];
  /** Payments with no payee name whose memo named one of them, for checking */
  namedByMemo: { person: string; date: string; amount: number }[];
  /** The owner's monthly pay counted from her draw account, by month */
  ownerPay: { person: string; month: string; amount: number }[];
  /** The owner's draws as single entries, for listing: her counted pay each month, and each distribution */
  ownerItems: { month: string; date: string; kind: "payroll" | "distributions"; person: string; memo: string; account: string; amount: number }[];
  /** The owner's larger draws in those months, which are not pay and not counted: how many, and their total */
  ownerOtherDraws: { count: number; amount: number };
  /** Everyone paid from the Contractors accounts, biggest first, for checking the names */
  contractorPayees: { payee: string; total: number; person: string | null }[];
  problems: string[];
}

/**
 * `expenses` as the summary report sorts them; `payments` from the detail
 * report (null: it didn't come or couldn't be read, so nothing is moved);
 * `draws` from the owner's draw accounts (null or left out: her pay isn't
 * counted). Only `months` are touched: the ones being stored.
 */
export function splitLeadershipPay(input: {
  expenses: ExpenseEntry[];
  payments: PnlPayment[] | null;
  draws?: OwnerDraw[] | null;
  months: string[];
}): LeadershipSplit {
  const amounts = new Map(input.expenses.map((e) => [`${e.month}|${e.category}`, e.amount]));
  const add = (month: string, category: ExpenseEntry["category"], n: number) =>
    amounts.set(`${month}|${category}`, (amounts.get(`${month}|${category}`) ?? 0) + n);
  const problems: string[] = [];
  const moved = new Map<string, number>();
  const distributions: LeadershipSplit["distributions"] = [];
  const payees = new Map<string, { total: number; person: string | null }>();
  const byAccount = new Map<string, { person: string; sorting: string; count: number; amount: number; moved: boolean }>();
  const namedByMemo: LeadershipSplit["namedByMemo"] = [];
  const phantoms = new Map<string, { person: string; count: number; amount: number }>();
  const commissionSplits = new Map<string, { payee: string; count: number; amount: number }>();
  const wanted = new Set(input.months);

  if (input.payments) {
    for (const p of input.payments) {
      const byMemo = p.payee ? null : leaderFromMemo(p.memo);
      const who = leader(p.payee) ?? byMemo;
      if (p.sorting === "contractors") {
        const label = p.payee || (byMemo ? `(no name; the memo names ${byMemo.person})` : "(no name)");
        const held = payees.get(label) ?? { total: 0, person: who?.person ?? null };
        held.total += p.amount;
        payees.set(label, held);
      }
      if (isCommissionSplit(p)) {
        if (!wanted.has(p.month)) continue;
        // A commission split: revenue is already net of it, so it is counted nowhere.
        add(p.month, "contractors", -p.amount);
        const held = commissionSplits.get(p.payee) ?? { payee: p.payee, count: 0, amount: 0 };
        held.count++;
        held.amount += p.amount;
        commissionSplits.set(p.payee, held);
        continue;
      }
      if (!who || !wanted.has(p.month)) continue;
      if (byMemo) namedByMemo.push({ person: byMemo.person, date: p.date, amount: cents(p.amount) });
      const isPay = PAY_ACCOUNTS.has(p.sorting);
      const seen = byAccount.get(`${who.person}|${p.sorting}`) ?? { person: who.person, sorting: p.sorting, count: 0, amount: 0, moved: isPay };
      seen.count++;
      seen.amount += p.amount;
      byAccount.set(`${who.person}|${p.sorting}`, seen);
      if (!isPay || p.sorting === "left_off") continue;
      // Out of the account QuickBooks filed it under either way.
      add(p.month, p.sorting, -p.amount);
      const outcome = decideLeadershipPayment(p)?.outcome;
      if (outcome === "phantom") {
        // Not a real payment: neither pay nor a distribution, counted nowhere.
        const held = phantoms.get(who.person) ?? { person: who.person, count: 0, amount: 0 };
        held.count++;
        held.amount += p.amount;
        phantoms.set(who.person, held);
        continue;
      }
      if (outcome === "distribution") {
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

  // The owner's pay, from her draws: each month, the draws no bigger than
  // her monthly pay, up to that pay.
  const ownerPay: LeadershipSplit["ownerPay"] = [];
  const ownerOtherDraws = { count: 0, amount: 0 };
  const ownerItems: LeadershipSplit["ownerItems"] = [];
  const owner = LEADERSHIP.find((l) => l.person === OWNER);
  if (input.draws && owner) {
    const byMonth = new Map<string, number>();
    for (const d of input.draws) {
      if (!wanted.has(d.month)) continue;
      if (d.amount > owner.monthlyPay) {
        ownerOtherDraws.count++;
        ownerOtherDraws.amount += d.amount;
        // A round number of thousands is a distribution; a commission split is paid to the cent.
        if (d.amount % 1000 === 0) {
          distributions.push({ person: owner.person, date: d.date, amount: cents(d.amount) });
          ownerItems.push({ month: d.month, date: d.date, kind: "distributions", person: owner.person, memo: d.memo, account: d.account, amount: cents(d.amount) });
        }
      } else {
        byMonth.set(d.month, (byMonth.get(d.month) ?? 0) + d.amount);
      }
    }
    // Her counted pay each month as one entry, dated by her biggest regular draw of the month.
    const regular = (month: string) =>
      input.draws!.filter((d) => d.month === month && d.amount <= owner.monthlyPay).sort((a, b) => b.amount - a.amount)[0];
    for (const [month, n] of [...byMonth.entries()].sort()) {
      const pay = Math.min(owner.monthlyPay, n);
      if (pay <= 0) continue;
      add(month, "payroll", pay);
      ownerPay.push({ person: owner.person, month, amount: cents(pay) });
      const draw = regular(month);
      ownerItems.push({
        month,
        date: draw?.date ?? `${month}-01`,
        kind: "payroll",
        person: owner.person,
        memo: draw?.memo || "Monthly draw",
        account: draw?.account ?? "",
        amount: cents(pay),
      });
    }
  } else if (input.payments) {
    problems.push(`${OWNER}'s draws didn't come through, so her pay isn't under Payroll`);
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
    phantoms: [...phantoms.values()].map((x) => ({ ...x, amount: cents(x.amount) })),
    commissionSplits: [...commissionSplits.values()].map((x) => ({ ...x, amount: cents(x.amount) })),
    namedByMemo: namedByMemo.sort((a, b) => a.date.localeCompare(b.date)),
    byAccount: [...byAccount.values()]
      .map((a) => ({ ...a, amount: cents(a.amount) }))
      .sort((a, b) => a.person.localeCompare(b.person) || b.amount - a.amount),
    ownerPay,
    ownerItems,
    ownerOtherDraws: { count: ownerOtherDraws.count, amount: cents(ownerOtherDraws.amount) },
    contractorPayees: [...payees.entries()]
      .map(([payee, p]) => ({ payee, total: cents(p.total), person: p.person }))
      .sort((a, b) => b.total - a.total),
    problems,
  };
}
