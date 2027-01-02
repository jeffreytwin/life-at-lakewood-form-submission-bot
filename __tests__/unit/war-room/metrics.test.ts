import { describe, it, expect } from "vitest";
import {
  addDays,
  breakdown,
  buildBriefing,
  buildMonthMetrics,
  buildUpcomingMonths,
  closingsOutlook,
  goalProgress,
  hasClosed,
  monthLabel,
  chartMonthsInPeriod,
  monthsInPeriod,
  paceStatus,
  periodOutlook,
  periodTotals,
  shiftMonth,
  yearElapsed,
  yearElapsedThrough,
  type BookedFigures,
  type ExpenseEntry,
  type GoalProgress,
} from "@/lib/war-room/metrics";
import { monthlyMetrics } from "@/lib/war-room/sample-metrics";
import { easternMidnight } from "@/lib/war-room/store";
import { getCharacter, ALL_CHARACTER_IDS } from "@/lib/bot-characters";

// Saturday, November 7, 2026, mid-morning Eastern.
const NOW = new Date("2026-11-07T15:00:00Z");

describe("yearElapsed", () => {
  it("counts today as gone, in Eastern time", () => {
    // Nov 7 is day 311 of 365.
    expect(yearElapsed(2026, NOW)).toBeCloseTo(311 / 365, 6);
    // 11 p.m. Dec 31 Eastern is already Jan 1 in UTC: still the whole of 2026, not 2027.
    expect(yearElapsed(2026, new Date("2027-01-01T04:00:00Z"))).toBe(1);
  });

  it("is 1 for a past year and 0 for a future one", () => {
    expect(yearElapsed(2025, NOW)).toBe(1);
    expect(yearElapsed(2027, NOW)).toBe(0);
  });
});

describe("paceStatus", () => {
  it("allows a few points either side of the expected share", () => {
    expect(paceStatus(0.85, 0.85)).toBe("on_pace");
    expect(paceStatus(0.83, 0.85)).toBe("on_pace");
    expect(paceStatus(0.77, 0.85)).toBe("behind");
    expect(paceStatus(0.93, 0.85)).toBe("ahead");
  });
});

describe("sample metrics", () => {
  const months = monthlyMetrics(2026, NOW);

  it("stops at this month, scaled to the days gone", () => {
    expect(months.map((m) => m.month)).toEqual([
      "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06",
      "2026-07", "2026-08", "2026-09", "2026-10", "2026-11",
    ]);
    const nov = months[10];
    expect(nov.closings).toBe(Math.round((16 * 7) / 30));
    expect(nov.adSpend).toBeLessThan(15000);
  });

  it("has no months for a year not begun", () => {
    expect(monthlyMetrics(2027, NOW)).toEqual([]);
  });

  it("keeps profit as post-split less spending", () => {
    for (const m of months) expect(m.profit).toBe(m.postSplit - m.adSpend - m.otherExpenses);
  });
});

describe("goalProgress", () => {
  it("adds the year's months up against each target, transactions as booked contracts", () => {
    const months = monthlyMetrics(2026, NOW);
    const [tx] = goalProgress([{ metric: "transactions", target: 175, stretchTarget: null }], months, 0.5);
    const contracts = months.reduce((s, m) => s + m.contracts, 0);
    expect(contracts).not.toBe(months.reduce((s, m) => s + m.closings, 0));
    expect(tx.actual).toBe(contracts);
    expect(tx.progress).toBeCloseTo(contracts / 175);
    expect(tx.projected).toBeCloseTo(contracts / 0.5);
    expect(tx.label).toBe("Booked Contracts");
    expect(tx).not.toHaveProperty("countedThrough");
  });

  it("measures profit only through the months with expenses entered, and paces it there", () => {
    const months = monthlyMetrics(2026, NOW);
    const expected = yearElapsed(2026, NOW);
    const goals = [
      { metric: "profit" as const, target: 750000, stretchTarget: null },
      { metric: "post_split" as const, target: 1400000, stretchTarget: null },
    ];
    const [profit, post] = goalProgress(goals, months, expected, { expensesThrough: "2026-08", now: NOW });
    const throughAug = months.slice(0, 8).reduce((s, m) => s + m.profit, 0);
    expect(profit.actual).toBe(throughAug);
    expect(profit.countedThrough).toBe("2026-08");
    // Jan 1 through Aug 31 is 243 days of 365.
    expect(profit.expected).toBeCloseTo(243 / 365, 6);
    expect(profit.projected).toBeCloseTo(throughAug / (243 / 365));
    // Other goals count every month, against today.
    expect(post.actual).toBe(months.reduce((s, m) => s + m.postSplit, 0));
    expect(post.expected).toBe(expected);
    expect(post).not.toHaveProperty("countedThrough");
  });

  it("can't measure profit with no expenses entered", () => {
    const [profit] = goalProgress(
      [{ metric: "profit", target: 750000, stretchTarget: null }],
      monthlyMetrics(2026, NOW),
      0.85,
      { expensesThrough: null, now: NOW },
    );
    expect(profit).toMatchObject({ actual: 0, expected: 0, projected: 0, countedThrough: null });
  });

  it("paces through today when expenses are entered for this month", () => {
    expect(yearElapsedThrough("2026-11", NOW)).toBe(yearElapsed(2026, NOW));
    expect(yearElapsedThrough("2026-01", NOW)).toBeCloseTo(31 / 365, 6);
  });
});

