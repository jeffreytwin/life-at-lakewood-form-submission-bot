import { describe, it, expect } from "vitest";
import type { AgentRow, AgentStanding } from "@/lib/war-room/bands";
import { agentObservations, closeRateMedians, insightFacts } from "@/lib/war-room/insights";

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

const AGENTS = [
  agent("Ada Park", 0.06, { closeRateAllTime: 0.05 }),
  agent("Ben Ortiz", 0.02, { closeRateAllTime: 0.03 }),
  agent("Cy Lane", 0.041, { closeRateAllTime: 0.04 }),
  agent("Di Moss", 0.05, { rookie: true, closeRateAllTime: 0.05 }),
  agent("Eli Roe", 0.01, { rookie: true, closeRateAllTime: 0.01 }),
  // Left the team: in no median.
  agent("Flo Hart", 0.09, { inactive: true, closeRateAllTime: 0.09 }),
  // Left off the Agent Performance table, and so off its medians.
  agent("Lynn Brown", 0.2, { closeRateAllTime: 0.2 }),
];

const row = (name: string, contracts: number, postSplit: number, agentCommission: number | null, over: Partial<AgentRow> = {}): AgentRow => {
  const standing = AGENTS.find((a) => a.name === name) ?? null;
  return {
    name,
    standing,
    contracts,
    closeRate12m: standing?.closeRate12m ?? null,
    closeRateAllTime: standing?.closeRateAllTime ?? null,
    postSplit,
    agentCommission,
    goal: null,
    pace: null,
    avgDealSize: contracts > 0 ? 500000 : null,
    ...over,
  };
};

describe("median close rates", () => {
  it("takes the middle 12-month rate of the active agents, the rookies and the veterans", () => {
    const m = closeRateMedians(AGENTS);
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
    expect(closeRateMedians([]).all).toEqual({ rate12m: null, rateAllTime: null, agents: 0 });
  });
});

describe("what the table's own numbers say", () => {
  const rows = [
    row("Ada Park", 10, 60000, 55000, { goal: { kind: "contracts", target: 8 }, pace: { booked: 10, progress: 1.25, status: "ahead", projected: 12 } }),
    row("Ben Ortiz", 6, 30000, 28000, { goal: { kind: "contracts", target: 20 }, pace: { booked: 6, progress: 0.3, status: "behind", projected: 7 } }),
    row("Cy Lane", 2, 6000, 5000),
    row("Di Moss", 2, 4000, 3000, { goal: { kind: "contracts", target: 4 }, pace: { booked: 2, progress: 0.5, status: "on_pace", projected: 4 } }),
    row("Eli Roe", 0, 0, null),
  ];

  it("says who is over the mark, how the money is spread, the rookies' share, the agents' side and who is on pace", () => {
    expect(agentObservations(rows, AGENTS)).toEqual([
      // Lynn Brown is off the table and Flo Hart has left: neither is counted. Cy's 4.1% is over the 4% mark.
      "3 of 5 active agents are at or above the 4% close rate mark over the last 12 months: Ada Park, Di Moss and Cy Lane.",
      "Ada Park, Ben Ortiz and Cy Lane booked 96% of the post-split in the period ($96,000 of $100,000), across 4 people who booked.",
      "Rookies booked 2 of 20 contracts in the period (10%), and 4% of the post-split.",
      "Agents earned $91,000 in commission against $100,000 post-split: $0.91 to agents for every $1.00 the business kept.",
      "Of 3 active agents with a goal, 1 has met it and 1 is behind pace (Ben Ortiz).",
    ]);
  });

  it("leaves out what it has nothing to say about", () => {
    // Three people, no rookies among the bookers, a commission missing, no goals: only the mark is left.
    const few = [row("Ada Park", 1, 6000, null), row("Ben Ortiz", 1, 5000, 4000), row("Cy Lane", 1, 4000, 3000)];
    expect(agentObservations(few, AGENTS)).toHaveLength(1);
    expect(agentObservations([], [])).toEqual([]);
    expect(agentObservations([], [agent("Ada Park", 0.01)])).toEqual(["None of the 1 active agents is at the 4% close rate mark over the last 12 months."]);
  });

  it("counts a rate shown as 4.0% as at the mark, as the table does", () => {
    expect(agentObservations([], [agent("Ada Park", 0.0396)])[0]).toContain("1 of 1 active agents is at or above the 4% close rate mark");
  });
});

describe("the facts sent to Claude", () => {
  it("is the table as shown: each person, the totals and the medians, in whole dollars and percentages", () => {
    const facts = insightFacts({
      rows: [
        row("Ada Park", 10, 60000.4, 55000.6, { goal: { kind: "contracts", target: 8 }, pace: { booked: 10, progress: 1.25, status: "ahead", projected: 12 } }),
        row("Di Moss", 2, 4000, null, { goal: { kind: "commission", target: 90000 }, pace: { booked: 3000, progress: 0.5, status: "on_pace", projected: 6000 } }),
        row("Flo Hart", 1, 3000, 2000),
        row("Zed Nobody", 1, 1000, 900),
      ],
      agents: AGENTS,
      period: "Last Quarter",
      year: 2026,
    });
    expect(facts.period).toBe("Last Quarter");
    expect(facts.agents[0]).toEqual({
      name: "Ada Park",
      status: "veteran",
      contracts: 10,
      postSplit: 60000,
      agentCommission: 55001,
      avgDealSize: 500000,
      closeRate12mPct: 6,
      closeRateAllTimePct: 5,
      goal: "8 contracts for 2026",
      pace: "goal met",
    });
    expect(facts.agents[1]).toMatchObject({ status: "rookie", agentCommission: null, goal: "$90,000 in commission to the agent for 2026", pace: "50% of goal, on pace" });
    expect(facts.agents[2].status).toBe("inactive");
    expect(facts.agents[3]).toMatchObject({ status: "not on the Agents page", closeRate12mPct: null });
    expect(facts.totals).toEqual({ contracts: 14, postSplit: 68000, agentCommission: 57901 });
    expect(facts.medianCloseRate12mPct).toEqual({ allActive: 4.1, rookies: 3, veterans: 4.1 });
    expect(facts.closeRateMarkPct).toBe(4);
    // Nothing but the table: no pictures, no ids.
    expect(JSON.stringify(facts)).not.toContain("photo");
  });
});
