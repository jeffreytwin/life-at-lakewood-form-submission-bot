import { describe, it, expect } from "vitest";
import {
  buildMonthMetrics,
  goalProgress,
  monthRangeLabel,
  periodTotals,
  EXPENSE_ESTIMATES,
  projectExpenses,
  shownExpenses,
  type ExpenseCategory,
  type ExpenseEntry,
} from "@/lib/war-room/metrics";

const NOW = new Date("2026-12-15T15:00:00Z");

/** One amount per month from January on, for a category. */
const series = (category: ExpenseCategory, amounts: number[], year = 2026): ExpenseEntry[] =>
  amounts.map((amount, i) => ({ month: `${year}-${String(i + 1).padStart(2, "0")}`, category, amount }));

// Made-up figures in the shape that prompted this (Dec 15, 2026): a year of steady
// spending, with marketing falling away from October because the books are behind.
const MARKETING = [45000, 38000, 40000, 39500, 39000, 37000, 40500, 44000, 40000, 7500, 8500, 5500];
const SOFTWARE = [4000, 2200, 4500, 4100, 2700, 4400, 4300, 4200, 5500, 4300, 3600, 100];
const CONTRACTORS = [20000, 14800, 15600, 14700, 16900, 40500, 14800, 15200, 15500, 14000, 14500, 21000];
// December has no payroll row at all.
const PAYROLL = [320, 320, 320, 360, 580, 360, 360, 360, 365, 368, 368];
const CHARITY = [4000, 1000, 1500, 2800, 0, 35000, 16000, 0, 10000, 0, 7000, 0];
const TRAVEL = [1600, 95, -160, 2500, 1100, 130, 1400, 300, -190, 395, 205, -250];

const REAL: ExpenseEntry[] = [
  ...series("marketing", MARKETING),
  ...series("software", SOFTWARE),
  ...series("contractors", CONTRACTORS),
  ...series("payroll", PAYROLL),
  ...series("charity", CHARITY).filter((e) => e.amount !== 0),
  ...series("travel", TRAVEL),
];

const key = (p: { month: string; category: string }) => `${p.month} ${p.category}`;

