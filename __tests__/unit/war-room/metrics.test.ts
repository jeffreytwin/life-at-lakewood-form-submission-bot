import { describe, it, expect } from "vitest";
import {
  addDays,
  breakdown,
  buildBriefing,
  buildMonthMetrics,
  goalProgress,
  monthLabel,
  monthsInPeriod,
  paceStatus,
  periodTotals,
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
  });

  it("has no last month in January: that's last year's numbers", () => {
    const jan = new Date("2026-01-15T15:00:00Z");
    expect(monthsInPeriod(monthlyMetrics(2026, jan), "last_month", jan)).toEqual([]);
  });

  it("works out ROAS, and none with no spend", () => {
    const t = periodTotals(monthsInPeriod(months, "last_month", NOW));
    expect(t.roas).toBeCloseTo(t.postSplit / t.adSpend);
    expect(t.profitThrough).toBeNull();
    expect(periodTotals([]).roas).toBeNull();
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
        goal({ metric: "pre_split", label: "Pre-Split Revenue", progress: 0.9, pace: "ahead" }),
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
