/**
 * Reads Salesforce's Commission Check Schedule as its Analytics API
 * returns it, run with details (Jeff, 2026-12-29: it is the basis for all
 * realized income). One row per closing: when it is expected to close,
 * where it stands, and the commission to the business owner.
 *
 * The report asked for is "Commission Check Schedule - Owner V2"
 * (salesforce-reports/relay.ts), which Jeff made that day with the
 * Estimated Close Date as a column: each closing has its day. Its response
 * had not been seen when this was written, so columns are found as the
 * booked report's are (parse-booked-report.ts): by API name, else by
 * heading, wherever they sit. What the rows are grouped by is read as
 * further columns, since a grouped report no longer has that field as a
 * column of its own.
 *
 * The original schedule (reviews/parse-closings-report.test.ts has its
 * real shape) has columns Opportunity Name, Account Name, Stage, Closing
 * Date, Commission to Business Owner, Account Owner and Lead Source, and
 * is grouped by Estimated Close Date by calendar month: it says which
 * month a closing is expected in but not the day. A report like that is
 * read too. The day is then the official Closing Date when that falls in
 * the same month, else the booked report's Estimated Close Date for the
 * same contract (closing-schedule.ts fills that in), else the month's
 * last day. Neither has pre-split revenue.
 *
 * A changed report has to fail loudly: no opportunity, no commission to
 * the business owner or no date to go by, or a report cut short, and the
 * result is an error and no rows, so the War Room keeps its last good
 * numbers. `columns` says what the report does have.
 */

import { asRecord, idWith, shown, unwrapReport, type Cell } from "@/lib/reviews/parse-closings-report";
import { COLUMNS, amountOf, columnFinder, dateOf, isReportId, monthOf, type Wanted } from "./parse-booked-report";

export interface ScheduledClosing {
  salesforce_opportunity_id: string;
  opportunity_name: string | null;
  account_name: string | null;
  /** The salesperson */
  owner_name: string | null;
  lead_source: string | null;
  stage: string | null;
  /** When the closing is expected: the date its month is counted by */
  estimated_close_date: string | null;
  /** The official closing date; null until the agent has entered it */
  closing_date: string | null;
  offering_amount: number | null;
  /** Gross commission before agent splits; null when the report has no such column */
  revenue: number | null;
  /** Commission to the business owner, after splits: the income */
  owner_commission: number;
  agent_commission: number | null;
}

export interface ParsedClosingSchedule {
  rows: ScheduledClosing[];
  /**
   * The dates the report speaks for, first and last day: its own date
   * range when it has one on a closing date, else the calendar years its
   * closings fall in. A closing held inside it and not in the report has
   * moved out or fallen through. Null with nothing to go by.
   */
  window: { from: string; to: string } | null;
  /**
   * The closings the report only gives a month for, with that month: each
   * carries the month's last day as its Estimated Close Date until a
   * better one is known (closing-schedule.ts).
   */
  monthOnly: { id: string; month: string }[];
  /** Things worth knowing that didn't stop the report being read. */
  problems: string[];
  /** Why the report can't be used; rows are empty when set. */
  error: string | null;
  /** The column headings the report does have, groupings included, to help fix a missing one. */
  columns: string[];
  /** The Salesforce report's own id ("00O..."); null when the payload doesn't carry one. */
  reportId: string | null;
}

/**
 * The booked report's columns, with the two dates as this report may head
 * them: Salesforce's own Close Date beside the team's Closing Date.
 */
const SCHEDULE_COLUMNS = {
  ...COLUMNS,
  estimatedClose: {
    api: ["Opportunity.Estimated_Close_Date__c"],
    labels: ["estimated close date", "estimated closing date", "est close date"],
  },
  // The official date, never the estimate.
  closing: {
    api: ["Opportunity.Closing_Date__c", "CLOSE_DATE"],
    labels: ["closing date", "close date"],
    not: /\b(estimated|est|expected|projected)\b/,
  },
} satisfies Record<keyof typeof COLUMNS, Wanted>;

const failed = (error: string, columns: string[] = []): ParsedClosingSchedule => ({
  rows: [],
  window: null,
  monthOnly: [],
  problems: [],
  error,
  columns,
  reportId: null,
});

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const lastDayOf = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
};

/** Date groupings whose value is a day. A grouping by month or wider only says the month. */
const DAILY = new Set(["day", "none"]);

