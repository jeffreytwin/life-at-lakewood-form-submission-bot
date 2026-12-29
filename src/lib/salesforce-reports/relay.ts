/**
 * Asking Salesforce for reports (Jeff, 2026-12-14). The hub can't sign in
 * to Salesforce itself, so one Zap does it: "Frontlines Hub - Salesforce
 * Report Relay" catches a request from here naming a report, runs that
 * report through the Salesforce Analytics API, and posts the result back
 * to one of the hub's webhooks. So the hub decides which reports are
 * pulled and when (the half-hourly and daily crons, or the Overview page's
 * Refresh button), and a new report is a line in the list below rather
 * than a new Zap.
 *
 * The Zap's hook address is in ZAPIER_REPORT_RELAY_HOOK. Each request is
 * { report_id, details, path }: the Salesforce report's id, "true" to
 * include its detail rows or "false" for group totals only, and the
 * webhook under /api/webhooks/ the result goes to. The result arrives a
 * few seconds later at that webhook, not in the answer to the request.
 */

export interface RelayReport {
  /** What the report is, for logs and messages */
  label: string;
  /** The Salesforce report's id */
  reportId: string;
  /** Whether to include detail rows; totals by group are enough for counts */
  details: boolean;
  /** The hub webhook the result is posted to, under /api/webhooks/ */
  path: string;
}

const siteMetric = (label: string, reportId: string): RelayReport => ({
  label,
  reportId,
  details: false,
  path: "site-metrics",
});

/** The Overview page's site joins and positive hand raises, one report per site. */
export const SITE_METRIC_REPORTS: RelayReport[] = [
  siteMetric("Site Joins - Life at Lakewood", "00OUp0000042j1xMAA"),
  siteMetric("Site Joins - Life in Wellen Park", "00OUp0000042jGTMAY"),
  siteMetric("Site Joins - Life At Parrish", "00OUp0000042joLMAQ"),
  siteMetric("Site Joins - Life in Longboat Key", "00OUp0000070sNlMAI"),
  siteMetric("Site Joins - Life At Sarasota", "00OUp000007qENpMAM"),
  siteMetric("Hand Raises - Life at Lakewood", "00OUp0000042jrZMAQ"),
  siteMetric("Hand Raises - Life in Wellen Park", "00OUp0000042jtBMAQ"),
  siteMetric("Hand Raises - Life At Parrish", "00OUp0000042junMAA"),
  siteMetric("Hand Raises - Life in Longboat Key", "00OUp0000074wMLMAY"),
  siteMetric("Hand Raises - Life At Sarasota", "00OUp000007qEMDMA2"),
];

/**
 * The same ten grouped by calendar day, for the Overview page's Today and
 * other date ranges (Jeff, 2026-12-14): "Save As" copies of the reports
 * above, made in Salesforce that day, with the same filters and the date
 * grouped by Day instead of Calendar Month. The hand raise copies also drop
 * the Lead Owner column grouping, which the counts never used and which
 * would multiply a day-by-day result by the number of owners. Salesforce
 * caps a report name at 40 characters, so the Longboat Key hand raise copy
 * is "Hand Raises by Day - Longboat Key"; the site comes from each report's
 * Lead Source filter, not its name. These ten are asked for every half hour
 * (Jeff, 2026-12-18; cron/site-metrics), the monthly ones above once a day.
 */
export const SITE_METRIC_DAY_REPORTS: RelayReport[] = [
  siteMetric("Site Joins by Day - Life at Lakewood", "00OUp000007qJ49MAE"),
  siteMetric("Site Joins by Day - Life in Wellen Park", "00OUp000007qJ5lMAE"),
  siteMetric("Site Joins by Day - Life At Parrish", "00OUp000007qJ7NMAU"),
  siteMetric("Site Joins by Day - Life in Longboat Key", "00OUp000007qJ8zMAE"),
  siteMetric("Site Joins by Day - Life At Sarasota", "00OUp000007qJAbMAM"),
  siteMetric("Hand Raises by Day - Life at Lakewood", "00OUp000007qJCDMA2"),
  siteMetric("Hand Raises by Day - Life in Wellen Park", "00OUp000007qJAcMAM"),
  siteMetric("Hand Raises by Day - Life At Parrish", "00OUp000007qJDpMAM"),
  siteMetric("Hand Raises by Day - Longboat Key", "00OUp000007qJFRMA2"),
  siteMetric("Hand Raises by Day - Life At Sarasota", "00OUp000007qJH3MAM"),
];

