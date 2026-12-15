/**
 * Reads the homepage's Salesforce reports as the Analytics API returns them,
 * run without details (Jeff, 2026-12-14): ten reports, one per site for each
 * of two numbers.
 * - "Site Joins - <site>": a summary report of Leads grouped down by that
 *   site's join date (Lead.Date_of_Site_Join_Life_at_Lakewood__c) by month.
 * - "Hand Raises - <site>": a matrix report of Leads grouped down by Date of
 *   Positive Response by month and across by Lead Owner.
 * Each is filtered to one Lead Source, the site. A month's number is the
 * record count of its row: factMap["<month's key>!T"], which in a matrix
 * report is the row's total across every owner.
 *
 * Which number and which site a report is comes from the report itself (its
 * name, its Lead Source filter), so the Zap can send any of the ten, alone or
 * together, and each lands in its place.
 *
 * The same ten again grouped by calendar day ("Site Joins by Day - <site>",
 * "Hand Raises by Day - <site>"), for the homepage's Today and other date
 * ranges, are read the same way; a day group's value is "2026-12-14". Which
 * kind a report is goes by its date grouping, Month or Day, not its name.
 *
 * Shapes this assumes and has not yet been checked against the real
 * responses: aggregates in the order of reportMetadata.aggregates, each
 * { label: "1,163", value: 1163 }; a month group's value "2026-01-01";
 * group keys "0", "0_1" (a group inside another), as in the booked report.
 *
 * A changed report has to fail loudly: no month or day grouping, a grouping
 * by week or quarter, no record count, a site or number it can't tell, and
 * the result is an error and no months or days, so the homepage keeps its
 * last good numbers rather than taking zeros.
 */

import { asRecord, norm, unwrapReport } from "@/lib/reviews/parse-closings-report";
import { monthOf } from "@/lib/war-room/parse-booked-report";

export const METRICS = ["site_joins", "hand_raises"] as const;
export type Metric = (typeof METRICS)[number];

/** The sites, spelled as they are stored and shown. */
export const SITES = [
  "Life At Lakewood",
  "Life in Wellen Park",
  "Life At Parrish",
  "Life in Longboat Key",
  "Life At Sarasota",
] as const;
export type Site = (typeof SITES)[number];

export const METRIC_LABELS: Record<Metric, string> = {
  site_joins: "Site Joins",
  hand_raises: "Positive Hand Raises",
};

/** The monthly report's feed in wr_syncs: "site_joins:Life At Lakewood". */
export const feedKey = (metric: Metric, site: Site) => `${metric}:${site}`;

/**
 * The daily report's feed in wr_syncs, apart from the monthly one's:
 * "site_joins_days:Life At Lakewood".
 */
export const dayFeedKey = (metric: Metric, site: Site) => `${metric}_days:${site}`;

/** How a report groups its dates: by calendar month or by calendar day. */
export type Granularity = "month" | "day";

export interface MonthCount {
  /** "2026-03" */
  month: string;
  count: number;
}

export interface DayCount {
  /** "2026-12-14" */
  day: string;
  count: number;
}

export interface ParsedMetricReport {
  /** Null when the report doesn't say which number it is. */
  metric: Metric | null;
  /** Null when the report doesn't say which site it is for. */
  site: Site | null;
  /** Month or day, from the report's date grouping; null when it can't be used. */
  granularity: Granularity | null;
  /** A month report's months that have a group, sorted; empty for a day report. */
  months: MonthCount[];
  /**
   * Every month from a month report's first group to its last, sorted. A
   * month stored inside this span and not in the report has no records any
   * more. Empty when the report has no groups, and for a day report.
   */
  window: string[];
  /** A day report's days that have a group, sorted; empty for a month report. */
  days: DayCount[];
  /**
   * A day report's first and last day ("2026-12-01", "2026-12-14"): as with
   * a month report's window, a day stored inside it and not in the report
   * has no records any more. Null when it has no groups, and for a month
   * report.
   */
  dayWindow: { from: string; to: string } | null;
  /** Things worth knowing that didn't stop the report being read. */
  problems: string[];
  /** Why the report can't be used; months, window and days are empty when set. */
  error: string | null;
  /** The report's name, to say which one a result is about. */
  reportName: string | null;
}

/** The fields each number groups by, as a fallback to the report's name. */
const MONTH_FIELD: Record<Metric, RegExp> = {
  site_joins: /site_join/i,
  hand_raises: /positive_response/i,
};

