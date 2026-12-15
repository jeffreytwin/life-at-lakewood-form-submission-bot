import { describe, it, expect } from "vitest";
import {
  addDays,
  hasDaily,
  isDay,
  rangeLabel,
  resolveRange,
  summarizeSiteMetrics,
  wholeMonths,
  type DateRange,
} from "@/lib/site-metrics/summary";
import type { StoredDay, StoredMonth } from "@/lib/site-metrics/store";
import type { FeedSync } from "@/lib/war-room/store";

const synced = (syncedAt: string | null, error: string | null = null): FeedSync => ({ syncedAt, rowCount: 1, error });
const month = (metric: StoredMonth["metric"], site: string, m: string, count: number): StoredMonth => ({
  metric,
  site,
  month: m,
  count,
});
const day = (metric: StoredDay["metric"], site: string, d: string, count: number): StoredDay => ({
  metric,
  site,
  day: d,
  count,
});

// 10 a.m. Eastern, December 14.
const DECEMBER = new Date("2026-12-14T15:00:00Z");
// 10 a.m. Eastern, January 5.
const JANUARY = new Date("2027-01-05T15:00:00Z");

/** The range a preset gives at `now`, failing the test if it's an error. */
function range(name: string | null, now = DECEMBER, extra: { from?: string; to?: string; daily?: boolean } = {}): DateRange {
  const r = resolveRange({ now, range: name, from: extra.from, to: extra.to, daily: extra.daily ?? false });
  if ("error" in r) throw new Error(r.error);
  return r;
}

describe("resolveRange", () => {
  it("gives each preset's days, Eastern time", () => {
    const spans = (now: Date) =>
      Object.fromEntries(
        ["today", "yesterday", "last_7_days", "last_30_days", "this_month", "last_month", "this_year"].map((n) => {
          const r = range(n, now);
          return [n, [r.from, r.to]];
        }),
      );
    expect(spans(DECEMBER)).toEqual({
      today: ["2026-12-14", "2026-12-14"],
      yesterday: ["2026-12-13", "2026-12-13"],
      last_7_days: ["2026-12-08", "2026-12-14"],
      last_30_days: ["2026-11-15", "2026-12-14"],
      this_month: ["2026-12-01", "2026-12-14"],
      last_month: ["2026-11-01", "2026-11-30"],
      this_year: ["2026-01-01", "2026-12-14"],
    });
    // In January last month is last year's December.
    expect(spans(JANUARY)).toMatchObject({
      last_month: ["2026-12-01", "2026-12-31"],
      this_year: ["2027-01-01", "2027-01-05"],
      last_7_days: ["2026-12-30", "2027-01-05"],
    });
  });

  it("goes by the Eastern day, not UTC's", () => {
    // 10 p.m. Eastern on December 14 is already the 15th in UTC.
    const late = new Date("2026-12-15T03:00:00Z");
    expect(range("today", late)).toMatchObject({ from: "2026-12-14", to: "2026-12-14", label: "Dec 14, 2026" });
    // 8 p.m. Eastern on November 30 is already December in UTC.
    expect(range("this_month", new Date("2026-12-01T01:00:00Z"))).toMatchObject({ from: "2026-11-01", to: "2026-11-30" });
    // Just after midnight Eastern on New Year's Day, yesterday is last year's.
    expect(range("yesterday", new Date("2027-01-01T05:30:00Z"))).toMatchObject({ from: "2026-12-31", to: "2026-12-31" });
    // Summer time: 11 p.m. Eastern on July 31 is August 1 in UTC.
    expect(range("today", new Date("2026-08-01T03:00:00Z")).from).toBe("2026-07-31");
  });

  it("defaults to today once a daily report has come through, else this month", () => {
    expect(range(null, DECEMBER, { daily: true })).toMatchObject({ range: "today", from: "2026-12-14" });
    expect(range(null, DECEMBER, { daily: false })).toMatchObject({ range: "this_month", from: "2026-12-01" });
    expect(range("", DECEMBER, { daily: false }).range).toBe("this_month");
    // A range asked for is given, daily or not.
    expect(range("last_month", DECEMBER, { daily: true }).range).toBe("last_month");
  });

  it("takes a custom range, inclusive", () => {
    expect(range("custom", DECEMBER, { from: "2026-10-15", to: "2026-11-02" })).toEqual({
      range: "custom",
      from: "2026-10-15",
      to: "2026-11-02",
      label: "Oct 15 – Nov 2, 2026",
    });
    expect(range("custom", DECEMBER, { from: "2026-12-03", to: "2026-12-03" }).label).toBe("Dec 3, 2026");
  });

  it("refuses a custom range that's missing, isn't real dates, or runs backwards, and an unknown range", () => {
    const err = (r: string | null, from?: string, to?: string) => {
      const out = resolveRange({ now: DECEMBER, range: r, from, to, daily: false });
      return "error" in out ? out.error : null;
    };
    expect(err("custom")).toMatch(/needs `from` and `to`/);
    expect(err("custom", "2026-12-01")).toMatch(/needs `from` and `to`/);
    expect(err("custom", "2026-02-30", "2026-03-01")).toMatch(/real dates/);
    expect(err("custom", "12/01/2026", "2026-12-14")).toMatch(/real dates/);
    expect(err("custom", "2026-12-14", "2026-12-01")).toBe("The custom range runs backwards: 2026-12-14 is after 2026-12-01");
    expect(err("fortnight")).toMatch(/Unknown range "fortnight"/);
  });
});

