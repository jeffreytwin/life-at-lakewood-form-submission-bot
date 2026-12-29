import { describe, it, expect } from "vitest";
import { buildLocationDeals, buildSiteMonths, locationPerformance, median, type LocationDeal } from "@/lib/war-room/bands";
import type { BookedFigures } from "@/lib/war-room/metrics";

const SITES = ["Life At Lakewood", "Life in Wellen Park", "Life At Sarasota"];

const contract = (
  month: string,
  leadSource: string | null,
  offeringAmount: number | null,
  revenue: number,
  ownerCommission: number,
  agentCommission: number | null = null,
): BookedFigures => ({
  contractMonth: month,
  closingDate: null,
  stage: "Escrow",
  leadSource,
  ownerName: "Ada Park",
  revenue,
  ownerCommission,
  offeringAmount,
  agentCommission,
});

// Made-up contracts. Lakewood: three, one of them a big home that pulls the average up, and one with no price.
const contracts = [
  // The agent's share, where Salesforce has one: three of Lakewood's four do.
  contract("2026-01", "Life At Lakewood", 400000, 12000, 6000, 6000),
  contract("2026-02", "life at lakewood", 2000000, 60000, 30000, 30000),
  contract("2026-02", "Life At Lakewood", 500000, 14000, 7000, 7500),
  contract("2026-03", "Life At Lakewood", null, 10000, 5000),
  contract("2026-02", "Life in Wellen Park", 600000, 18000, 9000),
  contract("2026-02", "Personal Network", 300000, 9000, 2000),
  contract("2026-03", "Client Referral", 800000, 20000, 5000),
  contract("2026-03", null, 250000, 6000, 1500),
  // Booked last year: not this year's.
  contract("2025-12", "Life At Lakewood", 700000, 20000, 10000),
];

const adSpend = [
  { account: "Life At Lakewood", month: "2026-01", cost: 4000 },
  { account: "Life At Lakewood", month: "2026-02", cost: 8000 },
  { account: "Life in Wellen Park", month: "2026-02", cost: 12000 },
  // Advertised, nothing booked yet.
  { account: "Life At Sarasota", month: "2026-02", cost: 500 },
  // An ad account for a site not on the list.
  { account: "Life in Longboat Key", month: "2026-02", cost: 300 },
];

const deals = buildLocationDeals(contracts, 2026);
const siteMonths = buildSiteMonths({ year: 2026, sites: SITES, contracts, days: [], adSpend });
const over = (months: string[]) => locationPerformance({ deals, siteMonths, months, order: SITES });
const Q1 = ["2026-01", "2026-02", "2026-03"];

describe("the middle of some numbers", () => {
  it("is the middle one, or halfway between the two middle ones", () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([7])).toBe(7);
    expect(median([])).toBeNull();
  });
});

describe("the year's booked contracts as deals", () => {
  it("keeps each contract of the year, with where its client came from and what it is worth", () => {
    expect(deals).toHaveLength(8);
    expect(deals[0]).toEqual<LocationDeal>({ month: "2026-01", source: "Life At Lakewood", dealSize: 400000, preSplit: 12000, postSplit: 6000, agentCommission: 6000 });
    // None entered in Salesforce: not known, which is not $0.
    expect(deals[3].agentCommission).toBeNull();
    expect(deals.find((d) => d.month === "2026-03" && d.postSplit === 5000 && d.dealSize === null)?.source).toBe("Life At Lakewood");
    expect(deals.filter((d) => d.source === null)).toHaveLength(1);
  });
});

