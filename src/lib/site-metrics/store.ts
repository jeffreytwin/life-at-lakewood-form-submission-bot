/**
 * The homepage's site joins and hand raises (Jeff, 2026-12-14): a count per
 * number, site and month in site_metric_months (migration 100), and each
 * report's last sync in the War Room's wr_syncs, as "site_joins:<site>" or
 * "hand_raises:<site>".
 */

import { supabase } from "@/lib/supabase/client";
import type { FeedSync } from "@/lib/war-room/store";
import type { Metric, MonthCount, Site } from "./parse-metric-report";

/** The report's feed in wr_syncs: "site_joins:Life At Lakewood". */
export const feedKey = (metric: Metric, site: Site) => `${metric}:${site}`;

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

/** The syncs of these feeds, by feed; a feed never synced is left out. */
export async function getSyncs(feeds: string[]): Promise<Map<string, FeedSync>> {
  const { data, error } = await supabase.from("wr_syncs").select("feed, synced_at, row_count, error").in("feed", feeds);
  if (error) throw error;
  return new Map(
    (data ?? []).map((r) => [r.feed as string, { syncedAt: r.synced_at, rowCount: r.row_count, error: r.error }]),
  );
}