describe("date helpers", () => {
  it("rangeLabel says the dates in words", () => {
    expect(rangeLabel("2026-12-14", "2026-12-14")).toBe("Dec 14, 2026");
    expect(rangeLabel("2026-12-01", "2026-12-14")).toBe("Dec 1 – 14, 2026");
    expect(rangeLabel("2026-11-01", "2026-12-14")).toBe("Nov 1 – Dec 14, 2026");
    expect(rangeLabel("2025-12-01", "2026-01-14")).toBe("Dec 1, 2025 – Jan 14, 2026");
  });

  it("addDays and isDay", () => {
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(isDay("2026-12-14")).toBe(true);
    expect(isDay("2026-13-01")).toBe(false);
    expect(isDay("2026-12-1")).toBe(false);
    expect(isDay(null)).toBe(false);
  });

  it("wholeMonths: from the 1st to a month's end, or to today or later", () => {
    const whole = (r: DateRange | { from: string; to: string }) => wholeMonths(r, DECEMBER);
    expect(whole(range("this_month"))).toEqual({ from: "2026-12", to: "2026-12" });
    expect(whole(range("last_month"))).toEqual({ from: "2026-11", to: "2026-11" });
    expect(whole(range("this_year"))).toEqual({ from: "2026-01", to: "2026-12" });
    expect(whole({ from: "2026-02-01", to: "2026-02-28" })).toEqual({ from: "2026-02", to: "2026-02" });
    expect(whole({ from: "2026-12-01", to: "2026-12-31" })).toEqual({ from: "2026-12", to: "2026-12" });
    for (const r of [range("today"), range("yesterday"), range("last_7_days"), range("last_30_days")]) {
      expect(whole(r)).toBeNull();
    }
    expect(whole({ from: "2026-11-01", to: "2026-12-10" })).toBeNull();
    expect(whole({ from: "2026-11-02", to: "2026-11-30" })).toBeNull();
    expect(whole({ from: "2026-02-01", to: "2026-02-27" })).toBeNull();
  });
});