describe("projectExpenses", () => {
  const { expenses, projections } = projectExpenses({ year: 2026, now: NOW, expenses: REAL });
  const find = (month: string, category: string) => projections.find((p) => p.month === month && p.category === category);

  it("estimates marketing for the months QuickBooks is behind, at the usual figure", () => {
    // The middle of July, August and September.
    expect(find("2026-10", "marketing")).toEqual({ month: "2026-10", category: "marketing", actual: 7500, estimate: 40500 });
    expect(find("2026-11", "marketing")?.estimate).toBe(40500);
  });

  it("estimates the month in progress whole, whatever share of it has gone", () => {
    // December 15: the usual figure for all of December, not 15 days of it.
    expect(find("2026-12", "marketing")).toEqual({ month: "2026-12", category: "marketing", actual: 5500, estimate: 40500, wholeMonth: true });
    // Software's October and November stood, so December goes by September to November.
    expect(find("2026-12", "software")).toMatchObject({ actual: 100, estimate: 4300, wholeMonth: true });
    // No payroll row at all for December is a figure of nothing.
    expect(find("2026-12", "payroll")).toMatchObject({ actual: 0, estimate: 368, wholeMonth: true });
    // A month that is over is only what QuickBooks is behind on.
    expect(find("2026-10", "marketing")).not.toHaveProperty("wholeMonth");
    // The same on the 1st and on the 31st.
    for (const day of ["2026-12-01T15:00:00Z", "2026-12-31T15:00:00Z"]) {
      const out = projectExpenses({ year: 2026, now: new Date(day), expenses: REAL }).projections;
      expect(out.find((p) => p.month === "2026-12" && p.category === "marketing")?.estimate).toBe(40500);
    }
  });

  it("counts the month in progress at the usual figure until what is entered comes within a tenth of it", () => {
    // Most of the way there on the 15th: still the whole month's figure, the rest of it expected.
    const most = series("software", [4000, 4000, 4000, 4000, 4000, 4000, 4000, 4000, 4000, 4000, 4000, 3500]);
    expect(projectExpenses({ year: 2026, now: NOW, expenses: most }).projections).toEqual([
      { month: "2026-12", category: "software", actual: 3500, estimate: 4000, wholeMonth: true },
    ]);
    // Within a tenth of the usual figure, at it, or past it: what QuickBooks has.
    for (const december of [3600, 4000, 5200]) {
      const there = series("software", [4000, 4000, 4000, 4000, 4000, 4000, 4000, 4000, 4000, 4000, 4000, december]);
      expect(projectExpenses({ year: 2026, now: NOW, expenses: there }).projections).toEqual([]);
    }
    // A month that is over needs to be far below usual: 3,900 of 4,000 in November is November.
    const over = series("software", [4000, 4000, 4000, 4000, 4000, 4000, 4000, 4000, 4000, 4000, 3900, 4000]);
    expect(projectExpenses({ year: 2026, now: NOW, expenses: over }).projections).toEqual([]);
  });

  it("leaves everything else as QuickBooks has it", () => {
    expect(projections.map(key)).toEqual([
      "2026-10 marketing",
      "2026-11 marketing",
      "2026-12 marketing",
      "2026-12 software",
      "2026-12 payroll",
    ]);
    // Contractors ran at its usual figure, and December's is already above it.
    expect(expenses.find((e) => e.month === "2026-12" && e.category === "contractors")?.amount).toBe(21000);
    // Charity and travel come and go: never estimated.
    expect(expenses.find((e) => e.month === "2026-10" && e.category === "travel")?.amount).toBe(395);
    expect(expenses.some((e) => e.month === "2026-10" && e.category === "charity")).toBe(false);
  });

  it("hands back the year's expenses with the estimates in place", () => {
    expect(expenses.find((e) => e.month === "2026-10" && e.category === "marketing")?.amount).toBe(40500);
    expect(expenses.find((e) => e.month === "2026-09" && e.category === "marketing")?.amount).toBe(40000);
    expect(expenses.filter((e) => e.month === "2026-10" && e.category === "marketing")).toHaveLength(1);
    // The payroll estimate is a row QuickBooks didn't have.
    expect(expenses.some((e) => e.month === "2026-12" && e.category === "payroll")).toBe(true);
  });

  it("isn't thrown by a one-off spike in the months it goes by", () => {
    // June's contractors spiked; July is judged against the middle figure, not the average.
    const spiky = [...series("contractors", [15000, 15000, 15000, 15000, 15000, 40540, 12000, 15000, 15000, 15000, 15000, 8000])];
    const out = projectExpenses({ year: 2026, now: NOW, expenses: spiky });
    expect(out.projections).toEqual([]);
  });

  it("leaves a dip months ago alone: the books since were complete", () => {
    const dip = series("marketing", [40000, 40000, 40000, 5000, 40000, 40000, 40000, 40000, 40000, 40000, 40000, 20000]);
    // April stands; only the month in progress is estimated, to its end.
    expect(projectExpenses({ year: 2026, now: NOW, expenses: dip }).projections.map(key)).toEqual(["2026-12 marketing"]);
    // The same dip right before the current month is the books being behind.
    const behind = series("marketing", [40000, 40000, 40000, 40000, 40000, 40000, 40000, 40000, 40000, 40000, 5000, 20000]);
    expect(projectExpenses({ year: 2026, now: NOW, expenses: behind }).projections.map(key)).toEqual(["2026-11 marketing", "2026-12 marketing"]);
  });

  it("goes back past estimated months for the usual figure", () => {
    // November is judged against July to September, not against October's low figure.
    expect(find("2026-11", "marketing")?.estimate).toBe(40500);
  });

  it("estimates only the rest of the month in progress once the books have caught up", () => {
    const caughtUp = REAL.map((e) =>
      e.category === "marketing" && e.month >= "2026-10" ? { ...e, amount: e.month === "2026-12" ? 19000 : 41000 } : e,
    ).map((e) => (e.category === "software" && e.month === "2026-12" ? { ...e, amount: 2100 } : e));
    caughtUp.push({ month: "2026-12", category: "payroll", amount: 180 });
    const out = projectExpenses({ year: 2026, now: NOW, expenses: caughtUp });
    // October and November stand as entered; December is half in, and counts whole.
    expect(out.projections).toEqual([
      { month: "2026-12", category: "marketing", actual: 19000, estimate: 41000, wholeMonth: true },
      { month: "2026-12", category: "software", actual: 2100, estimate: 4300, wholeMonth: true },
      { month: "2026-12", category: "payroll", actual: 180, estimate: 368, wholeMonth: true },
    ]);
    expect(out.expenses).toHaveLength(caughtUp.length);
    // With December at its usual figures, nothing is estimated at all.
    const whole = caughtUp.map((e) =>
      e.month !== "2026-12" ? e : e.category === "marketing" ? { ...e, amount: 41000 } : e.category === "software" ? { ...e, amount: 4300 } : e.category === "payroll" ? { ...e, amount: 368 } : e,
    );
    expect(projectExpenses({ year: 2026, now: NOW, expenses: whole }).projections).toEqual([]);
  });

  it("needs two earlier months to go by", () => {
    const feb = new Date("2026-02-20T15:00:00Z");
    const early = series("marketing", [40000, 1000]);
    expect(projectExpenses({ year: 2026, now: feb, expenses: early }).projections).toEqual([]);
    // With last year's months as history there is something to go by.
    const history = series("marketing", [0, 0, 0, 0, 0, 0, 0, 0, 0, 40000, 41000, 42000], 2025).slice(9);
    const out = projectExpenses({ year: 2026, now: feb, expenses: early, history });
    expect(out.projections.map(key)).toEqual(["2026-02 marketing"]);
    // The middle of December, November and January, for the whole of February.
    expect(out.projections[0].estimate).toBe(41000);
  });

  it("estimates a month QuickBooks has nothing for yet", () => {
    const none = series("marketing", [40000, 40000, 40000, 40000, 40000, 40000, 40000, 40000, 40000, 40000]);
    const out = projectExpenses({ year: 2026, now: NOW, expenses: none });
    expect(out.projections.map(key)).toEqual(["2026-11 marketing", "2026-12 marketing"]);
    expect(out.projections[0]).toMatchObject({ actual: 0, estimate: 40000 });
  });

  it("shows QuickBooks' own figures, with nothing estimated, while estimates are off", () => {
    // Off since Jeff asked for every estimated expense to come out (2027-01-01).
    expect(EXPENSE_ESTIMATES).toBe(false);
    const shown = shownExpenses({ year: 2026, now: NOW, expenses: REAL });
    expect(shown.projections).toEqual([]);
    expect(shown.expenses).toEqual(REAL);
    // The month in progress is left as entered too: December's marketing is what the books hold.
    expect(shown.expenses.find((e) => e.month === "2026-12" && e.category === "marketing")?.amount).toBe(5500);
    // Another year's rows are never among them.
    const mixed = [...REAL, ...series("marketing", [100], 2025)];
    expect(shownExpenses({ year: 2026, now: NOW, expenses: mixed }).expenses).toEqual(REAL);
    // Turned back on, it is projectExpenses.
    expect(shownExpenses({ year: 2026, now: NOW, expenses: REAL }, true)).toEqual(projectExpenses({ year: 2026, now: NOW, expenses: REAL }));
  });

  it("leaves a year before last as it stands", () => {
    expect(projectExpenses({ year: 2025, now: new Date("2027-01-01T15:00:00Z"), expenses: series("marketing", MARKETING, 2025) }).projections).toEqual([]);
  });

  it("keeps the estimates of the year just ended while its last months are behind", () => {
    // New Year's Day: 2026 is over, and its books still stop short from October.
    const jan = new Date("2027-01-01T15:00:00Z");
    const out = projectExpenses({ year: 2026, now: jan, expenses: REAL });
    expect(out.projections.map(key)).toEqual(["2026-10 marketing", "2026-11 marketing", "2026-12 marketing", "2026-12 software", "2026-12 payroll"]);
    // Every one of them a month that is over: none is carried to a month's end.
    expect(out.projections.every((p) => p.wholeMonth === undefined)).toBe(true);
    // The usual figure, the middle of July to September.
    expect(out.projections[0]).toMatchObject({ actual: 7500, estimate: 40500 });
    expect(out.expenses.find((e) => e.month === "2026-12" && e.category === "marketing")?.amount).toBe(40500);
    // With the ad accounts' own spend, marketing is that and the usual rest of it.
    const ads = MARKETING.map((_, i) => ({ month: `2026-${String(i + 1).padStart(2, "0")}`, cost: 30000 }));
    const withAds = projectExpenses({ year: 2026, now: jan, expenses: REAL, adSpend: ads });
    expect(withAds.projections.find((p) => p.month === "2026-12" && p.category === "marketing")).toMatchObject({ estimate: 40500, adSpend: 30000 });
  });

  it("estimates nothing in the year just ended once its December is complete", () => {
    const jan = new Date("2027-01-01T15:00:00Z");
    // October and November dipped, and December came back: the dip was real and the books are done.
    const done = series("marketing", [45000, 38000, 40000, 39500, 39000, 37000, 40500, 44000, 40000, 7500, 8500, 41000]);
    const out = projectExpenses({ year: 2026, now: jan, expenses: done });
    expect(out.projections).toEqual([]);
    expect(out.expenses).toEqual(done);
  });

  it("doesn't count a month with no data as a usual month of nothing", () => {
    // QuickBooks data begins in October: September and before aren't months of zero.
    const late: ExpenseEntry[] = [
      { month: "2026-10", category: "marketing", amount: 40000 },
      { month: "2026-11", category: "marketing", amount: 41000 },
      { month: "2026-12", category: "marketing", amount: 2000 },
    ];
    const out = projectExpenses({ year: 2026, now: NOW, expenses: late });
    expect(out.projections.map(key)).toEqual(["2026-12 marketing"]);
    expect(out.projections[0].estimate).toBe(40500);
  });
});

