import { describe, it, expect } from "vitest";
import { parseClosingsReport } from "@/lib/reviews/parse-closings-report";

const OPP = "006Hs00001AbCdEIAV";
const ACCT = "001Hs00003XyZabIAD";
const OWNER = "005Hs000002QwErIAF";

/** A report as the Analytics API returns it, from headings and rows of [label, value]. */
function report(headings: string[], rows: [string, unknown][][], key = "T!T") {
  const names = headings.map((_, i) => `COL_${i}`);
  return {
    reportMetadata: { detailColumns: names },
    reportExtendedMetadata: {
      detailColumnInfo: Object.fromEntries(names.map((n, i) => [n, { label: headings[i] }])),
    },
    factMap: {
      [key]: { rows: rows.map((r) => ({ dataCells: r.map(([label, value]) => ({ label, value })) })) },
    },
  };
}

const HEADINGS = [
  "Opportunity Name",
  "Account Name",
  "Close Date",
  "Account Lead Source",
  "Personal Network",
  "Asked About Review",
  "Opportunity Owner",
  "First Name",
  "Mobile",
];

const ROW: [string, unknown][] = [
  ["Lee - 123 Main St", OPP],
  ["Pat & Sam Lee", ACCT],
  ["12/18/2026", "2026-12-18"],
  ["Life At Lakewood", "Life At Lakewood"],
  ["false", false],
  ["false", false],
  ["Sam Rivera", OWNER],
  ["Pat", "Pat"],
  ["(941) 555-0100", "(941) 555-0100"],
];

