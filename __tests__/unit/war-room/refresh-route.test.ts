import { describe, expect, it, vi, beforeEach } from "vitest";

const state = vi.hoisted(() => ({
  reportId: null as string | null,
  closeRateId: null as string | null,
  asked: [] as { reportId: string; details: boolean; path: string }[],
  refuse: false,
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
  Object.assign(state, { reportId: null, closeRateId: null, asked: [], refuse: false });
});

describe("POST /api/internal/war-room/refresh", () => {
  it("asks the relay for the booked report, with details, to the War Room's webhook", async () => {
    state.reportId = "00OUp000001AbCdMAK";
    const res = await POST();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ requested: 1, failed: [] });
    expect(state.asked).toEqual([{ reportId: "00OUp000001AbCdMAK", details: true, path: "war-room/booked-revenue" }]);
  });

  it("asks for the overall close rates as well, once that report exists", async () => {
    state.reportId = "00OUp000001AbCdMAK";
    state.closeRateId = "00OUp000002EfGhMAK";
    const res = await POST();
    expect(await res.json()).toEqual({ requested: 2, failed: [] });
    expect(state.asked[1]).toEqual({ reportId: "00OUp000002EfGhMAK", details: false, path: "war-room/close-rates" });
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
});
