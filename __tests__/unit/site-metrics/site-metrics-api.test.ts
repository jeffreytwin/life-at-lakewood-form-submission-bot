import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// What the store holds, and which reads the route made.
const state = vi.hoisted(() => ({
  syncs: new Map<string, { syncedAt: string | null; rowCount: number | null; error: string | null }>(),
  monthReads: [] as [string, string][],
  dayReads: [] as [string, string][],
}));

vi.mock("@/lib/site-metrics/store", () => ({
  getSyncs: vi.fn(async () => state.syncs),
  listMonths: vi.fn(async (from: string, to: string) => {
    state.monthReads.push([from, to]);
    return [{ metric: "site_joins", site: "Life At Lakewood", month: "2026-12", count: 4 }];
  }),
  listDays: vi.fn(async (from: string, to: string) => {
    state.dayReads.push([from, to]);
    return [{ metric: "site_joins", site: "Life At Lakewood", day: "2026-12-14", count: 2 }];
  }),
}));

import { GET } from "@/app/api/internal/site-metrics/route";

const get = (query = "") => GET(new NextRequest(`http://localhost/api/internal/site-metrics${query}`));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // 10 a.m. Eastern, December 14.
  vi.setSystemTime(new Date("2026-12-14T15:00:00Z"));
  state.syncs = new Map([["site_joins:Life At Lakewood", { syncedAt: "2026-12-14T11:00:00Z", rowCount: 4, error: null }]]);
  state.monthReads = [];
  state.dayReads = [];
});

describe("GET /api/internal/site-metrics", () => {
  it("defaults to this month from the months, and leaves the day table alone, before any daily report", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ range: "this_month", from: "2026-12-01", to: "2026-12-14", label: "Dec 1 – 14, 2026", daily: false });
    expect(body.metrics[0].sites[0]).toEqual({ site: "Life At Lakewood", count: 4, syncedAt: "2026-12-14T11:00:00Z" });
    expect(body.metrics[0].total).toEqual({ site: "All sites", count: 4 });
    expect(state.monthReads).toEqual([["2026-12", "2026-12"]]);
    expect(state.dayReads).toEqual([]);
  });

  it("doesn't read months for a range they can't answer", async () => {
    const body = await (await get("?range=last_7_days")).json();
    expect(body.metrics[0].awaitingDaily).toBe(true);
    expect(state.monthReads).toEqual([]);
  });

  it("defaults to today, read from the days, once a daily report has come through", async () => {
    state.syncs.set("site_joins_days:Life At Lakewood", { syncedAt: "2026-12-14T12:00:00Z", rowCount: 30, error: null });
    const body = await (await get()).json();
    expect(body).toMatchObject({ range: "today", from: "2026-12-14", to: "2026-12-14", daily: true });
    expect(body.metrics[0].sites[0].count).toBe(2);
    expect(state.dayReads).toEqual([["2026-12-14", "2026-12-14"]]);
  });

  it("takes a custom range", async () => {
    const body = await (await get("?range=custom&from=2026-11-01&to=2026-11-30")).json();
    expect(body).toMatchObject({ range: "custom", from: "2026-11-01", to: "2026-11-30", label: "Nov 1 – 30, 2026" });
    expect(state.monthReads).toEqual([["2026-11", "2026-11"]]);
  });

  it("answers 400 to a bad or backwards range", async () => {
    for (const q of ["?range=custom&from=2026-12-14&to=2026-12-01", "?range=custom&from=nope&to=2026-12-01", "?range=forever"]) {
      const res = await get(q);
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBeTruthy();
    }
  });
});
