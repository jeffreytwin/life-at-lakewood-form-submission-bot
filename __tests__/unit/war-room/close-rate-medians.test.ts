import { describe, it, expect } from "vitest";
import type { AgentStanding } from "@/lib/war-room/bands";
import { closeRateMedians } from "@/lib/war-room/close-rate-medians";

// Made-up agents and figures.
const agent = (name: string, closeRate12m: number | null, over: Partial<AgentStanding> = {}): AgentStanding => ({
  name,
  inactive: false,
  rookie: false,
  photo: null,
  closeRate12m,
  closeRateAllTime: null,
  ...over,
});

describe("median close rates", () => {
  it("takes the middle 12-month rate of the active agents, the rookies and the veterans", () => {
    const m = closeRateMedians([
      agent("Ada Park", 0.06, { closeRateAllTime: 0.05 }),
      agent("Ben Ortiz", 0.02, { closeRateAllTime: 0.03 }),
      agent("Cy Lane", 0.041, { closeRateAllTime: 0.04 }),
      agent("Di Moss", 0.05, { rookie: true, closeRateAllTime: 0.05 }),
      agent("Eli Roe", 0.01, { rookie: true, closeRateAllTime: 0.01 }),
      // Left the team: in no median.
      agent("Flo Hart", 0.09, { inactive: true, closeRateAllTime: 0.09 }),
      // Left off the Agent Performance table, and so off its medians.
      agent("Lynn Brown", 0.2, { closeRateAllTime: 0.2 }),
    ]);
    // 1%, 2%, 4.1%, 5%, 6%.
    expect(m.all).toEqual({ rate12m: 0.041, rateAllTime: 0.04, agents: 5 });
    // 1% and 5%: halfway between.
    expect(m.rookies.agents).toBe(2);
    expect(m.rookies.rate12m).toBeCloseTo(0.03);
    // 2%, 4.1% and 6%.
    expect(m.veterans).toEqual({ rate12m: 0.041, rateAllTime: 0.04, agents: 3 });
  });

  it("has none to give for a group with nobody in it, and no overall median until everyone has an overall rate", () => {
    const m = closeRateMedians([agent("Ada Park", 0.06), agent("Ben Ortiz", 0.02, { closeRateAllTime: 0.03 })]);
    expect(m.rookies).toEqual({ rate12m: null, rateAllTime: null, agents: 0 });
    expect(m.all).toEqual({ rate12m: 0.04, rateAllTime: null, agents: 2 });
  });
});
