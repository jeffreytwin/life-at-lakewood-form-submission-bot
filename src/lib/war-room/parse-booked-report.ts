/**
 * Reads the Salesforce report "Booked Commission This Year - Owner" as its
 * Analytics API returns it, run with details (Jeff, 2026-12-14). It is the
 * source of the War Room's booked numbers: one row per contract, grouped
 * by the month its contract was executed.
 *
 * Columns are found by their API names (OPPORTUNITY_NAME,
 * Opportunity.Revenue__c) and, failing that, by their headings, so a
 * column can be moved or relabelled without breaking this. The month comes
 * from the grouping over each group of rows, not from a column.
 *
 * A changed report has to fail loudly: if the contract, revenue or owner
 * commission columns or the month grouping can't be found, or the report
 * came back cut short, the result is an error and no rows, so the War Room
 * keeps its last good numbers rather than taking zeros.
 */

import { asRecord, idWith, norm, shown, unwrapReport, type Cell } from "@/lib/reviews/parse-closings-report";

export interface BookedContract {
  salesforce_opportunity_id: string;
  opportunity_name: string | null;
  account_name: string | null;
  /** The salesperson */
  owner_name: string | null;
  /**
   * Where the contract counts: the site ("Life At Lakewood") or another
   * source ("Personal Network"). A contract with the report's Personal
   * Network box ticked is Personal Network here whatever its lead source
   * (Jeff, 2026-12-29), so it counts under no location anywhere.
   */
  lead_source: string | null;
  stage: string | null;
  /** "2026-03": the month the contract was executed */
  contract_month: string;
  estimated_close_date: string | null;
  closing_date: string | null;
  offering_amount: number | null;
  /** Gross commission before agent splits */
  revenue: number;
  /** Commission to the business owner, after splits */
  owner_commission: number;
  /**
   * Commission to the agent, the salesperson's share (Jeff added the column
   * to the report 2026-12-18). Null when the contract has none entered, or
   * the report came without the column.
   */
  agent_commission: number | null;
}

export interface ParsedBookedReport {
  rows: BookedContract[];
  /**
   * Every month the report speaks for, "2026-01" on, sorted: its date
   * window and the months of its groups. A contract stored for one of these
   * months and not in the report is no longer booked there.
   */
  months: string[];
  /** Things worth knowing that didn't stop the report being read. */
  problems: string[];
  /** Why the report can't be used; rows and months are empty when set. */
  error: string | null;
  /** The column headings the report does have, to help fix a missing one. */
  columns: string[];
  /**
   * The Salesforce report's own id ("00O..."), as the Analytics API gives
   * it with the report; null when the payload doesn't carry one. Kept so
   * the hub can ask for the report again (the War Room's Refresh button).
   */
  reportId: string | null;
}

/** The field the report groups by: the month the contract was executed. */
export const MONTH_GROUPING = "Opportunity.Contract_Executed_Date__c";

export interface Wanted {
  /** API names, matched without regard to case */
  api: string[];
  /** Headings, normalized; exact matches first, then ones containing these */
  labels: string[];
  /** Headings that are never this column, though they contain a label above */
  not?: RegExp;
}

export const COLUMNS = {
  opportunityId: { api: ["OPPORTUNITY_ID", "Opportunity.Id"], labels: ["opportunity id"] },
  // The cell's value behind the name is the Opportunity's id.
  opportunityName: { api: ["OPPORTUNITY_NAME", "Opportunity.Name"], labels: ["opportunity name"] },
  stage: { api: ["STAGE_NAME", "Opportunity.StageName"], labels: ["stage"] },
  account: { api: ["ACCOUNT_NAME", "Account.Name"], labels: ["account name"] },
  // "Commission to Business Owner" has "owner" in it and is not who owns the deal.
  owner: {
    api: ["FULL_NAME", "OWNER_FULL_NAME"],
    labels: ["opportunity owner", "owner full name", "owner name", "owner"],
    not: /commission/,
  },
  leadSource: { api: ["Account.Lead_Source__c", "LEAD_SOURCE"], labels: ["account lead source", "lead source"] },
  // The checkbox Jeff added to the report 2026-12-29. Its API name isn't known here, so it is found by its heading
  // unless it is one of these.
  personalNetwork: { api: ["Opportunity.Personal_Network__c", "Account.Personal_Network__c"], labels: ["personal network"] },
  revenue: { api: ["Opportunity.Revenue__c"], labels: ["revenue"], not: /commission/ },
  offering: { api: ["Opportunity.Offering_Amount__c"], labels: ["offering amount"] },
  ownerCommission: {
    api: ["Opportunity.Business_Owner_Commission__c"],
    labels: ["commission to business owner", "business owner commission"],
  },
  // The salesperson's share. Its API name isn't known here, so it is found
  // by its heading unless it is one of these.
  agentCommission: {
    api: ["Opportunity.Commission_to_Agent__c", "Opportunity.Agent_Commission__c"],
    labels: ["commission to agent", "agent commission"],
    not: /business owner/,
  },
  estimatedClose: { api: ["Opportunity.Estimated_Close_Date__c"], labels: ["estimated close date"] },
  // The official date, never the estimate.
  closing: { api: ["Opportunity.Closing_Date__c"], labels: ["closing date"], not: /\b(estimated|est|expected|projected)\b/ },
} satisfies Record<string, Wanted>;

