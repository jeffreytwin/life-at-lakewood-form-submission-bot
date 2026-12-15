import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  canonicalSite,
  collectReports,
  dayFeedKey,
  dayOf,
  feedKey,
  monthsBetween,
  parseMetricReport,
} from "@/lib/site-metrics/parse-metric-report";

// Built from the shape the Analytics API returns for a report run without
// details: not yet checked against the real Site Joins and Hand Raises reports.
const fixture = (name: string) =>
  JSON.parse(readFileSync(path.resolve(__dirname, `../../fixtures/site-metrics/${name}`), "utf8"));
const joins = () => fixture("site-joins-report.json");
const raises = () => fixture("hand-raises-report.json");
const joinsByDay = () => fixture("site-joins-by-day-report.json");
const raisesByDay = () => fixture("hand-raises-by-day-report.json");

/** The hand raises report with no records at all, as a brand-new site's is. */
function emptyRaises() {
  const r = raises();
  r.groupingsDown.groupings = [];
  r.groupingsAcross.groupings = [];
  r.factMap = { "T!T": { aggregates: [{ label: "0", value: 0 }] } };
  return r;
}

describe("parseMetricReport", () => {
  it("reads a site joins summary report month by month", () => {
    const parsed = parseMetricReport(joins());
    expect(parsed.error).toBeNull();
    expect(parsed.metric).toBe("site_joins");
    expect(parsed.site).toBe("Life At Lakewood");
    expect(parsed.reportName).toBe("Site Joins - Life at Lakewood");
    expect(parsed.months).toEqual([
      { month: "2025-11", count: 14 },
      { month: "2026-01", count: 9 },
      { month: "2026-11", count: 1021 },
      { month: "2026-12", count: 6 },
    ]);
    // From the first group to the last, the months with no group included.
    expect(parsed.window).toHaveLength(14);
    expect(parsed.window[0]).toBe("2025-11");
    expect(parsed.window).toContain("2025-12");
    expect(parsed.window[13]).toBe("2026-12");
    expect(parsed.problems).toEqual([]);
    expect(parsed).toMatchObject({ granularity: "month", days: [], dayWindow: null });
  });

  it("reads a hand raises matrix report by each month's total across owners", () => {
    const parsed = parseMetricReport(raises());
    expect(parsed.error).toBeNull();
    expect(parsed.metric).toBe("hand_raises");
    expect(parsed.site).toBe("Life At Parrish");
    expect(parsed.months).toEqual([
      { month: "2026-10", count: 3 },
      { month: "2026-11", count: 5 },
      { month: "2026-12", count: 2 },
    ]);
    expect(parsed.window).toEqual(["2026-10", "2026-11", "2026-12"]);
    expect(parsed.problems).toEqual([]);
  });

  it("takes a report with no records as zero months, not an error", () => {
    const parsed = parseMetricReport(emptyRaises());
    expect(parsed).toMatchObject({ metric: "hand_raises", site: "Life At Parrish", months: [], window: [], error: null });
  });

  it("takes the report as text, or inside Zapier's envelope", () => {
    expect(parseMetricReport(JSON.stringify(joins())).months).toHaveLength(4);
    const envelope = { request: { method: "GET" }, response: { status: 200, body: JSON.stringify(joins()), data: joins() } };
    expect(parseMetricReport(envelope).months).toHaveLength(4);
  });

  it("is fine with allData false: the counts cover every row", () => {
    const r = joins();
    r.allData = false;
    expect(parseMetricReport(r).error).toBeNull();
  });

  it("reads the count from its label when the value is missing", () => {
    const r = joins();
    r.factMap["2!T"].aggregates[0] = { label: "1,021", value: null };
    expect(parseMetricReport(r).months[2]).toEqual({ month: "2026-11", count: 1021 });
  });

  it("finds the record count among several summaries", () => {
    const r = raises();
    r.reportMetadata.aggregates = ["s!Lead.Score__c", "RowCount"];
    for (const entry of Object.values(r.factMap) as { aggregates: unknown[] }[]) {
      entry.aggregates = [{ label: "999", value: 999 }, ...entry.aggregates];
    }
    expect(parseMetricReport(r).months.map((m) => m.count)).toEqual([3, 5, 2]);
  });

  it("adds up a month that comes up under more than one outer group", () => {
    const r = joins();
    r.reportMetadata.groupingsDown = [
      { dateGranularity: "None", name: "LEAD_SOURCE" },
      ...r.reportMetadata.groupingsDown,
    ];
    r.groupingsDown.groupings = [
      {
        key: "0",
        label: "Life At Lakewood",
        value: "Life At Lakewood",
        groupings: [
          { key: "0_0", label: "November 2026", value: "2026-11-01", groupings: [] },
          { key: "0_1", label: "December 2026", value: "2026-12-01", groupings: [] },
        ],
      },
      {
        key: "1",
        label: "Other",
        value: "Other",
        groupings: [{ key: "1_0", label: "December 2026", value: "2026-12-01", groupings: [] }],
      },
    ];
    r.factMap = {
      "0!T": { aggregates: [{ label: "7", value: 7 }] },
      "0_0!T": { aggregates: [{ label: "4", value: 4 }] },
      "0_1!T": { aggregates: [{ label: "3", value: 3 }] },
      "1!T": { aggregates: [{ label: "2", value: 2 }] },
      "1_0!T": { aggregates: [{ label: "2", value: 2 }] },
      "T!T": { aggregates: [{ label: "9", value: 9 }] },
    };
    const parsed = parseMetricReport(r);
    expect(parsed.error).toBeNull();
    expect(parsed.months).toEqual([
      { month: "2026-11", count: 4 },
      { month: "2026-12", count: 5 },
    ]);
  });

  it("leaves out leads with no date, and says so", () => {
    const r = joins();
    r.groupingsDown.groupings.push({ groupings: [], key: "4", label: "-", value: null });
    r.factMap["4!T"] = { aggregates: [{ label: "3", value: 3 }] };
    r.factMap["T!T"] = { aggregates: [{ label: "1,053", value: 1053 }] };
    const parsed = parseMetricReport(r);
    expect(parsed.months).toHaveLength(4);
    expect(parsed.problems).toEqual(["3 leads with no Date of Site Join left out"]);
  });

  it("notes a grand total that doesn't match its months", () => {
    const r = joins();
    r.factMap["T!T"] = { aggregates: [{ label: "2,000", value: 2000 }] };
    expect(parseMetricReport(r).problems).toEqual(["The report's grand total is 2000, its months add up to 1050"]);
  });

  describe("which number and which site", () => {
    it("falls back to the grouping field when the name doesn't say", () => {
      const r = joins();
      r.attributes.reportName = "Lakewood joins";
      r.reportMetadata.name = "Lakewood joins";
      expect(parseMetricReport(r)).toMatchObject({ metric: "site_joins", site: "Life At Lakewood", error: null });
    });

    it("falls back to the name when there is no Lead Source filter", () => {
      const r = raises();
      r.reportMetadata.reportFilters = [];
      const parsed = parseMetricReport(r);
      expect(parsed).toMatchObject({ site: "Life At Parrish", error: null });
      expect(parsed.problems).toEqual(["The report has no Lead Source filter; took the site from its name"]);
    });

    it("reads the filter on an API-named Lead Source field", () => {
      const r = raises();
      r.attributes.reportName = "Hand Raises";
      r.reportMetadata.name = "Hand Raises";
      r.reportMetadata.reportFilters = [{ column: "Lead.Lead_Source__c", operator: "equals", value: "life in wellen park" }];
      expect(parseMetricReport(r)).toMatchObject({ site: "Life in Wellen Park", error: null });
    });

    it("goes by the filter when the name says another site, and notes it", () => {
      const r = raises();
      r.attributes.reportName = "Hand Raises - Life At Sarasota";
      const parsed = parseMetricReport(r);
      expect(parsed.site).toBe("Life At Parrish");
      expect(parsed.problems[0]).toMatch(/name says Life At Sarasota but it is filtered to Life At Parrish/);
    });

    it("refuses a report of another kind", () => {
      const r = joins();
      r.attributes.reportName = "Leads by Month";
      r.reportMetadata.name = "Leads by Month";
      r.reportMetadata.groupingsDown[0].name = "CREATED_DATE";
      const parsed = parseMetricReport(r);
      expect(parsed.metric).toBeNull();
      expect(parsed.error).toMatch(/isn't a Site Joins or Hand Raises report/);
    });

    it("refuses a site it doesn't know", () => {
      const r = joins();
      r.attributes.reportName = "Site Joins - Life in Bradenton";
      r.reportMetadata.name = "Site Joins - Life in Bradenton";
      r.reportMetadata.reportFilters[0].value = "Life in Bradenton";
      const parsed = parseMetricReport(r);
      expect(parsed).toMatchObject({ metric: "site_joins", site: null, months: [] });
      expect(parsed.error).toMatch(/Can't tell which site .* "Life in Bradenton", not one of the sites/);
    });

    it("refuses a filter on several sites, whatever the name says", () => {
      const r = joins();
      r.reportMetadata.reportFilters[0].value = "Life At Lakewood,Life At Parrish";
      const parsed = parseMetricReport(r);
      expect(parsed.site).toBeNull();
      expect(parsed.error).toMatch(/its Lead Source filter has 2 values; filter it on Lead Source equals the site/);
      r.reportMetadata.reportFilters[0].operator = "notEqual";
      expect(parseMetricReport(r).error).toMatch(/filter is "notEqual", not "equals"/);
      r.reportMetadata.reportFilters[0].operator = "equals";
      r.reportMetadata.reportFilters.push({ column: "LEAD_SOURCE", operator: "equals", value: "Life At Parrish" });
      r.reportMetadata.reportFilters[0].value = "Life At Lakewood";
      expect(parseMetricReport(r).error).toMatch(/more than one site/);
    });

    it("notes filter logic with an OR in it", () => {
      const r = joins();
      r.reportMetadata.reportBooleanFilter = "1 OR 2";
      expect(parseMetricReport(r).problems[0]).toMatch(/filter logic is "1 OR 2"/);
    });
  });

  describe("refuses a changed report rather than taking zeros", () => {
    it("with no month grouping", () => {
      const r = joins();
      r.reportMetadata.groupingsDown = [{ dateGranularity: "None", name: "OWNER_FULL_NAME" }];
      const parsed = parseMetricReport(r);
      expect(parsed.months).toEqual([]);
      expect(parsed.error).toBe(
        `"Site Joins - Life at Lakewood" isn't grouped down by Date of Site Join: group it by calendar month or day`,
      );
    });

    it("with no grouping at all", () => {
      const r = joins();
      r.reportMetadata.groupingsDown = [];
      expect(parseMetricReport(r).error).toMatch(/isn't grouped down by Date of Site Join/);
    });

    it("grouped by week, quarter, year or nothing", () => {
      for (const g of ["Week", "Quarter", "Year", "FiscalQuarter", "None"]) {
        const r = raises();
        r.reportMetadata.groupingsDown[0].dateGranularity = g;
        const parsed = parseMetricReport(r);
        expect(parsed.error).toBe(
          `"Hand Raises - Life At Parrish" groups Date of Positive Response by ${g}: group it by calendar month or day`,
        );
        expect(parsed).toMatchObject({ granularity: null, months: [], days: [], dayWindow: null });
      }
    });

    it("with no record count", () => {
      const r = joins();
      r.reportMetadata.aggregates = ["s!Lead.Score__c"];
      expect(parseMetricReport(r).error).toMatch(/doesn't show the Record Count/);
    });

    it("with a month missing its count", () => {
      const r = joins();
      delete r.factMap["1!T"];
      expect(parseMetricReport(r).error).toMatch(/no record count for its group "January 2026"/);
    });

    it("with nothing that looks like a report", () => {
      expect(parseMetricReport({ hello: "there" }).error).toBe("No Salesforce report found in the payload");
      expect(parseMetricReport("not json").error).toBe("No Salesforce report found in the payload");
    });
  });
});

describe("parseMetricReport on a report grouped by day", () => {
  it("reads a site joins summary report day by day", () => {
    const parsed = parseMetricReport(joinsByDay());
    expect(parsed).toMatchObject({
      metric: "site_joins",
      site: "Life At Lakewood",
      granularity: "day",
      reportName: "Site Joins by Day - Life at Lakewood",
      error: null,
      // The month fields are left empty: these aren't month counts.
      months: [],
      window: [],
    });
    expect(parsed.days).toEqual([
      { day: "2026-11-30", count: 3 },
      { day: "2026-12-01", count: 2 },
      { day: "2026-12-13", count: 5 },
      { day: "2026-12-14", count: 4 },
    ]);
    expect(parsed.dayWindow).toEqual({ from: "2026-11-30", to: "2026-12-14" });
    expect(parsed.problems).toEqual([]);
  });

  it("reads a hand raises matrix report by each day's total across owners", () => {
    const parsed = parseMetricReport(raisesByDay());
    expect(parsed).toMatchObject({ metric: "hand_raises", site: "Life At Parrish", granularity: "day", error: null });
    expect(parsed.days).toEqual([
      { day: "2026-12-12", count: 2 },
      { day: "2026-12-14", count: 1 },
    ]);
    expect(parsed.dayWindow).toEqual({ from: "2026-12-12", to: "2026-12-14" });
  });

  it("sorts the days, and adds up a day that comes up twice", () => {
    const r = joinsByDay();
    r.groupingsDown.groupings.reverse();
    r.groupingsDown.groupings.push({ groupings: [], key: "4", label: "12/1/2026", value: "2026-12-01" });
    r.factMap["4!T"] = { aggregates: [{ label: "6", value: 6 }] };
    r.factMap["T!T"] = { aggregates: [{ label: "20", value: 20 }] };
    const parsed = parseMetricReport(r);
    expect(parsed.days.map((d) => d.day)).toEqual(["2026-11-30", "2026-12-01", "2026-12-13", "2026-12-14"]);
    expect(parsed.days[1]).toEqual({ day: "2026-12-01", count: 8 });
    expect(parsed.problems).toEqual([]);
  });

  it("falls back to a US date label when the value isn't a date", () => {
    const r = joinsByDay();
    r.groupingsDown.groupings[3].value = null;
    r.groupingsDown.groupings[2].value = "December 13";
    expect(parseMetricReport(r).days.slice(2)).toEqual([
      { day: "2026-12-13", count: 5 },
      { day: "2026-12-14", count: 4 },
    ]);
  });

  it("leaves out leads with no date, and says so", () => {
    const r = raisesByDay();
    r.groupingsDown.groupings.push({ groupings: [], key: "2", label: "-", value: null });
    r.factMap["2!T"] = { aggregates: [{ label: "4", value: 4 }] };
    r.factMap["T!T"] = { aggregates: [{ label: "7", value: 7 }] };
    const parsed = parseMetricReport(r);
    expect(parsed.days).toHaveLength(2);
    expect(parsed.problems).toEqual(["4 leads with no Date of Positive Response left out"]);
  });

  it("notes a grand total that doesn't match its days", () => {
    const r = joinsByDay();
    r.factMap["T!T"] = { aggregates: [{ label: "15", value: 15 }] };
    expect(parseMetricReport(r).problems).toEqual(["The report's grand total is 15, its days add up to 14"]);
  });

  it("takes a report with no records as zero days, not an error", () => {
    const r = raisesByDay();
    r.groupingsDown.groupings = [];
    r.groupingsAcross.groupings = [];
    r.factMap = { "T!T": { aggregates: [{ label: "0", value: 0 }] } };
    expect(parseMetricReport(r)).toMatchObject({ granularity: "day", days: [], dayWindow: null, error: null });
  });

  it("refuses a day report that has lost its count, as a month report would", () => {
    const r = joinsByDay();
    delete r.factMap["2!T"];
    const parsed = parseMetricReport(r);
    expect(parsed.error).toMatch(/no record count for its group "12\/13\/2026"/);
    expect(parsed).toMatchObject({ granularity: null, days: [], dayWindow: null });
  });

  it("refuses a day report regrouped by week", () => {
    const r = joinsByDay();
    r.reportMetadata.groupingsDown[0].dateGranularity = "Week";
    expect(parseMetricReport(r).error).toBe(
      `"Site Joins by Day - Life at Lakewood" groups Date of Site Join by Week: group it by calendar month or day`,
    );
  });
});

describe("collectReports", () => {
  it("takes one report, a list, or the text of either", () => {
    expect(collectReports(joins())).toHaveLength(1);
    expect(collectReports([joins(), raises()])).toHaveLength(2);
    expect(collectReports(JSON.stringify([joins(), raises()]))).toHaveLength(2);
    expect(collectReports(JSON.stringify(joins()))).toHaveLength(1);
  });

  it("opens Salesforce's batch response, a failed run becoming an error", () => {
    const batch = {
      hasErrors: true,
      results: [
        { statusCode: 200, result: joins() },
        { statusCode: 404, result: [{ errorCode: "NOT_FOUND", message: "The requested resource does not exist" }] },
        { statusCode: 200, result: raises() },
      ],
    };
    const items = collectReports(batch);
    expect(items).toHaveLength(3);
    expect("report" in items[0] && "report" in items[2]).toBe(true);
    expect(items[1]).toEqual({
      error: "Salesforce couldn't run a report in the batch (status 404): NOT_FOUND: The requested resource does not exist",
    });
  });

  it("finds a batch inside Zapier's envelope, as text", () => {
    const batch = { hasErrors: false, results: [{ statusCode: 200, result: joins() }] };
    const envelope = { request: {}, response: { status: 200, body: JSON.stringify(batch) } };
    expect(collectReports(envelope)).toHaveLength(1);
    expect(collectReports([envelope, raises()])).toHaveLength(2);
  });

  it("makes an error of anything with no report in it", () => {
    expect(collectReports({ hello: "there" })).toEqual([{ error: "Something was sent with no Salesforce report in it" }]);
    expect(collectReports("{oops")).toEqual([{ error: "Something was sent that isn't valid JSON" }]);
  });
});

describe("helpers", () => {
  it("canonicalSite matches the sites however they're cased", () => {
    expect(canonicalSite("life at lakewood")).toBe("Life At Lakewood");
    expect(canonicalSite("Life In Longboat Key")).toBe("Life in Longboat Key");
    expect(canonicalSite("Life At Bradenton")).toBeNull();
    expect(canonicalSite(null)).toBeNull();
  });

  it("dayOf reads ISO values and US labels, and refuses days that don't exist", () => {
    expect(dayOf("2026-12-14", "12/14/2026")).toBe("2026-12-14");
    expect(dayOf("2026-12-14T00:00:00Z", null)).toBe("2026-12-14");
    expect(dayOf(null, "1/5/2027")).toBe("2027-01-05");
    expect(dayOf(null, "-")).toBeNull();
    expect(dayOf("2026-02-30", null)).toBeNull();
    expect(dayOf(null, "13/01/2026")).toBeNull();
  });

  it("feedKey and dayFeedKey keep the monthly and daily reports apart", () => {
    expect(feedKey("site_joins", "Life At Lakewood")).toBe("site_joins:Life At Lakewood");
    expect(dayFeedKey("hand_raises", "Life At Parrish")).toBe("hand_raises_days:Life At Parrish");
  });

  it("monthsBetween crosses the year", () => {
    expect(monthsBetween("2025-11", "2026-02")).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
    expect(monthsBetween("2026-03", "2026-03")).toEqual(["2026-03"]);
  });
});
