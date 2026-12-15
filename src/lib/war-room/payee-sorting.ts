/**
 * QuickBooks files more than ads under Advertising & Marketing: the email
 * tool, a meal, yard signs. The War Room's Marketing line is ad spend, so
 * (Jeff, 2026-12-15) what is in that account is sorted by who was paid:
 * the ad platforms stay, and everything else goes to the category it
 * belongs in. A payee no rule knows goes to Misc and is listed in the
 * pull's response, so it can be given a rule.
 *
 * Only that one account is re-sorted, and only between categories: the
 * total never changes. Payments to the leadership team are left to
 * leadership.ts.
 */

import type { ExpenseCategory, ExpenseEntry } from "./metrics";
import type { PnlPayment } from "./parse-quickbooks-detail";

/** Tried in order; the first that matches the payee wins. */
const PAYEE_RULES: { to: ExpenseCategory; payee: RegExp }[] = [
  // Software from the same companies that sell ads.
  { to: "software", payee: /google\s*(workspace|gsuite|g\s*suite|one|cloud|storage|domains|voice)|microsoft\s*(365|office|azure)|\bmsft\b/i },
  // The ad platforms: what the Marketing line is for.
  { to: "marketing", payee: /\b(google|adwords|microsoft|bing|facebook|facebk|meta|instagram)\b/i },
  {
    to: "software",
    payee: /active\s*campaign|salesforce|\bwix\b|zapier|adobe|canva|mailchimp|hubspot|semrush|openai|anthropic|twilio|callrail|godaddy|dropbox|zoom|slack|calendly|docusign|norton|shutterstock|github|foursquare/i,
  },
  { to: "recruitment", payee: /linkedin|indeed|ziprecruiter/i },
  // Meals sit with travel on the War Room.
  {
    to: "travel",
    payee: /osteria|bistro|grill|caf[eé]|coffee|restaurant|pizz|kitchen|steak|sushi|taco|burger|diner|bakery|brew|tavern|cantina|eatery|doordash|uber\s*eats|grubhub|starbucks|bagel|fish\s*camp/i,
  },
];

/** Where a payment in the marketing account goes, by its payee (or its memo when it has no name). */
export function sortingForMarketingPayee(payee: string, memo?: string): { to: ExpenseCategory; known: boolean } {
  const who = payee || memo || "";
  const rule = PAYEE_RULES.find((r) => r.payee.test(who));
  return rule ? { to: rule.to, known: true } : { to: "misc", known: false };
}

export interface MarketingSort {
  expenses: ExpenseEntry[];
  /** Everyone paid from the account, biggest first, and where each went */
  payees: { payee: string; total: number; to: ExpenseCategory; known: boolean }[];
  /** What left Marketing, by where it went */
  moved: { to: ExpenseCategory; amount: number }[];
}

const cents = (n: number) => Math.round(n * 100) / 100;

/**
 * `payments` from the detail report (null: nothing is re-sorted). `skip`
 * says which payments something else has already dealt with. Only
 * `months` are touched.
 */
export function sortMarketingByPayee(input: {
  expenses: ExpenseEntry[];
  payments: PnlPayment[] | null;
  months: string[];
  skip?: (p: PnlPayment) => boolean;
}): MarketingSort {
  const amounts = new Map(input.expenses.map((e) => [`${e.month}|${e.category}`, e.amount]));
  const add = (month: string, category: ExpenseCategory, n: number) =>
    amounts.set(`${month}|${category}`, (amounts.get(`${month}|${category}`) ?? 0) + n);
  const wanted = new Set(input.months);
  const payees = new Map<string, { total: number; to: ExpenseCategory; known: boolean }>();
  const moved = new Map<ExpenseCategory, number>();

  for (const p of input.payments ?? []) {
    if (p.sorting !== "marketing" || !wanted.has(p.month) || input.skip?.(p)) continue;
    const { to, known } = sortingForMarketingPayee(p.payee, p.memo);
    const label = p.payee || "(no name)";
    const held = payees.get(`${label}|${to}`) ?? { total: 0, to, known };
    held.total += p.amount;
    payees.set(`${label}|${to}`, held);
    if (to === "marketing") continue;
    add(p.month, "marketing", -p.amount);
    add(p.month, to, p.amount);
    moved.set(to, (moved.get(to) ?? 0) + p.amount);
  }

  const expenses: ExpenseEntry[] = [];
  for (const [key, n] of amounts) {
    const [month, category] = key.split("|") as [string, ExpenseCategory];
    const amount = cents(n);
    if (amount !== 0) expenses.push({ month, category, amount });
  }
  expenses.sort((a, b) => a.month.localeCompare(b.month) || a.category.localeCompare(b.category));

  return {
    expenses,
    payees: [...payees.entries()]
      .map(([key, p]) => ({ payee: key.slice(0, key.lastIndexOf("|")), total: cents(p.total), to: p.to, known: p.known }))
      .sort((a, b) => b.total - a.total),
    moved: [...moved.entries()].map(([to, amount]) => ({ to, amount: cents(amount) })).sort((a, b) => b.amount - a.amount),
  };
}