export function parseClosingSchedule(input: unknown): ParsedClosingSchedule {
  const report = unwrapReport(input);
  if (!report) return failed("No Salesforce report found in the payload");

  const metadata = asRecord(report.reportMetadata) ?? {};
  const extended = asRecord(report.reportExtendedMetadata) ?? {};
  const factMap = asRecord(report.factMap) ?? {};

  const detailNames: string[] = Array.isArray(metadata.detailColumns) ? metadata.detailColumns.map(String) : [];
  const detailInfo = asRecord(extended.detailColumnInfo) ?? {};
  const detailLabels = detailNames.map((name) => {
    const label = asRecord(detailInfo[name])?.label;
    return typeof label === "string" ? label : name;
  });

  // What the rows are grouped by, outermost first, as further columns.
  const groupingsDown: unknown[] = Array.isArray(metadata.groupingsDown) ? metadata.groupingsDown : [];
  const groupInfo = asRecord(extended.groupingColumnInfo) ?? {};
  const groupNames = groupingsDown.map((g) => String(asRecord(g)?.name ?? ""));
  const groupLabels = groupNames.map((name) => {
    const label = asRecord(groupInfo[name])?.label;
    return typeof label === "string" ? label : name;
  });
  const names = [...detailNames, ...groupNames];
  const labels = [...detailLabels, ...groupLabels];

  // Salesforce returns at most 2,000 detail rows and says so here; a
  // report cut short would count too little.
  if (report.allData === false) {
    return failed("The report came back cut short (Salesforce sends at most 2,000 rows with details): narrow its date range", labels);
  }
  if (report.hasDetailRows === false || detailNames.length === 0) {
    return failed("The report has no detail rows: run it with details (includeDetails=true)", labels);
  }

  const find = columnFinder(names, labels);
  const col = Object.fromEntries(Object.entries(SCHEDULE_COLUMNS).map(([k, w]) => [k, find(w)])) as Record<keyof typeof COLUMNS, number>;

  const missing: string[] = [];
  if (col.opportunityId === -1 && col.opportunityName === -1) missing.push("Opportunity Name");
  if (col.ownerCommission === -1) missing.push("Commission to Business Owner");
  if (col.estimatedClose === -1 && col.closing === -1) missing.push("Estimated Close Date or Closing Date");
  if (missing.length > 0) return failed(`The report is missing: ${missing.join(", ")}`, labels);

  /**
   * A date column's day, or only its month when the column is a grouping
   * by month or wider ("December 2026", value "2026-12-01"): that value's
   * day is the group's first, not the closing's.
   */
  const dateAt = (i: number, cell: Cell | undefined): { day: string | null; month: string | null } => {
    if (i < detailNames.length) return { day: dateOf(cell), month: null };
    const granularity = asRecord(groupingsDown[i - detailNames.length])?.dateGranularity;
    const daily =
      (typeof granularity === "string" && DAILY.has(granularity.toLowerCase())) || /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(shown(cell) ?? "");
    return daily ? { day: dateOf(cell), month: null } : { day: null, month: monthOf(cell?.value, cell?.label) };
  };

  // Every group by its key ("0", or "0_2" for the third group inside the
  // first), which is also where its rows sit in the fact map ("0_2!T").
  const groups = new Map<string, Record<string, unknown>>();
  const walk = (level: unknown, path: string[]) => {
    if (!Array.isArray(level)) return;
    level.forEach((g, i) => {
      const group = asRecord(g);
      if (!group) return;
      const key = typeof group.key === "string" ? group.key : [...path, String(i)].join("_");
      groups.set(key, group);
      walk(group.groupings, key.split("_"));
    });
  };
  walk(asRecord(report.groupingsDown)?.groupings, []);

  const problems: string[] = [];
  const closings = new Map<string, ScheduledClosing>();
  const monthOnly: ParsedClosingSchedule["monthOnly"] = [];
  let noId = 0;
  let noDate = 0;
  let noCommission = 0;

  // The innermost groups first: a row listed under an outer group as well
  // is the same row, and the inner one knows all of its headings.
  const depth = (key: string) => (key.startsWith("T") ? 0 : key.split("!")[0].split("_").length);
  const factKeys = Object.keys(factMap)
    .filter((key) => /^(T|\d+(_\d+)*)!T$/.test(key))
    .sort((a, b) => depth(b) - depth(a));

  for (const factKey of factKeys) {
    const rows = asRecord(factMap[factKey])?.rows;
    if (!Array.isArray(rows) || rows.length === 0) continue;
    const path = factKey.startsWith("T") ? [] : factKey.split("!")[0].split("_");
    const groupCells: (Cell | undefined)[] = groupNames.map((_, d) => {
      const group = d < path.length ? groups.get(path.slice(0, d + 1).join("_")) : undefined;
      return group ? { label: String(group.label ?? ""), value: group.value } : undefined;
    });

    for (const row of rows) {
      const dataCells = asRecord(row)?.dataCells;
      if (!Array.isArray(dataCells)) continue;
      const at = (i: number): Cell | undefined =>
        i === -1 ? undefined : i < detailNames.length ? (dataCells[i] as Cell | undefined) : groupCells[i - detailNames.length];
      const id =
        idWith("006", at(col.opportunityId)?.value) ??
        idWith("006", shown(at(col.opportunityId))) ??
        idWith("006", at(col.opportunityName)?.value);
      if (!id) {
        noId++;
        continue;
      }
      if (closings.has(id)) continue;

      const closing = dateAt(col.closing, at(col.closing)).day;
      const expected = dateAt(col.estimatedClose, at(col.estimatedClose));
      let estimated = expected.day;
      if (!estimated && expected.month) {
        // Grouped by the month it is expected in, with no day of its own:
        // the official date when it falls in that month, else the month's last day for now.
        if (closing?.startsWith(`${expected.month}-`)) estimated = closing;
        else {
          estimated = lastDayOf(expected.month);
          monthOnly.push({ id, month: expected.month });
        }
      }
      if (!estimated && !closing) {
        noDate++;
        continue;
      }
      const commission = amountOf(at(col.ownerCommission));
      if (commission === null) noCommission++;
      closings.set(id, {
        salesforce_opportunity_id: id,
        opportunity_name: shown(at(col.opportunityName)),
        account_name: shown(at(col.account)),
        owner_name: shown(at(col.owner)),
        lead_source: shown(at(col.leadSource)),
        stage: shown(at(col.stage)),
        estimated_close_date: estimated,
        closing_date: closing,
        offering_amount: amountOf(at(col.offering)),
        revenue: amountOf(at(col.revenue)),
        owner_commission: commission ?? 0,
        agent_commission: amountOf(at(col.agentCommission)),
      });
    }
  }

  if (noId > 0) problems.push(`${plural(noId, "row")} with no Opportunity id left out`);
  if (noDate > 0) problems.push(`${plural(noDate, "closing")} with no Estimated Close Date or Closing Date left out`);
  if (noCommission > 0) problems.push(`${plural(noCommission, "closing")} with no Commission to Business Owner, counted as $0`);
  if (col.estimatedClose === -1) problems.push("The report has no Estimated Close Date; the Closing Date is gone by instead");
  if (col.stage === -1) problems.push("The report has no Stage column; a closing counts as closed once its date has gone by");

  // The dates the report covers: its own range when that is on a closing
  // date, else the calendar years its closings fall in.
  const rows = [...closings.values()];
  const filter = asRecord(metadata.standardDateFilter);
  const filterColumn = String(filter?.column ?? "").toLowerCase();
  const start = typeof filter?.startDate === "string" ? filter.startDate.slice(0, 10) : "";
  const end = typeof filter?.endDate === "string" ? filter.endDate.slice(0, 10) : "";
  const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);
  let window: ParsedClosingSchedule["window"] = null;
  if (/clos/.test(filterColumn) && isDate(start) && isDate(end) && start <= end) {
    window = { from: start, to: end };
  } else {
    const years = [...new Set(rows.map((r) => (r.estimated_close_date ?? r.closing_date)!.slice(0, 4)))].sort();
    if (years.length > 0) {
      window = { from: `${years[0]}-01-01`, to: `${years[years.length - 1]}-12-31` };
      problems.push(`The report's date filter isn't a range of closing dates; took it to cover all of ${years[0]}${years.length > 1 ? ` to ${years[years.length - 1]}` : ""}`);
    }
  }

  const idFrom = [asRecord(report.attributes)?.reportId, metadata.id].find(isReportId);
  return { rows, window, monthOnly, problems, error: null, columns: labels, reportId: idFrom ?? null };
}
