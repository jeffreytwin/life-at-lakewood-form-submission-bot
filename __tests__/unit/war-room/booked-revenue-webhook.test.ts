import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

// What the store was asked to do, and how many contracts it says it holds.
const state = vi.hoisted(() => ({
  held: 0,
  replaced: null as { months: string[]; ids: string[] } | null,
  successes: [] as number[],
  errors: [] as string[],
  reportIds: [] as string[],
}));

vi.mock("@/lib/war-room/store", () => ({
  BOOKED_FEED: "booked_contracts",
  countContracts: vi.fn(async () => state.held),
  replaceContracts: vi.fn(async (months: string[], rows: { salesforce_opportunity_id: string }[]) => {
    state.replaced = { months, ids: rows.map((r) => r.salesforce_opportunity_id) };
    return { removed: 0 };
  }),
  recordSyncSuccess: vi.fn(async (_feed: string, n: number) => {
    state.successes.push(n);
  }),
  recordSyncError: vi.fn(async (_feed: string, message: string) => {
    state.errors.push(message);
  }),
  saveBookedReportId: vi.fn(async (id: string) => {
    state.reportIds.push(id);
  }),
}));

import { POST } from "@/app/api/webhooks/war-room/booked-revenue/route";
import { NextRequest } from "next/server";

const SECRET = "test-secret";
const report = () =>
  JSON.parse(readFileSync(path.resolve(__dirname, "../../fixtures/war-room/booked-commission-report.json"), "utf8"));

function send(body: unknown) {
  return POST(
    new NextRequest("http://localhost/api/webhooks/war-room/booked-revenue", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    }),
  );
}

/** The report with no rows at all. */
function emptyReport() {
  const r = report();
  r.groupingsDown.groupings = [];
  r.factMap = { "T!T": { aggregates: [] } };
  return r;
}

beforeEach(() => {
  process.env.ZAPIER_UPCOMING_CLOSINGS_WEBHOOK_SECRET = ` ${SECRET} `;
  Object.assign(state, { held: 0, replaced: null, successes: [], errors: [], reportIds: [] });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-14T15:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("POST /api/webhooks/war-room/booked-revenue", () => {
  it("refuses a wrong secret", async () => {
    const res = await send({ webhook_secret: "nope", report: report() });
    expect(res.status).toBe(401);
    expect(state.replaced).toBeNull();
  });

  it("stores the report's contracts for its window and records the sync", async () => {
    const res = await send({ webhook_secret: SECRET, report: report() });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toMatchObject({ success: true, contracts: 3, months: { from: "2026-01", to: "2026-12" } });
    expect(state.replaced?.months).toHaveLength(12);
    expect(state.replaced?.ids).toEqual(["006Hs00001AbCdEIAV", "006Hs00001FgHiJIAV", "006Hs00001KlMnOIAV"]);
    expect(state.successes).toEqual([3]);
    expect(state.errors).toEqual([]);
    // The report's own id is kept, so the War Room's Refresh button can ask for it again.
    expect(state.reportIds).toEqual(["00OHs000000AbCdMAK"]);
  });

  it("takes the report as a JSON string", async () => {
    const res = await send({ webhook_secret: SECRET, report: JSON.stringify(report()) });
    expect(res.status).toBe(200);
    expect(state.successes).toEqual([3]);
  });

  it("refuses a changed report with 422, keeping the stored contracts and noting why", async () => {
    const changed = report();
    changed.reportMetadata.detailColumns = changed.reportMetadata.detailColumns.filter(
      (c: string) => c !== "Opportunity.Revenue__c",
    );
    delete changed.reportExtendedMetadata.detailColumnInfo["Opportunity.Revenue__c"];
    const res = await send({ webhook_secret: SECRET, report: changed });
    expect(res.status).toBe(422);
    expect((await res.json()).error).toBe("The report is missing: Revenue");
    expect(state.reportIds).toEqual([]);
    expect(state.replaced).toBeNull();
    expect(state.errors).toEqual(["The report is missing: Revenue"]);
  });

  it("won't let an empty report wipe the year's contracts", async () => {
    state.held = 40;
    const res = await send({ webhook_secret: SECRET, report: emptyReport() });
    expect(res.status).toBe(422);
    expect(state.replaced).toBeNull();
    expect(state.errors[0]).toMatch(/no contracts, but 40 are held/);
  });

  it("takes an empty report in January, when the year has just begun", async () => {
    state.held = 40;
    vi.setSystemTime(new Date("2027-01-02T15:00:00Z"));
    const res = await send({ webhook_secret: SECRET, report: emptyReport() });
    expect(res.status).toBe(200);
    expect(state.replaced?.ids).toEqual([]);
  });

  it("asks for the report when it isn't sent", async () => {
    const res = await send({ webhook_secret: SECRET });
    expect(res.status).toBe(400);
  });
});
