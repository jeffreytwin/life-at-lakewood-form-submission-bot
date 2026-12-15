/**
 * The homepage's site joins and hand raises (Jeff, 2026-12-14): for each
 * number, one count per site and all sites together for a date range the
 * page picks (today, yesterday, the last 7 or 30 days, this month, last
 * month, this year, or any two dates). Days are Eastern time.
 *
 * The counts come from two kinds of Salesforce report. The daily ones
 * ("Site Joins by Day - <site>", site_metric_days) answer any range. Until
 * a site's daily report has come through, its monthly one
 * (site_metric_months) answers a range made of whole months, and any other
 * range for that site is unknown (null) rather than guessed.
 */

import type { FeedSync } from "@/lib/war-room/store";
import { easternParts } from "@/lib/war-room/sample-metrics";
import { dayFeedKey, feedKey, METRIC_LABELS, METRICS, SITES, type Metric } from "./parse-metric-report";
import type { StoredDay, StoredMonth } from "./store";

/** The page's choices, in the order its dropdown lists them. */
export const RANGES = [
  "today",
  "yesterday",
  "last_7_days",
  "last_30_days",
  "this_month",
  "last_month",
  "this_year",
  "custom",
] as const;
export type RangeName = (typeof RANGES)[number];

export const RANGE_LABELS: Record<RangeName, string> = {
  today: "Today",
  yesterday: "Yesterday",
  last_7_days: "Last 7 days",
  last_30_days: "Last 30 days",
  this_month: "This month",
  last_month: "Last month",
  this_year: "This year",
  custom: "Custom range",
};

export interface DateRange {
  range: RangeName;
  /** The first day counted, "2026-12-01" */
  from: string;
  /** The last day counted, "2026-12-14" */
  to: string;
  /** The dates in words: "Dec 14, 2026", "Dec 1 – 14, 2026", "Nov 1 – Dec 14, 2026" */
  label: string;
}

export interface SiteCount {
  site: string;
  /** Null when it isn't known yet for this range (see the file's comment). */
  count: number | null;
  /** When the report the count came from last synced; null with no count. */
  syncedAt: string | null;
}

export interface MetricSummary {
  metric: Metric;
  label: string;
  /** False until a report (monthly or daily) for any site of this number has come through. */
  ready: boolean;
  /** The oldest last sync among the reports this answer used, so "as of" never overstates. */
  syncedAt: string | null;
  /** Feeds, monthly and daily, whose latest send was refused, and why. */
  errors: { feed: string; error: string }[];
  /**
   * True when some site's count is unknown only because its daily report
   * hasn't come through and the range isn't whole months.
   */
  awaitingDaily: boolean;
  /** Every site, in order. */
  sites: SiteCount[];
  /** The known sites' counts added up; null when none is known. */
  total: { site: "All sites"; count: number | null };
}

