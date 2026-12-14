import { describe, it, expect } from "vitest";
import { monthRange, summarizeSiteMetrics } from "@/lib/site-metrics/summary";
import type { StoredMonth } from "@/lib/site-metrics/store";
import type { FeedSync } from "@/lib/war-room/store";

const synced = (syncedAt: string | null, error: string | null = null): FeedSync => ({ syncedAt, rowCount: 1, error });
const row = (metric: StoredMonth["metric"], site: string, month: string, count: number): StoredMonth => ({
  metric,
  site,
  month,
  count,
});

// 10 a.m. Eastern, December 14.
const DECEMBER = new Date("2026-12-14T15:00:00Z");

describe("summarizeSiteMetrics", () => {
  it("adds up this month, last month and the year per site and all together", () => {
    const rows = [
      row("site_joins", "Life At Lakewood", "2025-12", 50),
      row("site_joins", "Life At Lakewood", "2026-01", 10),
      row("site_joins", "Life At Lakewood", "2026-11", 30),
      row("site_joins", "Life At Lakewood", "2026-12", 4),
      row("site_joins", "Life At Parrish", "2026-12", 2),
      row("hand_raises", "Life At Lakewood", "2026-12", 9),
    ];
    const syncs = new Map([
      ["site_joins:Life At Lakewood", synced("2026-12-14T11:00:00Z")],
      ["site_joins:Life At Parrish", synced("2026-12-13T11:00:00Z", "The report has no months, but 3 are held")],
    ]);
    const summary = summarizeSiteMetrics({ now: DECEMBER, rows, syncs });
    expect(summary).toMatchObject({ year: 2026, thisMonth: "2026-12", lastMonth: "2026-11" });

    const [joins, raises] = summary.metrics;
    expect(joins.metric).toBe("site_joins");
    expect(joins.label).toBe("Site Joins");
    expect(joins.ready).toBe(true);
    // The older of the two syncs.
    expect(joins.syncedAt).toBe("2026-12-13T11:00:00Z");
    expect(joins.errors).toEqual([
      { feed: "site_joins:Life At Parrish", error: "The report has no months, but 3 are held" },
    ]);
    expect(joins.sites.map((s) => s.site)).toEqual([
      "Life At Lakewood",
      "Life in Wellen Park",
      "Life At Parrish",
      "Life in Longboat Key",
      "Life At Sarasota",
    ]);
    expect(joins.sites[0]).toEqual({
      site: "Life At Lakewood",
      thisMonth: 4,
      lastMonth: 30,
      // Last December isn't this year's.
      yearToDate: 44,
      syncedAt: "2026-12-14T11:00:00Z",
    });
    expect(joins.sites[1]).toEqual({ site: "Life in Wellen Park", thisMonth: 0, lastMonth: 0, yearToDate: 0, syncedAt: null });
    expect(joins.total).toEqual({ site: "All sites", thisMonth: 6, lastMonth: 30, yearToDate: 46 });

    // Rows held but no report ever synced: not ready.
    expect(raises).toMatchObject({ metric: "hand_raises", label: "Positive Hand Raises", ready: false, syncedAt: null });
  });

  it("in January, takes last month from December when last year was reported", () => {
    const rows = [
      row("hand_raises", "Life At Lakewood", "2026-06", 5),
      row("hand_raises", "Life At Lakewood", "2026-12", 7),
      row("hand_raises", "Life At Lakewood", "2027-01", 1),
      // This year only: December is unknown, not zero.
      row("hand_raises", "Life At Sarasota", "2027-01", 2),
    ];
    const syncs = new Map([["hand_raises:Life At Lakewood", synced("2027-01-05T11:00:00Z")]]);
    const summary = summarizeSiteMetrics({ now: new Date("2027-01-05T15:00:00Z"), rows, syncs });
    expect(summary).toMatchObject({ year: 2027, thisMonth: "2027-01", lastMonth: "2026-12" });
    const raises = summary.metrics[1];
    expect(raises.sites[0]).toMatchObject({ thisMonth: 1, lastMonth: 7, yearToDate: 1 });
    expect(raises.sites[4]).toMatchObject({ thisMonth: 2, lastMonth: null, yearToDate: 2 });
    expect(raises.total).toEqual({ site: "All sites", thisMonth: 3, lastMonth: 7, yearToDate: 3 });
    expect(summary.metrics[0].total.lastMonth).toBeNull();
  });

  it("goes by the Eastern month, not UTC's", () => {
    // 8 p.m. Eastern on November 30 is already December in UTC.
    const summary = summarizeSiteMetrics({ now: new Date("2026-12-01T01:00:00Z"), rows: [], syncs: new Map() });
    expect(summary.thisMonth).toBe("2026-11");
    expect(monthRange(new Date("2026-12-01T01:00:00Z"))).toEqual({ from: "2025-01", to: "2026-11" });
  });

  it("is not ready with nothing synced, zeros all round", () => {
    const summary = summarizeSiteMetrics({ now: DECEMBER, rows: [], syncs: new Map() });
    for (const m of summary.metrics) {
      expect(m).toMatchObject({ ready: false, syncedAt: null, errors: [] });
      expect(m.total).toEqual({ site: "All sites", thisMonth: 0, lastMonth: 0, yearToDate: 0 });
    }
  });

  it("shows an error for a feed that has never synced", () => {
    const syncs = new Map([["hand_raises:Life in Longboat Key", synced(null, "isn't grouped down by Date of Positive Response")]]);
    const raises = summarizeSiteMetrics({ now: DECEMBER, rows: [], syncs }).metrics[1];
    expect(raises.ready).toBe(false);
    expect(raises.errors).toEqual([
      { feed: "hand_raises:Life in Longboat Key", error: "isn't grouped down by Date of Positive Response" },
    ]);
  });
});
