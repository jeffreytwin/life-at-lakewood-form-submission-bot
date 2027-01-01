import { describe, it, expect } from "vitest";
import {
  OTHER_SOURCES,
  agentPerformance,
  closeRateStanding,
  contractAgentName,
  contractGoalsTotal,
  contractsOf,
  goalSettingNames,
  goalSettingPeople,
  monthExpenses,
  monthsFromFirstFigure,
  agentStandings,
  buildExpenseMonths,
  buildPeopleMonths,
  buildSiteMonths,
  previousPeriodMonths,
  sumExpenses,
  sumPeople,
  sumSetAside,
  sumSites,
} from "@/lib/war-room/bands";
import type { BookedFigures } from "@/lib/war-room/metrics";
import { adSourceSyncs, adSpendForRows, type AdSpendRow } from "@/lib/war-room/store";

const SITES = ["Life At Lakewood", "Life in Wellen Park", "Life At Sarasota"];

const contract = (month: string, leadSource: string | null, ownerName: string | null, revenue: number, ownerCommission: number): BookedFigures => ({
  contractMonth: month,
  closingDate: null,
  stage: "Pending",
  leadSource,
  ownerName,
  revenue,
  ownerCommission,
});

const contracts = [
  contract("2026-01", "Life At Lakewood", "Ada Park", 20000, 9000),
  contract("2026-01", "life at lakewood", "Ben Ortiz", 10000, 4000),
  contract("2026-02", "Life in Wellen Park", "Ada Park", 15000, 6000),
  contract("2026-02", "Personal Network", null, 8000, 5000),
  contract("2025-12", "Life At Lakewood", "Ada Park", 99999, 99999),
];

const siteMonths = buildSiteMonths({
  year: 2026,
  sites: SITES,
  contracts,
  days: [
    { metric: "site_joins", site: "Life At Lakewood", day: "2026-01-05", count: 30 },
    { metric: "site_joins", site: "Life At Lakewood", day: "2026-01-06", count: 20 },
    { metric: "hand_raises", site: "Life At Lakewood", day: "2026-01-06", count: 4 },
    { metric: "site_joins", site: "Life in Wellen Park", day: "2026-02-01", count: 10 },
    { metric: "site_joins", site: "Life At Lakewood", day: "2025-12-31", count: 500 },
  ],
  adSpend: [
    { account: "Life At Lakewood", month: "2026-01", cost: 1000 },
    { account: "Life At Lakewood", month: "2026-01", cost: 250 },
    { account: "Life in Wellen Park", month: "2026-02", cost: 400 },
    { account: "Life At Lakewood", month: "2025-12", cost: 9999 },
  ],
});

describe("buildSiteMonths and sumSites", () => {
  it("adds a site's ad platforms together and keeps to the year", () => {
    const january = siteMonths.find((r) => r.month === "2026-01" && r.site === "Life At Lakewood")!;
    expect(january).toMatchObject({ adSpend: 1250, joins: 50, handRaises: 4, contracts: 2, preSplit: 30000, postSplit: 13000 });
    expect(siteMonths.some((r) => r.month.startsWith("2025"))).toBe(false);
  });

  it("puts a contract from somewhere other than a site under other sources", () => {
    expect(siteMonths.find((r) => r.site === OTHER_SOURCES)).toMatchObject({ month: "2026-02", contracts: 1, postSplit: 5000, adSpend: 0 });
  });

  it("works out cost per join, cost per hand raise and ROAS for the period", () => {
    const { sites, total } = sumSites(siteMonths, ["2026-01", "2026-02"], SITES);
    expect(sites.map((s) => s.site)).toEqual(["Life At Lakewood", "Life in Wellen Park", "Life At Sarasota", OTHER_SOURCES]);
    expect(sites[0]).toMatchObject({ costPerJoin: 25, costPerHandRaise: 312.5, roas: 10.4 });
    // A site with nothing yet still has its row, with nothing to divide.
    expect(sites[2]).toMatchObject({ adSpend: 0, joins: 0, costPerJoin: null, roas: null });
    expect(total).toMatchObject({ adSpend: 1650, joins: 60, contracts: 4, postSplit: 24000 });
  });

  it("counts only the months asked for", () => {
    const { sites } = sumSites(siteMonths, ["2026-02"], SITES);
    expect(sites[0]).toMatchObject({ adSpend: 0, contracts: 0 });
    expect(sites[1]).toMatchObject({ adSpend: 400, joins: 10, contracts: 1 });
  });
});

