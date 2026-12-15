/**
 * Asking Salesforce for reports (Jeff, 2026-12-14). The hub can't sign in
 * to Salesforce itself, so one Zap does it: "Frontlines Hub - Salesforce
 * Report Relay" catches a request from here naming a report, runs that
 * report through the Salesforce Analytics API, and posts the result back
 * to one of the hub's webhooks. So the hub decides which reports are
 * pulled and when (the daily cron, or the Overview page's Refresh button),
 * and a new report is a line in the list below rather than a new Zap.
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
 * other date ranges (Jeff, 2026-12-14): "Site Joins by Day - <site>" and
 * "Hand Raises by Day - <site>", copies of the reports above with the same
 * filters and all-time span. They don't exist in Salesforce yet: their ten
 * ids go here, with siteMetric() like the ones above, once they do. Until
 * then the list is empty, nothing more is asked for, and the page answers
 * from the monthly numbers where it can.
 */
export const SITE_METRIC_DAY_REPORTS: RelayReport[] = [];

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
