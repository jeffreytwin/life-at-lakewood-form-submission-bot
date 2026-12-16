import { describe, it, expect } from "vitest";
import { buildExpenseItems, itemGaps, lineForPayment } from "@/lib/war-room/expense-items";
import { NAMED_DISTRIBUTIONS, PHANTOM_ENTRIES } from "@/lib/war-room/leadership";
import type { PnlPayment } from "@/lib/war-room/parse-quickbooks-detail";
import { sortingForAccount } from "@/lib/war-room/parse-quickbooks-pnl";

// Made-up payments, each filed under a QuickBooks account.
const pay = (date: string, account: string[], payee: string, amount: number, memo = "bank line"): PnlPayment => ({
  month: date.slice(0, 7),
  date,
  account,
  sorting: sortingForAccount(account),
  payee,
  memo,
  amount,
});

describe("lineForPayment", () => {
  it("follows the account for an ordinary payment", () => {
    expect(lineForPayment(pay("2026-03-04", ["Car & Truck", "Vehicle Insurance"], "Acme Insurance", 120))).toBe("auto");
    expect(lineForPayment(pay("2026-03-04", ["Meals"], "Corner Bistro", 40))).toBe("meals");
    expect(lineForPayment(pay("2026-03-04", ["Contractors"], "Pixel Studio", 750))).toBe("contractors");
  });

  it("puts leadership pay under payroll and a distribution under distributions", () => {
    expect(lineForPayment(pay("2026-03-01", ["Contractors"], "Jeffrey Example", 5000))).toBe("payroll");
    expect(lineForPayment(pay("2026-03-12", ["Contractors"], "Stephan Example", 9000))).toBe("distributions");
    expect(lineForPayment(pay(NAMED_DISTRIBUTIONS[0].date, ["Contractors"], "Jeffrey Example", 3000))).toBe("distributions");
  });

  it("sorts what is filed under marketing by who was paid", () => {
    expect(lineForPayment(pay("2026-03-05", ["Advertising & Marketing"], "Google Ads", 900))).toBe("marketing");
    expect(lineForPayment(pay("2026-03-05", ["Advertising & Marketing"], "Active Campaign Inc", 300))).toBe("software");
    expect(lineForPayment(pay("2026-03-05", ["Advertising & Marketing"], "Yard Sign Depot", 80))).toBe("misc");
  });

  it("keeps giving and taxes under their own kinds, and an entry that isn't real nowhere", () => {
    expect(lineForPayment(pay("2026-03-06", ["Charitable Contributions"], "Food Bank", 500))).toBe("charity");
    expect(lineForPayment(pay("2026-03-06", ["Taxes Paid"], "State Revenue", 900))).toBe("taxes");
    const phantom = PHANTOM_ENTRIES[0];
    expect(lineForPayment(pay(`${phantom.year}-03-01`, ["Advertising & Marketing"], "Stephan Example", phantom.amount, ""))).toBeNull();
    // An agent's commission split among the contractor payments is kept nowhere either.
    expect(lineForPayment(pay("2026-03-07", ["Contractors"], "Michael Dailey", 1234.56))).toBeNull();
    expect(lineForPayment(pay("2026-03-07", ["Contractors"], "Some Freelancer", 700))).toBe("contractors");
  });
});

describe("buildExpenseItems and itemGaps", () => {
  const payments = [
    pay("2026-03-04", ["Meals"], "Corner Bistro", 40),
    pay("2026-03-01", ["Contractors"], "Jeffrey Example", 5000),
    pay("2026-04-02", ["Meals"], "Corner Bistro", 25),
  ];
  const ownerItems = [
    { month: "2026-03", date: "2026-03-03", kind: "payroll" as const, person: "Lynn", memo: "Monthly draw", account: "Owner's Pay", amount: 5000 },
  ];

  it("lists the months asked for, oldest first, with the owner's pay among them", () => {
    const items = buildExpenseItems({ payments, ownerItems, months: ["2026-03"] });
    expect(items.map((i) => [i.date, i.line, i.payee, i.amount])).toEqual([
      ["2026-03-01", "payroll", "Jeffrey Example", 5000],
      ["2026-03-03", "payroll", "Lynn", 5000],
      ["2026-03-04", "meals", "Corner Bistro", 40],
    ]);
    expect(items[2]).toMatchObject({ account: "Meals", memo: "bank line" });
  });

  it("says where the entries and the lines don't agree", () => {
    const items = buildExpenseItems({ payments, ownerItems, months: ["2026-03"] });
    expect(
      itemGaps(items, [
        { month: "2026-03", category: "payroll", amount: 10000 },
        { month: "2026-03", category: "meals", amount: 40 },
      ]),
    ).toEqual([]);
    expect(itemGaps(items, [{ month: "2026-03", category: "payroll", amount: 10300 }])).toEqual([
      { month: "2026-03", line: "meals", entries: 40, total: 0 },
      { month: "2026-03", line: "payroll", entries: 10000, total: 10300 },
    ]);
  });
});