describe("people", () => {
  it("adds up each salesperson for the period, biggest post-split first", () => {
    const people = sumPeople(buildPeopleMonths(contracts, 2026), ["2026-01", "2026-02"]);
    // No offering amounts or agent commissions on these contracts: both are unknown, not $0.
    expect(people).toEqual([
      { name: "Ada Park", contracts: 2, preSplit: 35000, postSplit: 15000, avgDealSize: null, agentCommission: null },
      { name: "Not set", contracts: 1, preSplit: 8000, postSplit: 5000, avgDealSize: null, agentCommission: null },
      { name: "Ben Ortiz", contracts: 1, preSplit: 10000, postSplit: 4000, avgDealSize: null, agentCommission: null },
    ]);
  });

  it("averages the offering amounts there are, and adds up commission to the agent", () => {
    const deal = (month: string, offeringAmount: number | null, agentCommission: number | null): BookedFigures => ({
      ...contract(month, "Life At Lakewood", "Ada Park", 20000, 9000),
      offeringAmount,
      agentCommission,
    });
    const months = buildPeopleMonths(
      [deal("2026-01", 400000, 11000), deal("2026-01", 600000, 10500.5), deal("2026-02", null, null), deal("2026-03", 950000, 12000)],
      2026,
    );
    // The contract with no offering amount is left out of the average, not counted as $0.
    expect(sumPeople(months, ["2026-01", "2026-02"])).toEqual([
      { name: "Ada Park", contracts: 3, preSplit: 60000, postSplit: 27000, avgDealSize: 500000, agentCommission: 21500.5 },
    ]);
    expect(sumPeople(months, ["2026-02"])[0]).toMatchObject({ contracts: 1, avgDealSize: null, agentCommission: null });
    expect(sumPeople(months, ["2026-03"])[0]).toMatchObject({ avgDealSize: 950000, agentCommission: 12000 });
  });

  it("tags an agent who has left Inactive and one in their first twelve months Rookie", () => {
    const standings = agentStandings(
      [
        { name: "Ada Park", isActive: true, startDate: "2025-12-19" },
        { name: "Ben Ortiz", isActive: true, startDate: "2025-12-18" },
        { name: "Cy Lane", isActive: true, startDate: null },
        { name: "Di Moss", isActive: false, startDate: "2026-09-01" },
        { name: "Ed Roy", isActive: true, startDate: "2027-01-04" },
        { name: "Solid Snake Bot", isActive: true, isFrontlines: true, startDate: null },
      ],
      "2026-12-18",
    );
    expect(standings.map(({ name, inactive, rookie }) => ({ name, inactive, rookie }))).toEqual([
      // One day short of twelve months.
      { name: "Ada Park", inactive: false, rookie: true },
      // Twelve months to the day: no longer a rookie.
      { name: "Ben Ortiz", inactive: false, rookie: false },
      // No start date entered: not guessed.
      { name: "Cy Lane", inactive: false, rookie: false },
      // Left in their first year: Inactive only.
      { name: "Di Moss", inactive: true, rookie: false },
      // Hasn't started yet.
      { name: "Ed Roy", inactive: false, rookie: false },
      // The frontlines bot isn't a salesperson.
    ]);
  });

  it("carries an agent's picture and close rates, the overall one only once its report has come through", () => {
    const agent = { name: "Ada Park", isActive: true, startDate: null, photo: "https://x/ada.jpg", closeRate12m: 0.041, closeRateAllTime: 0 };
    expect(agentStandings([agent], "2026-12-18")[0]).toMatchObject({ photo: "https://x/ada.jpg", closeRate12m: 0.041, closeRateAllTime: null });
    expect(agentStandings([{ ...agent, closeRateAllTime: 0.036 }], "2026-12-18", true)[0].closeRateAllTime).toBe(0.036);
  });
});

