/**
 * Insights under the Agent Performance table (Jeff, 2026-12-29): the
 * median close rates he asked for, a few things the table's own numbers
 * say, and the facts sent to Claude when someone presses Generate
 * insights (generate-insights.ts). All of it is worked out from what the
 * table already shows; nothing here reads the database.
 */

import { CLOSE_RATE_MARK, OFF_AGENT_PERFORMANCE, median, personKey, type AgentRow, type AgentStanding } from "./bands";

const offTable = new Set(OFF_AGENT_PERFORMANCE.map((name) => personKey(name)));

/** A median close rate over some agents. */
export interface MedianRate {
  /** Over the last twelve months, 0–1; null with no agents */
  rate12m: number | null;
  /** Over all time, 0–1; null until that report has come through, or with no agents */
  rateAllTime: number | null;
  /** How many agents it is the middle of */
  agents: number;
}

export interface CloseRateMedians {
  /** Every active agent */
  all: MedianRate;
  /** In their first twelve months */
  rookies: MedianRate;
  /** Everyone else who is active */
  veterans: MedianRate;
}

/**
 * The median close rates of the active agents: all of them, the rookies,
 * and the veterans (anyone active who isn't a rookie, which includes an
 * agent with no start date on the Agents page). Someone who has left
 * isn't counted, nor is anyone left off the Agent Performance table.
 */
export function closeRateMedians(agents: AgentStanding[]): CloseRateMedians {
  const active = agents.filter((a) => !a.inactive && !offTable.has(personKey(a.name)));
  const of = (group: AgentStanding[]): MedianRate => {
    const allTime = group.flatMap((a) => (a.closeRateAllTime === null ? [] : [a.closeRateAllTime]));
    return {
      rate12m: median(group.flatMap((a) => (a.closeRate12m === null ? [] : [a.closeRate12m]))),
      // Only when every one of them has it: a median over some of the group is of a different group.
      rateAllTime: allTime.length === group.length ? median(allTime) : null,
      agents: group.length,
    };
  };
  return { all: of(active), rookies: of(active.filter((a) => a.rookie)), veterans: of(active.filter((a) => !a.rookie)) };
}

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const percent = (share: number) => `${Math.round(share * 100)}%`;
const list = (names: string[]) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/**
 * What the table's own numbers say, in sentences: who is over the close
 * rate mark, how much of the money the top three booked, the rookies'
 * share, what went to agents against what the business kept, and who is
 * on pace. Each is left out when there is nothing to say it about.
 * `rows` are the period's (agentPerformance), people who have left
 * included.
 */
export function agentObservations(rows: AgentRow[], agents: AgentStanding[]): string[] {
  const found: string[] = [];
  const active = agents.filter((a) => !a.inactive && !offTable.has(personKey(a.name)));
  const rated = active.filter((a) => a.closeRate12m !== null);
  if (rated.length > 0) {
    // As the table judges it: to a tenth of a percent, so a rate shown as 4.0% is at the mark.
    const tenths = (x: number) => Math.round(x * 1000);
    const over = rated.filter((a) => tenths(a.closeRate12m!) >= tenths(CLOSE_RATE_MARK)).sort((a, b) => b.closeRate12m! - a.closeRate12m!);
    found.push(
      over.length === 0
        ? `None of the ${rated.length} active agents is at the ${percent(CLOSE_RATE_MARK)} close rate mark over the last 12 months.`
        : `${over.length} of ${rated.length} active agents ${over.length === 1 ? "is" : "are"} at or above the ${percent(CLOSE_RATE_MARK)} close rate mark over the last 12 months: ${list(over.map((a) => a.name))}.`,
    );
  }

  const booked = rows.filter((r) => r.contracts > 0);
  const postSplit = booked.reduce((s, r) => s + r.postSplit, 0);
  const contracts = booked.reduce((s, r) => s + r.contracts, 0);
  if (booked.length > 3 && postSplit > 0) {
    const top = [...booked].sort((a, b) => b.postSplit - a.postSplit).slice(0, 3);
    found.push(
      `${list(top.map((r) => r.name))} booked ${percent(top.reduce((s, r) => s + r.postSplit, 0) / postSplit)} of the post-split in the period (${usd(top.reduce((s, r) => s + r.postSplit, 0))} of ${usd(postSplit)}), across ${booked.length} people who booked.`,
    );
  }

  const rookies = booked.filter((r) => r.standing?.rookie);
  if (rookies.length > 0 && contracts > 0) {
    const theirs = rookies.reduce((s, r) => s + r.contracts, 0);
    found.push(
      `Rookies booked ${theirs} of ${contracts} contracts in the period (${percent(theirs / contracts)}), and ${percent(rookies.reduce((s, r) => s + r.postSplit, 0) / (postSplit || 1))} of the post-split.`,
    );
  }

  // Only when every contract's commission is in: a part of it against all the post-split would understate the agents' side.
  if (booked.length > 0 && postSplit > 0 && booked.every((r) => r.agentCommission !== null)) {
    const toAgents = booked.reduce((s, r) => s + (r.agentCommission ?? 0), 0);
    found.push(
      `Agents earned ${usd(toAgents)} in commission against ${usd(postSplit)} post-split: $${(toAgents / postSplit).toFixed(2)} to agents for every $1.00 the business kept.`,
    );
  }

  const withGoal = rows.filter((r) => r.goal && r.pace && !r.standing?.inactive);
  if (withGoal.length > 0) {
    const met = withGoal.filter((r) => r.pace!.progress >= 1);
    const behind = withGoal.filter((r) => r.pace!.progress < 1 && r.pace!.status === "behind");
    found.push(
      `Of ${withGoal.length} active ${withGoal.length === 1 ? "agent" : "agents"} with a goal, ${met.length} ${met.length === 1 ? "has" : "have"} met it and ${behind.length} ${behind.length === 1 ? "is" : "are"} behind pace${behind.length > 0 && behind.length <= 4 ? ` (${list(behind.map((r) => r.name))})` : ""}.`,
    );
  }
  return found;
}