/** The source a contract with the Personal Network box ticked counts under: the same name as the lead source. */
export const PERSONAL_NETWORK = "Personal Network";

/** A checkbox cell: true ticked, false not, null when the cell says neither. Salesforce sends true or false as the value. */
export function ticked(cell: Cell | undefined): boolean | null {
  if (!cell) return null;
  if (typeof cell.value === "boolean") return cell.value;
  const said = [cell.value, cell.label].find((v): v is string => typeof v === "string" && v.trim() !== "" && v.trim() !== "-");
  if (said === undefined) return null;
  if (/^(true|yes|y|1|checked|✓)$/i.test(said.trim())) return true;
  if (/^(false|no|n|0|unchecked)$/i.test(said.trim())) return false;
  return null;
}

/** Date groupings that still name a month of a year in their value. */
const MONTHLY_GRANULARITIES = new Set(["month", "day", "none"]);

const MONTH_NAMES = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];

const pad = (n: number) => String(n).padStart(2, "0");

/** "2026-03" from "2026-03-01", or from a heading like "March 2026". */
export function monthOf(value: unknown, label: unknown): string | null {
  if (typeof value === "string") {
    const m = value.match(/^(\d{4})-(\d{2})/);
    if (m) return `${m[1]}-${m[2]}`;
  }
  if (typeof label === "string") {
    const m = label.trim().toLowerCase().match(/^([a-z]+)\.?\s+(\d{4})$/);
    if (m) {
      const i = MONTH_NAMES.findIndex((name) => name.startsWith(m[1]) && m[1].length >= 3);
      if (i !== -1) return `${m[2]}-${pad(i + 1)}`;
    }
  }
  return null;
}

/** "2026-12-18" from the cell's value, or from a label like "12/18/2026". */
export function dateOf(cell: Cell | undefined): string | null {
  if (!cell) return null;
  if (typeof cell.value === "string" && /^\d{4}-\d{2}-\d{2}/.test(cell.value)) return cell.value.slice(0, 10);
  const m = shown(cell)?.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return m ? `${m[3]}-${pad(Number(m[1]))}-${pad(Number(m[2]))}` : null;
}

const finite = (n: unknown): number | null => {
  if (typeof n === "number") return Number.isFinite(n) ? n : null;
  if (typeof n === "string" && n.trim() !== "" && Number.isFinite(Number(n))) return Number(n);
  return null;
};

/**
 * Dollars from a currency cell: its value is { amount, currency } or a
 * plain number; failing those, the label as shown ("$11,868.00",
 * "USD 11,868.00", "($500.00)"). Null when the cell is empty.
 */
export function amountOf(cell: Cell | undefined): number | null {
  if (!cell) return null;
  const record = asRecord(cell.value);
  const fromValue = record ? finite(record.amount) : finite(cell.value);
  if (fromValue !== null) return fromValue;
  const label = shown(cell);
  if (!label) return null;
  const digits = label.replace(/[^0-9.]/g, "");
  if (!/\d/.test(digits) || !Number.isFinite(Number(digits))) return null;
  const negative = /^\(.*\)$/.test(label) || label.includes("-");
  return negative ? -Number(digits) : Number(digits);
}