export interface SiteMetricsSummary extends DateRange {
  /** True once any site's daily report has come through. */
  daily: boolean;
  metrics: MetricSummary[];
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "2026-12-14" for a year, month and day, rolling over as Date.UTC does (day 0 is the last of the month before). */
function ymd(year: number, month: number, day: number): string {
  const d = new Date(Date.UTC(year, month - 1, day));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

const parts = (day: string) => day.split("-").map(Number) as [number, number, number];

/** The day `n` days after (or before, for negative n) "2026-12-14". */
export function addDays(day: string, n: number): string {
  const [y, m, d] = parts(day);
  return ymd(y, m, d + n);
}

/** Whether this is a real day written "2026-12-14". */
export function isDay(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && ymd(...parts(value)) === value;
}

/** Today in Eastern time, "2026-12-14". */
export function easternToday(now: Date): string {
  const { year, month, day } = easternParts(now);
  return ymd(year, month, day);
}

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Dec 14, 2026"; "Dec 1 – 14, 2026"; "Nov 1 – Dec 14, 2026"; "Dec 1, 2025 – Jan 14, 2026". */
export function rangeLabel(from: string, to: string): string {
  const [fy, fm, fd] = parts(from);
  const [ty, tm, td] = parts(to);
  const f = `${MONTHS_SHORT[fm - 1]} ${fd}`;
  if (from === to) return `${f}, ${fy}`;
  if (fy !== ty) return `${f}, ${fy} – ${MONTHS_SHORT[tm - 1]} ${td}, ${ty}`;
  if (fm !== tm) return `${f} – ${MONTHS_SHORT[tm - 1]} ${td}, ${ty}`;
  return `${f} – ${td}, ${ty}`;
}

/**
 * The days a request asks for. With no `range` the default is today once
 * any daily report has come through (`daily`), else this month, which the
 * monthly reports can answer. An unknown range, or a custom one whose dates
 * aren't real days or run backwards, is an error.
 */
export function resolveRange({
  now,
  range,
  from,
  to,
  daily,
}: {
  now: Date;
  range?: string | null;
  from?: string | null;
  to?: string | null;
  daily: boolean;
}): DateRange | { error: string } {
  const name = range ? range : daily ? "today" : "this_month";
  if (!(RANGES as readonly string[]).includes(name)) {
    return { error: `Unknown range "${name}": use one of ${RANGES.join(", ")}` };
  }
  const today = easternToday(now);
  const [y, m] = parts(today);
  let span: [string, string];
  switch (name as RangeName) {
    case "today":
      span = [today, today];
      break;
    case "yesterday":
      span = [addDays(today, -1), addDays(today, -1)];
      break;
    case "last_7_days":
      span = [addDays(today, -6), today];
      break;
    case "last_30_days":
      span = [addDays(today, -29), today];
      break;
    case "this_month":
      span = [ymd(y, m, 1), today];
      break;
    case "last_month":
      span = [ymd(y, m - 1, 1), ymd(y, m, 0)];
      break;
    case "this_year":
      span = [ymd(y, 1, 1), today];
      break;
    case "custom":
      if (!isDay(from) || !isDay(to)) return { error: "A custom range needs `from` and `to` as real dates, YYYY-MM-DD" };
      if (from > to) return { error: `The custom range runs backwards: ${from} is after ${to}` };
      span = [from, to];
      break;
  }
  return { range: name as RangeName, from: span[0], to: span[1], label: rangeLabel(span[0], span[1]) };
}

/**
 * The months that make up the range, when it is whole months: it starts on
 * the 1st and ends on a month's last day, or ends today or later (this
 * month's stored count being its month to date): its first and last month,
 * "2026-11" to "2026-12". Null for any other range, which monthly counts
 * can't answer.
 */
export function wholeMonths(range: { from: string; to: string }, now: Date): { from: string; to: string } | null {
  const [fy, fm, fd] = parts(range.from);
  const [ty, tm] = parts(range.to);
  if (fd !== 1) return null;
  const monthEnds = ymd(ty, tm + 1, 0) === range.to;
  if (!monthEnds && range.to < easternToday(now)) return null;
  return { from: `${fy}-${pad(fm)}`, to: `${ty}-${pad(tm)}` };
}

/** Whether any site's daily report, of either number, has come through. */
export function hasDaily(syncs: Map<string, FeedSync>): boolean {
  return METRICS.some((metric) => SITES.some((site) => !!syncs.get(dayFeedKey(metric, site))?.syncedAt));
}

/** The oldest of these times, or null with none. */
const oldest = (times: string[]) =>
  times.length > 0 ? times.reduce((a, b) => (Date.parse(a) <= Date.parse(b) ? a : b)) : null;

export function summarizeSiteMetrics({
  now,
  range,
  months,
  days,
  syncs,
}: {
  now: Date;
  range: DateRange;
  /** The stored months; only those the range covers are counted. */
  months: StoredMonth[];
  /** The stored days; only those in the range are counted. */
  days: StoredDay[];
  syncs: Map<string, FeedSync>;
}): SiteMetricsSummary {
  const covered = wholeMonths(range, now);
  const daily = hasDaily(syncs);

  const metrics = METRICS.map((metric): MetricSummary => {
    let awaitingDaily = false;
    const sites = SITES.map((site): SiteCount => {
      const daySync = syncs.get(dayFeedKey(metric, site))?.syncedAt ?? null;
      const monthSync = syncs.get(feedKey(metric, site))?.syncedAt ?? null;
      if (daySync) {
        const count = days
          .filter((d) => d.metric === metric && d.site === site && d.day >= range.from && d.day <= range.to)
          .reduce((n, d) => n + d.count, 0);
        return { site, count, syncedAt: daySync };
      }
      if (covered) {
        // A site whose monthly report has never come through isn't zero, it's unknown.
        if (!monthSync) return { site, count: null, syncedAt: null };
        const count = months
          .filter((r) => r.metric === metric && r.site === site && r.month >= covered.from && r.month <= covered.to)
          .reduce((n, r) => n + r.count, 0);
        return { site, count, syncedAt: monthSync };
      }
      awaitingDaily = true;
      return { site, count: null, syncedAt: null };
    });

    const errors = SITES.flatMap((site) =>
      [feedKey(metric, site), dayFeedKey(metric, site)].flatMap((feed) => {
        const error = syncs.get(feed)?.error;
        return error ? [{ feed, error }] : [];
      }),
    );
    const ready = SITES.some(
      (site) => !!syncs.get(feedKey(metric, site))?.syncedAt || !!syncs.get(dayFeedKey(metric, site))?.syncedAt,
    );
    const known = sites.map((s) => s.count).filter((n): n is number => n !== null);
    return {
      metric,
      label: METRIC_LABELS[metric],
      ready,
      syncedAt: oldest(sites.map((s) => s.syncedAt).filter((t): t is string => !!t)),
      errors,
      awaitingDaily,
      sites,
      total: { site: "All sites", count: known.length > 0 ? known.reduce((a, b) => a + b, 0) : null },
    };
  });

  return { ...range, daily, metrics };
}
