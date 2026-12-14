/**
 * The homepage's site joins and hand raises (Jeff, 2026-12-14): for each
 * number, this month, last month and the year to date, per site and all
 * together, from the counts the Salesforce reports leave in
 * site_metric_months. Months are Eastern time.
 */

import type { FeedSync } from "@/lib/war-room/store";
import { easternParts } from "@/lib/war-room/sample-metrics";
import { feedKey, METRIC_LABELS, METRICS, SITES, type Metric } from "./parse-metric-report";
import type { StoredMonth } from "./store";

export interface SiteFigures {
  /** A site's name, or "All sites" */
  site: string;
  thisMonth: number;
  /**
   * Null only in January, for a site with nothing stored from last year
   * (a report covering this year only can't speak for December).
   */
  lastMonth: number | null;
  yearToDate: number;
}

export interface MetricSummary {
  metric: Metric;
  label: string;
  /** False until a report for any site of this number has come through. */
  ready: boolean;
  /** The oldest last sync among its sites that have synced, so "as of" never overstates. */
  syncedAt: string | null;
  /** Feeds whose latest send was refused, and why. */
  errors: { feed: string; error: string }[];
  /** Every site, in order, zero-filled. */
  sites: (SiteFigures & { syncedAt: string | null })[];
  total: SiteFigures;
}

export interface SiteMetricsSummary {
  year: number;
  /** "2026-12" */
  thisMonth: string;
  /** "2026-11" */
  lastMonth: string;
  metrics: MetricSummary[];
}

const pad = (n: number) => String(n).padStart(2, "0");

/** The months to read for `now`: last year's, for January's last month, through this one. */
export function monthRange(now: Date): { from: string; to: string } {
  const { year, month } = easternParts(now);
  return { from: `${year - 1}-01`, to: `${year}-${pad(month)}` };
}

export function summarizeSiteMetrics({
  now,
  rows,
  syncs,
}: {
  now: Date;
  rows: StoredMonth[];
  syncs: Map<string, FeedSync>;
}): SiteMetricsSummary {
  const { year, month } = easternParts(now);
  const thisMonth = `${year}-${pad(month)}`;
  const lastMonth = month === 1 ? `${year - 1}-12` : `${year}-${pad(month - 1)}`;
  const yearStart = `${year}-01`;

  const metrics = METRICS.map((metric): MetricSummary => {
    const sites = SITES.map((site) => {
      const mine = rows.filter((r) => r.metric === metric && r.site === site);
      const at = (m: string) => mine.find((r) => r.month === m)?.count ?? 0;
      // In January, December is last year's: known only if last year was reported.
      const lastKnown = month !== 1 || mine.some((r) => r.month < yearStart);
      return {
        site,
        thisMonth: at(thisMonth),
        lastMonth: lastKnown ? at(lastMonth) : null,
        yearToDate: mine.filter((r) => r.month >= yearStart && r.month <= thisMonth).reduce((n, r) => n + r.count, 0),
        syncedAt: syncs.get(feedKey(metric, site))?.syncedAt ?? null,
      };
    });
    const lastMonths = sites.map((s) => s.lastMonth).filter((n): n is number => n !== null);
    const synced = sites.map((s) => s.syncedAt).filter((t): t is string => !!t);
    const errors = SITES.flatMap((site) => {
      const feed = feedKey(metric, site);
      const error = syncs.get(feed)?.error;
      return error ? [{ feed, error }] : [];
    });
    return {
      metric,
      label: METRIC_LABELS[metric],
      ready: synced.length > 0,
      syncedAt: synced.length > 0 ? synced.reduce((a, b) => (Date.parse(a) <= Date.parse(b) ? a : b)) : null,
      errors,
      sites,
      total: {
        site: "All sites",
        thisMonth: sites.reduce((n, s) => n + s.thisMonth, 0),
        lastMonth: lastMonths.length > 0 ? lastMonths.reduce((a, b) => a + b, 0) : null,
        yearToDate: sites.reduce((n, s) => n + s.yearToDate, 0),
      },
    };
  });

  return { year, thisMonth, lastMonth, metrics };
}
