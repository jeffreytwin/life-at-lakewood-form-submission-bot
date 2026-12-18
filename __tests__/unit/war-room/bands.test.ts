import { describe, it, expect } from "vitest";
import {
  OTHER_SOURCES,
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
      ],
      "2026-12-18",
    );
    expect(standings).toEqual([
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
    ]);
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
    expect(previousPeriodMonths("month", new Date("2026-01-10T15:00:00Z"))).toEqual([]);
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
