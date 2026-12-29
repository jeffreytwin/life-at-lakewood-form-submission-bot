import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const generate = vi.hoisted(() => vi.fn());
vi.mock("@/lib/war-room/generate-insights", async (original) => ({
  ...(await original<typeof import("@/lib/war-room/generate-insights")>()),
  generateInsights: generate,
}));

import { POST } from "@/app/api/internal/war-room/insights/route";
import { InsightsUnavailable } from "@/lib/war-room/generate-insights";

// Made-up figures.
const facts = {
  period: "This Year",
  year: 2026,
  agents: [
    { name: "Ada Park", status: "veteran", contracts: 10, postSplit: 60000, agentCommission: 55000, avgDealSize: 500000, closeRate12mPct: 6, closeRateAllTimePct: null, goal: null, pace: null },
  ],
  totals: { contracts: 10, postSplit: 60000, agentCommission: 55000 },
  medianCloseRate12mPct: { allActive: 6, rookies: null, veterans: 6 },
  closeRateMarkPct: 4,
};

const post = (body: unknown) =>
  POST(new NextRequest("http://hub.test/api/internal/war-room/insights", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));

describe("POST /api/internal/war-room/insights", () => {
  beforeEach(() => generate.mockReset());

  it("asks for insights on the table sent, and returns them with the time", async () => {
    generate.mockResolvedValue([{ headline: "Ada carries the team", detail: "She booked all 10 contracts." }]);
    const response = await post({ facts, previous: ["An earlier one"] });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.insights).toEqual([{ headline: "Ada carries the team", detail: "She booked all 10 contracts." }]);
    expect(Number.isNaN(Date.parse(body.generatedAt))).toBe(false);
    expect(generate).toHaveBeenCalledWith(facts, ["An earlier one"]);
  });

  it("refuses a table it can't read, without asking Claude", async () => {
    expect((await post("not json")).status).toBe(400);
    expect((await post({ facts: { ...facts, agents: [] } })).status).toBe(400);
    expect((await post({ facts: { ...facts, agents: [{ ...facts.agents[0], status: "manager" }] } })).status).toBe(400);
    expect(generate).not.toHaveBeenCalled();
  });

  it("passes on why there are no insights, and hides anything else", async () => {
    generate.mockRejectedValueOnce(new InsightsUnavailable("Claude is busy right now. Try again in a minute."));
    const none = await post({ facts });
    expect(none.status).toBe(503);
    expect((await none.json()).error).toBe("Claude is busy right now. Try again in a minute.");

    generate.mockRejectedValueOnce(new Error("secret detail"));
    const broke = await post({ facts });
    expect(broke.status).toBe(500);
    expect(JSON.stringify(await broke.json())).not.toContain("secret detail");
  });
});