describe("parseClosingsReport", () => {
  it("reads a closing from the report's own columns, taking ids from behind the names", () => {
    const { closings, missing } = parseClosingsReport(report(HEADINGS, [ROW]));
    expect(missing).toEqual([]);
    expect(closings).toEqual([
      {
        opportunity_id: OPP,
        account_id: ACCT,
        contact_id: null,
        client_name: "Pat & Sam Lee",
        client_first_name: "Pat",
        client_phone: "(941) 555-0100",
        closing_date: "2026-12-18",
        lead_source: "Life At Lakewood",
        personal_network: "false",
        already_asked: "false",
        owner_id: OWNER,
        owner_name: "Sam Rivera",
      },
    ]);
  });

  it("finds columns whatever order they are in, and reads a checked box", () => {
    const order = [8, 5, 2, 0, 6, 4, 1, 3, 7];
    const row = order.map((i) => ROW[i]) as [string, unknown][];
    row[1] = ["true", true];
    const { closings } = parseClosingsReport(report(order.map((i) => HEADINGS[i]), [row]));
    expect(closings[0]).toMatchObject({ opportunity_id: OPP, already_asked: "true", closing_date: "2026-12-18" });
  });

  it("reads a grouped report's rows too, and treats an empty cell as nothing", () => {
    const row = [...ROW] as [string, unknown][];
    row[8] = ["-", null];
    const { closings } = parseClosingsReport(report(HEADINGS, [row], "0!T"));
    expect(closings).toHaveLength(1);
    expect(closings[0].client_phone).toBeNull();
  });

  it("reads the owner from the heading of a report grouped by owner", () => {
    const keep = [0, 1, 2, 3, 4, 5, 7, 8];
    const grouped = {
      ...report(keep.map((i) => HEADINGS[i]), [keep.map((i) => ROW[i])], "1!T"),
      groupingsDown: {
        groupings: [
          { key: "0", label: "Jo Park", value: "005Hs000009ZzZzIAF" },
          { key: "1", label: "Sam Rivera", value: OWNER },
        ],
      },
    };
    grouped.reportMetadata = { ...grouped.reportMetadata, groupingsDown: [{ name: "OWNER" }] } as never;
    grouped.reportExtendedMetadata = {
      ...grouped.reportExtendedMetadata,
      groupingColumnInfo: { OWNER: { label: "Opportunity Owner" } },
    } as never;
    const { closings, missing } = parseClosingsReport(grouped);
    expect(missing).toEqual([]);
    expect(closings).toHaveLength(1);
    expect(closings[0]).toMatchObject({
      opportunity_id: OPP,
      owner_id: OWNER,
      owner_name: "Sam Rivera",
      client_first_name: "Pat",
    });
  });

  it("reads the commission schedule as it really is: grouped by month, owner named in a column after a commission one", () => {
    const headings = [
      "Opportunity Name",
      "Account Name",
      "Stage",
      "Closing Date",
      "Commission to Business Owner",
      "Account Owner",
      "Asked About Review",
      "Ask for Review?",
      "Lead Source",
      "Personal Network",
    ];
    const row: [string, unknown][] = [
      ["Lee - 123 Main St", OPP],
      ["Pat & Sam Lee", ACCT],
      ["Escrow", "Escrow"],
      ["12/18/2026", "2026-12-18"],
      ["$12,000", { amount: 12000, currency: null }],
      ["Sam Rivera", "Sam Rivera"],
      ["false", false],
      ["false", false],
      ["Life At Lakewood", "Life At Lakewood"],
      ["false", false],
    ];
    const real = {
      ...report(headings, [row], "11!T"),
      groupingsDown: { groupings: [{ key: "11", label: "December 2026", value: "2026-12-01", groupings: [] }] },
    };
    real.reportMetadata = {
      ...real.reportMetadata,
      groupingsDown: [{ name: "Opportunity.Estimated_Close_Date__c" }],
    } as never;
    real.reportExtendedMetadata = {
      ...real.reportExtendedMetadata,
      groupingColumnInfo: { "Opportunity.Estimated_Close_Date__c": { label: "Estimated Close Date" } },
    } as never;

    // Wrapped the way Zapier's Salesforce API step hands it over.
    const envelope = {
      "\u{1F50D}_full_response_data_\u{1F50E}": "https://zapier.example/hydrate",
      request: { method: "GET", url: "https://example.my.salesforce.com/x", body: "", data: null },
      response: { status: 200, headers: {}, body: JSON.stringify(real), data: real },
    };
    expect(parseClosingsReport({ response: { status: 200, body: JSON.stringify(real) } }).closings).toHaveLength(1);
    const { closings, missing } = parseClosingsReport(JSON.stringify(envelope));
    expect(missing).toEqual([]);
    expect(closings[0]).toMatchObject({
      opportunity_id: OPP,
      account_id: ACCT,
      closing_date: "2026-12-18",
      owner_id: null,
      owner_name: "Sam Rivera",
      already_asked: "false",
    });
  });

  it("never takes an estimated close date for the closing date", () => {
    const headings = HEADINGS.map((h) => (h === "Close Date" ? "Estimated Close Date" : h));
    const { closings, missing } = parseClosingsReport(report(headings, [ROW]));
    expect(closings).toEqual([]);
    expect(missing).toEqual(["Closing Date"]);

    // With both, the official one is read, wherever the estimate sits.
    const both = parseClosingsReport(
      report(["Estimated Close Date", ...HEADINGS.map((h) => (h === "Close Date" ? "Closing Date" : h))], [
        [["11/30/2026", "2026-11-30"], ...ROW],
      ])
    );
    expect(both.closings[0].closing_date).toBe("2026-12-18");
  });

  it("leaves a closing with no official date for the intake to skip", () => {
    const row = ROW.map((c, i) => (i === 2 ? ["-", null] : c)) as [string, unknown][];
    expect(parseClosingsReport(report(HEADINGS, [row])).closings[0].closing_date).toBeNull();
  });

  it("takes the report as a string of JSON", () => {
    expect(parseClosingsReport(JSON.stringify(report(HEADINGS, [ROW]))).closings).toHaveLength(1);
  });

  it("names the columns a report lacks rather than guessing", () => {
    const { closings, missing, columns } = parseClosingsReport(
      report(["Opportunity Name", "Account Name", "Close Date"], [ROW.slice(0, 3)])
    );
    expect(closings).toEqual([]);
    expect(missing).toEqual(["Lead Source", "Personal Network", "Asked About Review", "Opportunity Owner (or Account Owner)"]);
    expect(columns).toEqual(["Opportunity Name", "Account Name", "Close Date"]);
  });

  it("says so when the report came without its rows", () => {
    expect(parseClosingsReport({ factMap: {} }).missing).toEqual([
      "the report's detail rows (run it with details)",
    ]);
  });
});
