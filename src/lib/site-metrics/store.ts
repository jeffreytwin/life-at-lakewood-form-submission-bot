/**
 * The homepage's site joins and hand raises (Jeff, 2026-12-14): a count per
 * number, site and month in site_metric_months (migration 100), and from the
 * daily reports a count per number, site and day in site_metric_days
 * (migration 101). Each report's last sync is in the War Room's wr_syncs, as
 * "site_joins:<site>" or "hand_raises:<site>" for the monthly ones and
 * "site_joins_days:<site>" or "hand_raises_days:<site>" for the daily ones.
 */

import { supabase } from "@/lib/supabase/client";
import type { FeedSync } from "@/lib/war-room/store";
import type { DayCount, Metric, MonthCount, Site } from "./parse-metric-report";

export { dayFeedKey, feedKey } from "./parse-metric-report";

export interface StoredMonth {
  metric: Metric;
  site: string;
  month: string;
  count: number;
}

/** How many months are held for this number and site. */
export async function countStoredMonths(metric: Metric, site: Site): Promise<number> {
  const { count, error } = await supabase
    .from("site_metric_months")
    .select("month", { count: "exact", head: true })
    .eq("metric", metric)
    .eq("site", site);
  if (error) throw error;
  return count ?? 0;
}

/**
 * The report is the whole picture for the months in its window: its months
 * are written, then any other month held inside the window (one whose
 * records have all gone) is dropped. Written before dropping, so a failure
 * partway leaves an old count, never a missing one.
 */
export async function replaceMonths(
  metric: Metric,
  site: Site,
  window: string[],
  months: MonthCount[],
): Promise<{ removed: number }> {
  const syncedAt = new Date().toISOString();
  if (months.length > 0) {
    const { error } = await supabase
      .from("site_metric_months")
      .upsert(
        months.map((m) => ({ metric, site, month: m.month, count: m.count, synced_at: syncedAt })),
        { onConflict: "metric,site,month" },
      );
    if (error) throw error;
  }
  const keep = new Set(months.map((m) => m.month));
  const stale = window.filter((m) => !keep.has(m));
  if (stale.length === 0) return { removed: 0 };
  const { data, error } = await supabase
    .from("site_metric_months")
    .delete()
    .eq("metric", metric)
    .eq("site", site)
    .in("month", stale)
    .select("month");
  if (error) throw error;
  return { removed: (data ?? []).length };
}

/** Every count held from `from` to `to` ("2025-12" to "2026-12"). */
export async function listMonths(from: string, to: string): Promise<StoredMonth[]> {
  const { data, error } = await supabase
    .from("site_metric_months")
    .select("metric, site, month, count")
    .gte("month", from)
    .lte("month", to);
  if (error) throw error;
  return (data ?? []).map((r) => ({ metric: r.metric as Metric, site: r.site, month: r.month, count: Number(r.count) }));
}

export interface StoredDay {
  metric: Metric;
  site: string;
  /** "2026-12-14" */
  day: string;
  count: number;
}

// The API hands back at most 1,000 rows a request, and an all-time daily
// report for a site runs past that within a few years: rows are read a page
// at a time, and written and dropped in chunks so no one request is huge.
const PAGE = 1000;
const CHUNK = 500;

/** How many days are held for this number and site. */
export async function countStoredDays(metric: Metric, site: Site): Promise<number> {
  const { count, error } = await supabase
    .from("site_metric_days")
    .select("day", { count: "exact", head: true })
    .eq("metric", metric)
    .eq("site", site);
  if (error) throw error;
  return count ?? 0;
}

/** The days held for this number and site from `from` to `to`, inclusive. */
async function heldDays(metric: Metric, site: Site, from: string, to: string): Promise<string[]> {
  const out: string[] = [];
  for (let start = 0; ; start += PAGE) {
    const { data, error } = await supabase
      .from("site_metric_days")
      .select("day")
      .eq("metric", metric)
      .eq("site", site)
      .gte("day", from)
      .lte("day", to)
      .order("day")
      .range(start, start + PAGE - 1);
    if (error) throw error;
    out.push(...(data ?? []).map((r) => String(r.day).slice(0, 10)));
    if ((data ?? []).length < PAGE) return out;
  }
}

/**
 * A daily report is the whole picture for the days from its first to its
 * last (`dayWindow`), as a monthly one is for its months: its days are
 * written, then any other day held inside the window is dropped. Written
 * before dropping, so a failure partway leaves an old count, never a
 * missing one.
 */
export async function replaceDays(
  metric: Metric,
  site: Site,
  dayWindow: { from: string; to: string } | null,
  days: DayCount[],
): Promise<{ removed: number }> {
  const syncedAt = new Date().toISOString();
  for (let i = 0; i < days.length; i += CHUNK) {
    const { error } = await supabase
      .from("site_metric_days")
      .upsert(
        days.slice(i, i + CHUNK).map((d) => ({ metric, site, day: d.day, count: d.count, synced_at: syncedAt })),
        { onConflict: "metric,site,day" },
      );
    if (error) throw error;
  }
  if (!dayWindow) return { removed: 0 };
  const keep = new Set(days.map((d) => d.day));
  const stale = (await heldDays(metric, site, dayWindow.from, dayWindow.to)).filter((d) => !keep.has(d));
  let removed = 0;
  for (let i = 0; i < stale.length; i += CHUNK) {
    const { data, error } = await supabase
      .from("site_metric_days")
      .delete()
      .eq("metric", metric)
      .eq("site", site)
      .in("day", stale.slice(i, i + CHUNK))
      .select("day");
    if (error) throw error;
    removed += (data ?? []).length;
  }
  return { removed };
}

/** Every day's count held from `from` to `to` ("2026-12-01" to "2026-12-14"), inclusive. */
export async function listDays(from: string, to: string): Promise<StoredDay[]> {
  const out: StoredDay[] = [];
  for (let start = 0; ; start += PAGE) {
    const { data, error } = await supabase
      .from("site_metric_days")
      .select("metric, site, day, count")
      .gte("day", from)
      .lte("day", to)
      .order("metric")
      .order("site")
      .order("day")
      .range(start, start + PAGE - 1);
    if (error) throw error;
    out.push(
      ...(data ?? []).map((r) => ({
        metric: r.metric as Metric,
        site: r.site,
        day: String(r.day).slice(0, 10),
        count: Number(r.count),
      })),
    );
    if ((data ?? []).length < PAGE) return out;
  }
}

/** The syncs of these feeds, by feed; a feed never synced is left out. */
export async function getSyncs(feeds: string[]): Promise<Map<string, FeedSync>> {
  const { data, error } = await supabase.from("wr_syncs").select("feed, synced_at, row_count, error").in("feed", feeds);
  if (error) throw error;
  return new Map(
    (data ?? []).map((r) => [r.feed as string, { syncedAt: r.synced_at, rowCount: r.row_count, error: r.error }]),
  );
}
