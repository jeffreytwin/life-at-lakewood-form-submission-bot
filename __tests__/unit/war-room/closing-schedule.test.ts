import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({
  held: 0,
  replaced: null as { window: { from: string; to: string } | null; rows: { salesforce_opportunity_id: string; estimated_close_date: string | null; owner_commission: number }[] } | null,
  booked: new Map<string, string>(),
  bookedFails: false,
  saveFails: false,
  successes: [] as { feed: string; rows: number }[],
  errors: [] as { feed: string; message: string }[],
  reportIds: [] as string[],
}));

vi.mock("@/lib/war-room/store", () => ({
  CLOSINGS_FEED: "closing_schedule",
  countScheduledClosings: vi.fn(async () => state.held),
  bookedEstimatedCloseDates: vi.fn(async (ids: string[]) => {
    if (state.bookedFails) throw new Error("wr_contracts is unreachable");
    return new Map(ids.filter((id) => state.booked.has(id)).map((id) => [id, state.booked.get(id)!]));
  }),
  replaceScheduledClosings: vi.fn(async (window: { from: string; to: string } | null, rows: never[]) => {
    if (state.saveFails) throw new Error("wr_closings is unreachable");
    state.replaced = { window, rows };
    return { removed: 2 };
  }),
  recordSyncSuccess: vi.fn(async (feed: string, rows: number) => {
    state.successes.push({ feed, rows });
  }),
  recordSyncError: vi.fn(async (feed: string, message: string) => {
    state.errors.push({ feed, message });
  }),
  saveClosingScheduleReportId: vi.fn(async (id: string) => {
    state.reportIds.push(id);
  }),
}));

import { syncClosingSchedule } from "@/lib/war-room/closing-schedule";
import { POST } from "@/app/api/webhooks/war-room/closings/route";

/** The schedule, grouped by the month each closing is expected in: [id, official closing date, commission]. */
function schedule(months: Record<string, [string, string | null, number][]>) {
  const keys = Object.keys(months);
  return {
    attributes: { reportId: "00OHs000000SchdMAK" },
    allData: true,
    hasDetailRows: true,
    reportMetadata: {
      detailColumns: ["OPPORTUNITY_NAME", "STAGE_NAME", "Opportunity.Closing_Date__c", "Opportunity.Business_Owner_Commission__c"],
      groupingsDown: [{ name: "Opportunity.Estimated_Close_Date__c", dateGranularity: "Month" }],
      standardDateFilter: { column: "Opportunity.Estimated_Close_Date__c", startDate: "2026-01-01", endDate: "2026-12-31" },
    },
    reportExtendedMetadata: {
      detailColumnInfo: {
        OPPORTUNITY_NAME: { label: "Opportunity Name" },
        STAGE_NAME: { label: "Stage" },
        "Opportunity.Closing_Date__c": { label: "Closing Date" },
        "Opportunity.Business_Owner_Commission__c": { label: "Commission to Business Owner" },
      },
      groupingColumnInfo: { "Opportunity.Estimated_Close_Date__c": { label: "Estimated Close Date" } },
    },
    groupingsDown: { groupings: keys.map((m, i) => ({ key: String(i), label: m, value: `${m}-01`, groupings: [] })) },
    factMap: Object.fromEntries(
      keys.map((m, i) => [
        `${i}!T`,
        {
          rows: months[m].map(([id, closing, commission]) => ({
            dataCells: [
              { label: "A closing", value: id },
              { label: "Escrow", value: "Escrow" },
              { label: closing ?? "-", value: closing },
              { label: `$${commission}`, value: { amount: commission, currency: null } },
            ],
          })),
        },
      ]),
    ),
  };
}

const A = "006Hs00001AaaAAIAV";
const B = "006Hs00001BbbBBIAV";
const C = "006Hs00001CccCCIAV";
const DEC = new Date("2026-12-29T15:00:00Z");

beforeEach(() => {
  process.env.ZAPIER_UPCOMING_CLOSINGS_WEBHOOK_SECRET = "closings-secret";
  Object.assign(state, { held: 0, replaced: null, booked: new Map(), bookedFails: false, saveFails: false, successes: [], errors: [], reportIds: [] });
});