describe("the contracts goals, added up", () => {
  it("counts the goals in contracts, and keeps the ones in commission apart", () => {
    expect(
      contractGoalsTotal([
        { kind: "contracts", target: 30 },
        { kind: "contracts", target: 24 },
        { kind: "commission", target: 250000 },
        null,
        undefined,
      ]),
    ).toEqual({ contracts: 54, agents: 2, inCommission: 1 });
    expect(contractGoalsTotal([])).toEqual({ contracts: 0, agents: 0, inCommission: 0 });
  });

  it("reads what is typed in a goals window, and leaves out what isn't a number yet", () => {
    expect(
      contractGoalsTotal([
        { kind: "contracts", target: "36" },
        { kind: "contracts", target: " 1,200 " },
        { kind: "contracts", target: "" },
        { kind: "contracts", target: "abc" },
        { kind: "contracts", target: "0" },
        { kind: "contracts", target: "-4" },
        { kind: "commission", target: "$300,000" },
        { kind: "commission", target: "" },
      ]),
    ).toEqual({ contracts: 1236, agents: 2, inCommission: 1 });
  });
});

describe("a salesperson's contracts", () => {
  const c = (id: string, agent: string | null) => ({
    id,
    month: "2026-11",
    client: null,
    opportunity: null,
    agent,
    site: null,
    stage: null,
    closingDate: null,
    dealSize: null,
    preSplit: 0,
    postSplit: 0,
    agentCommission: null,
  });
  const all = [c("1", "Ada Park"), c("2", " ada  PARK "), c("3", "Ben Ortiz"), c("4", null), c("5", "  ")];

  it("are theirs however the name is spaced or cased, and no one's are \"Not set\"'s", () => {
    expect(contractsOf(all, "Ada Park").map((x) => x.id)).toEqual(["1", "2"]);
    expect(contractsOf(all, "ben ortiz").map((x) => x.id)).toEqual(["3"]);
    expect(contractsOf(all, "Not set").map((x) => x.id)).toEqual(["4", "5"]);
    expect(contractsOf(all, "Cy Lane")).toEqual([]);
    expect(contractAgentName(null)).toBe("Not set");
    expect(contractAgentName(" Ada Park ")).toBe("Ada Park");
  });
});

describe("a month's spending by category", () => {
  it("adds up that month alone, biggest first, and says which lines are part estimate", () => {
    const rows = [
      { month: "2026-11", category: "payroll" as const, amount: 14200, estimated: false },
      { month: "2026-11", category: "marketing" as const, amount: 18000, estimated: true },
      { month: "2026-10", category: "marketing" as const, amount: 99999, estimated: false },
      { month: "2026-11", category: "gifts" as const, amount: 0, estimated: false },
    ];
    expect(monthExpenses(rows, "2026-11")).toEqual([
      { category: "marketing", amount: 18000, estimated: true, previous: null },
      { category: "payroll", amount: 14200, estimated: false, previous: null },
    ]);
    expect(monthExpenses(rows, "2026-09")).toEqual([]);
  });
});

