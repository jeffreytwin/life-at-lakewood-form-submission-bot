import { describe, expect, it, vi, beforeEach } from "vitest";

const state = vi.hoisted(() => ({
  reportId: null as string | null,
  closeRateId: null as string | null,
  asked: [] as { reportId: string; details: boolean; path: string }[],
  refuse: false,
  adsConnected: false,
  adsPulls: 0,
  quickbooks: { configured: false, requested: false, error: null } as { configured: boolean; requested: boolean; error: string | null },
  quickbooksAsks: 0,
}));

const NO_QUICKBOOKS = { configured: false, requested: false, error: null };

vi.mock("@/lib/war-room/quickbooks-refresh", () => ({
  requestQuickbooksRefresh: vi.fn(async () => {
    state.quickbooksAsks++;
    return state.quickbooks;
  }),
}));

const NOT_CONNECTED = { connected: false, synced: [], unmatched: [], failed: [], error: null };
const PULLED = {
  connected: true,
  synced: [{ site: "Life At Lakewood", accounts: ["Life At Lakewood"], months: 24 }],
  unmatched: [],
  failed: [],
  error: null,
};

vi.mock("@/lib/google-ads/pull", () => ({
  pullGoogleAdsSpend: vi.fn(async () => {
    state.adsPulls++;
    return state.adsConnected ? PULLED : NOT_CONNECTED;
  }),
}));

vi.mock("@/lib/war-room/store", () => ({
  getSavedReportIds: vi.fn(async () => ({ booked: state.reportId, allTimeCloseRate: state.closeRateId })),
}));

vi.mock("@/lib/salesforce-reports/relay", async (original) => {
  const real = await original<typeof import("@/lib/salesforce-reports/relay")>();
  return {
    ...real,
    requestReports: vi.fn(async (reports: { label: string; reportId: string; details: boolean; path: string }[]) => {
      if (state.refuse) return { requested: 0, failed: reports.map((r) => ({ label: r.label, error: "The relay Zap answered 500" })) };
      state.asked.push(...reports.map(({ reportId, details, path }) => ({ reportId, details, path })));
      return { requested: reports.length, failed: [] };
    }),
  };
});

import { POST } from "@/app/api/internal/war-room/refresh/route";

beforeEach(() => {
  Object.assign(state, { reportId: null, closeRateId: null, asked: [], refuse: false, adsConnected: false, adsPulls: 0, quickbooks: NO_QUICKBOOKS, quickbooksAsks: 0 });
});

describe("POST /api/internal/war-room/refresh", () => {
  it("asks the relay for the booked report, with details, to the War Room's webhook", async () => {
    state.reportId = "00OUp000001AbCdMAK";
    const res = await POST();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ requested: 2, failed: [], googleAds: NOT_CONNECTED, quickbooks: NO_QUICKBOOKS });
    // The booked report, and the Commission Check Schedule the income is read from (Jeff, 2026-12-29).
    expect(state.asked).toEqual([
      { reportId: "00OUp000001AbCdMAK", details: true, path: "war-room/booked-revenue" },
      { reportId: "00OUp000007t2zdMAA", details: true, path: "war-room/closings" },
    ]);
  });

  it("asks for the overall close rates as well, once that report exists", async () => {
    state.reportId = "00OUp000001AbCdMAK";
    state.closeRateId = "00OUp000002EfGhMAK";
    const res = await POST();
    expect(await res.json()).toEqual({ requested: 3, failed: [], googleAds: NOT_CONNECTED, quickbooks: NO_QUICKBOOKS });
    expect(state.asked[1]).toEqual({ reportId: "00OUp000002EfGhMAK", details: false, path: "war-room/close-rates" });
    expect(state.asked[2].path).toBe("war-room/closings");
  });

  it("asks for nothing until the report's id has been learned, and says when it will be", async () => {
    const res = await POST();
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("after tonight's Salesforce send");
    expect(state.asked).toEqual([]);
  });

  it("answers 502 when the relay Zap refuses", async () => {
    state.reportId = "00OUp000001AbCdMAK";
    state.refuse = true;
    const res = await POST();
    expect(res.status).toBe(502);
  });

  it("reads Google Ads spend on the same press, and says how it went", async () => {
    state.reportId = "00OUp000001AbCdMAK";
    state.adsConnected = true;
    const res = await POST();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ requested: 2, failed: [], googleAds: PULLED, quickbooks: NO_QUICKBOOKS });
    expect(state.adsPulls).toBe(1);
  });

  it("still reads Google Ads spend when Salesforce can't be asked yet or the Zap refuses", async () => {
    state.adsConnected = true;
    const early = await POST();
    expect(early.status).toBe(409);
    expect((await early.json()).googleAds).toEqual(PULLED);
    state.reportId = "00OUp000001AbCdMAK";
    state.refuse = true;
    const refused = await POST();
    expect(refused.status).toBe(502);
    expect((await refused.json()).googleAds).toEqual(PULLED);
    expect(state.adsPulls).toBe(2);
  });

  it("asks for QuickBooks' expenses on the same press, and says whether its Zap took it", async () => {
    state.reportId = "00OUp000001AbCdMAK";
    state.quickbooks = { configured: true, requested: true, error: null };
    const res = await POST();
    expect(res.status).toBe(200);
    expect((await res.json()).quickbooks).toEqual({ configured: true, requested: true, error: null });
    expect(state.quickbooksAsks).toBe(1);
    // A Zap that refuses doesn't fail the rest of the press.
    state.quickbooks = { configured: true, requested: false, error: "The QuickBooks Zap answered 500" };
    const refused = await POST();
    expect(refused.status).toBe(200);
    expect((await refused.json()).quickbooks.error).toBe("The QuickBooks Zap answered 500");
  });

  it("still asks for QuickBooks when Salesforce can't be asked yet", async () => {
    state.quickbooks = { configured: true, requested: true, error: null };
    const early = await POST();
    expect(early.status).toBe(409);
    expect((await early.json()).quickbooks.requested).toBe(true);
    expect(state.quickbooksAsks).toBe(1);
  });
});
