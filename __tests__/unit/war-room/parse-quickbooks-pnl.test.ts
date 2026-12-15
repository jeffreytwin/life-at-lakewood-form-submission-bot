import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseQuickbooksPnl } from "@/lib/war-room/parse-quickbooks-pnl";

const report = () =>
  JSON.parse(readFileSync(path.resolve(__dirname, "../../fixtures/war-room/quickbooks-profit-and-loss.json"), "utf8"));

/** The report's Expenses section. */
const expensesOf = (r: ReturnType<typeof report>) => r.Rows.Row.find((s: { group?: string }) => s.group === "Expenses");

const amount = (parsed: ReturnType<typeof parseQuickbooksPnl>, month: string, category: string) =>
  parsed.expenses.find((e) => e.month === month && e.category === category)?.amount;

describe("parseQuickbooksPnl", () => {
  it("sorts each account into its category, month by month", () => {
    const parsed = parseQuickbooksPnl(report());
    expect(parsed.error).toBeNull();
    expect(parsed.months).toEqual(["2026-01", "2026-02", "2026-03"]);
    expect(amount(parsed, "2026-01", "marketing")).toBe(30000.1);
    expect(amount(parsed, "2026-01", "software")).toBe(3600.25);
    expect(amount(parsed, "2026-01", "contractors")).toBe(18000);
    expect(amount(parsed, "2026-01", "travel")).toBe(800);
    // Ask My Accountant, bank charges, legal, and a utilities refund.
    expect(amount(parsed, "2026-01", "misc")).toBe(985);
    // Meals are their own line, not travel.
    expect(amount(parsed, "2026-02", "meals")).toBe(55.96);
    expect(amount(parsed, "2026-02", "travel")).toBeUndefined();
    expect(parsed.unmapped).toEqual([]);
    expect(parsed.problems).toEqual([]);
  });

  it("gives a sub-account its parent's category, with the parent's own amounts", () => {
    const parsed = parseQuickbooksPnl(report());
    // Car & Truck: repairs and vehicle insurance.
    expect(amount(parsed, "2026-01", "auto")).toBe(650.5);
    // Insurance of its own, dental and health.
    expect(amount(parsed, "2026-01", "payroll")).toBe(570);
    expect(parsed.accounts.find((a) => a.account === "Car & Truck: Vehicle Insurance")?.sorting).toBe("auto");
  });

  it("keeps a month's refund as a negative", () => {
    const parsed = parseQuickbooksPnl(report());
    expect(amount(parsed, "2026-02", "auto")).toBe(-3145.57);
  });

  it("leaves taxes and charitable contributions off, and nothing is closing gifts", () => {
    const parsed = parseQuickbooksPnl(report());
    const leftOff = parsed.accounts.filter((a) => a.sorting === "left_off");
    expect(leftOff.map((a) => a.account).sort()).toEqual(["Charitable Contributions", "Taxes & Licenses", "Taxes Paid"]);
    expect(parsed.expenses.some((e) => e.category === "gifts" || e.category === "charity")).toBe(false);
    // What is left off is kept by month, as giving or taxes, to be shown apart from expenses.
    expect(parsed.leftOff.filter((l) => l.month === "2026-01")).toEqual([
      { month: "2026-01", kind: "charity", amount: 5000 },
      { month: "2026-01", kind: "taxes", amount: 9100 },
    ]);
    // What is sorted is QuickBooks' total less the taxes (9,100) and the giving (5,000).
    const january = parsed.expenses.filter((e) => e.month === "2026-01").reduce((s, e) => s + e.amount, 0);
    expect(Math.round(january * 100)).toBe(Math.round((68705.85 - 9100 - 5000) * 100));
  });

  it("has no amounts for a month with nothing in QuickBooks yet", () => {
    const parsed = parseQuickbooksPnl(report());
    expect(parsed.expenses.some((e) => e.month === "2026-03")).toBe(false);
  });

  it("counts an account it doesn't know under Misc and says so", () => {
    const r = report();
    const expenses = expensesOf(r);
    expenses.Rows.Row.push({
      ColData: [{ value: "Drone Rentals", id: "99" }, { value: "40.00" }, { value: "" }, { value: "" }, { value: "40.00" }],
      type: "Data",
    });
    expenses.Summary.ColData[1].value = "68745.85";
    const parsed = parseQuickbooksPnl(r);
    expect(parsed.error).toBeNull();
    expect(amount(parsed, "2026-01", "misc")).toBe(1025);
    expect(parsed.unmapped).toEqual(["Drone Rentals"]);
    expect(parsed.problems.join(" ")).toContain("Drone Rentals");
  });

  it("refuses a report whose accounts don't add up to QuickBooks' total", () => {
    const r = report();
    expensesOf(r).Summary.ColData[1].value = "70000.00";
    const parsed = parseQuickbooksPnl(r);
    expect(parsed.error).toContain("2026-01");
    expect(parsed.expenses).toEqual([]);
  });

  it("refuses a report that isn't broken out by month", () => {
    const r = report();
    r.Columns.Column = [
      r.Columns.Column[0],
      {
        ColTitle: "Total",
        ColType: "Money",
        MetaData: [
          { Name: "StartDate", Value: "2026-01-01" },
          { Name: "EndDate", Value: "2026-12-15" },
        ],
      },
    ];
    expect(parseQuickbooksPnl(r).error).toContain("summarize_column_by=Month");
  });

  it("reads month columns from their titles when the dates are missing", () => {
    const r = report();
    for (const c of r.Columns.Column) delete c.MetaData;
    const parsed = parseQuickbooksPnl(r);
    expect(parsed.error).toBeNull();
    expect(parsed.months).toEqual(["2026-01", "2026-02", "2026-03"]);
    expect(amount(parsed, "2026-01", "marketing")).toBe(30000.1);
  });

  it("finds the report as text inside a Zap's envelope", () => {
    const parsed = parseQuickbooksPnl({ response: { status: 200, body: JSON.stringify(report()) } });
    expect(parsed.error).toBeNull();
    expect(amount(parsed, "2026-01", "marketing")).toBe(30000.1);
  });

  it("refuses something that isn't the report", () => {
    expect(parseQuickbooksPnl({ Fault: { Error: [{ Message: "AuthenticationFailed" }] } }).error).toContain("No QuickBooks");
    const r = report();
    r.Rows.Row = r.Rows.Row.filter((s: { group?: string }) => s.group !== "Expenses");
    expect(parseQuickbooksPnl(r).error).toContain("no Expenses section");
  });

  it("notes cost of goods sold without counting it", () => {
    const r = report();
    r.Rows.Row.splice(1, 0, {
      Header: { ColData: [{ value: "Cost of Goods Sold" }] },
      Rows: { Row: [{ ColData: [{ value: "Agent Splits" }, { value: "500.00" }, { value: "" }, { value: "" }, { value: "500.00" }], type: "Data" }] },
      Summary: { ColData: [{ value: "Total Cost of Goods Sold" }, { value: "500.00" }, { value: "" }, { value: "" }, { value: "500.00" }] },
      type: "Section",
      group: "COGS",
    });
    const parsed = parseQuickbooksPnl(r);
    expect(parsed.error).toBeNull();
    expect(parsed.problems.join(" ")).toContain("Cost of Goods Sold");
    expect(amount(parsed, "2026-01", "misc")).toBe(985);
  });
});

describe("parseQuickbooksPnl income", () => {
  it("takes QuickBooks' total income for each month that has any", () => {
    const parsed = parseQuickbooksPnl(report());
    expect(parsed.income).toEqual([
      { month: "2026-01", amount: 90000 },
      { month: "2026-02", amount: 85000 },
    ]);
  });

  it("adds other income to it", () => {
    const r = report();
    r.Rows.Row.push({
      Header: { ColData: [{ value: "Other Income" }] },
      Rows: { Row: [{ ColData: [{ value: "Interest Earned" }, { value: "12.50" }, { value: "" }, { value: "" }, { value: "12.50" }], type: "Data" }] },
      Summary: { ColData: [{ value: "Total Other Income" }, { value: "12.50" }, { value: "" }, { value: "" }, { value: "12.50" }] },
      type: "Section",
      group: "OtherIncome",
    });
    expect(parseQuickbooksPnl(r).income[0]).toEqual({ month: "2026-01", amount: 90012.5 });
  });
});