describe("location performance", () => {
  it("gives each location its contracts, typical deal, booked money, ad spend and what that left", () => {
    const { rows } = over(Q1);
    const lakewood = rows.find((r) => r.location === "Life At Lakewood")!;
    expect(lakewood).toEqual({
      location: "Life At Lakewood",
      contracts: 4,
      // Of the three with a price: 400K, 500K and 2M. The big one moves the average, not the median.
      medianDealSize: 500000,
      averageDealSize: 2900000 / 3,
      dealSizes: 3,
      // 5,000, 6,000, 7,000 and 30,000.
      medianPostSplit: 6500,
      averagePostSplit: 12000,
      // Of the three with a commission to the agent: 6,000, 7,500 and 30,000.
      medianAgentCommission: 7500,
      averageAgentCommission: 14500,
      agentCommissions: 3,
      preSplit: 96000,
      postSplit: 48000,
      adSpend: 12000,
      profit: 36000,
      roas: 4,
      margin: 0.75,
    });
  });

  it("lists the sites first, in order and even with nothing booked, then other ad accounts, then other sources by post-split", () => {
    const { rows } = over(Q1);
    expect(rows.map((r) => r.location)).toEqual([
      "Life At Lakewood",
      "Life in Wellen Park",
      "Life At Sarasota",
      "Life in Longboat Key",
      "Client Referral",
      "Personal Network",
      "Not set",
    ]);
  });

  it("says a loss where the ads cost more than came in, and no ROAS or margin where there is nothing to divide", () => {
    const { rows } = over(Q1);
    const by = (name: string) => rows.find((r) => r.location === name)!;
    // 9,000 post-split against 12,000 of ads.
    expect(by("Life in Wellen Park")).toMatchObject({ postSplit: 9000, adSpend: 12000, profit: -3000, roas: 0.75 });
    expect(by("Life in Wellen Park").margin).toBeCloseTo(-1 / 3);
    // Advertised and nothing booked: all of the spend is a loss, and there is no post-split to take a share of.
    expect(by("Life At Sarasota")).toMatchObject({ contracts: 0, medianDealSize: null, medianPostSplit: null, medianAgentCommission: null, adSpend: 500, profit: -500, roas: 0, margin: null });
    // Booked, with no commission to the agent entered on any of it: none to give a median of.
    expect(by("Life in Wellen Park")).toMatchObject({ contracts: 1, medianAgentCommission: null, averageAgentCommission: null, agentCommissions: 0 });
    expect(by("Life in Longboat Key")).toMatchObject({ contracts: 0, adSpend: 300, profit: -300 });
    // Not advertised: everything booked is left, and there is no spend to measure it against.
    expect(by("Personal Network")).toMatchObject({ contracts: 1, adSpend: 0, profit: 2000, roas: null, margin: null });
    expect(by("Not set")).toMatchObject({ contracts: 1, postSplit: 1500, medianDealSize: 250000 });
  });

  it("adds every location up, with the typical deal across all of the contracts", () => {
    const { rows, total } = over(Q1);
    expect(total.location).toBe("All locations");
    expect(total.contracts).toBe(8);
    expect(total.contracts).toBe(rows.reduce((s, r) => s + r.contracts, 0));
    expect(total.preSplit).toBe(149000);
    expect(total.postSplit).toBe(65500);
    expect(total.adSpend).toBe(24800);
    expect(total.profit).toBe(40700);
    expect(total.roas).toBeCloseTo(65500 / 24800);
    expect(total.margin).toBeCloseTo(40700 / 65500);
    // Seven prices: 250K, 300K, 400K, 500K, 600K, 800K, 2M.
    expect(total.medianDealSize).toBe(500000);
    expect(total.dealSizes).toBe(7);
    // Eight post-splits: 1,500, 2,000, 5,000, 5,000, 6,000, 7,000, 9,000, 30,000.
    expect(total.medianPostSplit).toBe(5500);
  });

  it("follows the period: only its months' contracts and ad spend", () => {
    const { rows, total } = over(["2026-01"]);
    const lakewood = rows.find((r) => r.location === "Life At Lakewood")!;
    expect(lakewood).toMatchObject({ contracts: 1, medianDealSize: 400000, postSplit: 6000, adSpend: 4000, profit: 2000, roas: 1.5 });
    // No other source booked in January, so none is listed; the sites still are.
    expect(rows.map((r) => r.location)).toEqual(SITES);
    expect(total).toMatchObject({ contracts: 1, adSpend: 4000 });
    // A period with nothing at all.
    const none = over(["2026-07"]);
    expect(none.rows.map((r) => r.contracts)).toEqual([0, 0, 0]);
    expect(none.total).toMatchObject({ contracts: 0, postSplit: 0, adSpend: 0, profit: 0, roas: null, margin: null, medianDealSize: null });
  });
});