describe("projected expenses in the month figures", () => {
  const { expenses, projections } = projectExpenses({ year: 2026, now: NOW, expenses: REAL });
  const { months, expensesThrough } = buildMonthMetrics({ year: 2026, now: NOW, contracts: [], expenses, projections });

  it("says how much of a month's spending is an estimate", () => {
    const oct = months[9];
    expect(oct.adSpend).toBe(40500);
    expect(oct.projectedAdSpend).toBe(33000);
    expect(oct.projectedExpenses).toBe(33000);
    // December: marketing, software and payroll.
    expect(months[11].projectedExpenses).toBeGreaterThan(months[11].projectedAdSpend!);
    // A month with nothing estimated carries no such figure.
    expect(months[8]).not.toHaveProperty("projectedExpenses");
    expect(expensesThrough).toBe("2026-12");
  });

  it("adds the estimates up over a period and names the months", () => {
    const ytd = periodTotals(months, expensesThrough);
    expect(ytd.projectedMonths).toEqual(["2026-10", "2026-11", "2026-12"]);
    // October and November behind, and the whole of December less what is entered.
    expect(ytd.projectedAdSpend).toBeCloseTo(33000 + 32000 + 40500 - 5500, 1);
    expect(ytd.projectedExpenses).toBeGreaterThan(ytd.projectedAdSpend);
    // Without estimates the same months spend that much less.
    const plain = periodTotals(buildMonthMetrics({ year: 2026, now: NOW, contracts: [], expenses: REAL }).months, "2026-12");
    expect(plain.projectedExpenses).toBe(0);
    expect(plain.projectedMonths).toEqual([]);
    expect(plain.profit! - ytd.profit!).toBeCloseTo(ytd.projectedExpenses, 1);
    // A period before the books fell behind has none.
    expect(periodTotals(months.slice(0, 9), expensesThrough).projectedExpenses).toBe(0);
  });

  it("carries the estimate onto the profit goal only", () => {
    const goals = goalProgress(
      [
        { metric: "profit", target: 750000, stretchTarget: null },
        { metric: "pre_split", target: 2800000, stretchTarget: null },
      ],
      months,
      0.95,
      { expensesThrough, now: NOW },
    );
    expect(goals[0].projectedExpenses).toBeCloseTo(periodTotals(months, expensesThrough).projectedExpenses, 2);
    expect(goals[1]).not.toHaveProperty("projectedExpenses");
  });
});