describe("booked months", () => {
  const contract = (over: Partial<BookedFigures>): BookedFigures => ({
    contractMonth: "2026-01",
    closingDate: null,
    stage: "Escrow",
    leadSource: "Life At Lakewood",
    ownerName: "Sam Rivera",
    revenue: 10000,
    ownerCommission: 5000,
    ...over,
  });
  const contracts = [
    contract({}),
    contract({ revenue: 12000, ownerCommission: 7200, leadSource: "Life in Wellen Park", ownerName: "Jo Park" }),
    contract({ contractMonth: "2026-03", stage: "Closed - Won", closingDate: "2026-05-20", leadSource: null }),
    contract({ contractMonth: "2026-02", stage: "Escrow", closingDate: "2026-05-02" }),
    contract({ contractMonth: "2025-12", revenue: 99999, ownerCommission: 99999 }),
  ];
  const expenses: ExpenseEntry[] = [
    { month: "2026-01", category: "marketing", amount: 3000 },
    { month: "2026-01", category: "payroll", amount: 2000 },
    { month: "2026-01", category: "software", amount: 500 },
    { month: "2026-02", category: "misc", amount: 100 },
    { month: "2025-12", category: "misc", amount: 100 },
  ];
  const { months, expensesThrough } = buildMonthMetrics({ year: 2026, now: NOW, contracts, expenses });

  it("adds up each month's booked contracts and expenses", () => {
    expect(months).toHaveLength(11);
    expect(months[0]).toEqual({
      month: "2026-01",
      contracts: 2,
      closings: 0,
      preSplit: 22000,
      postSplit: 12200,
      adSpend: 3000,
      otherExpenses: 2500,
      profit: 12200 - 3000 - 2500,
    });
    expect(months[1]).toMatchObject({ contracts: 1, adSpend: 0, otherExpenses: 100, profit: 4900 });
    expect(months[2]).toMatchObject({ contracts: 1, preSplit: 10000 });
  });

  it("counts closings by closing date, Closed - Won only", () => {
    expect(months[4]).toMatchObject({ month: "2026-05", contracts: 0, closings: 1 });
    expect(months.reduce((s, m) => s + m.closings, 0)).toBe(1);
  });

  it("knows the last month of the year with expenses", () => {
    expect(expensesThrough).toBe("2026-02");
    expect(buildMonthMetrics({ year: 2026, now: NOW, contracts, expenses: [] }).expensesThrough).toBeNull();
    expect(monthLabel("2026-02")).toBe("Feb 2026");
  });

  it("has no months for a year not begun, and all twelve for one gone", () => {
    expect(buildMonthMetrics({ year: 2027, now: NOW, contracts, expenses }).months).toEqual([]);
    const last = buildMonthMetrics({ year: 2025, now: NOW, contracts, expenses });
    expect(last.months).toHaveLength(12);
    expect(last.months[11]).toMatchObject({ contracts: 1, preSplit: 99999, otherExpenses: 100 });
    expect(last.expensesThrough).toBe("2025-12");
  });

  it("leaves months without expenses out of profit and ROAS", () => {
    const t = periodTotals(months, "2026-02");
    expect(t.preSplit).toBe(22000 + 10000 + 10000);
    expect(t.profit).toBe(months[0].profit + months[1].profit);
    expect(t.profitThrough).toBe("2026-02");
    // ROAS is on post-split: the revenue that reaches the business.
    expect(t.roas).toBeCloseTo((months[0].postSplit + months[1].postSplit) / 3000);
    // A period wholly after the last expenses has no profit to show.
    expect(periodTotals(months.slice(5), "2026-02")).toMatchObject({ profit: null, profitThrough: null, roas: null });
    // One wholly before it is complete.
    expect(periodTotals(months.slice(0, 1), "2026-02")).toMatchObject({ profit: 6700, profitThrough: null });
  });

  it("breaks the year down by site and by salesperson, biggest post-split first", () => {
    expect(breakdown(contracts, 2026, "leadSource")).toEqual([
      { name: "Life At Lakewood", contracts: 2, preSplit: 20000, postSplit: 10000 },
      { name: "Life in Wellen Park", contracts: 1, preSplit: 12000, postSplit: 7200 },
      { name: "Not set", contracts: 1, preSplit: 10000, postSplit: 5000 },
    ]);
    expect(breakdown(contracts, 2026, "ownerName").map((r) => [r.name, r.contracts])).toEqual([
      ["Sam Rivera", 3],
      ["Jo Park", 1],
    ]);
  });
});