describe("a close rate against the 4% mark", () => {
  it("is unmarked at or over 4%, slightly below from 3%, and well below under that", () => {
    for (const rate of [0.04, 0.0411, 0.0627, 1]) expect(closeRateStanding(rate)).toBeNull();
    for (const rate of [0.03, 0.0328, 0.0372, 0.039]) expect(closeRateStanding(rate)).toBe("near");
    for (const rate of [0.029, 0.0275, 0.02, 0.0089, 0]) expect(closeRateStanding(rate)).toBe("low");
  });

  it("goes by the rate as it is written, to a tenth of a percent", () => {
    // Written "4.0%": not marked, though a hair under.
    expect(closeRateStanding(0.0396)).toBeNull();
    // Written "3.9%".
    expect(closeRateStanding(0.0394)).toBe("near");
    // Written "3.0%" and "2.9%".
    expect(closeRateStanding(0.0296)).toBe("near");
    expect(closeRateStanding(0.0294)).toBe("low");
  });

  it("says nothing of a rate that isn't there", () => {
    expect(closeRateStanding(null)).toBeNull();
  });
});

describe("agent performance", () => {
  const roster = [
    { name: "Ada Park", isActive: true, startDate: null, salesforceUserId: "005ADA", closeRate12m: 0.05 },
    { name: "Ben Ortiz", isActive: false, startDate: null, salesforceUserId: "005BEN", closeRate12m: 0.02 },
    { name: "Cy Lane", isActive: true, startDate: "2026-11-01", salesforceUserId: "005CY", closeRate12m: 0 },
    { name: "Di Moss", isActive: true, startDate: null, salesforceUserId: "005DI", closeRate12m: 0.03 },
    { name: "Solid Snake Bot", isActive: true, isFrontlines: true, startDate: null, salesforceUserId: "005BOT" },
  ];
  const rows = (months: string[], yearShare = 0.5) =>
    agentPerformance({
      people: buildPeopleMonths(contracts, 2026),
      months,
      yearMonths: ["2026-01", "2026-02", "2026-03"],
      agents: agentStandings(roster, "2026-12-18"),
      goals: [
        { name: "ada park", kind: "contracts", target: 4 },
        { name: "Cy Lane", kind: "contracts", target: 6 },
      ],
      yearShare,
    });

  it("lists every agent who booked, then the active agents who haven't, by name", () => {
    const listed = rows(["2026-02"]);
    // Ada and "Not set" booked in February; Ben booked only in January and has left; Cy and Di are active.
    // "Not set" is no agent on the close rate report, so it doesn't show up (Jeff, 2026-12-29).
    expect(listed.map((r) => r.name)).toEqual(["Ada Park", "Cy Lane", "Di Moss"]);
    expect(listed[0]).toMatchObject({ contracts: 1, closeRate12m: 0.05, closeRateAllTime: null, postSplit: 6000 });
    // Hand raises are no part of the table.
    expect(listed[0]).not.toHaveProperty("handRaises");
    expect(listed[2]).toMatchObject({ name: "Di Moss", contracts: 0, postSplit: 0, avgDealSize: null, agentCommission: null });
    expect(listed[1].standing).toMatchObject({ rookie: true });
    // An agent who booked in the period stays listed after leaving.
    expect(rows(["2026-01"]).map((r) => r.name)).toEqual(["Ada Park", "Ben Ortiz", "Cy Lane", "Di Moss"]);
    expect(rows(["2026-01"])[1].standing).toMatchObject({ inactive: true });
  });

  it("leaves off anyone who isn't on the close rate report, whatever they booked", () => {
    const table = (agents: Parameters<typeof agentStandings>[0]) =>
      agentPerformance({
        people: buildPeopleMonths(contracts, 2026),
        months: ["2026-01", "2026-02"],
        yearMonths: ["2026-01", "2026-02"],
        agents: agentStandings(agents, "2026-12-18"),
        goals: [],
        yearShare: 0.5,
      }).map((r) => r.name);
    // Ben has dropped off the report: off the table, though he booked in January. Ada is on it; Cy and Di haven't been spoken for yet, and stay.
    const marked = roster.map((a) => (a.name === "Ben Ortiz" ? { ...a, onCloseRateReport: false } : a.name === "Ada Park" ? { ...a, onCloseRateReport: true } : { ...a, onCloseRateReport: null }));
    expect(table(marked)).toEqual(["Ada Park", "Cy Lane", "Di Moss"]);
    expect(agentStandings(marked, "2026-12-18").map((a) => a.name)).not.toContain("Ben Ortiz");
    // An active agent who isn't on it doesn't show up either, booked or not.
    expect(table(roster.map((a) => (a.name === "Ada Park" || a.name === "Di Moss" ? { ...a, onCloseRateReport: false } : a)))).toEqual(["Ben Ortiz", "Cy Lane"]);
    // The Agents page couldn't be read: nobody is known to be off the report, so everyone who booked is listed.
    expect(table([])).toEqual(["Ada Park", "Not set", "Ben Ortiz"]);
  });

  it("lets a new agent have a goal before they are on the close rate report, and lists them in the year they have one", () => {
    // Eve and Flo are not on the report: Eve is new, Flo has left.
    const agents = agentStandings(
      [
        ...roster,
        { name: "Eve Nash", isActive: true, startDate: "2026-12-10", closeRate12m: 0.9, onCloseRateReport: false },
        { name: "Flo Reed", isActive: false, startDate: null, onCloseRateReport: false },
        { name: "Lynn Brown", isActive: true, startDate: null, onCloseRateReport: false },
      ],
      "2026-12-18",
    );
    const table = (goals: Parameters<typeof agentPerformance>[0]["goals"]) =>
      agentPerformance({ people: buildPeopleMonths(contracts, 2026), months: ["2026-02"], yearMonths: ["2026-01", "2026-02"], agents, goals, yearShare: 0.5 });
    // No goal this year: off this year's table, but there to be given next year's.
    const now = table([]);
    expect(now.map((r) => r.name)).toEqual(["Ada Park", "Cy Lane", "Di Moss"]);
    const settable = goalSettingPeople(now, agents);
    expect(settable.map((r) => r.name)).toEqual(["Ada Park", "Cy Lane", "Di Moss", "Eve Nash"]);
    expect(goalSettingNames(settable, 2027, 2026)).toContain("Eve Nash");
    // With one for the year shown, she is on the table, once, with no close rate: the hub's is not Salesforce's.
    const withGoal = table([{ name: "eve nash", kind: "contracts", target: 15 }]);
    expect(withGoal.map((r) => r.name)).toEqual(["Ada Park", "Cy Lane", "Di Moss", "Eve Nash"]);
    expect(withGoal[3]).toMatchObject({ contracts: 0, closeRate12m: null, goal: { kind: "contracts", target: 15 }, standing: { rookie: true } });
    expect(goalSettingPeople(withGoal, agents)).toHaveLength(4);
  });

  it("lists an agent who has left only for what they booked, and an active one even with nothing yet", () => {
    // Nothing booked by anyone in March: the active agents are all there, Ben (who has left) is not.
    expect(rows(["2026-03"]).map((r) => r.name)).toEqual(["Ada Park", "Cy Lane", "Di Moss"]);
    // The same in a year nobody has booked in yet.
    const newYear = agentPerformance({
      people: [],
      months: ["2027-01"],
      yearMonths: ["2027-01"],
      agents: agentStandings(roster, "2027-01-02"),
      goals: [],
      yearShare: 0.01,
    });
    expect(newYear.map((r) => r.name)).toEqual(["Ada Park", "Cy Lane", "Di Moss"]);
  });

  it("sets next year's goals for everyone on the table but the agents who have left", () => {
    // January: Ada and Ben booked; Ben has left since; "Not set" booked in February and is no agent, so isn't on the table.
    const table = rows(["2026-01", "2026-02"]);
    expect(table.map((r) => r.name)).toEqual(["Ada Park", "Ben Ortiz", "Cy Lane", "Di Moss"]);
    // This year's goals are for everyone on the table, Ben included: he booked in it.
    expect(goalSettingNames(table, 2026, 2026)).toEqual(["Ada Park", "Ben Ortiz", "Cy Lane", "Di Moss"]);
    // Next year's leave him out.
    expect(goalSettingNames(table, 2027, 2026)).toEqual(["Ada Park", "Cy Lane", "Di Moss"]);
    // Someone on the table with no standing isn't known to have left, and stays.
    expect(goalSettingNames([...table, { name: "Zed Nobody", standing: null }], 2027, 2026)).toContain("Zed Nobody");
    // Once 2027 is the year in progress, its list is its table again, and 2028's leaves out whoever has left.
    expect(goalSettingNames(table, 2027, 2027)).toEqual(["Ada Park", "Ben Ortiz", "Cy Lane", "Di Moss"]);
    expect(goalSettingNames(table, 2028, 2027)).not.toContain("Ben Ortiz");
  });

  it("leaves the owner off the table, booked or not, and keeps her contracts everywhere else", () => {
    const owners = [contract("2026-02", "Life At Lakewood", "Lynn Brown", 40000, 20000), ...contracts];
    const people = buildPeopleMonths(owners, 2026);
    const listed = agentPerformance({
      people,
      months: ["2026-02"],
      yearMonths: ["2026-01", "2026-02"],
      agents: agentStandings([...roster, { name: "lynn  brown", isActive: true, startDate: null }], "2026-12-18"),
      goals: [],
      yearShare: 0.5,
    });
    expect(listed.map((r) => r.name)).toEqual(["Ada Park", "Cy Lane", "Di Moss"]);
    // Still among the people the contracts are added up for.
    expect(sumPeople(people, ["2026-02"]).map((p) => p.name)).toContain("Lynn Brown");
  });

  it("holds the year's contracts against the goal, whatever the period", () => {
    // Ada booked two of her four this year; half the year has gone.
    for (const months of [["2026-01"], ["2026-02"], ["2026-01", "2026-02"]]) {
      expect(rows(months)[0]).toMatchObject({
        goal: { kind: "contracts", target: 4 },
        pace: { booked: 2, progress: 0.5, status: "on_pace", projected: 4 },
      });
    }
    expect(rows(["2026-02"], 0.9)[0].pace).toMatchObject({ status: "behind" });
    expect(rows(["2026-02"], 0.25)[0].pace).toMatchObject({ status: "ahead", projected: 8 });
    // A goal and nothing booked yet.
    const cy = rows(["2026-02"]).find((r) => r.name === "Cy Lane")!;
    expect(cy).toMatchObject({ goal: { kind: "contracts", target: 6 }, pace: { booked: 0, progress: 0, status: "behind", projected: 0 } });
    // No goal, no pace.
    expect(rows(["2026-02"]).find((r) => r.name === "Di Moss")).toMatchObject({ goal: null, pace: null });
  });

  it("holds the year's commission to the agent against a commission goal", () => {
    const deal = (month: string, agentCommission: number | null): BookedFigures => ({
      ...contract(month, "Life At Lakewood", "Ada Park", 20000, 9000),
      agentCommission,
    });
    const paced = (deals: BookedFigures[], months = ["2026-02"]) =>
      agentPerformance({
        people: buildPeopleMonths(deals, 2026),
        months,
        yearMonths: ["2026-01", "2026-02", "2026-03"],
        agents: agentStandings(roster, "2026-12-18"),
        goals: [
          { name: "Ada Park", kind: "commission", target: 100000 },
          { name: "Di Moss", kind: "commission", target: 80000 },
        ],
        yearShare: 0.5,
      });
    // $30,000 and $25,000.50 over the year, whatever the period: 55% of $100,000 with half the year gone.
    const ada = paced([deal("2026-01", 30000), deal("2026-02", 25000.5), deal("2026-03", null)])[0];
    expect(ada.goal).toEqual({ kind: "commission", target: 100000 });
    expect(ada.pace).toMatchObject({ booked: 55000.5, status: "ahead", projected: 110001 });
    expect(ada.pace!.progress).toBeCloseTo(0.550005, 6);
    // Contracts, but commission to the agent on none of them yet: not known, which isn't $0 and behind.
    expect(paced([deal("2026-01", null), deal("2026-02", null)])[0]).toMatchObject({
      goal: { kind: "commission", target: 100000 },
      pace: null,
    });
    // Nothing booked this year is none of it.
    expect(paced([deal("2026-02", 1000)]).find((r) => r.name === "Di Moss")).toMatchObject({
      goal: { kind: "commission", target: 80000 },
      pace: { booked: 0, status: "behind" },
    });
  });
});

