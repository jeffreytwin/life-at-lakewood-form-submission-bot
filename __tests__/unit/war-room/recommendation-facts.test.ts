import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/supabase/client", () => ({ supabase: {} }));

import type { WarRoomBands, WarRoomSummary } from "@/lib/war-room/load";
import { monthlyMetrics } from "@/lib/war-room/sample-metrics";
import { buildRecommendationFacts } from "@/lib/war-room/recommendation-facts";

// Made-up figures.
const NOW = new Date("2026-11-20T17:00:00Z");
const summary = {
  year: 2026,
  goals: [{ metric: "contracts", target: 100, stretchTarget: null }],
  months: monthlyMetrics(2026, NOW),
  upcoming: [],
  sample: false,
  expensesThrough: "2026-11",
} as unknown as WarRoomSummary;
const site = (month: string, adSpend: number, handRaises: number) => ({ month, site: "Life At Lakewood", adSpend, joins: 10, handRaises, contracts: 1, preSplit: 18000, postSplit: 9000 });
const expense = (month: string, amount: number, estimated = false) => ({ month, category: "marketing" as const, amount, estimated });
const bands = {
  sites: ["Life At Lakewood"],
  siteMonths: [site("2026-10", 1000, 10), site("2026-11", 300, 2)],
  locationDeals: [],
  peopleMonths: [],
  agents: [],
  agentGoals: [],
  expenseMonths: [expense("2026-07", 500), expense("2026-09", 1000), expense("2026-10", 700, true)],
  setAsideMonths: [],
  feeds: [
    { label: "Google Ads", asOf: "2026-11-20T02:00:00Z" },
    { label: "Meta Ads", asOf: "2026-11-05T17:00:00Z", error: "Refused" },
    { label: "QuickBooks", asOf: null },
  ],
} as unknown as WarRoomBands;
const facts = buildRecommendationFacts({ now: NOW, summary, bands, lastYear: null, nextYearGoals: [], frontLine: null });

describe("what the commander is told", () => {
  it("keeps the month in progress apart from the full months", () => {
    expect(facts.windows).toMatchObject({ last3FullMonths: "2026-08 to 2026-10", the3MonthsBefore: "2026-05 to 2026-07", last28Days: "2026-10-23 to 2026-11-20" });
    const spend = (rows: { site: string; adSpend: number | null }[]) => rows.find((r) => r.site === "Life At Lakewood")?.adSpend;
    expect(spend(facts.sites.last3FullMonths)).toBe(1000);
    expect(spend(facts.sites.monthInProgress)).toBe(300);
  });

  it("says which months of an expense hold an estimate", () => {
    const [marketing] = facts.expenses.last3FullMonthsAgainstThe3Before;
    expect(marketing).toMatchObject({ amount: 1700, periodBefore: 500, monthsPartlyEstimated: ["2026-10"] });
  });

  it("dates each source in Eastern time, with how far behind it is", () => {
    expect(facts.sources).toEqual([
      { source: "Google Ads", lastCameThrough: "2026-11-19", daysAgo: 0 },
      { source: "Meta Ads", lastCameThrough: "2026-11-05", daysAgo: 15, latestSendFailed: true },
      { source: "QuickBooks", lastCameThrough: null, daysAgo: null },
    ]);
  });

  it("says so when the form submissions and emails couldn't be read, rather than leaving them out", () => {
    expect(facts.formSubmissions).toBe("could not be read this time");
    expect(facts.email).toBe("could not be read this time");
  });
});