describe("periods", () => {
  const months = monthlyMetrics(2026, NOW);

  it("picks this month, last month, the quarter and the year", () => {
    expect(monthsInPeriod(months, "month", NOW).map((m) => m.month)).toEqual(["2026-11"]);
    expect(monthsInPeriod(months, "last_month", NOW).map((m) => m.month)).toEqual(["2026-10"]);
    expect(monthsInPeriod(months, "quarter", NOW).map((m) => m.month)).toEqual(["2026-10", "2026-11"]);
    expect(monthsInPeriod(months, "ytd", NOW)).toHaveLength(11);
    // Last quarter: the three months before this quarter's first.
    expect(monthsInPeriod(months, "last_quarter", NOW).map((m) => m.month)).toEqual(["2026-07", "2026-08", "2026-09"]);
    // A custom range: its months, whichever way round it is given, and only the ones there are.
    expect(monthsInPeriod(months, "custom", NOW, { from: "2026-03", to: "2026-05" }).map((m) => m.month)).toEqual(["2026-03", "2026-04", "2026-05"]);
    expect(monthsInPeriod(months, "custom", NOW, { from: "2026-05", to: "2026-03" }).map((m) => m.month)).toEqual(["2026-03", "2026-04", "2026-05"]);
    expect(monthsInPeriod(months, "custom", NOW, { from: "2025-11", to: "2026-02" }).map((m) => m.month)).toEqual(["2026-01", "2026-02"]);
    expect(monthsInPeriod(months, "custom", NOW, { from: "2026-06", to: "2026-06" }).map((m) => m.month)).toEqual(["2026-06"]);
    expect(monthsInPeriod(months, "custom", NOW)).toEqual([]);
    expect(shiftMonth("2026-10", -3)).toBe("2026-07");
    expect(shiftMonth("2027-01", -1)).toBe("2026-12");
    expect(shiftMonth("2026-12", 2)).toBe("2027-02");
  });

  it("has no last month in January: that's last year's numbers", () => {
    const jan = new Date("2026-01-15T15:00:00Z");
    expect(monthsInPeriod(monthlyMetrics(2026, jan), "last_month", jan)).toEqual([]);
    // With last year's months given too, last month and last quarter reach back into them.
    const jan27 = new Date("2027-01-10T15:00:00Z");
    const both = [...monthlyMetrics(2026, jan27), ...monthlyMetrics(2027, jan27)];
    expect(both).toHaveLength(13);
    expect(monthsInPeriod(both, "last_month", jan27).map((m) => m.month)).toEqual(["2026-12"]);
    expect(monthsInPeriod(both, "last_quarter", jan27).map((m) => m.month)).toEqual(["2026-10", "2026-11", "2026-12"]);
    expect(monthsInPeriod(both, "quarter", jan27).map((m) => m.month)).toEqual(["2027-01"]);
    expect(monthsInPeriod(both, "ytd", jan27).map((m) => m.month)).toEqual(["2027-01"]);
  });

  it("works out ROAS, and none with no spend", () => {
    const t = periodTotals(monthsInPeriod(months, "last_month", NOW));
    expect(t.roas).toBeCloseTo(t.postSplit / t.adSpend);
    expect(t.profitThrough).toBeNull();
    expect(periodTotals([]).roas).toBeNull();
  });
});

