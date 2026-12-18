import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({
  /** The Salesforce user ids the hub has an agent for */
  known: new Set<string>(),
  saved: [] as { salesforceUserId: string; rate: number }[],
  successes: [] as number[],
  errors: [] as string[],
}));

vi.mock("@/lib/war-room/store", () => ({
  ALL_TIME_CLOSE_RATE_FEED: "close_rate_all_time",
  saveAllTimeCloseRates: vi.fn(async (rates: { salesforceUserId: string; rate: number }[]) => {
    const taken = rates.filter((r) => state.known.has(r.salesforceUserId));
    state.saved.push(...taken);
    return taken.length;
  }),
  recordSyncSuccess: vi.fn(async (_feed: string, n: number) => {
    state.successes.push(n);
  }),
  recordSyncError: vi.fn(async (_feed: string, message: string) => {
    state.errors.push(message);
  }),
}));

import { POST } from "@/app/api/webhooks/war-room/close-rates/route";

const SECRET = "test-secret";

/** The close rate report's shape: owners down the side, [closes, close rate %, leads] for each. */
const report = (startDate: string | null = null) => ({
  attributes: { reportId: "00OUp000002EfGhMAK", reportName: "Close Rate (All Time)" },
  reportMetadata: { standardDateFilter: { column: "CREATED_DATE", durationValue: "CUSTOM", startDate, endDate: null } },
  groupingsDown: {
    groupings: [
      { key: "0", label: "Ada Park", value: "005ADA" },
      { key: "1", label: "Pat Owner", value: "005OWNER" },
    ],
  },
  factMap: {
    "0!T": { aggregates: [{ label: "36", value: 36 }, { label: "3.62%", value: 3.62 }, { label: "994", value: 994 }] },
    "1!T": { aggregates: [{ label: "9", value: 9 }, { label: "12.00%", value: 12 }, { label: "75", value: 75 }] },
    "T!T": { aggregates: [{ label: "45", value: 45 }, { label: "4.21%", value: 4.21 }, { label: "1069", value: 1069 }] },
  },
});

const send = (body: unknown) =>
  POST(
    new NextRequest("http://localhost/api/webhooks/war-room/close-rates", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    }),
  );

beforeEach(() => {
  process.env.ZAPIER_UPCOMING_CLOSINGS_WEBHOOK_SECRET = SECRET;
  Object.assign(state, { known: new Set(["005ADA"]), saved: [], successes: [], errors: [] });
});

describe("POST /api/webhooks/war-room/close-rates", () => {
  it("refuses a wrong secret", async () => {
    const res = await send({ webhook_secret: "nope", report: report() });
    expect(res.status).toBe(401);
    expect(state.saved).toEqual([]);
  });

  it("writes each hub agent's overall close rate as a fraction, and skips an owner who isn't one", async () => {
    const res = await send({ webhook_secret: SECRET, report: report() });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, agents: 1, skipped: 1 });
    expect(state.saved).toHaveLength(1);
    expect(state.saved[0].salesforceUserId).toBe("005ADA");
    expect(state.saved[0].rate).toBeCloseTo(0.0362, 6);
    expect(state.successes).toEqual([1]);
  });

  it("takes the report as text, or inside Zapier's envelope", async () => {
    expect((await send({ webhook_secret: SECRET, report: JSON.stringify(report()) })).status).toBe(200);
    expect((await send({ webhook_secret: SECRET, report: { response: { status: 200, data: report() } } })).status).toBe(200);
  });

  it("refuses a report that still has a start date: that isn't all time", async () => {
    const res = await send({ webhook_secret: SECRET, report: report("2025-12-18") });
    expect(res.status).toBe(422);
    expect((await res.json()).error).toContain("set its date range to All Time");
    expect(state.saved).toEqual([]);
    expect(state.errors).toHaveLength(1);
  });

  it("refuses a report that names no agent the hub has, and one that can't be read", async () => {
    state.known = new Set();
    expect((await send({ webhook_secret: SECRET, report: report() })).status).toBe(422);
    expect((await send({ webhook_secret: SECRET, report: { reportMetadata: {}, factMap: {} } })).status).toBe(422);
    expect(state.successes).toEqual([]);
    expect(state.errors).toHaveLength(2);
  });
});
