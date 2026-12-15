import { describe, it, expect } from "vitest";
import type { ExpenseEntry } from "@/lib/war-room/metrics";
import { sortMarketingByPayee, sortingForMarketingPayee } from "@/lib/war-room/payee-sorting";

// Made-up payments in the Advertising & Marketing account.
const pay = (date: string, payee: string, amount: number, memo = "") => ({
  month: date.slice(0, 7),
  date,
  account: ["Advertising & Marketing"],
  sorting: "marketing" as const,
  payee,
  memo,
  amount,
});

describe("sortingForMarketingPayee", () => {
  it("keeps the ad platforms under marketing", () => {
    for (const name of ["Google Ads", "Microsoft Ads", "Facebook", "FACEBK *ADS", "Meta Platforms", "Bing Ads"]) {
      expect(sortingForMarketingPayee(name)).toEqual({ to: "marketing", known: true });
    }
  });

  it("sends software, meals and recruiting where they belong", () => {
    expect(sortingForMarketingPayee("Active Campaign Inc").to).toBe("software");
    expect(sortingForMarketingPayee("Google Workspace").to).toBe("software");
    expect(sortingForMarketingPayee("Microsoft 365").to).toBe("software");
    expect(sortingForMarketingPayee("Corner Bistro").to).toBe("meals");
    expect(sortingForMarketingPayee("LinkedIn").to).toBe("recruitment");
  });

  it("knows the payees Jeff sorted himself", () => {
    expect(sortingForMarketingPayee("Tickets On Sale").to).toBe("gifts");
    expect(sortingForMarketingPayee("Crate & Barrel").to).toBe("gifts");
    expect(sortingForMarketingPayee("Total Wine & More").to).toBe("gifts");
    expect(sortingForMarketingPayee("CB Listing Concierge").to).toBe("real_estate");
    expect(sortingForMarketingPayee("PIXA").to).toBe("software");
    expect(sortingForMarketingPayee("SnapHouss").to).toBe("meals");
    // Yard signs are marketing, though not an ad platform.
    expect(sortingForMarketingPayee("Signs 4R Times")).toEqual({ to: "marketing", known: true });
  });

  it("puts a payee it doesn't know under misc, and says it didn't know", () => {
    expect(sortingForMarketingPayee("Yard Sign Depot")).toEqual({ to: "misc", known: false });
  });

  it("goes by the memo when there is no name", () => {
    expect(sortingForMarketingPayee("", "GOOGLE *ADS 123").to).toBe("marketing");
    expect(sortingForMarketingPayee("", "").to).toBe("misc");
  });
});

describe("sortMarketingByPayee", () => {
  const expenses: ExpenseEntry[] = [
    { month: "2026-01", category: "marketing", amount: 30000 },
    { month: "2026-01", category: "software", amount: 1000 },
    { month: "2026-02", category: "marketing", amount: 20000 },
  ];
  const payments = [
    pay("2026-01-05", "Google Ads", 20000),
    pay("2026-01-09", "Active Campaign Inc", 9000),
    pay("2026-01-12", "Corner Bistro", 300),
    pay("2026-01-15", "Yard Sign Depot", 700),
    pay("2026-02-05", "Google Ads", 18000),
    pay("2026-02-08", "Stephan Example", 2000),
    // A contractor payment is not this account's business.
    { ...pay("2026-01-20", "Active Campaign Inc", 50), sorting: "contractors" as const, account: ["Contractors"] },
  ];
  const amount = (list: ExpenseEntry[], month: string, category: string) => list.find((e) => e.month === month && e.category === category)?.amount;

  it("leaves only the ad platforms under marketing and never changes the total", () => {
    const sorted = sortMarketingByPayee({ expenses, payments, months: ["2026-01", "2026-02"], skip: (p) => /stephan/i.test(p.payee) });
    expect(amount(sorted.expenses, "2026-01", "marketing")).toBe(20000);
    expect(amount(sorted.expenses, "2026-01", "software")).toBe(1000 + 9000);
    expect(amount(sorted.expenses, "2026-01", "meals")).toBe(300);
    expect(amount(sorted.expenses, "2026-01", "misc")).toBe(700);
    // The payment something else deals with is left alone.
    expect(amount(sorted.expenses, "2026-02", "marketing")).toBe(20000);
    const total = (list: ExpenseEntry[]) => list.reduce((s, e) => s + e.amount, 0);
    expect(total(sorted.expenses)).toBe(total(expenses));
    expect(sorted.moved).toEqual([
      { to: "software", amount: 9000 },
      { to: "misc", amount: 700 },
      { to: "meals", amount: 300 },
    ]);
    expect(sorted.payees[0]).toEqual({ payee: "Google Ads", total: 38000, to: "marketing", known: true });
    expect(sorted.payees.find((p) => p.payee === "Yard Sign Depot")).toEqual({ payee: "Yard Sign Depot", total: 700, to: "misc", known: false });
  });

  it("re-sorts nothing without the payment detail, or outside the months asked for", () => {
    const inOrder = (list: ExpenseEntry[]) => [...list].sort((x, y) => `${x.month}${x.category}`.localeCompare(`${y.month}${y.category}`));
    expect(inOrder(sortMarketingByPayee({ expenses, payments: null, months: ["2026-01"] }).expenses)).toEqual(inOrder(expenses));
    expect(amount(sortMarketingByPayee({ expenses, payments, months: ["2026-02"] }).expenses, "2026-01", "marketing")).toBe(30000);
  });
});