describe("summarizeSiteMetrics", () => {
  const months = [
    month("site_joins", "Life At Lakewood", "2025-12", 50),
    month("site_joins", "Life At Lakewood", "2026-01", 10),
    month("site_joins", "Life At Lakewood", "2026-11", 30),
    month("site_joins", "Life At Lakewood", "2026-12", 4),
    month("site_joins", "Life At Parrish", "2026-12", 2),
    month("hand_raises", "Life At Lakewood", "2026-12", 9),
  ];
  const monthlySyncs = () =>
    new Map([
      ["site_joins:Life At Lakewood", synced("2026-12-14T11:00:00Z")],
      ["site_joins:Life At Parrish", synced("2026-12-13T11:00:00Z", "The report has no months, but 3 are held")],
    ]);

  it("answers this month from the months while no daily report has come through", () => {
    const summary = summarizeSiteMetrics({
      now: DECEMBER,
      range: range("this_month"),
      months,
      days: [],
      syncs: monthlySyncs(),
    });
    expect(summary).toMatchObject({
      range: "this_month",
      from: "2026-12-01",
      to: "2026-12-14",
      label: "Dec 1 – 14, 2026",
      daily: false,
    });
    const [joins, raises] = summary.metrics;
    expect(joins).toMatchObject({ metric: "site_joins", label: "Site Joins", ready: true, awaitingDaily: false });
    // The older of the two syncs used.
    expect(joins.syncedAt).toBe("2026-12-13T11:00:00Z");
    expect(joins.errors).toEqual([{ feed: "site_joins:Life At Parrish", error: "The report has no months, but 3 are held" }]);
    expect(joins.sites).toEqual([
      { site: "Life At Lakewood", count: 4, syncedAt: "2026-12-14T11:00:00Z" },
      // Never synced: unknown, not zero.
      { site: "Life in Wellen Park", count: null, syncedAt: null },
      { site: "Life At Parrish", count: 2, syncedAt: "2026-12-13T11:00:00Z" },
      { site: "Life in Longboat Key", count: null, syncedAt: null },
      { site: "Life At Sarasota", count: null, syncedAt: null },
    ]);
    expect(joins.total).toEqual({ site: "All sites", count: 6 });

    // Rows held but no report ever synced: not ready, nothing known.
    expect(raises).toMatchObject({ metric: "hand_raises", label: "Positive Hand Raises", ready: false, syncedAt: null });
    expect(raises.total).toEqual({ site: "All sites", count: null });
  });

  it("adds up the months a longer range covers", () => {
    const year = summarizeSiteMetrics({ now: DECEMBER, range: range("this_year"), months, days: [], syncs: monthlySyncs() });
    // Last December isn't this year's.
    expect(year.metrics[0].sites[0].count).toBe(44);
    expect(year.metrics[0].total.count).toBe(46);
    const last = summarizeSiteMetrics({ now: DECEMBER, range: range("last_month"), months, days: [], syncs: monthlySyncs() });
    expect(last.metrics[0].sites[0].count).toBe(30);
    expect(last.metrics[0].sites[2].count).toBe(0);
  });

  it("in January, takes last month from last year's December", () => {
    const syncs = new Map([["site_joins:Life At Lakewood", synced("2027-01-05T11:00:00Z")]]);
    const summary = summarizeSiteMetrics({
      now: JANUARY,
      range: range("last_month", JANUARY),
      months: [...months, month("site_joins", "Life At Lakewood", "2027-01", 1)],
      days: [],
      syncs,
    });
    expect(summary.label).toBe("Dec 1 – 31, 2026");
    expect(summary.metrics[0].sites[0].count).toBe(4);
  });

  it("can't answer today, a week or a part-month from months: unknown, and says it's waiting on the daily reports", () => {
    for (const r of [range("today"), range("last_7_days"), range("custom", DECEMBER, { from: "2026-11-01", to: "2026-12-10" })]) {
      const joins = summarizeSiteMetrics({ now: DECEMBER, range: r, months, days: [], syncs: monthlySyncs() }).metrics[0];
      expect(joins.ready).toBe(true);
      expect(joins.awaitingDaily).toBe(true);
      expect(joins.sites.every((s) => s.count === null && s.syncedAt === null)).toBe(true);
      expect(joins.total.count).toBeNull();
      expect(joins.syncedAt).toBeNull();
    }
  });

  it("answers any range from a site's days once its daily report has come through, the rest from months or not at all", () => {
    const days = [
      day("site_joins", "Life At Lakewood", "2026-11-30", 7),
      day("site_joins", "Life At Lakewood", "2026-12-01", 1),
      day("site_joins", "Life At Lakewood", "2026-12-13", 2),
      day("site_joins", "Life At Lakewood", "2026-12-14", 3),
      day("hand_raises", "Life At Lakewood", "2026-12-14", 5),
    ];
    const syncs = monthlySyncs();
    syncs.set("site_joins_days:Life At Lakewood", synced("2026-12-14T12:00:00Z"));
    syncs.set("hand_raises_days:Life At Parrish", synced(null, "isn't grouped down by Date of Positive Response"));
    expect(hasDaily(syncs)).toBe(true);

    const today = summarizeSiteMetrics({ now: DECEMBER, range: range(null, DECEMBER, { daily: true }), months, days, syncs });
    expect(today).toMatchObject({ range: "today", label: "Dec 14, 2026", daily: true });
    const joins = today.metrics[0];
    expect(joins.sites[0]).toEqual({ site: "Life At Lakewood", count: 3, syncedAt: "2026-12-14T12:00:00Z" });
    // Parrish has months only: unknown for today.
    expect(joins.sites[2]).toEqual({ site: "Life At Parrish", count: null, syncedAt: null });
    expect(joins.awaitingDaily).toBe(true);
    expect(joins.total.count).toBe(3);
    expect(joins.syncedAt).toBe("2026-12-14T12:00:00Z");
    // A daily feed's error shows; a hand raises daily feed that never synced doesn't make it ready.
    const raises = today.metrics[1];
    expect(raises.ready).toBe(false);
    expect(raises.errors).toEqual([
      { feed: "hand_raises_days:Life At Parrish", error: "isn't grouped down by Date of Positive Response" },
    ]);

    const thisMonth = summarizeSiteMetrics({ now: DECEMBER, range: range("this_month"), months, days, syncs }).metrics[0];
    // Lakewood from its days (November 30 left out), Parrish from its month.
    expect(thisMonth.sites[0].count).toBe(6);
    expect(thisMonth.sites[2].count).toBe(2);
    expect(thisMonth.total.count).toBe(8);
    expect(thisMonth.awaitingDaily).toBe(false);
    // The older of the daily (Lakewood) and monthly (Parrish) syncs used.
    expect(thisMonth.syncedAt).toBe("2026-12-13T11:00:00Z");

    const custom = summarizeSiteMetrics({
      now: DECEMBER,
      range: range("custom", DECEMBER, { from: "2026-11-30", to: "2026-12-01" }),
      months,
      days,
      syncs,
    }).metrics[0];
    expect(custom.sites[0].count).toBe(8);
  });

  it("is not ready with nothing synced, nothing known", () => {
    const summary = summarizeSiteMetrics({ now: DECEMBER, range: range(null), months: [], days: [], syncs: new Map() });
    expect(summary.daily).toBe(false);
    expect(summary.range).toBe("this_month");
    for (const m of summary.metrics) {
      expect(m).toMatchObject({ ready: false, syncedAt: null, errors: [], awaitingDaily: false });
      expect(m.total).toEqual({ site: "All sites", count: null });
    }
  });

  it("shows an error for a feed that has never synced", () => {
    const syncs = new Map([["hand_raises:Life in Longboat Key", synced(null, "isn't grouped down by Date of Positive Response")]]);
    const raises = summarizeSiteMetrics({ now: DECEMBER, range: range(null), months: [], days: [], syncs }).metrics[1];
    expect(raises.ready).toBe(false);
    expect(raises.errors).toEqual([
      { feed: "hand_raises:Life in Longboat Key", error: "isn't grouped down by Date of Positive Response" },
    ]);
  });
});
