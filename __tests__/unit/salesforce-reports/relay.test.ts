import { describe, expect, it, vi } from "vitest";
import {
  closingScheduleReport,
  requestReports,
  savedReports,
  SITE_METRIC_DAY_REPORTS,
  SITE_METRIC_REPORTS,
  type RelayReport,
} from "@/lib/salesforce-reports/relay";

const HOOK = "https://hooks.example.test/catch/1/abc/";

const reports: RelayReport[] = [
  { label: "Site Joins - Life At Parrish", reportId: "00OUp0000042joLMAQ", details: false, path: "site-metrics" },
  { label: "Booked", reportId: "00OUp000001i4LtMAI", details: true, path: "war-room/booked-revenue" },
];

describe("requestReports", () => {
  it("asks the relay Zap for each report with its id, details and path", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    const outcome = await requestReports(reports, { hook: HOOK, fetchImpl: fetchImpl as unknown as typeof fetch });

    expect(outcome).toEqual({ requested: 2, failed: [] });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const calls = fetchImpl.mock.calls as unknown as [string, RequestInit][];
    const bodies = calls.map(([url, init]) => ({ url, body: JSON.parse(String(init.body)) }));
    expect(bodies).toEqual([
      { url: HOOK, body: { report_id: "00OUp0000042joLMAQ", details: "false", path: "site-metrics" } },
      { url: HOOK, body: { report_id: "00OUp000001i4LtMAI", details: "true", path: "war-room/booked-revenue" } },
    ]);
  });

  it("keeps going when the Zap refuses one report", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response("nope", { status: 500 }))
      .mockResolvedValueOnce(new Response("{}", { status: 200 }));
    const outcome = await requestReports(reports, { hook: HOOK, fetchImpl: fetchImpl as unknown as typeof fetch });

    expect(outcome.requested).toBe(1);
    expect(outcome.failed).toEqual([{ label: "Site Joins - Life At Parrish", error: "The relay Zap answered 500" }]);
  });

  it("keeps going when a request can't be sent at all", async () => {
    const fetchImpl = vi
      .fn()
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce(new Response("{}", { status: 200 }));
    const outcome = await requestReports(reports, { hook: HOOK, fetchImpl: fetchImpl as unknown as typeof fetch });

    expect(outcome.requested).toBe(1);
    expect(outcome.failed).toEqual([{ label: "Site Joins - Life At Parrish", error: "network down" }]);
  });

  it("refuses to run without the hook address", async () => {
    await expect(requestReports(reports, { hook: "  " })).rejects.toThrow("ZAPIER_REPORT_RELAY_HOOK is not set");
  });
});

describe("SITE_METRIC_REPORTS", () => {
  it("has a site joins and a hand raises report for each of the five sites, totals only", () => {
    expect(SITE_METRIC_REPORTS).toHaveLength(10);
    expect(SITE_METRIC_REPORTS.filter((r) => r.label.startsWith("Site Joins"))).toHaveLength(5);
    expect(SITE_METRIC_REPORTS.filter((r) => r.label.startsWith("Hand Raises"))).toHaveLength(5);
    expect(new Set(SITE_METRIC_REPORTS.map((r) => r.reportId)).size).toBe(10);
    for (const r of SITE_METRIC_REPORTS) {
      expect(r.reportId).toMatch(/^00O[a-zA-Z0-9]{15}$/);
      expect(r.details).toBe(false);
      expect(r.path).toBe("site-metrics");
    }
  });
});

describe("SITE_METRIC_DAY_REPORTS", () => {
  it("has a by-Day copy of each of the ten, sharing no id with the monthly ones", () => {
    expect(SITE_METRIC_DAY_REPORTS).toHaveLength(10);
    expect(SITE_METRIC_DAY_REPORTS.filter((r) => r.label.startsWith("Site Joins by Day - "))).toHaveLength(5);
    expect(SITE_METRIC_DAY_REPORTS.filter((r) => r.label.startsWith("Hand Raises by Day - "))).toHaveLength(5);
    expect(new Set(SITE_METRIC_DAY_REPORTS.map((r) => r.reportId)).size).toBe(10);
    const monthly = new Set(SITE_METRIC_REPORTS.map((r) => r.reportId));
    for (const r of SITE_METRIC_DAY_REPORTS) {
      expect(r.reportId).toMatch(/^00O[a-zA-Z0-9]{15}$/);
      expect(monthly.has(r.reportId)).toBe(false);
      expect(r.details).toBe(false);
      expect(r.path).toBe("site-metrics");
    }
  });
});

describe("the reports asked for by an id the hub has learned", () => {
  it("asks for the Commission Check Schedule with details, to the War Room's closings webhook", () => {
    expect(closingScheduleReport("00OUp000001AbCdMAK")).toEqual({
      label: "Commission Check Schedule - Owner",
      reportId: "00OUp000001AbCdMAK",
      details: true,
      path: "war-room/closings",
    });
  });

  it("asks for each report it has an id for, and none it hasn't", () => {
    expect(savedReports({ booked: "00OUp000001BookMAK", closingSchedule: "00OUp000001SchdMAK", allTimeCloseRate: "00OUp000001RateMAK" }).map((r) => r.path)).toEqual([
      "war-room/booked-revenue",
      "war-room/closings",
      "war-room/close-rates",
    ]);
    expect(savedReports({ booked: "00OUp000001BookMAK", closingSchedule: null }).map((r) => r.path)).toEqual(["war-room/booked-revenue"]);
    expect(savedReports({})).toEqual([]);
  });
});