/** "2026-01" through "2026-12" for a window from "2026-01-01" to "2026-12-31". */
function monthsBetween(start: string, end: string): string[] {
  let [y, m] = start.split("-").map(Number);
  const [endY, endM] = end.split("-").map(Number);
  const out: string[] = [];
  // Ten years at most, so a window of all time doesn't run on.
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

/**
 * Finds a column among a report's, given their API names and headings in
 * the same order: by API name, else by heading, an exact one first and
 * then one containing it. -1 when the report has no such column.
 */
export function columnFinder(names: string[], headings: string[]): (w: Wanted) => number {
  const normalized = headings.map(norm);
  const apiNames = names.map((n) => n.toLowerCase());
  return (w) => {
    for (const name of w.api) {
      const i = apiNames.indexOf(name.toLowerCase());
      if (i !== -1) return i;
    }
    const ok = (i: number) => !w.not || !w.not.test(normalized[i]);
    for (const l of w.labels) {
      const i = normalized.findIndex((h, j) => h === l && ok(j));
      if (i !== -1) return i;
    }
    for (const l of w.labels) {
      const i = normalized.findIndex((h, j) => h.includes(l) && ok(j));
      if (i !== -1) return i;
    }
    return -1;
  };
}

const failed = (error: string, columns: string[] = [], problems: string[] = []): ParsedBookedReport => ({
  rows: [],
  months: [],
  problems,
  error,
  columns,
  reportId: null,
});

/** A Salesforce report id: "00O" and 12 or 15 more letters and digits. */
export const isReportId = (v: unknown): v is string => typeof v === "string" && /^00O[A-Za-z0-9]{12}(?:[A-Za-z0-9]{3})?$/.test(v);

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function parseBookedReport(input: unknown): ParsedBookedReport {
  const report = unwrapReport(input);
  if (!report) return failed("No Salesforce report found in the payload");

  const metadata = asRecord(report.reportMetadata) ?? {};
  const extended = asRecord(report.reportExtendedMetadata) ?? {};
  const factMap = asRecord(report.factMap) ?? {};

  const detailNames: string[] = Array.isArray(metadata.detailColumns) ? metadata.detailColumns.map(String) : [];
  const detailInfo = asRecord(extended.detailColumnInfo) ?? {};
  const labels = detailNames.map((name) => {
    const label = asRecord(detailInfo[name])?.label;
    return typeof label === "string" ? label : name;
  });

  // Salesforce returns at most 2,000 detail rows and says so here; a
  // report cut short would book too little.
  if (report.allData === false) {
    return failed(
      "The report came back cut short (Salesforce sends at most 2,000 rows with details): narrow its date range",
      labels,
    );
  }
  if (report.hasDetailRows === false || detailNames.length === 0) {
    return failed("The report has no detail rows: run it with details (includeDetails=true)", labels);
  }

  const find = columnFinder(detailNames, labels);
  const col = Object.fromEntries(Object.entries(COLUMNS).map(([k, w]) => [k, find(w)])) as Record<
    keyof typeof COLUMNS,
    number
  >;

  const missing: string[] = [];
  if (col.opportunityId === -1 && col.opportunityName === -1) missing.push("Opportunity Name");
  if (col.revenue === -1) missing.push("Revenue");
  if (col.ownerCommission === -1) missing.push("Commission to Business Owner");

  // The month grouping: by its field's API name, else by its heading.
  const groupingsDown: unknown[] = Array.isArray(metadata.groupingsDown) ? metadata.groupingsDown : [];
  const groupInfo = asRecord(extended.groupingColumnInfo) ?? {};
  const groupNames = groupingsDown.map((g) => String(asRecord(g)?.name ?? ""));
  const isMonthField = (name: string, label: string) =>
    name.toLowerCase() === MONTH_GROUPING.toLowerCase() || norm(label).includes("contract executed");
  const monthDepth = groupNames.findIndex((name) => {
    const label = asRecord(groupInfo[name])?.label;
    return isMonthField(name, typeof label === "string" ? label : name);
  });
  if (monthDepth === -1) missing.push("the grouping by Contract Executed Date");
  if (missing.length > 0) return failed(`The report is missing: ${missing.join(", ")}`, labels);

  const granularity = asRecord(groupingsDown[monthDepth])?.dateGranularity;
  if (typeof granularity === "string" && !MONTHLY_GRANULARITIES.has(granularity.toLowerCase())) {
    return failed(`The report groups Contract Executed Date by ${granularity}: group it by calendar month`, labels);
  }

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
  const contracts = new Map<string, BookedContract>();
  const groupMonths = new Set<string>();
  let noMonth = 0;
  let noId = 0;
  let noRevenue = 0;
  let noCommission = 0;
  let movedMonth = 0;
  let unreadBox = 0;

  for (const [factKey, entry] of Object.entries(factMap)) {
    const path = factKey.match(/^(\d+(?:_\d+)*)!T$/)?.[1].split("_");
    // Rows sit under the month's group or a group inside it.
    if (!path || path.length <= monthDepth) continue;
    const rows = asRecord(entry)?.rows;
    if (!Array.isArray(rows) || rows.length === 0) continue;

    const group = groups.get(path.slice(0, monthDepth + 1).join("_"));
    const month = group ? monthOf(group.value, group.label) : null;
    if (!month) {
      // Contracts with no executed date (Salesforce's "-" group) belong to no month.
      noMonth += rows.length;
      continue;
    }
    groupMonths.add(month);

    for (const row of rows) {
      const dataCells = asRecord(row)?.dataCells;
      if (!Array.isArray(dataCells)) continue;
      const at = (i: number): Cell | undefined => (i === -1 ? undefined : (dataCells[i] as Cell | undefined));
      const id =
        idWith("006", at(col.opportunityId)?.value) ??
        idWith("006", shown(at(col.opportunityId))) ??
        idWith("006", at(col.opportunityName)?.value);
      if (!id) {
        noId++;
        continue;
      }
      const revenue = amountOf(at(col.revenue));
      const commission = amountOf(at(col.ownerCommission));
      if (revenue === null) noRevenue++;
      if (commission === null) noCommission++;
      const held = contracts.get(id);
      if (held) {
        // Listed under an outer group as well as an inner one: the same row.
        if (held.contract_month !== month) movedMonth++;
        continue;
      }
      // The Personal Network box, ticked: the contract counts there, not under its lead source's location.
      const personal = col.personalNetwork === -1 ? false : ticked(at(col.personalNetwork));
      if (personal === null) unreadBox++;
      contracts.set(id, {
        salesforce_opportunity_id: id,
        opportunity_name: shown(at(col.opportunityName)),
        account_name: shown(at(col.account)),
        owner_name: shown(at(col.owner)),
        lead_source: personal ? PERSONAL_NETWORK : shown(at(col.leadSource)),
        stage: shown(at(col.stage)),
        contract_month: month,
        estimated_close_date: dateOf(at(col.estimatedClose)),
        closing_date: dateOf(at(col.closing)),
        offering_amount: amountOf(at(col.offering)),
        revenue: revenue ?? 0,
        owner_commission: commission ?? 0,
        agent_commission: amountOf(at(col.agentCommission)),
      });
    }
  }

  if (noMonth > 0) problems.push(`${plural(noMonth, "row")} with no Contract Executed month left out`);
  if (noId > 0) problems.push(`${plural(noId, "row")} with no Opportunity id left out`);
  if (noRevenue > 0) problems.push(`${plural(noRevenue, "contract")} with no Revenue, counted as $0`);
  if (noCommission > 0) problems.push(`${plural(noCommission, "contract")} with no Commission to Business Owner, counted as $0`);
  if (movedMonth > 0) problems.push(`${plural(movedMonth, "contract")} listed under two months; the first kept`);
  // Not a reason to refuse the report: the War Room's People table leaves the column blank.
  if (col.agentCommission === -1) problems.push("The report has no Commission to Agent column; it is left blank");
  if (col.personalNetwork === -1) problems.push("The report has no Personal Network column; every contract is counted under its lead source");
  if (unreadBox > 0) problems.push(`${plural(unreadBox, "contract")} whose Personal Network box couldn't be read, counted under ${unreadBox === 1 ? "its" : "their"} lead source`);

  // The window the report covers, when its date filter is on the same
  // field it groups by. A contract in the window and not in the report is
  // no longer booked there; a month with no contracts has no group.
  const months = new Set(groupMonths);
  const filter = asRecord(metadata.standardDateFilter);
  const filterColumn = String(filter?.column ?? "");
  const start = typeof filter?.startDate === "string" ? filter.startDate : null;
  const end = typeof filter?.endDate === "string" ? filter.endDate : null;
  const filterOnMonth =
    filterColumn.toLowerCase() === groupNames[monthDepth].toLowerCase() ||
    filterColumn.toLowerCase().includes("contract_executed");
  if (filterOnMonth && start && end && /^\d{4}-\d{2}/.test(start) && /^\d{4}-\d{2}/.test(end)) {
    for (const m of monthsBetween(start, end)) months.add(m);
  } else {
    // No window to go by: the whole calendar years the groups fall in.
    const years = new Set([...groupMonths].map((m) => m.slice(0, 4)));
    for (const y of years) for (const m of monthsBetween(`${y}-01`, `${y}-12`)) months.add(m);
    if (years.size > 0) {
      problems.push(
        `The report's date filter isn't a Contract Executed Date range; took it to cover all of ${[...years].sort().join(", ")}`,
      );
    }
  }

  const idFrom = [asRecord(report.attributes)?.reportId, metadata.id].find(isReportId);
  return {
    rows: [...contracts.values()],
    months: [...months].sort(),
    problems,
    error: null,
    columns: labels,
    reportId: idFrom ?? null,
  };
}