/** One person on the table, as sent to Claude. Money in whole dollars, rates as percentages. */
export interface InsightAgent {
  name: string;
  status: "rookie" | "veteran" | "inactive" | "not on the Agents page";
  contracts: number;
  postSplit: number;
  agentCommission: number | null;
  avgDealSize: number | null;
  closeRate12mPct: number | null;
  closeRateAllTimePct: number | null;
  goal: string | null;
  pace: string | null;
}

/** What Generate insights sends: the table as shown, its totals and medians. */
export interface InsightFacts {
  period: string;
  year: number;
  agents: InsightAgent[];
  totals: { contracts: number; postSplit: number; agentCommission: number | null };
  medianCloseRate12mPct: { allActive: number | null; rookies: number | null; veterans: number | null };
  closeRateMarkPct: number;
}

const pct1 = (rate: number | null) => (rate === null ? null : Math.round(rate * 1000) / 10);

export function insightFacts(input: { rows: AgentRow[]; agents: AgentStanding[]; period: string; year: number }): InsightFacts {
  const medians = closeRateMedians(input.agents);
  const booked = input.rows.filter((r) => r.contracts > 0);
  return {
    period: input.period,
    year: input.year,
    agents: input.rows.map((r) => ({
      name: r.name,
      status: !r.standing ? "not on the Agents page" : r.standing.inactive ? "inactive" : r.standing.rookie ? "rookie" : "veteran",
      contracts: r.contracts,
      postSplit: Math.round(r.postSplit),
      agentCommission: r.agentCommission === null ? null : Math.round(r.agentCommission),
      avgDealSize: r.avgDealSize === null ? null : Math.round(r.avgDealSize),
      closeRate12mPct: pct1(r.closeRate12m),
      closeRateAllTimePct: pct1(r.closeRateAllTime),
      goal: r.goal ? (r.goal.kind === "commission" ? `${usd(r.goal.target)} in commission to the agent for ${input.year}` : `${r.goal.target} contracts for ${input.year}`) : null,
      pace: r.goal && r.pace ? (r.pace.progress >= 1 ? "goal met" : `${percent(r.pace.progress)} of goal, ${r.pace.status.replace("_", " ")}`) : null,
    })),
    totals: {
      contracts: input.rows.reduce((s, r) => s + r.contracts, 0),
      postSplit: Math.round(input.rows.reduce((s, r) => s + r.postSplit, 0)),
      agentCommission: booked.some((r) => r.agentCommission !== null) ? Math.round(booked.reduce((s, r) => s + (r.agentCommission ?? 0), 0)) : null,
    },
    medianCloseRate12mPct: { allActive: pct1(medians.all.rate12m), rookies: pct1(medians.rookies.rate12m), veterans: pct1(medians.veterans.rate12m) },
    closeRateMarkPct: CLOSE_RATE_MARK * 100,
  };
}

/** One insight Claude wrote: a short headline and a sentence or two behind it. */
export interface GeneratedInsight {
  headline: string;
  detail: string;
}
