import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

type Goal = { name: string; kind: string; target: number };
const state = vi.hoisted(() => ({ saved: [] as { year: number; goals: { name: string; kind: string; target: number }[] }[] }));

vi.mock("@/lib/war-room/store", () => ({
  saveAgentGoals: vi.fn(async (year: number, goals: Goal[]) => {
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
  it("saves the year's goals as given, in contracts or in commission to the agent", async () => {
    const res = await put({
      year: 2026,
      goals: [
        { name: " Ada Park ", kind: "contracts", target: 30 },
        { name: "Ben Ortiz", kind: "commission", target: 250000.5 },
      ],
    });
    expect(res.status).toBe(200);
    expect(state.saved).toEqual([
      {
        year: 2026,
        goals: [
          { name: "Ada Park", kind: "contracts", target: 30 },
          { name: "Ben Ortiz", kind: "commission", target: 250000.5 },
        ],
      },
    ]);
  });

  it("clears every goal with an empty list", async () => {
    expect((await put({ year: 2026, goals: [] })).status).toBe(200);
    expect(state.saved).toEqual([{ year: 2026, goals: [] }]);
  });

  it("refuses a goal of no known kind, one that isn't above zero, part of a contract, a name with no letters, and the same person twice", async () => {
    for (const goals of [
      [{ name: "Ada Park", kind: "contracts", target: 0 }],
      [{ name: "Ada Park", kind: "contracts", target: 2.5 }],
      [{ name: "Ada Park", kind: "commission", target: -3 }],
      [{ name: "Ada Park", kind: "revenue", target: 5 }],
      [{ name: "Ada Park", contracts: 5 }],
      [{ name: "123", kind: "contracts", target: 5 }],
      [{ name: "Ada Park", kind: "contracts", target: 5 }, { name: "ada  park", kind: "commission", target: 6 }],
    ]) {
      expect((await put({ year: 2026, goals })).status).toBe(400);
    }
    expect(state.saved).toEqual([]);
  });
});
