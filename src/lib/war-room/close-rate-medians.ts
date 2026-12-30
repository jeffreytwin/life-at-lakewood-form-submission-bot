/**
 * The median close rates Jeff asked for on 2026-12-29. They were tiles
 * under the Agent Performance table until later that day, when its
 * insights came off the page for the AI Recommendations, which are given
 * them (recommendation-facts.ts).
 */

import { OFF_AGENT_PERFORMANCE, median, personKey, type AgentStanding } from "./bands";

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

