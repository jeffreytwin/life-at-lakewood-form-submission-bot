import { describe, it, expect } from "vitest";
import { parseClosingSchedule } from "@/lib/war-room/parse-closing-schedule";

/**
 * The Commission Check Schedule as the Analytics API returns it, in the
 * shape it had on 2026-12-29 (reviews/parse-closings-report.test.ts): a
 * summary report grouped by Estimated Close Date by calendar month, its
 * rows under each month's group. Made-up people and amounts.
 */
const HEADINGS: [string, string][] = [
  ["OPPORTUNITY_NAME", "Opportunity Name"],
  ["ACCOUNT_NAME", "Account Name"],
  ["STAGE_NAME", "Stage"],
  ["Opportunity.Closing_Date__c", "Closing Date"],
  ["Opportunity.Business_Owner_Commission__c", "Commission to Business Owner"],
  ["ACCOUNT_OWNER", "Account Owner"],
  ["Account.Asked_About_Review__c", "Asked About Review"],
  ["Account.Lead_Source__c", "Lead Source"],
];

type Row = { id: string; name: string; account: string; stage: string; closing: string | null; commission: number | null; owner: string; source: string };

const row = (r: Row) => ({
  dataCells: [
    { label: r.name, value: r.id },
    { label: r.account, value: "001Hs00003XyZabIAD" },
    { label: r.stage, value: r.stage },
    r.closing ? { label: r.closing.replace(/^(\d{4})-(\d{2})-(\d{2})$/, (_, y, m, d) => `${Number(m)}/${Number(d)}/${y}`), value: r.closing } : { label: "-", value: null },
    r.commission === null ? { label: "-", value: null } : { label: `$${r.commission.toLocaleString("en-US")}`, value: { amount: r.commission, currency: null } },
    { label: r.owner, value: r.owner },
    { label: "false", value: false },
    { label: r.source, value: r.source },
  ],
});

const ada = (over: Partial<Row>): Row => ({ id: "006Hs00001AbCdEIAV", name: "Lee - 123 Main St", account: "Pat & Sam Lee", stage: "Escrow", closing: null, commission: 5000, owner: "Ada Park", source: "Life At Lakewood", ...over });

/** Months as groups ("2026-01": rows), in the order given. */
function schedule(months: Record<string, Row[]>, over: Record<string, unknown> = {}) {
  const keys = Object.keys(months);
  const label = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  return {
    attributes: { reportId: "00OHs000000SchdMAK", reportName: "Commission Check Schedule - Owner", type: "Report" },
    allData: true,
    hasDetailRows: true,
    reportMetadata: {
      id: "00OHs000000SchdMAK",
      name: "Commission Check Schedule - Owner",
      reportFormat: "SUMMARY",
      detailColumns: HEADINGS.map(([name]) => name),
      groupingsDown: [{ name: "Opportunity.Estimated_Close_Date__c", dateGranularity: "Month", sortOrder: "Asc" }],
      standardDateFilter: { column: "Opportunity.Estimated_Close_Date__c", durationValue: "THIS_FISCAL_YEAR", startDate: "2026-01-01", endDate: "2026-12-31" },
    },
    reportExtendedMetadata: {
      detailColumnInfo: Object.fromEntries(HEADINGS.map(([name, label]) => [name, { label }])),
      groupingColumnInfo: { "Opportunity.Estimated_Close_Date__c": { label: "Estimated Close Date", dataType: "date" } },
    },
    groupingsDown: { groupings: keys.map((m, i) => ({ key: String(i), label: label(m), value: `${m}-01`, groupings: [] })) },
    factMap: {
      ...Object.fromEntries(keys.map((m, i) => [`${i}!T`, { rows: months[m].map(row), aggregates: [] }])),
      "T!T": { rows: [], aggregates: [] },
    } as Record<string, { rows: { dataCells: unknown[] }[]; aggregates: unknown[] }>,
    ...over,
  };
}

const JAN = ada({ id: "006Hs00001JanAAIAV", name: "Booked last year", stage: "Closed - Won", closing: "2026-01-14", commission: 9000 });
const DEC_DATED = ada({ id: "006Hs00001DecAAIAV", closing: "2026-12-04", stage: "Fully Executed Contract", commission: 6314.55 });
const DEC_UNDATED = ada({ id: "006Hs00001DecBBIAV", closing: null, stage: "Final Walkthrough", commission: 3419, owner: "Cy Lane", source: "Life in Wellen Park" });
// Expected in December, with an official date in January: December is the month it counts in.
const DEC_SLIPPING = ada({ id: "006Hs00001DecCCIAV", closing: "2027-01-05", commission: 1000 });