describe("where the money goes", () => {
  const rows = buildExpenseMonths(
    [
      { month: "2026-10", category: "marketing", amount: 40000 },
      { month: "2026-11", category: "marketing", amount: 44000 },
      { month: "2026-11", category: "software", amount: 3000 },
      { month: "2026-10", category: "travel", amount: 500 },
    ],
    [{ month: "2026-11", category: "marketing", actual: 8000, estimate: 44000 }],
  );

  it("marks what is estimated and compares with the period before", () => {
    const totals = sumExpenses(rows, ["2026-11"], ["2026-10"]);
    expect(totals[0]).toEqual({ category: "marketing", amount: 44000, estimated: true, previous: 40000 });
    expect(totals[1]).toEqual({ category: "software", amount: 3000, estimated: false, previous: 0 });
    // Spent before and not since: still listed, so the drop shows.
    expect(totals[2]).toEqual({ category: "travel", amount: 0, estimated: false, previous: 500 });
  });

  it("has nothing to compare for the year to date", () => {
    expect(sumExpenses(rows, ["2026-10", "2026-11"], []).every((t) => t.previous === null)).toBe(true);
  });

  it("knows which months a period is held against", () => {
    const now = new Date("2026-12-15T15:00:00Z");
    expect(previousPeriodMonths("month", now)).toEqual(["2026-11"]);
    expect(previousPeriodMonths("last_month", now)).toEqual(["2026-10"]);
    expect(previousPeriodMonths("quarter", now)).toEqual(["2026-07", "2026-08", "2026-09"]);
    expect(previousPeriodMonths("ytd", now)).toEqual([]);
    expect(previousPeriodMonths("next_year", now)).toEqual([]);
    // Last year is a whole year, as this year is: held against nothing.
    expect(previousPeriodMonths("last_year", now)).toEqual([]);
    // Last quarter against the quarter before it.
    expect(previousPeriodMonths("last_quarter", now)).toEqual(["2026-04", "2026-05", "2026-06"]);
    // A custom range against the same number of months just before it, whichever way round it was given.
    expect(previousPeriodMonths("custom", now, { from: "2026-10", to: "2026-11" })).toEqual(["2026-08", "2026-09"]);
    expect(previousPeriodMonths("custom", now, { from: "2026-11", to: "2026-10" })).toEqual(["2026-08", "2026-09"]);
    expect(previousPeriodMonths("custom", now, { from: "2026-02", to: "2026-02" })).toEqual(["2026-01"]);
    expect(previousPeriodMonths("custom", now)).toEqual([]);
    // In January they reach into last year; whether there are figures for them is the page's to see.
    const jan = new Date("2027-01-10T15:00:00Z");
    expect(previousPeriodMonths("month", jan)).toEqual(["2026-12"]);
    expect(previousPeriodMonths("last_month", jan)).toEqual(["2026-11"]);
    expect(previousPeriodMonths("quarter", jan)).toEqual(["2026-10", "2026-11", "2026-12"]);
    expect(previousPeriodMonths("last_quarter", jan)).toEqual(["2026-07", "2026-08", "2026-09"]);
    expect(previousPeriodMonths("custom", jan, { from: "2026-12", to: "2027-01" })).toEqual(["2026-10", "2026-11"]);
  });

  it("puts last year's months before this year's only from the first with anything in it", () => {
    const month = (m: string, over: Record<string, number> = {}) => ({ month: m, contracts: 0, adSpend: 0, otherExpenses: 0, ...over });
    const year = [month("2026-01"), month("2026-02"), month("2026-03", { otherExpenses: 900 }), month("2026-04"), month("2026-05", { contracts: 2 })];
    // The months before the hub kept anything would read as nothing booked and nothing spent, which isn't so.
    expect(monthsFromFirstFigure(year).map((m) => m.month)).toEqual(["2026-03", "2026-04", "2026-05"]);
    expect(monthsFromFirstFigure([month("2025-01"), month("2025-02")])).toEqual([]);
    expect(monthsFromFirstFigure([month("2026-01", { realizedIncome: 500 })])).toHaveLength(1);
    expect(monthsFromFirstFigure([])).toEqual([]);
  });
});

