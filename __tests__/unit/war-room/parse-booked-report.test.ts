import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { amountOf, monthOf, parseBookedReport, ticked } from "@/lib/war-room/parse-booked-report";

// Built from the shape the Analytics API returns for a summary report run
// with details (the commission schedule's real response, parse-closings-
// report.test.ts): not yet checked against the booked commission report itself.
// Commission to Agent is the column Jeff added 2026-12-18; its API name here
// is a guess, so the reader also finds it by its heading.
const fixturePath = path.resolve(__dirname, "../../fixtures/war-room/booked-commission-report.json");
const fresh = () => JSON.parse(readFileSync(fixturePath, "utf8"));

describe("parseBookedReport", () => {
  it("reads each contract under its contract-executed month", () => {
    const { rows, months, problems, error } = parseBookedReport(fresh());
    expect(error).toBeNull();
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual({
      salesforce_opportunity_id: "006Hs00001AbCdEIAV",
      opportunity_name: "Lee - 123 Main St",
      account_name: "Pat & Sam Lee",
      owner_name: "Sam Rivera",
      lead_source: "Life At Lakewood",
      stage: "Escrow",
      contract_month: "2026-01",
      estimated_close_date: "2026-03-15",
      closing_date: null,
      offering_amount: 425000,
      revenue: 11868,
      owner_commission: 5934,
      agent_commission: 5934,
    });
    expect(rows.map((r) => r.agent_commission)).toEqual([5934, 4800, null]);
    expect(rows.map((r) => r.contract_month)).toEqual(["2026-01", "2026-01", "2026-03"]);
    expect(rows[1]).toMatchObject({ stage: "Closed - Won", closing_date: "2026-02-27" });
    expect(rows[2]).toMatchObject({ lead_source: "Personal Network", offering_amount: null });
    // The report's "This Year" window, every month of it.
    expect(months).toEqual([
      "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06",
      "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12",
    ]);
    // The contract with no executed date belongs to no month; this report has no Personal Network box.
    expect(problems).toEqual([
      "1 row with no Contract Executed month left out",
      "The report has no Personal Network column; every contract is counted under its lead source",
    ]);
  });

  it("counts a contract with the Personal Network box ticked under Personal Network, whatever its lead source", () => {
    // The checkbox Jeff added to the report 2026-12-29, as its last column: a cell's value is true or false.
    const withBox = (cells: unknown[]) => {
      const report = fresh();
      report.reportMetadata.detailColumns.push("Opportunity.Some_Checkbox__c");
      report.reportExtendedMetadata.detailColumnInfo["Opportunity.Some_Checkbox__c"] = { dataType: "boolean", label: "Personal Network" };
      const rows = Object.keys(report.factMap)
        .sort()
        .flatMap((key) => (report.factMap[key].rows ?? []) as { dataCells: unknown[] }[]);
      rows.forEach((row, i) => row.dataCells.push(cells[i] ?? { label: "false", value: false }));
      return parseBookedReport(report);
    };
    const { rows, problems, error } = withBox([{ label: "true", value: true }, { label: "false", value: false }]);
    expect(error).toBeNull();
    // Ticked: Personal Network, not Life At Lakewood. Not ticked: its lead source as before.
    expect(rows.map((r) => r.lead_source)).toEqual(["Personal Network", "Life in Wellen Park", "Personal Network"]);
    // Nothing else about the contract changes.
    expect(rows[0]).toMatchObject({ salesforce_opportunity_id: "006Hs00001AbCdEIAV", owner_name: "Sam Rivera", revenue: 11868, owner_commission: 5934 });
    expect(problems).toEqual(["1 row with no Contract Executed month left out"]);

    // The box sent as words rather than true or false.
    expect(withBox([{ label: "false", value: "false" }, { label: "True", value: "True" }]).rows.map((r) => r.lead_source)).toEqual([
      "Life At Lakewood",
      "Personal Network",
      "Personal Network",
    ]);
    // A box that says neither: the contract stays under its lead source, and the pull says so.
    const unread = withBox([{ label: "-", value: null }]);
    expect(unread.rows[0].lead_source).toBe("Life At Lakewood");
    expect(unread.problems).toContain("1 contract whose Personal Network box couldn't be read, counted under its lead source");
    // The report without the column: every contract under its lead source, and the pull says so.
    const without = parseBookedReport(fresh());
    expect(without.rows.map((r) => r.lead_source)).toEqual(["Life At Lakewood", "Life in Wellen Park", "Personal Network"]);
    expect(without.problems).toContain("The report has no Personal Network column; every contract is counted under its lead source");

    expect(ticked({ label: "true", value: true })).toBe(true);
    expect(ticked({ label: "false", value: false })).toBe(false);
    expect(ticked({ label: "Yes", value: null })).toBe(true);
    expect(ticked({ label: "-", value: null })).toBeNull();
    expect(ticked({ label: "maybe", value: "maybe" })).toBeNull();
    expect(ticked(undefined)).toBeNull();
  });

  it("keeps the report's Salesforce id, and nothing that isn't one", () => {
    expect(parseBookedReport(fresh()).reportId).toBe("00OHs000000AbCdMAK");
    const elsewhere = fresh();
    delete elsewhere.attributes.reportId;
    elsewhere.reportMetadata.id = "00OHs000000AbCdMAK";
    expect(parseBookedReport(elsewhere).reportId).toBe("00OHs000000AbCdMAK");
    const none = fresh();
    none.attributes.reportId = "https://example.com/00O";
    delete none.reportMetadata.id;
    expect(parseBookedReport(none).reportId).toBeNull();
  });

  it("takes the report as text, or inside Zapier's envelope", () => {
    const report = fresh();
    expect(parseBookedReport(JSON.stringify(report)).rows).toHaveLength(3);
    const envelope = { request: { method: "GET" }, response: { status: 200, body: JSON.stringify(report), data: report } };
    expect(parseBookedReport(envelope).rows).toHaveLength(3);
  });

  it("finds columns by heading when the API names differ, in any order", () => {
    const report = fresh();
    const names: string[] = report.reportMetadata.detailColumns;
    const order = [9, 7, 10, 5, 3, 1, 0, 2, 4, 6, 8];
    const info = report.reportExtendedMetadata.detailColumnInfo;
    report.reportMetadata.detailColumns = order.map((i) => `X_${i}`);
    report.reportExtendedMetadata.detailColumnInfo = Object.fromEntries(order.map((i) => [`X_${i}`, info[names[i]]]));
    for (const key of ["0!T", "1!T", "2!T"]) {
      for (const row of report.factMap[key].rows) row.dataCells = order.map((i) => row.dataCells[i]);
    }
    const { rows, error } = parseBookedReport(report);
    expect(error).toBeNull();
    expect(rows[0]).toMatchObject({
      salesforce_opportunity_id: "006Hs00001AbCdEIAV",
      owner_name: "Sam Rivera",
      revenue: 11868,
      owner_commission: 5934,
      agent_commission: 5934,
      estimated_close_date: "2026-03-15",
      closing_date: null,
    });
  });

  it("still reads a report sent without the Commission to Agent column, and says so", () => {
    const report = fresh();
    const gone = report.reportMetadata.detailColumns.indexOf("Opportunity.Commission_to_Agent__c");
    report.reportMetadata.detailColumns.splice(gone, 1);
    delete report.reportExtendedMetadata.detailColumnInfo["Opportunity.Commission_to_Agent__c"];
    for (const key of ["0!T", "1!T", "2!T"]) {
      for (const row of report.factMap[key].rows) row.dataCells.splice(gone, 1);
    }
    const { rows, problems, error } = parseBookedReport(report);
    expect(error).toBeNull();
    expect(rows.map((r) => r.agent_commission)).toEqual([null, null, null]);
    expect(rows[0]).toMatchObject({ revenue: 11868, owner_commission: 5934 });
    expect(problems).toContain("The report has no Commission to Agent column; it is left blank");
  });

  it("never takes Commission to Business Owner for the agent's", () => {
    const report = fresh();
    const info = report.reportExtendedMetadata.detailColumnInfo;
    // The agent's column gone, and the owner's under a name the reader doesn't know.
    const names: string[] = report.reportMetadata.detailColumns;
    const gone = names.indexOf("Opportunity.Commission_to_Agent__c");
    names.splice(gone, 1);
    delete info["Opportunity.Commission_to_Agent__c"];
    const owner = names.indexOf("Opportunity.Business_Owner_Commission__c");
    names[owner] = "X_owner";
    info.X_owner = info["Opportunity.Business_Owner_Commission__c"];
    delete info["Opportunity.Business_Owner_Commission__c"];
    for (const key of ["0!T", "1!T", "2!T"]) {
      for (const row of report.factMap[key].rows) row.dataCells.splice(gone, 1);
    }
    const { rows, error } = parseBookedReport(report);
    expect(error).toBeNull();
    expect(rows[0]).toMatchObject({ owner_commission: 5934, agent_commission: null });
  });

  it("reads plain-number and label-only amounts", () => {
    expect(amountOf({ label: "$11,868.00", value: 11868 })).toBe(11868);
    expect(amountOf({ label: "$11,868.00", value: { amount: 11868, currency: "USD" } })).toBe(11868);
    expect(amountOf({ label: "USD 11,868.50", value: null })).toBe(11868.5);
    expect(amountOf({ label: "($500.00)", value: null })).toBe(-500);
    expect(amountOf({ label: "-", value: null })).toBeNull();
    expect(amountOf({ label: "-", value: { amount: null, currency: null } })).toBeNull();
  });

  it("reads a group's month from its value, else its heading", () => {
    expect(monthOf("2026-03-01", "March 2026")).toBe("2026-03");
    expect(monthOf(null, "March 2026")).toBe("2026-03");
    expect(monthOf(null, "Sep 2026")).toBe("2026-09");
    expect(monthOf(null, "-")).toBeNull();
  });

  it("counts an empty commission as $0 and says so", () => {
    const report = fresh();
    report.factMap["1!T"].rows[0].dataCells[7] = { label: "-", value: null };
    const { rows, problems } = parseBookedReport(report);
    expect(rows[2].owner_commission).toBe(0);
    expect(problems).toContain("1 contract with no Commission to Business Owner, counted as $0");
  });

  it("fails, with no rows, when a column it needs is gone", () => {
    const report = fresh();
    const i = report.reportMetadata.detailColumns.indexOf("Opportunity.Business_Owner_Commission__c");
    report.reportMetadata.detailColumns.splice(i, 1);
    delete report.reportExtendedMetadata.detailColumnInfo["Opportunity.Business_Owner_Commission__c"];
    const result = parseBookedReport(report);
    expect(result.rows).toEqual([]);
    expect(result.months).toEqual([]);
    expect(result.error).toBe("The report is missing: Commission to Business Owner");
    expect(result.columns).toContain("Revenue");
  });

  it("never takes the owner commission for the owner, or an estimate for the closing date", () => {
    const report = fresh();
    // The owner column gone: "Commission to Business Owner" is not a stand-in.
    report.reportMetadata.detailColumns[3] = "SOMETHING_ELSE";
    report.reportExtendedMetadata.detailColumnInfo.SOMETHING_ELSE = { label: "Created By" };
    report.reportMetadata.detailColumns[9] = "OTHER_DATE";
    report.reportExtendedMetadata.detailColumnInfo.OTHER_DATE = { label: "Last Activity" };
    const { rows, error } = parseBookedReport(report);
    expect(error).toBeNull();
    expect(rows[0].owner_name).toBeNull();
    expect(rows[1].closing_date).toBeNull();
  });

  it("fails when the report isn't grouped by Contract Executed Date by month", () => {
    const byClose = fresh();
    byClose.reportMetadata.groupingsDown = [{ name: "CLOSE_DATE", dateGranularity: "Month" }];
    byClose.reportExtendedMetadata.groupingColumnInfo = { CLOSE_DATE: { label: "Close Date" } };
    expect(parseBookedReport(byClose).error).toBe("The report is missing: the grouping by Contract Executed Date");

    const byQuarter = fresh();
    byQuarter.reportMetadata.groupingsDown[0].dateGranularity = "Quarter";
    const result = parseBookedReport(byQuarter);
    expect(result.error).toMatch(/by Quarter/);
    expect(result.rows).toEqual([]);
  });

  it("fails on a report cut short, run without details, or not there at all", () => {
    expect(parseBookedReport({ ...fresh(), allData: false }).error).toMatch(/cut short/);
    const summaryOnly = fresh();
    summaryOnly.hasDetailRows = false;
    expect(parseBookedReport(summaryOnly).error).toMatch(/run it with details/);
    expect(parseBookedReport({ hello: "world" }).error).toBe("No Salesforce report found in the payload");
    expect(parseBookedReport("not json").error).toBe("No Salesforce report found in the payload");
  });

  it("covers the groups' whole years when the date filter isn't on the executed date", () => {
    const report = fresh();
    report.reportMetadata.standardDateFilter = { column: "CLOSE_DATE", durationValue: "CUSTOM", startDate: null, endDate: null };
    const { months, problems } = parseBookedReport(report);
    expect(months).toHaveLength(12);
    expect(months[0]).toBe("2026-01");
    expect(problems.some((p) => p.includes("all of 2026"))).toBe(true);
  });

  it("reads rows from groups nested inside the month", () => {
    const report = fresh();
    report.reportMetadata.groupingsDown.push({ name: "FULL_NAME", dateGranularity: "None" });
    report.groupingsDown.groupings[1].groupings = [{ key: "1_0", label: "Sam Rivera", value: "005Hs000002QwErIAF", groupings: [] }];
    report.factMap["1_0!T"] = report.factMap["1!T"];
    report.factMap["1!T"] = { aggregates: [] };
    const { rows } = parseBookedReport(report);
    expect(rows.find((r) => r.salesforce_opportunity_id === "006Hs00001KlMnOIAV")?.contract_month).toBe("2026-03");
  });
});