describe("parseClosingSchedule", () => {
  it("reads each closing under the month it is expected in, with its commission to the business", () => {
    const { rows, error, problems, window, reportId, monthOnly } = parseClosingSchedule(schedule({ "2026-01": [JAN], "2026-12": [DEC_DATED, DEC_UNDATED, DEC_SLIPPING] }));
    expect(error).toBeNull();
    expect(rows).toHaveLength(4);
    expect(rows[0]).toEqual({
      salesforce_opportunity_id: "006Hs00001JanAAIAV",
      opportunity_name: "Booked last year",
      account_name: "Pat & Sam Lee",
      owner_name: "Ada Park",
      lead_source: "Life At Lakewood",
      stage: "Closed - Won",
      // The schedule gives the month; the official date, in that month, gives the day.
      estimated_close_date: "2026-01-14",
      closing_date: "2026-01-14",
      offering_amount: null,
      // The schedule has no pre-split column.
      revenue: null,
      owner_commission: 9000,
      agent_commission: null,
    });
    const byId = new Map(rows.map((r) => [r.salesforce_opportunity_id, r]));
    expect(byId.get("006Hs00001DecAAIAV")).toMatchObject({ estimated_close_date: "2026-12-04", closing_date: "2026-12-04", owner_commission: 6314.55 });
    // No official date yet, or one in another month: the month's last day stands in, and the closing is named as month-only.
    expect(byId.get("006Hs00001DecBBIAV")).toMatchObject({ estimated_close_date: "2026-12-31", closing_date: null, owner_name: "Cy Lane", lead_source: "Life in Wellen Park" });
    expect(byId.get("006Hs00001DecCCIAV")).toMatchObject({ estimated_close_date: "2026-12-31", closing_date: "2027-01-05" });
    expect(monthOnly).toEqual([
      { id: "006Hs00001DecBBIAV", month: "2026-12" },
      { id: "006Hs00001DecCCIAV", month: "2026-12" },
    ]);
    // The report's own range of closing dates is what it speaks for.
    expect(window).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(reportId).toBe("00OHs000000SchdMAK");
    expect(problems).toEqual([]);
  });

  it("reads a month grouping that doesn't say how it is grouped by its heading, never as the first of the month", () => {
    const report = schedule({ "2026-12": [DEC_UNDATED] });
    report.reportMetadata.groupingsDown = [{ name: "Opportunity.Estimated_Close_Date__c" }] as never;
    expect(parseClosingSchedule(report).rows[0].estimated_close_date).toBe("2026-12-31");
  });

  it("takes the day from a report that gives it: an Estimated Close Date column, or a grouping by day", () => {
    const withColumn = schedule({ "2026-12": [DEC_UNDATED] });
    withColumn.reportMetadata.detailColumns.push("Opportunity.Estimated_Close_Date__c");
    (withColumn.reportExtendedMetadata.detailColumnInfo as Record<string, unknown>)["Opportunity.Estimated_Close_Date__c"] = { label: "Estimated Close Date" };
    (withColumn.factMap["0!T"].rows[0].dataCells as unknown[]).push({ label: "12/29/2026", value: "2026-12-29" });
    const parsed = parseClosingSchedule(withColumn);
    expect(parsed.rows[0].estimated_close_date).toBe("2026-12-29");
    expect(parsed.monthOnly).toEqual([]);

    const byDay = schedule({ "2026-12": [DEC_UNDATED] });
    byDay.reportMetadata.groupingsDown = [{ name: "Opportunity.Estimated_Close_Date__c", dateGranularity: "Day", sortOrder: "Asc" }];
    byDay.groupingsDown.groupings[0] = { key: "0", label: "12/29/2026", value: "2026-12-29", groupings: [] };
    expect(parseClosingSchedule(byDay).rows[0].estimated_close_date).toBe("2026-12-29");
  });

  it("reads a report grouped by owner inside the month, the owner from the group's heading", () => {
    const report = schedule({ "2026-12": [] });
    report.reportMetadata.detailColumns = report.reportMetadata.detailColumns.filter((n) => n !== "ACCOUNT_OWNER");
    report.reportMetadata.groupingsDown.push({ name: "FULL_NAME", dateGranularity: "None", sortOrder: "Asc" });
    (report.reportExtendedMetadata.groupingColumnInfo as Record<string, unknown>).FULL_NAME = { label: "Opportunity Owner", dataType: "string" };
    report.groupingsDown.groupings[0].groupings = [{ key: "0_0", label: "Cy Lane", value: "005Hs000002QwErIAF", groupings: [] }] as never;
    const cells = row(DEC_DATED).dataCells.filter((_, i) => i !== 5);
    (report.factMap as Record<string, unknown>)["0_0!T"] = { rows: [{ dataCells: cells }] };
    // Listed under the month as well: the same closing, counted once.
    (report.factMap as Record<string, unknown>)["0!T"] = { rows: [{ dataCells: cells }] };
    const { rows, error } = parseClosingSchedule(report);
    expect(error).toBeNull();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ owner_name: "Cy Lane", estimated_close_date: "2026-12-04", owner_commission: 6314.55 });
  });

  it("takes the report as text, or inside Zapier's envelope", () => {
    const report = schedule({ "2026-01": [JAN] });
    expect(parseClosingSchedule(JSON.stringify(report)).rows).toHaveLength(1);
    expect(parseClosingSchedule({ request: {}, response: { status: 200, body: JSON.stringify(report), data: report } }).rows).toHaveLength(1);
  });

  it("goes by the calendar years of its closings when the report has no range of closing dates, and says so", () => {
    const report = schedule({ "2026-01": [JAN], "2026-12": [DEC_DATED] });
    report.reportMetadata.standardDateFilter = { column: "CREATED_DATE", durationValue: "CUSTOM", startDate: null, endDate: null } as never;
    const { window, problems } = parseClosingSchedule(report);
    expect(window).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(problems).toEqual(["The report's date filter isn't a range of closing dates; took it to cover all of 2026"]);
    // No closings and no range: nothing to speak for.
    const empty = schedule({});
    empty.reportMetadata.standardDateFilter = null as never;
    expect(parseClosingSchedule(empty)).toMatchObject({ rows: [], window: null, error: null });
  });

  it("leaves out a row with no opportunity or no date, counts a blank commission as nothing, and says so", () => {
    const noId = row(ada({ id: "not-an-id" }));
    const report = schedule({ "2026-12": [DEC_DATED, ada({ id: "006Hs00001NoComIAV", closing: "2026-12-10", commission: null })] });
    (report.factMap["0!T"].rows as unknown[]).push(noId);
    // A group with no month ("-") and a row with no official date: no date at all.
    report.groupingsDown.groupings.push({ key: "1", label: "-", value: null as never, groupings: [] });
    (report.factMap as Record<string, unknown>)["1!T"] = { rows: [row(ada({ id: "006Hs00001NoDayIAV", closing: null }))] };
    const { rows, problems } = parseClosingSchedule(report);
    expect(rows.map((r) => r.salesforce_opportunity_id)).toEqual(["006Hs00001DecAAIAV", "006Hs00001NoComIAV"]);
    expect(rows[1].owner_commission).toBe(0);
    expect(problems).toEqual([
      "1 row with no Opportunity id left out",
      "1 closing with no Estimated Close Date or Closing Date left out",
      "1 closing with no Commission to Business Owner, counted as $0",
    ]);
  });

  it("refuses a report it can't count on, saying what it does have", () => {
    expect(parseClosingSchedule("not a report").error).toBe("No Salesforce report found in the payload");
    expect(parseClosingSchedule(schedule({ "2026-01": [JAN] }, { allData: false })).error).toContain("cut short");
    expect(parseClosingSchedule(schedule({ "2026-01": [JAN] }, { hasDetailRows: false })).error).toContain("no detail rows");

    const noCommission = schedule({ "2026-01": [JAN] });
    noCommission.reportMetadata.detailColumns = noCommission.reportMetadata.detailColumns.filter((n) => !n.includes("Commission"));
    const refused = parseClosingSchedule(noCommission);
    expect(refused.error).toBe("The report is missing: Commission to Business Owner");
    expect(refused.rows).toEqual([]);
    expect(refused.columns).toContain("Estimated Close Date");
    expect(refused.columns).not.toContain("Commission to Business Owner");

    const noDates = schedule({ "2026-01": [JAN] });
    noDates.reportMetadata.detailColumns = noDates.reportMetadata.detailColumns.filter((n) => !n.includes("Closing_Date"));
    noDates.reportMetadata.groupingsDown = [];
    expect(parseClosingSchedule(noDates).error).toBe("The report is missing: Estimated Close Date or Closing Date");
  });

  it("goes by the Closing Date alone when the report has no Estimated Close Date, and says so", () => {
    const flat = schedule({ "2026-12": [DEC_DATED] });
    flat.reportMetadata.groupingsDown = [];
    flat.groupingsDown.groupings = [];
    flat.factMap = { "T!T": { rows: [row(DEC_DATED), row(DEC_UNDATED)], aggregates: [] } } as never;
    const { rows, problems } = parseClosingSchedule(flat);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ estimated_close_date: null, closing_date: "2026-12-04" });
    expect(problems).toContain("The report has no Estimated Close Date; the Closing Date is gone by instead");
    expect(problems).toContain("1 closing with no Estimated Close Date or Closing Date left out");
  });
});