describe("monthRangeLabel", () => {
  it("names a month, a run of months, or each one", () => {
    expect(monthRangeLabel(["2026-10"])).toBe("Oct 2026");
    expect(monthRangeLabel(["2026-12", "2026-10", "2026-11"])).toBe("Oct–Dec 2026");
    expect(monthRangeLabel(["2026-12", "2027-01"])).toBe("Dec 2026–Jan 2027");
    expect(monthRangeLabel(["2026-08", "2026-12"])).toBe("Aug 2026, Dec 2026");
    expect(monthRangeLabel([])).toBe("");
  });
});

describe("projectExpenses with the ad accounts' spend", () => {
  // Made-up ad spend: most of marketing through September, then rising while the books fall behind.
  const ADS = [27000, 29000, 29000, 30000, 30500, 28000, 33000, 35000, 32000, 35000, 39000, 19000];
  const adSpend = ADS.map((cost, i) => ({ month: `2026-${String(i + 1).padStart(2, "0")}`, cost }));
  const marketing = (list: { month: string; category: string; estimate: number; adSpend?: number; wholeMonth?: true }[]) =>
    list.filter((p) => p.category === "marketing");

  it("estimates marketing as the ad spend plus the usual rest of marketing", () => {
    const { projections } = projectExpenses({ year: 2026, now: NOW, expenses: REAL, adSpend, adSpendCurrent: true });
    const m = marketing(projections);
    expect(m.map((p) => p.month)).toEqual(["2026-10", "2026-11", "2026-12"]);
    // The rest of marketing in Jul, Aug, Sep: 7,500, 9,000, 8,000; the middle one is 8,000.
    expect(m[0]).toMatchObject({ estimate: 43000, adSpend: 35000, actual: 7500 });
    expect(m[1]).toMatchObject({ estimate: 47000, adSpend: 39000 });
    // December 15 of 31: the ad spend so far at the rate it is running, and the whole of the usual rest.
    expect(m[2].adSpend).toBeCloseTo((19000 * 31) / 15, 2);
    expect(m[2].estimate).toBeCloseTo((19000 * 31) / 15 + 8000, 2);
    expect(m[2].wholeMonth).toBe(true);
    expect(m[0]).not.toHaveProperty("wholeMonth");
  });

  it("goes by the usual figure in a month's first days, before the ad spend says how it is running", () => {
    const early = (day: string) =>
      marketing(projectExpenses({ year: 2026, now: new Date(day), expenses: REAL, adSpend, adSpendCurrent: true }).projections).find((p) => p.month === "2026-12")!;
    expect(early("2026-12-03T15:00:00Z")).toMatchObject({ estimate: 40500, wholeMonth: true });
    expect(early("2026-12-03T15:00:00Z").adSpend).toBeUndefined();
    // From the 4th the run rate is used.
    expect(early("2026-12-04T15:00:00Z").adSpend).toBeCloseTo((19000 * 31) / 4, 2);
  });

  it("falls back to the usual figure for the month in progress when an ad account has gone quiet", () => {
    const { projections } = projectExpenses({ year: 2026, now: NOW, expenses: REAL, adSpend, adSpendCurrent: false });
    const m = marketing(projections);
    expect(m[0].adSpend).toBe(35000);
    expect(m[2].adSpend).toBeUndefined();
    expect(m[2].estimate).toBe(40500);
  });

  it("leaves marketing alone once QuickBooks has caught up", () => {
    const caughtUp = REAL.map((e) =>
      e.category === "marketing" && e.month >= "2026-10"
        ? { ...e, amount: { "2026-10": 43200, "2026-11": 46500, "2026-12": 23000 }[e.month]! }
        : e,
    );
    const { projections } = projectExpenses({ year: 2026, now: NOW, expenses: caughtUp, adSpend, adSpendCurrent: true });
    // October and November stand; December is still to run to its end.
    expect(marketing(projections).map((p) => p.month)).toEqual(["2026-12"]);
    expect(marketing(projections)[0]).toMatchObject({ actual: 23000, wholeMonth: true });
    // Once December's own entries pass what it is running at, it stands too.
    const done = caughtUp.map((e) => (e.category === "marketing" && e.month === "2026-12" ? { ...e, amount: 48000 } : e));
    expect(marketing(projectExpenses({ year: 2026, now: NOW, expenses: done, adSpend, adSpendCurrent: true }).projections)).toEqual([]);
  });

  it("uses the usual figure for a month with no ad spend on record", () => {
    const { projections } = projectExpenses({
      year: 2026,
      now: NOW,
      expenses: REAL,
      adSpend: adSpend.filter((a) => a.month !== "2026-11"),
      adSpendCurrent: true,
    });
    const november = marketing(projections).find((p) => p.month === "2026-11")!;
    expect(november.adSpend).toBeUndefined();
    expect(november.estimate).toBe(40500);
  });

  it("changes nothing for the other steady expenses", () => {
    const without = projectExpenses({ year: 2026, now: NOW, expenses: REAL }).projections;
    const withAds = projectExpenses({ year: 2026, now: NOW, expenses: REAL, adSpend, adSpendCurrent: true }).projections;
    const others = (list: typeof without) => list.filter((p) => p.category !== "marketing");
    expect(others(withAds)).toEqual(others(without));
  });
});

