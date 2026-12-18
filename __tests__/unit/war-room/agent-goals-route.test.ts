import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({ saved: [] as { year: number; goals: { name: string; contracts: number }[] }[] }));

vi.mock("@/lib/war-room/store", () => ({
  saveAgentGoals: vi.fn(async (year: number, goals: { name: string; contracts: number }[]) => {
    state.saved.push({ year, goals });
  }),
}));

import { PUT } from "@/app/api/internal/war-room/agent-goals/route";

const put = (body: unknown) =>
  PUT(
    new NextRequest("http://localhost/api/internal/war-room/agent-goals", {
      method: "PUT",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    }),
  );

beforeEach(() => {
  state.saved = [];
});

describe("PUT /api/internal/war-room/agent-goals", () => {
  it("saves the year's goals as given", async () => {
    const res = await put({ year: 2026, goals: [{ name: " Ada Park ", contracts: 30 }, { name: "Ben Ortiz", contracts: 12 }] });
    expect(res.status).toBe(200);
    expect(state.saved).toEqual([{ year: 2026, goals: [{ name: "Ada Park", contracts: 30 }, { name: "Ben Ortiz", contracts: 12 }] }]);
  });

  it("clears every goal with an empty list", async () => {
    expect((await put({ year: 2026, goals: [] })).status).toBe(200);
    expect(state.saved).toEqual([{ year: 2026, goals: [] }]);
  });

  it("refuses a goal that isn't a whole number above zero, a name with no letters, and the same person twice", async () => {
    for (const goals of [
      [{ name: "Ada Park", contracts: 0 }],
      [{ name: "Ada Park", contracts: 2.5 }],
      [{ name: "Ada Park", contracts: -3 }],
      [{ name: "123", contracts: 5 }],
      [{ name: "Ada Park", contracts: 5 }, { name: "ada  park", contracts: 6 }],
    ]) {
      expect((await put({ year: 2026, goals })).status).toBe(400);
    }
    expect(state.saved).toEqual([]);
  });
});
