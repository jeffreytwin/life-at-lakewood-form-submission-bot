import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

type Goal = { metric: string; target: number; stretchTarget: number | null };
const state = vi.hoisted(() => ({
  saved: [] as { year: number; goals: { metric: string; target: number; stretchTarget: number | null }[] }[],
  stored: {} as Record<number, { metric: string; target: number; stretchTarget: number | null }[]>,
}));

vi.mock("@/lib/war-room/store", () => ({
  getGoals: vi.fn(async (year: number) => state.stored[year] ?? []),
  saveGoals: vi.fn(async (year: number, goals: Goal[]) => {
    state.saved.push({ year, goals });
  }),
}));

import { GET, PUT } from "@/app/api/internal/war-room/goals/route";

const get = (query: string) => GET(new NextRequest(`http://localhost/api/internal/war-room/goals${query}`));
const put = (body: unknown) =>
  PUT(
    new NextRequest("http://localhost/api/internal/war-room/goals", {
      method: "PUT",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    }),
  );

beforeEach(() => {
  state.saved = [];
  state.stored = {};
});

describe("/api/internal/war-room/goals", () => {
  it("gives the goals of the year asked for, next year's included", async () => {
    state.stored = { 2027: [{ metric: "profit", target: 900000, stretchTarget: 1200000 }] };
    const res = await get("?year=2027");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ year: 2027, goals: [{ metric: "profit", target: 900000, stretchTarget: 1200000 }] });
    // A year with none set yet is an empty list, not an error.
    expect(await (await get("?year=2028")).json()).toEqual({ year: 2028, goals: [] });
  });

  it("refuses a read with no year, or one that isn't a year", async () => {
    for (const query of ["", "?year=next", "?year=2026.5", "?year=2101"]) {
      expect((await get(query)).status).toBe(400);
    }
  });

  it("saves next year's goals under next year, leaving this year's alone", async () => {
    const goals = [{ metric: "transactions", target: 200, stretchTarget: null }];
    expect((await put({ year: 2027, goals })).status).toBe(200);
    expect(state.saved).toEqual([{ year: 2027, goals }]);
  });
});