describe("keeping the Commission Check Schedule's closings", () => {
  it("keeps the report's closings for the dates it covers, and its id for the Refresh button", async () => {
    const sync = await syncClosingSchedule(schedule({ "2026-01": [[A, "2026-01-14", 9000]], "2026-12": [[B, "2026-12-04", 6000]] }), DEC);
    expect(sync).toMatchObject({ ok: true, status: 200, error: null, closings: 2, removed: 2, window: { from: "2026-01-01", to: "2026-12-31" } });
    expect(state.replaced?.window).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(state.replaced?.rows.map((r) => [r.salesforce_opportunity_id, r.estimated_close_date, r.owner_commission])).toEqual([
      [A, "2026-01-14", 9000],
      [B, "2026-12-04", 6000],
    ]);
    expect(state.successes).toEqual([{ feed: "closing_schedule", rows: 2 }]);
    expect(state.reportIds).toEqual(["00OHs000000SchdMAK"]);
    expect(state.errors).toEqual([]);
  });

  it("takes the day from the booked report where the schedule only has the month, when it falls in that month", async () => {
    // A: the booked report has a day in December. B: its day is in another month. C: it isn't in the booked report.
    state.booked = new Map([
      [A, "2026-12-30"],
      [B, "2027-01-08"],
    ]);
    const sync = await syncClosingSchedule(schedule({ "2026-12": [[A, null, 1000], [B, null, 2000], [C, null, 3000]] }), DEC);
    expect(sync.ok).toBe(true);
    expect(state.replaced?.rows.map((r) => r.estimated_close_date)).toEqual(["2026-12-30", "2026-12-31", "2026-12-31"]);
    expect(sync.problems).toEqual(["2 closings have only a month to go by (no Closing Date in it, and not in the booked report): taken as the month's last day"]);
  });

  it("still keeps the closings when the booked report can't be read for the day", async () => {
    state.bookedFails = true;
    const sync = await syncClosingSchedule(schedule({ "2026-12": [[A, null, 1000]] }), DEC);
    expect(sync.ok).toBe(true);
    expect(state.replaced?.rows[0].estimated_close_date).toBe("2026-12-31");
  });

  it("refuses a report it can't read, keeps what is held, and says why for the War Room", async () => {
    const sync = await syncClosingSchedule({ reportMetadata: { detailColumns: ["STAGE_NAME"] }, factMap: {} }, DEC);
    expect(sync).toMatchObject({ ok: false, status: 422, error: "The report is missing: Opportunity Name, Commission to Business Owner, Estimated Close Date or Closing Date" });
    expect(state.replaced).toBeNull();
    expect(state.errors).toEqual([{ feed: "closing_schedule", message: sync.error }]);
    // Nothing at all like a report: refused the same way, and nothing thrown.
    expect(await syncClosingSchedule(42, DEC)).toMatchObject({ ok: false, status: 422, error: "No Salesforce report found in the payload" });
  });

  it("refuses an empty report while closings are held for its dates, except in January", async () => {
    state.held = 150;
    const sync = await syncClosingSchedule(schedule({}), DEC);
    expect(sync).toMatchObject({ ok: false, status: 422, error: "The report has no closings, but 150 are held for 2026-01-01 to 2026-12-31; kept them" });
    expect(state.replaced).toBeNull();
    // A new year's report can start out empty.
    expect((await syncClosingSchedule(schedule({}), new Date("2027-01-02T15:00:00Z"))).ok).toBe(true);
  });

  it("says so when the closings can't be saved, without throwing", async () => {
    state.saveFails = true;
    const sync = await syncClosingSchedule(schedule({ "2026-12": [[A, "2026-12-04", 1000]] }), DEC);
    expect(sync).toMatchObject({ ok: false, status: 500, error: "Saving the report failed: wr_closings is unreachable" });
    expect(state.errors).toEqual([{ feed: "closing_schedule", message: "Saving the report failed: wr_closings is unreachable" }]);
    expect(state.successes).toEqual([]);
  });
});

describe("POST /api/webhooks/war-room/closings", () => {
  const send = (body: unknown) =>
    POST(new NextRequest("http://localhost/api/webhooks/war-room/closings", { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }));

  it("refuses a wrong or missing secret, and a send with no report", async () => {
    expect((await send({ webhook_secret: "nope", report: schedule({}) })).status).toBe(401);
    expect((await send({ report: schedule({}) })).status).toBe(401);
    expect((await send({ webhook_secret: "closings-secret" })).status).toBe(400);
    expect(state.replaced).toBeNull();
  });

  it("keeps the report's closings and says what it took", async () => {
    const res = await send({ webhook_secret: "closings-secret", report: schedule({ "2026-12": [[A, "2026-12-04", 1000]] }) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, closings: 1, removed: 2, window: { from: "2026-01-01", to: "2026-12-31" }, problems: [] });
  });

  it("answers 422 with the headings it found when the report can't be read", async () => {
    const res = await send({ webhook_secret: "closings-secret", report: { reportMetadata: { detailColumns: ["STAGE_NAME"] }, factMap: {} } });
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error).toContain("The report is missing");
    expect(body.columns_found).toEqual(["STAGE_NAME"]);
  });
});
