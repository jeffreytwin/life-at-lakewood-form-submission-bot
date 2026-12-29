import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// The relay with a stand-in daily list, so it shows both lists are asked for.
const asked = vi.hoisted(() => ({ labels: [] as string[][], closeRateId: null as string | null, adsPulls: 0 }));

// The hub's own read of Google Ads spend, which the daily cron does beside the Salesforce asks.
vi.mock("@/lib/google-ads/pull", () => ({
  pullGoogleAdsSpend: vi.fn(async () => {
    asked.adsPulls++;
    return { connected: false, synced: [], unmatched: [], failed: [], error: null };
  }),
}));

vi.mock("@/lib/war-room/store", () => ({
  getSavedReportIds: vi.fn(async () => ({ booked: null, allTimeCloseRate: asked.closeRateId })),
}));

vi.mock("@/lib/salesforce-reports/relay", () => {
  const report = (label: string) => ({ label, reportId: `id ${label}`, details: false, path: "site-metrics" });
  return {
    SITE_METRIC_REPORTS: [report("Site Joins - Life At Lakewood"), report("Hand Raises - Life At Lakewood")],
    SITE_METRIC_DAY_REPORTS: [report("Site Joins by Day - Life At Lakewood")],
    allTimeCloseRateReport: (id: string) => ({ ...report("Close Rate (All Time)"), reportId: id, path: "war-room/close-rates" }),
    CLOSING_SCHEDULE_REPORT: { ...report("Commission Check Schedule - Owner V2"), details: true, path: "war-room/closings" },
    requestReports: vi.fn(async (reports: { label: string }[]) => {
      asked.labels.push(reports.map((r) => r.label));
      return { requested: reports.length, failed: [] };
    }),
  };
});

import { POST as refresh } from "@/app/api/internal/site-metrics/refresh/route";
import { GET as cron } from "@/app/api/cron/salesforce-reports/route";
import { GET as halfHourly } from "@/app/api/cron/site-metrics/route";

const BOTH = ["Site Joins - Life At Lakewood", "Hand Raises - Life At Lakewood", "Site Joins by Day - Life At Lakewood"];

beforeEach(() => {
  asked.labels = [];
  asked.closeRateId = null;
  asked.adsPulls = 0;
  process.env.CRON_SECRET = "cron-secret";
});

describe("asking for the site metric reports", () => {
  it("the Refresh button asks for the monthly and the daily reports", async () => {
    const res = await refresh();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ requested: 3, failed: [] });
    expect(asked.labels).toEqual([BOTH]);
  });

  it("the daily cron asks for the monthly and the daily reports, and the Commission Check Schedule the War Room's income is read from", async () => {
    const res = await cron(
      new NextRequest("http://localhost/api/cron/salesforce-reports", { headers: { authorization: "Bearer cron-secret" } }),
    );
    expect(res.status).toBe(200);
    expect(asked.labels).toEqual([[...BOTH, "Commission Check Schedule - Owner V2"]]);
  });

  it("the daily cron reads Google Ads spend as well, and says how it went", async () => {
    const res = await cron(
      new NextRequest("http://localhost/api/cron/salesforce-reports", { headers: { authorization: "Bearer cron-secret" } }),
    );
    expect(await res.json()).toEqual({
      requested: 4,
      failed: [],
      googleAds: { connected: false, synced: [], unmatched: [], failed: [], error: null },
    });
    expect(asked.adsPulls).toBe(1);
  });

  it("the daily cron also asks for the overall close rates, once that report exists", async () => {
    asked.closeRateId = "00OUp000002EfGhMAK";
    await cron(
      new NextRequest("http://localhost/api/cron/salesforce-reports", { headers: { authorization: "Bearer cron-secret" } }),
    );
    expect(asked.labels).toEqual([[...BOTH, "Close Rate (All Time)", "Commission Check Schedule - Owner V2"]]);
  });

  it("the half-hourly cron asks for the daily reports only", async () => {
    const res = await halfHourly(
      new NextRequest("http://localhost/api/cron/site-metrics", { headers: { authorization: "Bearer cron-secret" } }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ requested: 1, failed: [] });
    expect(asked.labels).toEqual([["Site Joins by Day - Life At Lakewood"]]);
  });

  it("the half-hourly cron asks for nothing without its secret", async () => {
    const res = await halfHourly(new NextRequest("http://localhost/api/cron/site-metrics"));
    expect(res.status).toBe(401);
    expect(asked.labels).toEqual([]);
    expect(asked.adsPulls).toBe(0);
  });

  it("the cron asks for nothing without its secret", async () => {
    const res = await cron(new NextRequest("http://localhost/api/cron/salesforce-reports"));
    expect(res.status).toBe(401);
    expect(asked.labels).toEqual([]);
    expect(asked.adsPulls).toBe(0);
  });
});