/**
 * The War Room's booked contracts: "Booked Commission This Year - Owner",
 * run with details, to the webhook its own nightly Zap already sends it to
 * (Jeff, 2026-12-18: a Refresh button on the War Room). Its id isn't a line
 * here: it is learned from the report each time it comes through
 * (war-room/store.ts, getBookedReportId).
 */
export const bookedReport = (reportId: string): RelayReport => ({
  label: "Booked Commission This Year - Owner",
  reportId,
  details: true,
  path: "war-room/booked-revenue",
});

/**
 * The agents' overall close rates (Jeff, 2026-12-18, for the War Room's
 * Agent Performance table): a copy of the Salesforce report "Close Rate
 * (Trailing 12 Months)" with its dates set to All Time, to
 * webhooks/war-room/close-rates. Its id is kept in system_settings
 * (war-room/store.ts, getSavedReportIds) once Jeff has made the report.
 */
export const allTimeCloseRateReport = (reportId: string): RelayReport => ({
  label: "Close Rate (All Time)",
  reportId,
  details: false,
  path: "war-room/close-rates",
});

/**
 * The War Room's closings, which its income is read from (Jeff,
 * 2026-12-29: the Commission Check Schedule is the basis for all realized
 * income): "Commission Check Schedule - Owner V2", the copy of the
 * schedule Jeff made that day with the Estimated Close Date as a column,
 * so each closing has its day and not only its month. Run with details,
 * to webhooks/war-room/closings, once a day (cron/salesforce-reports) and
 * on the War Room's Refresh button. The original report still drives the
 * review texts (webhooks/upcoming-closings) and is not read for money.
 */
export const CLOSING_SCHEDULE_REPORT: RelayReport = {
  label: "Commission Check Schedule - Owner V2",
  reportId: "00OUp000007t2zdMAA",
  details: true,
  path: "war-room/closings",
};

/**
 * The reports asked for by an id kept in system_settings rather than
 * written above: whichever of the booked contracts and the overall close
 * rates the hub has an id for.
 */
export function savedReports(ids: { booked?: string | null; allTimeCloseRate?: string | null }): RelayReport[] {
  return [
    ...(ids.booked ? [bookedReport(ids.booked)] : []),
    ...(ids.allTimeCloseRate ? [allTimeCloseRateReport(ids.allTimeCloseRate)] : []),
  ];
}

export interface RelayOutcome {
  /** How many reports the Zap was asked for */
  requested: number;
  /** The reports the Zap couldn't be asked for, and why */
  failed: { label: string; error: string }[];
}

/**
 * Ask the relay Zap for each report, one after another. Throws if the
 * hook address isn't set; a report the Zap refuses is in `failed` and
 * doesn't stop the rest.
 */
export async function requestReports(
  reports: RelayReport[],
  options: { hook?: string; fetchImpl?: typeof fetch } = {},
): Promise<RelayOutcome> {
  const hook = (options.hook ?? process.env.ZAPIER_REPORT_RELAY_HOOK ?? "").trim();
  if (!hook) throw new Error("ZAPIER_REPORT_RELAY_HOOK is not set");
  const send = options.fetchImpl ?? fetch;
  const outcome: RelayOutcome = { requested: 0, failed: [] };
  for (const report of reports) {
    try {
      const response = await send(hook, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          report_id: report.reportId,
          details: report.details ? "true" : "false",
          path: report.path,
        }),
      });
      if (!response.ok) throw new Error(`The relay Zap answered ${response.status}`);
      outcome.requested++;
    } catch (error) {
      outcome.failed.push({ label: report.label, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return outcome;
}