/** "Life At Lakewood" from "life at  lakewood"; null for anything else. */
export function canonicalSite(value: unknown): Site | null {
  if (typeof value !== "string") return null;
  const n = norm(value);
  return SITES.find((s) => norm(s) === n) ?? null;
}

function metricFromName(name: string): Metric | null {
  const n = norm(name);
  if (n.startsWith("site joins") || n.startsWith("site join ")) return "site_joins";
  if (n.startsWith("hand raises") || n.startsWith("hand raise ")) return "hand_raises";
  return null;
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * "2026-12-14" from a day group: its value ("2026-12-14"), else a label
 * like "12/14/2026". Null for Salesforce's "-" group of leads with no date,
 * or anything that isn't a real day.
 */
export function dayOf(value: unknown, label: unknown): string | null {
  let y: number, m: number, d: number;
  const iso = typeof value === "string" ? value.trim().match(/^(\d{4})-(\d{2})-(\d{2})/) : null;
  const us = typeof label === "string" ? label.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/) : null;
  if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (us) [y, m, d] = [Number(us[3]), Number(us[1]), Number(us[2])];
  else return null;
  // February 30th and the like are refused, not rolled on into March.
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** "2025-11", "2025-12", "2026-01" for "2025-11" to "2026-01". */
export function monthsBetween(first: string, last: string): string[] {
  let [y, m] = first.split("-").map(Number);
  const [endY, endM] = last.split("-").map(Number);
  const out: string[] = [];
  // Ten years at most, so a bad month can't run on.
  while ((y < endY || (y === endY && m <= endM)) && out.length < 120) {
    out.push(`${y}-${pad(m)}`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

/** A record count: the aggregate's value, else its label ("1,163"). */
function countOf(aggregate: unknown): number | null {
  const a = asRecord(aggregate);
  if (!a) return null;
  if (typeof a.value === "number" && Number.isFinite(a.value)) return a.value;
  if (typeof a.value === "string" && /^\d+$/.test(a.value.trim())) return Number(a.value.trim());
  if (typeof a.label === "string") {
    const digits = a.label.replace(/,/g, "").trim();
    if (/^\d+$/.test(digits)) return Number(digits);
  }
  return null;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function parseMetricReport(input: unknown): ParsedMetricReport {
  const report = unwrapReport(input);
  const result = (
    fields: Partial<ParsedMetricReport> & { error: string | null },
  ): ParsedMetricReport => ({
    metric: null,
    site: null,
    granularity: null,
    months: [],
    window: [],
    days: [],
    dayWindow: null,
    problems: [],
    reportName: null,
    ...fields,
  });
  if (!report) return result({ error: "No Salesforce report found in the payload" });

  const attributes = asRecord(report.attributes) ?? {};
  const metadata = asRecord(report.reportMetadata) ?? {};
  const nameOf = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const reportName = nameOf(attributes.reportName) ?? nameOf(metadata.name);
  const names = [nameOf(attributes.reportName), nameOf(metadata.name)].filter((n): n is string => !!n);
  const problems: string[] = [];

  const groupingsDown: unknown[] = Array.isArray(metadata.groupingsDown) ? metadata.groupingsDown : [];
  const groupNames = groupingsDown.map((g) => String(asRecord(g)?.name ?? ""));

  // Which number: by the report's name, else by the field it groups by.
  let metric: Metric | null = null;
  for (const name of names) metric ??= metricFromName(name);
  if (!metric) {
    metric = METRICS.find((m) => groupNames.some((g) => MONTH_FIELD[m].test(g))) ?? null;
  }

  // Which site: the one value of the report's Lead Source filter, or with no
  // such filter, the part of its name after " - ".
  let site: Site | null = null;
  const filters: unknown[] = Array.isArray(metadata.reportFilters) ? metadata.reportFilters : [];
  const filtered = new Set<Site>();
  let unreadFilter: string | null = null;
  for (const f of filters) {
    const filter = asRecord(f);
    const column = String(filter?.column ?? "");
    if (!/lead_source/i.test(column)) continue;
    if (String(filter?.operator ?? "").toLowerCase() !== "equals") {
      unreadFilter = `its Lead Source filter is "${String(filter?.operator)}", not "equals"`;
      continue;
    }
    // Salesforce gives several values as one string, comma-separated.
    const raw = filter?.value;
    const values = (Array.isArray(raw) ? raw.map(String) : String(raw ?? "").split(","))
      .map((v) => v.trim())
      .filter(Boolean);
    if (values.length !== 1) {
      unreadFilter = `its Lead Source filter has ${plural(values.length, "value")}`;
      continue;
    }
    const s = canonicalSite(values[0]);
    if (!s) {
      unreadFilter = `its Lead Source filter is "${values[0]}", not one of the sites`;
      continue;
    }
    filtered.add(s);
  }
  if (filtered.size > 1) unreadFilter = "it has Lead Source filters for more than one site";
  // A Lead Source filter that isn't one site counts other sites' leads too,
  // whatever the name says: only with no such filter does the name decide.
  if (filtered.size === 1 && !unreadFilter) site = [...filtered][0];

  let siteFromName: Site | null = null;
  for (const name of names) {
    const at = name.indexOf(" - ");
    siteFromName ??= at === -1 ? null : canonicalSite(name.slice(at + 3));
  }
  if (!site && !unreadFilter && filtered.size === 0) {
    site = siteFromName;
    if (site) problems.push("The report has no Lead Source filter; took the site from its name");
  } else if (site && siteFromName && siteFromName !== site) {
    problems.push(`The report's name says ${siteFromName} but it is filtered to ${site}; counted for ${site}`);
  }
  const booleanFilter = nameOf(metadata.reportBooleanFilter);
  if (booleanFilter && /\bor\b/i.test(booleanFilter)) {
    problems.push(`The report's filter logic is "${booleanFilter}": check it still keeps to one site`);
  }

  const known = { metric, site, reportName };
  const who = reportName ? `"${reportName}"` : "The report";
  if (!metric) {
    return result({
      ...known,
      problems,
      error: `${who} isn't a Site Joins or Hand Raises report: its name should start with one of those`,
    });
  }
  if (!site) {
    return result({
      ...known,
      problems,
      error: `Can't tell which site ${reportName ? `"${reportName}"` : "the report"} is for${
        unreadFilter ? `: ${unreadFilter}` : ""
      }; filter it on Lead Source equals the site`,
    });
  }

  // The date grouping: the field this number groups by, else the one
  // grouping by a date.
  let dateDepth = groupNames.findIndex((g) => MONTH_FIELD[metric].test(g));
  if (dateDepth === -1) {
    dateDepth = groupingsDown.findIndex((g) => {
      const granularity = asRecord(g)?.dateGranularity;
      return typeof granularity === "string" && granularity.toLowerCase() !== "none";
    });
  }
  const dateName = metric === "site_joins" ? "Date of Site Join" : "Date of Positive Response";
  if (dateDepth === -1) {
    return result({
      ...known,
      problems,
      error: `${who} isn't grouped down by ${dateName}: group it by calendar month or day`,
    });
  }
  const period = asRecord(groupingsDown[dateDepth])?.dateGranularity;
  const granularity: Granularity | null =
    typeof period === "string" && period.toLowerCase() === "month"
      ? "month"
      : typeof period === "string" && period.toLowerCase() === "day"
        ? "day"
        : null;
  if (!granularity) {
    return result({
      ...known,
      problems,
      error: `${who} groups ${dateName} by ${typeof period === "string" ? period : "no date period"}: group it by calendar month or day`,
    });
  }

  // The record count's place among the report's aggregates.
  const aggregates: string[] = Array.isArray(metadata.aggregates) ? metadata.aggregates.map(String) : [];
  const countAt = aggregates.findIndex((a) => a.toLowerCase() === "rowcount");
  if (countAt === -1) {
    return result({ ...known, problems, error: `${who} doesn't show the Record Count: add it back as a summary` });
  }

  // Every group at the date's depth, by its key ("0", or "1_3" for the
  // fourth group inside the second).
  const atDateDepth: { key: string; group: Record<string, unknown> }[] = [];
  const walk = (level: unknown, path: string[]) => {
    if (!Array.isArray(level)) return;
    level.forEach((g, i) => {
      const group = asRecord(g);
      if (!group) return;
      const key = typeof group.key === "string" ? group.key : [...path, String(i)].join("_");
      const depth = key.split("_").length - 1;
      if (depth === dateDepth) atDateDepth.push({ key, group });
      else if (depth < dateDepth) walk(group.groupings, key.split("_"));
    });
  };
  walk(asRecord(report.groupingsDown)?.groupings, []);

  const factMap = asRecord(report.factMap) ?? {};
  const byDate = new Map<string, number>();
  let undated = 0;
  for (const { key, group } of atDateDepth) {
    const aggregates = asRecord(factMap[`${key}!T`])?.aggregates;
    const count = Array.isArray(aggregates) ? countOf(aggregates[countAt]) : null;
    if (count === null || count < 0 || !Number.isInteger(count)) {
      return result({
        ...known,
        problems,
        error: `${who} has no record count for its group "${String(group.label ?? key)}"`,
      });
    }
    const date = granularity === "month" ? monthOf(group.value, group.label) : dayOf(group.value, group.label);
    if (!date) {
      // Leads with no date (Salesforce's "-" group) belong to no month or day.
      undated += count;
      continue;
    }
    // Grouped by something else first, a month or day can come up more than once.
    byDate.set(date, (byDate.get(date) ?? 0) + count);
  }
  if (undated > 0) problems.push(`${plural(undated, "lead")} with no ${dateName} left out`);

  const counted = [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0]));

  // The grand total should be the months (or days) and the undated added up.
  const grand = asRecord(factMap["T!T"])?.aggregates;
  const grandCount = Array.isArray(grand) ? countOf(grand[countAt]) : null;
  const sum = counted.reduce((n, [, count]) => n + count, 0) + undated;
  if (grandCount !== null && grandCount !== sum) {
    problems.push(`The report's grand total is ${grandCount}, its ${granularity}s add up to ${sum}`);
  }

  if (granularity === "day") {
    const days = counted.map(([day, count]) => ({ day, count }));
    const dayWindow = days.length > 0 ? { from: days[0].day, to: days[days.length - 1].day } : null;
    return result({ ...known, granularity, days, dayWindow, problems, error: null });
  }
  const months = counted.map(([month, count]) => ({ month, count }));
  const window = months.length > 0 ? monthsBetween(months[0].month, months[months.length - 1].month) : [];
  return result({ ...known, granularity, months, window, problems, error: null });
}

/** One report from a send, or why an item of the send isn't one. */
export type SentItem = { report: unknown } | { error: string };

const looksLikeReport = (r: Record<string, unknown>) => !!(r.factMap || r.reportMetadata);

/** Salesforce's batch response: { hasErrors, results: [{ statusCode, result }] }. */
const looksLikeBatch = (r: Record<string, unknown>) =>
  Array.isArray(r.results) && ("hasErrors" in r || r.results.some((x) => asRecord(x)?.statusCode !== undefined));

function batchError(statusCode: unknown, result: unknown): string {
  const first = asRecord(Array.isArray(result) ? result[0] : result);
  const message = typeof first?.message === "string" ? first.message : null;
  const code = typeof first?.errorCode === "string" ? first.errorCode : null;
  return `Salesforce couldn't run a report in the batch (status ${String(statusCode)})${
    message ? `: ${code ? `${code}: ` : ""}${message}` : ""
  }`;
}

/**
 * The reports in what a Zap sent as `report` or `reports`: one report, a
 * list of them, Salesforce's batch response holding them, the JSON text of
 * any of these, or any of these inside Zapier's envelope ({ response: {
 * data } }). A batch result Salesforce couldn't run is an error item; so is
 * anything with no report in it.
 */
export function collectReports(value: unknown, depth = 0): SentItem[] {
  let inner = value;
  if (typeof inner === "string") {
    const text = inner.trim();
    if (!text.startsWith("{") && !text.startsWith("[")) return [{ error: "Something was sent that isn't a Salesforce report" }];
    try {
      inner = JSON.parse(text);
    } catch {
      return [{ error: "Something was sent that isn't valid JSON" }];
    }
  }
  if (Array.isArray(inner)) return inner.flatMap((x) => collectReports(x, depth));
  const record = asRecord(inner);
  if (!record) return [{ error: "Something was sent that isn't a Salesforce report" }];
  if (looksLikeReport(record)) return [{ report: record }];
  if (looksLikeBatch(record)) {
    return (record.results as unknown[]).flatMap((x): SentItem[] => {
      const entry = asRecord(x);
      if (!entry) return [{ error: "A batch result that isn't a Salesforce report" }];
      const status = entry.statusCode;
      if (status !== undefined && !(typeof status === "number" && status >= 200 && status < 300)) {
        return [{ error: batchError(status, entry.result) }];
      }
      return collectReports("result" in entry ? entry.result : entry, depth + 1);
    });
  }
  if (depth < 4) {
    for (const key of ["data", "response", "result", "reports", "report", "body"]) {
      if (key in record && record[key] !== null && record[key] !== undefined && record[key] !== "") {
        const found = collectReports(record[key], depth + 1);
        if (found.some((f) => "report" in f)) return found;
      }
    }
  }
  return [{ error: "Something was sent with no Salesforce report in it" }];
}