describe("realized profit beside booked profit", () => {
  const contracts = [
    { contractMonth: "2026-01", closingDate: null, stage: "Pending", leadSource: null, ownerName: null, revenue: 30000, ownerCommission: 12000 },
    { contractMonth: "2026-02", closingDate: null, stage: "Pending", leadSource: null, ownerName: null, revenue: 20000, ownerCommission: 9000 },
  ];
  const expenses: ExpenseEntry[] = [
    { month: "2026-01", category: "marketing", amount: 3000 },
    { month: "2026-01", category: "software", amount: 500 },
    { month: "2026-02", category: "marketing", amount: 2500 },
  ];
  const FEB = new Date("2026-02-20T15:00:00Z");

  // Closings dated in January: one Salesforce has as closed, and one past its date that it doesn't.
  const closings = [
    { contractMonth: "2025-11", closingDate: "2026-01-14", stage: "Closed - Won", leadSource: null, ownerName: null, revenue: 10000, ownerCommission: 5000 },
    { contractMonth: "2025-12", closingDate: "2026-01-28", stage: "Fully Executed Contract", leadSource: null, ownerName: null, revenue: 6000, ownerCommission: 3000 },
  ];

  it("counts the post-split on the closings that have closed, from Salesforce, less the same expenses", () => {
    const { months, expensesThrough } = buildMonthMetrics({ year: 2026, now: FEB, contracts, expenses, closings });
    // A closing past its date counts as closed whatever its stage says (Jeff, 2026-12-29).
    expect(months.map((m) => m.realizedIncome)).toEqual([8000, 0]);
    expect(months[0]).toMatchObject({ unmarkedIncome: 3000, unmarkedClosings: 1 });
    const t = periodTotals(months, expensesThrough);
    // Booked: 21,000 post-split less 6,000 spent. Realized: 8,000 closed less the same 6,000.
    expect(t.profit).toBe(15000);
    expect(t.realizedIncome).toBe(8000);
    expect(t.realizedProfit).toBe(2000);
  });

  it("has no realized figure without the closings", () => {
    const { months, expensesThrough } = buildMonthMetrics({ year: 2026, now: FEB, contracts, expenses });
    expect(months[0].realizedIncome).toBeUndefined();
    expect(periodTotals(months, expensesThrough)).toMatchObject({ realizedIncome: null, realizedProfit: null });
  });
});