describe("what is set aside", () => {
  const rows = [
    { month: "2026-10", kind: "taxes" as const, amount: 3000 },
    { month: "2026-11", kind: "taxes" as const, amount: 1200 },
    { month: "2026-11", kind: "distributions" as const, amount: 20000 },
    { month: "2026-06", kind: "charity" as const, amount: 800 },
  ];

  it("adds up each kind for the period, distributions first, and leaves out a kind with nothing", () => {
    expect(sumSetAside(rows, ["2026-11"], [])).toEqual([
      { kind: "distributions", amount: 20000, previous: null },
      { kind: "taxes", amount: 1200, previous: null },
    ]);
  });

  it("holds each kind against the period before when there is one", () => {
    expect(sumSetAside(rows, ["2026-11"], ["2026-10"])).toEqual([
      { kind: "distributions", amount: 20000, previous: 0 },
      { kind: "taxes", amount: 1200, previous: 3000 },
    ]);
  });
});

describe("ad spend the estimates go by", () => {
  const NOW = new Date("2026-12-15T15:00:00Z");
  const row = (source: AdSpendRow["source"], account: string, month: string, cost: number, syncedAt: string): AdSpendRow => ({
    source,
    account,
    month,
    cost,
    syncedAt,
  });
  const rows = [
    row("google_ads", "Life At Lakewood", "2026-11", 1000, "2026-12-15T10:00:00Z"),
    row("google_ads", "Life in Wellen Park", "2026-11", 500, "2026-12-15T09:00:00Z"),
    row("microsoft_ads", "Life At Lakewood", "2026-11", 300, "2026-12-15T11:00:00Z"),
    row("meta_ads", "Life At Lakewood", "2026-11", 100, "2026-12-01T10:00:00Z"),
  ];

  it("dates a platform by its least recently heard-from account", () => {
    expect(adSourceSyncs(rows)).toEqual([
      { source: "google_ads", syncedAt: "2026-12-15T09:00:00Z" },
      { source: "meta_ads", syncedAt: "2026-12-01T10:00:00Z" },
      { source: "microsoft_ads", syncedAt: "2026-12-15T11:00:00Z" },
    ]);
  });

  it("leaves a platform that has gone quiet out of every month", () => {
    expect(adSpendForRows(rows, NOW)).toEqual({ adSpend: [{ month: "2026-11", cost: 1800 }], adSpendCurrent: true });
  });

  it("counts everything, and distrusts the month in progress, when none is current", () => {
    const stale = rows.map((r) => ({ ...r, syncedAt: "2026-12-01T10:00:00Z" }));
    expect(adSpendForRows(stale, NOW)).toEqual({ adSpend: [{ month: "2026-11", cost: 1900 }], adSpendCurrent: false });
  });
});