describe("income still expected from the closings on the calendar", () => {
  // Monday, December 21, 2026, mid-morning Eastern.
  const DEC = new Date("2026-12-21T15:00:00Z");
  const closing = (closingDate: string | null, stage: string, ownerCommission: number, contractMonth = "2026-10"): BookedFigures => ({
    contractMonth,
    closingDate,
    stage,
    leadSource: "Life At Lakewood",
    ownerName: "Ada Park",
    revenue: ownerCommission * 2,
    ownerCommission,
  });
  const closings = [
    closing("2026-12-04", "Closed - Won", 9000),
    // Dated before today and not marked closed: counted as closed all the same (Jeff, 2026-12-29).
    closing("2026-12-10", "Fully Executed Contract", 5000),
    closing("2026-12-20", "Inspection", 2000.5),
    // Today's still counts as to come.
    closing("2026-12-21", "Final Walkthrough", 4000),
    closing("2026-12-30", "Fully Executed Contract", 6000.25),
    // Closed early: income already, not expected again.
    closing("2026-12-29", " closed - won ", 7000),
    closing("2026-11-12", "Escrow", 3000),
    closing("2027-01-15", "Inspection", 8000),
    closing("2027-04-02", "Fully Executed Contract", 1000),
    closing("2027-04-28", "Inspection", 2500),
    closing("2028-01-05", "Inspection", 99999),
    closing(null, "Inspection", 55555),
  ];

  it("splits a month's closings into the ones that have closed and the ones to come, and says which closed without being marked", () => {
    // Closed: the two Closed - Won (9,000 and 7,000) and the two past their date (5,000 and 2,000.50).
    expect(closingsOutlook(closings, "2026-12", "2026-12-21")).toEqual({
      realizedIncome: 23000.5,
      expectedIncome: 10000.25,
      expectedClosings: 2,
      unmarkedIncome: 7000.5,
      unmarkedClosings: 2,
    });
    // The three add up to every closing dated in the month, as the Commission Check Schedule report has it.
    expect(23000.5 + 10000.25).toBe(9000 + 5000 + 2000.5 + 4000 + 6000.25 + 7000);
    // A month that is over has nothing to come; a month ahead has nothing closed.
    expect(closingsOutlook(closings, "2026-11", "2026-12-21")).toEqual({ realizedIncome: 3000, unmarkedIncome: 3000, unmarkedClosings: 1 });
    expect(closingsOutlook(closings, "2027-04", "2026-12-21")).toEqual({ realizedIncome: 0, expectedIncome: 3500, expectedClosings: 2 });
    // No closing dated in the month: no income, and nothing else.
    expect(closingsOutlook(closings, "2026-09", "2026-12-21")).toEqual({ realizedIncome: 0 });
  });

  it("takes a closing past its date as closed whatever its stage, and today's as still to come", () => {
    const at = (closingDate: string | null, stage: string) => hasClosed(closing(closingDate, stage, 1), "2026-12-21");
    expect(at("2026-12-20", "Fully Executed Contract")).toBe(true);
    expect(at("2026-12-21", "Final Walkthrough")).toBe(false);
    expect(at("2027-03-01", "Inspection")).toBe(false);
    // Salesforce's own word stands, whenever the date is.
    expect(at("2027-03-01", "Closed - Won")).toBe(true);
    // No date at all: only Salesforce can say.
    expect(at(null, "Inspection")).toBe(false);
    // The Estimated Close Date is the date gone by.
    expect(hasClosed({ ...closing("2027-01-05", "Inspection", 1), estimatedCloseDate: "2026-12-01" }, "2026-12-21")).toBe(true);
  });

  it("goes by the Estimated Close Date, and by the Closing Date only without one", () => {
    const estimated = (estimatedCloseDate: string | null, closingDate: string | null, ownerCommission: number): BookedFigures => ({ ...closing(closingDate, "Inspection", ownerCommission), estimatedCloseDate });
    const dated = [
      // No closing date yet: expected all the same.
      estimated("2027-02-10", null, 9000),
      // The two disagree: the estimated one says which month.
      estimated("2027-02-20", "2027-03-05", 4000),
      estimated("2027-03-15", "2027-02-25", 1000),
      // No estimated date: the closing date stands in.
      estimated(null, "2027-02-28", 500),
    ];
    expect(closingsOutlook(dated, "2027-02", "2026-12-21")).toEqual({ realizedIncome: 0, expectedIncome: 13500, expectedClosings: 3 });
    expect(closingsOutlook(dated, "2027-03", "2026-12-21")).toEqual({ realizedIncome: 0, expectedIncome: 1000, expectedClosings: 1 });
    // Closed goes by the same date.
    expect(closingsOutlook([estimated("2026-12-10", "2026-12-28", 700)], "2026-12", "2026-12-21")).toEqual({ realizedIncome: 700, unmarkedIncome: 700, unmarkedClosings: 1 });
  });

  it("puts them on the year's months, and leaves the months alone without the closings", () => {
    const { months } = buildMonthMetrics({ year: 2026, now: DEC, contracts: [], expenses: [], closings });
    expect(months).toHaveLength(12);
    expect(months[11]).toMatchObject({ month: "2026-12", closings: 0, realizedIncome: 23000.5, expectedIncome: 10000.25, expectedClosings: 2, unmarkedIncome: 7000.5, unmarkedClosings: 2 });
    expect(months[10]).toMatchObject({ month: "2026-11", realizedIncome: 3000, unmarkedClosings: 1 });
    expect(months[10].expectedIncome).toBeUndefined();
    // A month with no closing dated in it had no income.
    expect(months[8].realizedIncome).toBe(0);
    expect(months[8].unmarkedClosings).toBeUndefined();
    const plain = buildMonthMetrics({ year: 2026, now: DEC, contracts: closings, expenses: [] }).months[11];
    expect(plain.realizedIncome).toBeUndefined();
    expect(plain.expectedIncome).toBeUndefined();
    expect(plain.unmarkedClosings).toBeUndefined();
    // Closed - Won, however it is spaced or cased, is still a closing.
    expect(plain.closings).toBe(2);
  });

  it("lists the months that haven't begun, through next December, with only what is expected", () => {
    const upcoming = buildUpcomingMonths({ now: DEC, closings });
    expect(upcoming.map((m) => m.month)).toEqual(Array.from({ length: 12 }, (_, i) => `2027-${String(i + 1).padStart(2, "0")}`));
    expect(upcoming[0]).toEqual({
      month: "2027-01",
      contracts: 0,
      closings: 0,
      preSplit: 0,
      postSplit: 0,
      adSpend: 0,
      otherExpenses: 0,
      profit: 0,
      upcoming: true,
      expectedIncome: 8000,
      expectedClosings: 1,
    });
    expect(upcoming[3]).toMatchObject({ month: "2027-04", expectedIncome: 3500, expectedClosings: 2 });
    expect(upcoming[1].expectedIncome).toBeUndefined();
    // In June, the rest of this year comes first.
    const june = buildUpcomingMonths({ now: new Date("2026-06-15T15:00:00Z"), closings });
    expect(june[0].month).toBe("2026-07");
    expect(june).toHaveLength(18);
    expect(june.find((m) => m.month === "2026-12")).toMatchObject({ expectedClosings: 4, upcoming: true });
  });

  it("gives each period what it still expects, to the end of its own span", () => {
    const all = [...buildMonthMetrics({ year: 2026, now: DEC, contracts: [], expenses: [], closings }).months, ...buildUpcomingMonths({ now: DEC, closings })];
    expect(periodOutlook(all, "month", DEC)).toEqual({
      expectedIncome: 10000.25,
      expectedClosings: 2,
      expectedMonths: ["2026-12"],
      through: "2026-12-31",
      unmarkedIncome: 7000.5,
      unmarkedClosings: 2,
      unmarkedMonths: ["2026-12"],
    });
    // The quarter and the year so far end on the same day in December; what closed unmarked reaches further back.
    expect(periodOutlook(all, "quarter", DEC)).toMatchObject({ expectedClosings: 2, through: "2026-12-31", unmarkedIncome: 10000.5, unmarkedClosings: 3, unmarkedMonths: ["2026-11", "2026-12"] });
    expect(periodOutlook(all, "ytd", DEC)).toMatchObject({ expectedIncome: 10000.25, through: "2026-12-31", unmarkedClosings: 3 });
    // Last month is over: nothing to come, and what closed unmarked in it.
    expect(periodOutlook(all, "last_month", DEC)).toEqual({
      expectedIncome: 0,
      expectedClosings: 0,
      expectedMonths: [],
      through: null,
      unmarkedIncome: 3000,
      unmarkedClosings: 1,
      unmarkedMonths: ["2026-11"],
    });
    // Last quarter is over too.
    expect(periodOutlook(all, "last_quarter", DEC)).toMatchObject({ expectedIncome: 0, expectedClosings: 0, through: null });
    // A custom range that hasn't ended expects what is still to come to its last day: from today when it has begun...
    expect(periodOutlook(all, "custom", DEC, { from: "2026-11", to: "2027-01" })).toMatchObject({
      expectedIncome: 18000.25,
      expectedClosings: 3,
      expectedMonths: ["2026-12", "2027-01"],
      through: "2027-01-31",
      unmarkedClosings: 3,
    });
    // ...and from its first month when it hasn't.
    expect(periodOutlook(all, "custom", DEC, { from: "2027-04", to: "2027-06" })).toMatchObject({ expectedIncome: 3500, expectedClosings: 2, expectedMonths: ["2027-04"], through: "2027-06-30", unmarkedClosings: 0 });
    // One that is over expects nothing, and still says what closed unmarked in it.
    expect(periodOutlook(all, "custom", DEC, { from: "2026-10", to: "2026-11" })).toMatchObject({ expectedIncome: 0, through: null, unmarkedIncome: 3000, unmarkedMonths: ["2026-11"] });
    // Next year: its closings, and never the year after's.
    expect(periodOutlook(all, "next_year", DEC)).toEqual({
      expectedIncome: 11500,
      expectedClosings: 3,
      expectedMonths: ["2027-01", "2027-04"],
      through: "2027-12-31",
      unmarkedIncome: 0,
      unmarkedClosings: 0,
      unmarkedMonths: [],
    });
    expect(monthsInPeriod(all, "next_year", DEC).map((m) => m.month)).toEqual(Array.from({ length: 12 }, (_, i) => `2027-${String(i + 1).padStart(2, "0")}`));
    // The year to date stops at this month, months to come or not.
    expect(monthsInPeriod(all, "ytd", DEC)).toHaveLength(12);
    // Last year (Jeff, 2027-01-01): once the year turns, all twelve of the months just ended, and nothing of the new year.
    const JAN = new Date("2027-01-01T15:00:00Z");
    const turned = [...all.filter((m) => m.month < "2027-01"), ...buildMonthMetrics({ year: 2027, now: JAN, contracts: [], expenses: [], closings }).months];
    expect(monthsInPeriod(turned, "last_year", JAN).map((m) => m.month)).toEqual(Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`));
    expect(monthsInPeriod(turned, "ytd", JAN).map((m) => m.month)).toEqual(["2027-01"]);
    // It is over: nothing is still expected in it. Without last year's months in hand it is empty.
    expect(periodOutlook(turned, "last_year", JAN)).toMatchObject({ expectedIncome: 0, expectedClosings: 0, expectedMonths: [], through: null });
    expect(monthsInPeriod(all, "last_year", DEC)).toEqual([]);
  });

  it("draws this quarter and this year on to their end, through the months to come (Jeff, 2027-01-01)", () => {
    const JAN = new Date("2027-01-01T15:00:00Z");
    const last = buildMonthMetrics({ year: 2026, now: JAN, contracts: [], expenses: [], closings }).months;
    const all = [...last, ...buildMonthMetrics({ year: 2027, now: JAN, contracts: [], expenses: [], closings }).months, ...buildUpcomingMonths({ now: JAN, closings })];
    const drawn = (period: Parameters<typeof chartMonthsInPeriod>[1], custom?: Parameters<typeof chartMonthsInPeriod>[3]) =>
      chartMonthsInPeriod(all, period, JAN, custom).map((m) => m.month);
    // This year: January, then the eleven months that haven't begun, and nothing of the year after.
    expect(drawn("ytd")).toEqual(Array.from({ length: 12 }, (_, i) => `2027-${String(i + 1).padStart(2, "0")}`));
    const year = chartMonthsInPeriod(all, "ytd", JAN);
    expect(year[0].upcoming).toBeUndefined();
    expect(year.slice(1).every((m) => m.upcoming)).toBe(true);
    // The ones to come carry what their closings are expected to bring in, and only that.
    expect(year[3]).toMatchObject({ month: "2027-04", expectedIncome: 3500, expectedClosings: 2, postSplit: 0, adSpend: 0 });
    // This quarter: to March.
    expect(drawn("quarter")).toEqual(["2027-01", "2027-02", "2027-03"]);
    // What the tiles and the bands count is unchanged: the year so far.
    expect(monthsInPeriod(all, "ytd", JAN).map((m) => m.month)).toEqual(["2027-01"]);
    // The other periods are drawn as they were.
    expect(drawn("month")).toEqual(["2027-01"]);
    expect(drawn("last_month")).toEqual(["2026-12"]);
    expect(drawn("last_quarter")).toEqual(["2026-10", "2026-11", "2026-12"]);
    expect(drawn("last_year")).toHaveLength(12);
    expect(drawn("next_year")).toEqual(Array.from({ length: 12 }, (_, i) => `2028-${String(i + 1).padStart(2, "0")}`));
    expect(drawn("custom", { from: "2026-12", to: "2027-02" })).toEqual(["2026-12", "2027-01", "2027-02"]);
    // In December nothing of the year is still to come, and without the months to come in hand there is nothing to add.
    expect(chartMonthsInPeriod([...last, ...buildUpcomingMonths({ now: DEC, closings })], "ytd", DEC)).toHaveLength(12);
    expect(chartMonthsInPeriod(all.filter((m) => !m.upcoming), "ytd", JAN).map((m) => m.month)).toEqual(["2027-01"]);
  });

  it("counts the month in progress's expected income in realized profit, and never in the income that has closed", () => {
    const { months } = buildMonthMetrics({
      year: 2026,
      now: DEC,
      contracts: [],
      expenses: [{ month: "2026-12", category: "software", amount: 1000 }],
      closings,
    });
    // December: 23,000.50 closed, 10,000.25 still to come, 1,000 spent.
    expect(periodTotals(monthsInPeriod(months, "month", DEC), "2026-12")).toMatchObject({ realizedIncome: 23000.5, realizedExpected: 10000.25, realizedProfit: 32000.75 });
    // A month that is over expects nothing more: its closing past its date is income.
    expect(periodTotals(monthsInPeriod(months, "last_month", DEC), "2026-12")).toMatchObject({ realizedIncome: 3000, realizedExpected: 0, realizedProfit: 3000 });
    expect(periodTotals(monthsInPeriod(months, "ytd", DEC), "2026-12")).toMatchObject({ realizedIncome: 26000.5, realizedExpected: 10000.25, realizedProfit: 35000.75 });
  });

  it("looks to the end of the quarter and of the year from a month in the middle", () => {
    const MAY = new Date("2026-05-10T15:00:00Z");
    const spring = [closing("2026-05-20", "Inspection", 1000), closing("2026-06-20", "Inspection", 2000), closing("2026-09-01", "Inspection", 4000), closing("2026-05-02", "Escrow", 500)];
    const all = [...buildMonthMetrics({ year: 2026, now: MAY, contracts: [], expenses: [], closings: spring }).months, ...buildUpcomingMonths({ now: MAY, closings: spring })];
    expect(periodOutlook(all, "month", MAY)).toMatchObject({ expectedIncome: 1000, through: "2026-05-31", unmarkedIncome: 500 });
    expect(periodOutlook(all, "quarter", MAY)).toMatchObject({ expectedIncome: 3000, expectedMonths: ["2026-05", "2026-06"], through: "2026-06-30" });
    expect(periodOutlook(all, "ytd", MAY)).toMatchObject({ expectedIncome: 7000, expectedClosings: 3, through: "2026-12-31" });
    // What is expected is never part of what a period has booked or closed: only the closing of May 2 is income.
    expect(periodTotals(monthsInPeriod(all, "ytd", MAY))).toMatchObject({ postSplit: 0, realizedIncome: 500 });
    expect(periodTotals(monthsInPeriod(all, "next_year", MAY))).toMatchObject({ contracts: 0, postSplit: 0, realizedIncome: null });
  });
});

describe("buildBriefing", () => {
  const goal = (over: Partial<GoalProgress>): GoalProgress => ({
    metric: "transactions",
    label: "Booked Contracts",
    target: 175,
    stretchTarget: null,
    actual: 135,
    progress: 0.77,
    expected: 0.85,
    pace: "behind",
    projected: 158,
    ...over,
  });

  it("names the goal furthest behind", () => {
    const lines = buildBriefing({
      goals: [
        goal({}),
        goal({ metric: "profit", label: "Profit", progress: 0.6, expected: 0.85 }),
        goal({ metric: "pre_split", label: "Pre-Split Booked Revenue", progress: 0.9, pace: "ahead" }),
      ],
      leadsToday: 17,
      tasks: [],
      now: NOW,
    });
    expect(lines[0]).toEqual({ tone: "warn", text: "Profit & 1 more behind pace" });
    expect(lines[1]).toEqual({ tone: "ok", text: "17 new form submissions today" });
  });

  it("leaves out a profit goal that can't be measured yet", () => {
    const lines = buildBriefing({
      goals: [goal({ pace: "on_pace" }), goal({ metric: "profit", label: "Profit", countedThrough: null })],
      leadsToday: null,
      tasks: [],
      now: NOW,
    });
    expect(lines[0].text).toBe("All goals on pace for the year");
  });

  it("says when every goal is on pace", () => {
    const lines = buildBriefing({ goals: [goal({ pace: "on_pace" })], leadsToday: 1, tasks: [], now: NOW });
    expect(lines[0].text).toBe("All goals on pace for the year");
    expect(lines[1].text).toBe("1 new form submission today");
  });

  it("counts tasks due in the next seven days and names the next one", () => {
    const lines = buildBriefing({
      goals: [],
      leadsToday: null,
      tasks: [
        { title: "Launch YouTube pre-roll", dueDate: "2026-11-10", done: false },
        { title: "Add villages to Google Ads", dueDate: "2026-11-12", done: false },
        { title: "Stillwater exclusions", dueDate: "2026-11-18", done: false },
        { title: "Floor plan system", dueDate: "2026-11-06", done: true },
        { title: "Someday", dueDate: null, done: false },
      ],
      now: NOW,
    });
    expect(lines).toEqual([
      { tone: "warn", text: "2 tasks due this week" },
      { tone: "next", text: "Nov 10: Launch YouTube pre-roll" },
    ]);
  });

  it("puts overdue tasks first", () => {
    const lines = buildBriefing({
      goals: [],
      leadsToday: 0,
      tasks: [
        { title: "Late", dueDate: "2026-11-05", done: false },
        { title: "Today", dueDate: "2026-11-07", done: false },
      ],
      now: NOW,
    });
    expect(lines).toEqual([
      { tone: "next", text: "No form submissions yet today" },
      { tone: "danger", text: "1 task overdue, 1 more this week" },
      { tone: "next", text: "Due today: Today" },
    ]);
  });
});

describe("dates", () => {
  it("adds days across a month end", () => {
    expect(addDays("2026-11-28", 6)).toBe("2026-12-04");
  });

  it("finds midnight Eastern in both halves of the year, and on the clock-change day", () => {
    expect(easternMidnight("2026-10-31")).toBe("2026-10-31T04:00:00.000Z"); // EDT
    expect(easternMidnight("2026-11-01")).toBe("2026-11-01T04:00:00.000Z"); // clocks fall back at 2 a.m.
    expect(easternMidnight("2026-11-07")).toBe("2026-11-07T05:00:00.000Z"); // EST
    expect(easternMidnight("2026-03-08")).toBe("2026-03-08T05:00:00.000Z"); // clocks spring ahead at 2 a.m.
    expect(easternMidnight("2026-03-09")).toBe("2026-03-09T04:00:00.000Z"); // EDT
  });
});

describe.each(ALL_CHARACTER_IDS)("%s on a finished War Room task", (id) => {
  it("names the task", () => {
    const msg = getCharacter(id).getMessage({ type: "war_room_task_done", leadName: "Launch YouTube pre-roll" });
    expect(msg).toContain("Launch YouTube pre-roll");
  });
});
