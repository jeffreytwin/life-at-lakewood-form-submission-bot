/**
 * The arithmetic behind the War Room's lower bands (Jeff, 2026-12-15):
 * what each site spent, drew and booked; what each salesperson booked; and
 * where the money went, month by month, so the page can add up whichever
 * period is picked. No database here, and nothing the browser can't run.
 */

import { daysInMonth, easternParts } from "./sample-metrics";
import {
  paceStatus,
  shiftMonth,
  type BookedFigures,
  type CustomRange,
  type ExpenseCategory,
  type ExpenseEntry,
  type ExpenseProjection,
  type PaceStatus,
  type StatusPeriod,
} from "./metrics";

/** Contracts whose lead source isn't one of the sites ("Personal Network"). */
export const OTHER_SOURCES = "Other sources";

/** "Life At Lakewood" and "Life at lakewood" are the same site. */
const siteKey = (name: string) => name.toLowerCase().replace(/[^a-z]/g, "");

const cents = (n: number) => Math.round(n * 100) / 100;

// ============================================================
// SITES
// ============================================================

/** One site's month: what it spent on ads, who joined and raised a hand, and what was booked from it. */
export interface SiteMonth {
  /** "2026-10" */
  month: string;
  site: string;
  /** Across every ad platform, to date for the month in progress */
  adSpend: number;
  joins: number;
  handRaises: number;
  contracts: number;
  preSplit: number;
  postSplit: number;
}

export function buildSiteMonths(input: {
  year: number;
  /** The sites, by the names they go by, in the order to show them */
  sites: readonly string[];
  contracts: BookedFigures[];
  /** Site joins and hand raises by day */
  days: { metric: "site_joins" | "hand_raises"; site: string; day: string; count: number }[];
  /** Ad spend by account and month; an account is named for its site */
  adSpend: { account: string; month: string; cost: number }[];
}): SiteMonth[] {
  const names = new Map(input.sites.map((s) => [siteKey(s), s]));
  // An ad account for a site not on the list still gets its row.
  for (const a of input.adSpend) if (!names.has(siteKey(a.account))) names.set(siteKey(a.account), a.account);

  const rows = new Map<string, SiteMonth>();
  const at = (site: string, month: string): SiteMonth => {
    const key = `${month}|${site}`;
    let row = rows.get(key);
    if (!row) {
      row = { month, site, adSpend: 0, joins: 0, handRaises: 0, contracts: 0, preSplit: 0, postSplit: 0 };
      rows.set(key, row);
    }
    return row;
  };
  const inYear = (month: string) => month.startsWith(`${input.year}-`);

  for (const a of input.adSpend) {
    if (inYear(a.month)) at(names.get(siteKey(a.account))!, a.month).adSpend += a.cost;
  }
  for (const d of input.days) {
    const month = d.day.slice(0, 7);
    const site = names.get(siteKey(d.site));
    if (!site || !inYear(month)) continue;
    if (d.metric === "site_joins") at(site, month).joins += d.count;
    else at(site, month).handRaises += d.count;
  }
  for (const c of input.contracts) {
    if (!inYear(c.contractMonth)) continue;
    const row = at(names.get(siteKey(c.leadSource ?? "")) ?? OTHER_SOURCES, c.contractMonth);
    row.contracts++;
    row.preSplit += c.revenue;
    row.postSplit += c.ownerCommission;
  }
  return [...rows.values()]
    .map((r) => ({ ...r, adSpend: cents(r.adSpend), preSplit: cents(r.preSplit), postSplit: cents(r.postSplit) }))
    .sort((a, b) => a.month.localeCompare(b.month) || a.site.localeCompare(b.site));
}

export interface SiteTotals extends Omit<SiteMonth, "month"> {
  /** adSpend ÷ joins; null with no joins or no spend */
  costPerJoin: number | null;
  /** adSpend ÷ handRaises; null with none of either */
  costPerHandRaise: number | null;
  /** postSplit ÷ adSpend: the revenue that reaches the business for each ad dollar; null with no spend */
  roas: number | null;
}

const ratios = (r: Omit<SiteMonth, "month">): SiteTotals => ({
  ...r,
  costPerJoin: r.adSpend > 0 && r.joins > 0 ? r.adSpend / r.joins : null,
  costPerHandRaise: r.adSpend > 0 && r.handRaises > 0 ? r.adSpend / r.handRaises : null,
  roas: r.adSpend > 0 ? r.postSplit / r.adSpend : null,
});

/**
 * Each site over `months`, in `order`, then any other site, then the
 * contracts from other sources; and all of them together.
 */
export function sumSites(rows: SiteMonth[], months: string[], order: readonly string[]): { sites: SiteTotals[]; total: SiteTotals } {
  const wanted = new Set(months);
  const bySite = new Map<string, Omit<SiteMonth, "month">>();
  for (const r of rows) {
    if (!wanted.has(r.month)) continue;
    const t = bySite.get(r.site) ?? { site: r.site, adSpend: 0, joins: 0, handRaises: 0, contracts: 0, preSplit: 0, postSplit: 0 };
    t.adSpend += r.adSpend;
    t.joins += r.joins;
    t.handRaises += r.handRaises;
    t.contracts += r.contracts;
    t.preSplit += r.preSplit;
    t.postSplit += r.postSplit;
    bySite.set(r.site, t);
  }
  const rank = (site: string) => {
    if (site === OTHER_SOURCES) return order.length + 1;
    const i = order.findIndex((s) => siteKey(s) === siteKey(site));
    return i === -1 ? order.length : i;
  };
  // Every site on the list shows, even with nothing yet for the period.
  for (const site of order) {
    if (![...bySite.keys()].some((s) => siteKey(s) === siteKey(site))) {
      bySite.set(site, { site, adSpend: 0, joins: 0, handRaises: 0, contracts: 0, preSplit: 0, postSplit: 0 });
    }
  }
  const sites = [...bySite.values()].sort((a, b) => rank(a.site) - rank(b.site) || a.site.localeCompare(b.site));
  const total = sites.reduce(
    (t, r) => ({
      site: "All sites",
      adSpend: t.adSpend + r.adSpend,
      joins: t.joins + r.joins,
      handRaises: t.handRaises + r.handRaises,
      contracts: t.contracts + r.contracts,
      preSplit: t.preSplit + r.preSplit,
      postSplit: t.postSplit + r.postSplit,
    }),
    { site: "All sites", adSpend: 0, joins: 0, handRaises: 0, contracts: 0, preSplit: 0, postSplit: 0 },
  );
  return { sites: sites.map(ratios), total: ratios(total) };
}

// ============================================================
// LOCATION PERFORMANCE
// ============================================================

/**
 * One booked contract, as Location Performance needs it (Jeff,
 * 2026-12-29): a typical deal is a median, which can't be added up from
 * monthly totals, so the contracts themselves are sent and the page works
 * out whichever period is picked.
 */
export interface LocationDeal {
  /** "2026-10": the month it was signed, which is the month it counts in */
  month: string;
  /** Where the client came from: a site, or a source that isn't one ("Personal Network"); null when Salesforce has none */
  source: string | null;
  /** The home's price (Offering Amount); null when Salesforce has none */
  dealSize: number | null;
  preSplit: number;
  postSplit: number;
  /** Commission to the agent; null or left out when Salesforce has none entered */
  agentCommission?: number | null;
}

/** The year's booked contracts as deals, by the month each was signed. */
export function buildLocationDeals(contracts: BookedFigures[], year: number): LocationDeal[] {
  return contracts
    .filter((c) => c.contractMonth.startsWith(`${year}-`))
    .map((c) => ({
      month: c.contractMonth,
      source: c.leadSource?.trim() || null,
      dealSize: c.offeringAmount ?? null,
      preSplit: c.revenue,
      postSplit: c.ownerCommission,
      agentCommission: c.agentCommission ?? null,
    }));
}

/** A location's booked contracts and ad spend over a period (locationPerformance). */
export interface LocationRow {
  location: string;
  contracts: number;
  /** The middle deal size of the contracts that have one; null with none */
  medianDealSize: number | null;
  averageDealSize: number | null;
  /** How many of the contracts have a deal size */
  dealSizes: number;
  /** The middle post-split per contract; null with no contracts */
  medianPostSplit: number | null;
  averagePostSplit: number | null;
  /** The middle commission to the agent per contract, of the contracts that have it (Jeff, 2026-12-29); null with none */
  medianAgentCommission: number | null;
  averageAgentCommission: number | null;
  /** How many of the contracts have a commission to the agent */
  agentCommissions: number;
  preSplit: number;
  postSplit: number;
  /** Across every ad platform; 0 for a source that isn't advertised */
  adSpend: number;
  /**
   * postSplit − adSpend: what the location brought the business after its
   * ads. Not after agents' or corporate overhead, which isn't kept by
   * location (Jeff, 2026-12-29: "Let's still call it location profit").
   */
  profit: number;
  /** postSplit ÷ adSpend; null with no spend */
  roas: number | null;
  /** profit ÷ postSplit, 0–1 (below 0 when the ads cost more than came in); null with no spend or nothing booked */
  margin: number | null;
}

const NOT_SET = "Not set";

/** The middle of some numbers: the mean of the two middle ones for an even count; null for none. */
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const mean = (values: number[]): number | null => (values.length === 0 ? null : values.reduce((s, v) => s + v, 0) / values.length);

const locationRow = (location: string, deals: LocationDeal[], adSpend: number): LocationRow => {
  const sizes = deals.flatMap((d) => (d.dealSize === null ? [] : [d.dealSize]));
  const postSplits = deals.map((d) => d.postSplit);
  const toAgents = deals.flatMap((d) => (typeof d.agentCommission === "number" ? [d.agentCommission] : []));
  const postSplit = cents(postSplits.reduce((s, v) => s + v, 0));
  const spend = cents(adSpend);
  return {
    location,
    contracts: deals.length,
    medianDealSize: median(sizes),
    averageDealSize: mean(sizes),
    dealSizes: sizes.length,
    medianPostSplit: median(postSplits),
    averagePostSplit: mean(postSplits),
    medianAgentCommission: median(toAgents),
    averageAgentCommission: mean(toAgents),
    agentCommissions: toAgents.length,
    preSplit: cents(deals.reduce((s, d) => s + d.preSplit, 0)),
    postSplit,
    adSpend: spend,
    profit: cents(postSplit - spend),
    roas: spend > 0 ? postSplit / spend : null,
    margin: spend > 0 && postSplit > 0 ? (postSplit - spend) / postSplit : null,
  };
};

/**
 * Each location over `months` (Jeff, 2026-12-29): what it booked, the
 * typical deal, what its ads cost and what that left. A location is where
 * the client came from: a site, with its ad spend, or another source
 * (Personal Network), which has none. The sites come first, in `order`
 * and shown even with nothing for the period, then any other ad account,
 * then the other sources, biggest post-split first; and all of them
 * together. Booked numbers throughout: a contract counts in the month it
 * was signed.
 */
export function locationPerformance(input: {
  deals: LocationDeal[];
  /** Each site's months, for its ad spend (buildSiteMonths) */
  siteMonths: SiteMonth[];
  months: string[];
  order: readonly string[];
}): { rows: LocationRow[]; total: LocationRow } {
  const wanted = new Set(input.months);
  const names = new Map(input.order.map((s) => [siteKey(s), s]));
  const nameOf = (source: string | null) => (source === null ? NOT_SET : (names.get(siteKey(source)) ?? source));

  const deals = input.deals.filter((d) => wanted.has(d.month));
  const dealsBy = new Map<string, LocationDeal[]>();
  for (const d of deals) dealsBy.set(nameOf(d.source), [...(dealsBy.get(nameOf(d.source)) ?? []), d]);

  // Only what has ad spend is an ad account: buildSiteMonths also keeps a row for contracts from other sources.
  const spendBy = new Map<string, number>();
  for (const m of input.siteMonths) {
    if (!wanted.has(m.month) || m.site === OTHER_SOURCES || m.adSpend === 0) continue;
    spendBy.set(nameOf(m.site), (spendBy.get(nameOf(m.site)) ?? 0) + m.adSpend);
  }

  const sites = input.order.map((s) => s);
  const adAccounts = [...spendBy.keys()].filter((l) => !sites.includes(l)).sort();
  const others = [...dealsBy.keys()].filter((l) => !sites.includes(l) && !adAccounts.includes(l));
  const row = (location: string) => locationRow(location, dealsBy.get(location) ?? [], spendBy.get(location) ?? 0);
  const rows = [
    ...sites.map(row),
    ...adAccounts.map(row),
    ...others.map(row).sort((a, b) => b.postSplit - a.postSplit || a.location.localeCompare(b.location)),
  ];
  const spent = [...spendBy.values()].reduce((s, v) => s + v, 0);
  return { rows, total: locationRow("All locations", deals, spent) };
}

// ============================================================
// PEOPLE
// ============================================================

export interface PersonMonth {
  month: string;
  /** The salesperson; "Not set" when Salesforce has none */
  name: string;
  contracts: number;
  preSplit: number;
  postSplit: number;
  /** The offering amounts of the contracts that have one, added up, and how many those are */
  offeringTotal: number;
  offeringCount: number;
  /** Commission to the agent over the contracts that have it, and how many those are */
  agentCommission: number;
  agentCommissionCount: number;
}

export function buildPeopleMonths(contracts: BookedFigures[], year: number): PersonMonth[] {
  const rows = new Map<string, PersonMonth>();
  for (const c of contracts) {
    if (!c.contractMonth.startsWith(`${year}-`)) continue;
    const name = c.ownerName?.trim() || "Not set";
    const key = `${c.contractMonth}|${name}`;
    const row = rows.get(key) ?? {
      month: c.contractMonth,
      name,
      contracts: 0,
      preSplit: 0,
      postSplit: 0,
      offeringTotal: 0,
      offeringCount: 0,
      agentCommission: 0,
      agentCommissionCount: 0,
    };
    row.contracts++;
    row.preSplit += c.revenue;
    row.postSplit += c.ownerCommission;
    if (typeof c.offeringAmount === "number") {
      row.offeringTotal += c.offeringAmount;
      row.offeringCount++;
    }
    if (typeof c.agentCommission === "number") {
      row.agentCommission += c.agentCommission;
      row.agentCommissionCount++;
    }
    rows.set(key, row);
  }
  return [...rows.values()].sort((a, b) => a.month.localeCompare(b.month) || a.name.localeCompare(b.name));
}

export interface PersonTotals {
  name: string;
  contracts: number;
  preSplit: number;
  postSplit: number;
  /** The average offering amount of the period's contracts that have one; null when none does */
  avgDealSize: number | null;
  /** Commission to the agent over the period; null when none of its contracts has it */
  agentCommission: number | null;
}

/** Each salesperson over `months`, biggest post-split first. */
export function sumPeople(rows: PersonMonth[], months: string[]): PersonTotals[] {
  const wanted = new Set(months);
  const byName = new Map<string, Omit<PersonMonth, "month">>();
  for (const r of rows) {
    if (!wanted.has(r.month)) continue;
    const t = byName.get(r.name) ?? {
      name: r.name,
      contracts: 0,
      preSplit: 0,
      postSplit: 0,
      offeringTotal: 0,
      offeringCount: 0,
      agentCommission: 0,
      agentCommissionCount: 0,
    };
    t.contracts += r.contracts;
    t.preSplit += r.preSplit;
    t.postSplit += r.postSplit;
    t.offeringTotal += r.offeringTotal;
    t.offeringCount += r.offeringCount;
    t.agentCommission += r.agentCommission;
    t.agentCommissionCount += r.agentCommissionCount;
    byName.set(r.name, t);
  }
  return [...byName.values()]
    .map((t) => ({
      name: t.name,
      contracts: t.contracts,
      preSplit: t.preSplit,
      postSplit: t.postSplit,
      avgDealSize: t.offeringCount > 0 ? t.offeringTotal / t.offeringCount : null,
      agentCommission: t.agentCommissionCount > 0 ? cents(t.agentCommission) : null,
    }))
    .sort((a, b) => b.postSplit - a.postSplit || b.contracts - a.contracts || a.name.localeCompare(b.name));
}

/** The same person however the name is spaced or cased, for lining up Salesforce and the hub. */
export const personKey = (name: string) => name.toLowerCase().replace(/[^a-z]/g, "");

/** How long an agent is a rookie: their first twelve months with the team. */
export const ROOKIE_MONTHS = 12;

/** The close rate an agent is held to (Jeff, 2026-12-19): under it, the rate is marked. */
export const CLOSE_RATE_MARK = 0.04;
/** Under the mark but at or over this is slightly below it; under this is well below it. */
export const CLOSE_RATE_WELL_BELOW = 0.03;

/**
 * How a close rate stands against the 4% mark on the Agent Performance
 * table: "near" for slightly below it (shown yellow), "low" for well below
 * it (red), null at or over it and for no rate at all. Judged on the rate
 * as the table writes it, to a tenth of a percent, so a rate shown as
 * "4.0%" is never marked.
 */
export function closeRateStanding(rate: number | null): "near" | "low" | null {
  if (rate === null) return null;
  // In tenths of a percent, as whole numbers: 0.0396 is 40, the same as the mark.
  const tenths = (x: number) => Math.round(x * 1000);
  if (tenths(rate) >= tenths(CLOSE_RATE_MARK)) return null;
  return tenths(rate) >= tenths(CLOSE_RATE_WELL_BELOW) ? "near" : "low";
}

/** An agent as the Agents page has them, with their tags, for the Agent Performance table (Jeff, 2026-12-18). */
export interface AgentStanding {
  /** As the hub's Agents page has it */
  name: string;
  /** No longer with the team: marked Inactive on the Agents page */
  inactive: boolean;
  /** Less than twelve months since the start date on the Agents page; never for someone who has left */
  rookie: boolean;
  /** Their picture; null with none uploaded */
  photo: string | null;
  /** Salesforce's close rate over the last twelve months, 0–1 */
  closeRate12m: number | null;
  /** Salesforce's close rate over all time, 0–1; null until that report has come through */
  closeRateAllTime: number | null;
  /** Active, but not on Salesforce's close rate report: on the table only with a goal for the year (Jeff, 2026-12-30) */
  offReport?: boolean;
}

/** The day twelve months after "2026-01-31", as "2027-01-31" (a Feb 29 start runs to Mar 1). */
function rookieUntil(startDate: string): string {
  const [y, m, d] = startDate.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + ROOKIE_MONTHS, d)).toISOString().slice(0, 10);
}

/**
 * Each sales agent's tags as of `today` ("2026-12-18", Eastern), with their
 * picture and close rates; the frontlines bot is left out. The start date
 * is the agent's Created Date under People in Salesforce (Jeff,
 * 2026-12-18), entered on the Agents page. An agent with none entered is
 * not a rookie: it isn't guessed from when they were added to the hub,
 * which for most of the team is the day the hub began. The overall close
 * rate is null until `allTimeReady`: the hub holds 0 for everyone before
 * that report first comes through, which is not a close rate of zero.
 *
 * An agent who is not on Salesforce's Close Rate (Trailing 12 Months)
 * report is left out (Jeff, 2026-12-29: "If they're not on the report,
 * they don't show up"): the hub would otherwise show the last rate it
 * happened to hold for them. Only an agent marked as off the report goes;
 * one it hasn't spoken for yet stays. An active one is kept here, marked
 * `offReport` and with no close rates, for the goals: a new agent isn't on
 * the report yet and can still be given one (Jeff, 2026-12-30).
 */
export function agentStandings(
  agents: {
    name: string;
    isActive: boolean;
    isFrontlines?: boolean;
    startDate: string | null;
    photo?: string | null;
    closeRate12m?: number;
    closeRateAllTime?: number;
    onCloseRateReport?: boolean | null;
  }[],
  today: string,
  allTimeReady = false,
): AgentStanding[] {
  return agents
    .filter((a) => !a.isFrontlines && (a.isActive || a.onCloseRateReport !== false))
    .map((a) => {
      const offReport = a.onCloseRateReport === false;
      const started = a.startDate && /^\d{4}-\d{2}-\d{2}$/.test(a.startDate) ? a.startDate : null;
      return {
        name: a.name,
        inactive: !a.isActive,
        rookie: a.isActive && started !== null && started <= today && today < rookieUntil(started),
        photo: a.photo ?? null,
        closeRate12m: offReport ? null : (a.closeRate12m ?? null),
        closeRateAllTime: allTimeReady && !offReport ? (a.closeRateAllTime ?? null) : null,
        ...(offReport && { offReport }),
      };
    });
}

/** What an agent's goal for the year counts: contracts booked, or commission to the agent in dollars (Jeff, 2026-12-18: one or the other). */
export const AGENT_GOAL_KINDS = ["contracts", "commission"] as const;
export type AgentGoalKind = (typeof AGENT_GOAL_KINDS)[number];

/** A salesperson's goal for the year. */
export interface AgentGoal {
  name: string;
  kind: AgentGoalKind;
  /** A number of contracts, or dollars of commission to the agent */
  target: number;
}

/** How a salesperson stands against their goal for the year. */
export interface AgentPace {
  /** This year so far, in what the goal counts: contracts booked, or dollars of commission to the agent */
  booked: number;
  /** booked ÷ goal */
  progress: number;
  /** Against the share of the year gone by, as the page's Big Goals are judged */
  status: PaceStatus;
  /** Where the year ends at this rate, in what the goal counts */
  projected: number;
}

export interface AgentRow {
  name: string;
  /** Null for a salesperson who isn't on the Agents page */
  standing: AgentStanding | null;
  /** In the period */
  contracts: number;
  closeRate12m: number | null;
  closeRateAllTime: number | null;
  /** In the period */
  postSplit: number;
  /** In the period; null when none of its contracts has it */
  agentCommission: number | null;
  /** Their goal for the year; null with none set */
  goal: { kind: AgentGoalKind; target: number } | null;
  /**
   * Null with no goal, and for a commission goal while none of the year's
   * contracts carries commission to the agent yet: unknown, not $0.
   */
  pace: AgentPace | null;
  /** In the period; null when none of its contracts has an offering amount */
  avgDealSize: number | null;
}

/**
 * People who book contracts and are not agents to be measured, left off
 * the Agent Performance table (Jeff, 2026-12-18, about Lynn Brown, who
 * owns the business). Their contracts still count everywhere else on the
 * War Room.
 */
export const OFF_AGENT_PERFORMANCE: string[] = ["Lynn Brown"];

const offAgentPerformance = new Set(OFF_AGENT_PERFORMANCE.map((name) => personKey(name)));

/**
 * The Agent Performance table: every agent who booked a contract in
 * `months`, biggest post-split first, then the active agents who haven't,
 * by name. Someone who booked and isn't among `agents` is left off (Jeff,
 * 2026-12-29): `agents` are the people on Salesforce's close rate report
 * (agentStandings), and whoever isn't on it doesn't show up, unless they
 * are active and have a goal for the year (Jeff, 2026-12-30). With no
 * agents at all (the Agents page couldn't be read) nobody is left off.
 * Contracts, post-split, commission and deal size are for `months`; the
 * goal is for the year and pace is the year so far against it, in
 * contracts or in commission to the agent as the goal is, whatever the
 * period. The people in OFF_AGENT_PERFORMANCE are left out. Hand raises
 * came off the table 2026-12-18 (Jeff): beside the close rates, which
 * Salesforce works out its own way, they invited the wrong sum.
 */
export function agentPerformance(input: {
  people: PersonMonth[];
  /** The period picked */
  months: string[];
  /** Every month of the year, for pace */
  yearMonths: string[];
  agents: AgentStanding[];
  goals: AgentGoal[];
  /** The share of the year gone by, 0–1 */
  yearShare: number;
}): AgentRow[] {
  const goals = new Map(
    input.goals.filter((g) => g.target > 0).map((g) => [personKey(g.name), { kind: g.kind, target: g.target }]),
  );
  const agents = input.agents.filter((a) => !a.offReport || goals.has(personKey(a.name)));
  const standing = new Map(agents.map((a) => [personKey(a.name), a]));
  const ytd = new Map(sumPeople(input.people, input.yearMonths).map((p) => [personKey(p.name), p]));

  const row = (p: PersonTotals): AgentRow => {
    const key = personKey(p.name);
    const who = standing.get(key) ?? null;
    const goal = goals.get(key) ?? null;
    const year = ytd.get(key);
    // Nothing booked this year is none of either; contracts with no commission entered is not known.
    const booked = goal?.kind === "commission" ? (year ? year.agentCommission : 0) : (year?.contracts ?? 0);
    const progress = goal && booked !== null ? booked / goal.target : 0;
    return {
      name: p.name,
      standing: who,
      contracts: p.contracts,
      closeRate12m: who?.closeRate12m ?? null,
      closeRateAllTime: who?.closeRateAllTime ?? null,
      postSplit: p.postSplit,
      agentCommission: p.agentCommission,
      goal,
      pace:
        goal && booked !== null
        ? {
            booked,
            progress,
            status: paceStatus(progress, input.yearShare),
            projected: input.yearShare > 0 ? booked / input.yearShare : 0,
          }
        : null,
      avgDealSize: p.avgDealSize,
    };
  };

  const booked = sumPeople(input.people, input.months)
    .filter((p) => !offAgentPerformance.has(personKey(p.name)))
    .filter((p) => input.agents.length === 0 || standing.has(personKey(p.name)))
    .map(row);
  const listed = new Set(booked.map((r) => personKey(r.name)));
  const waiting = agents
    .filter((a) => !a.inactive && !listed.has(personKey(a.name)) && !offAgentPerformance.has(personKey(a.name)))
    .map((a) => row({ name: a.name, contracts: 0, preSplit: 0, postSplit: 0, avgDealSize: null, agentCommission: null }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return [...booked, ...waiting];
}

/**
 * The contracts goals among `goals`, added up: how many contracts the team
 * is being asked for, to judge the volume by (Jeff, 2026-12-19). A goal in
 * commission to the agent is not a number of contracts and is counted
 * apart, as is anything that isn't a number above zero. `target` may be a
 * number, or what is typed in a goals window.
 */
export function contractGoalsTotal(goals: ({ kind: AgentGoalKind; target: number | string } | null | undefined)[]): {
  /** The contracts goals added up */
  contracts: number;
  /** How many goals that is */
  agents: number;
  /** How many goals are in commission, and so not in the total */
  inCommission: number;
} {
  const total = { contracts: 0, agents: 0, inCommission: 0 };
  for (const g of goals) {
    if (!g) continue;
    const target = typeof g.target === "number" ? g.target : Number(g.target.replace(/[$,\s]/g, ""));
    if (!(target > 0) || !Number.isFinite(target)) continue;
    if (g.kind === "commission") total.inCommission += 1;
    else {
      total.contracts += target;
      total.agents += 1;
    }
  }
  return total;
}

/**
 * The people goals can be set for: everyone on the Agent Performance table,
 * then the active agents who aren't on it because Salesforce's close rate
 * report doesn't have them yet, by name. A new agent gets a goal before
 * they are on that report (Jeff, 2026-12-30).
 */
export function goalSettingPeople(
  rows: AgentRow[],
  agents: AgentStanding[],
): Pick<AgentRow, "name" | "standing" | "goal">[] {
  const listed = new Set(rows.map((r) => personKey(r.name)));
  const notYet = agents
    .filter((a) => a.offReport && !a.inactive && !listed.has(personKey(a.name)) && !offAgentPerformance.has(personKey(a.name)))
    .map((a) => ({ name: a.name, standing: a, goal: null }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return [...rows, ...notYet];
}

/**
 * Whose goals are set for `year`, of the people on the Agent Performance
 * table. For the year in progress, everyone on it. For a year still to
 * come, not the agents who have left (Jeff, 2026-12-19): someone no longer
 * with the team is on the table for what they booked this year, and has no
 * next year to set a goal for. Someone who books and isn't on the Agents
 * page is not known to have left, and stays.
 */
export function goalSettingNames(rows: Pick<AgentRow, "name" | "standing">[], year: number, thisYear: number): string[] {
  return rows.filter((r) => year <= thisYear || !r.standing?.inactive).map((r) => r.name);
}

// ============================================================
// WHERE THE MONEY GOES
// ============================================================

export interface ExpenseMonth {
  month: string;
  category: ExpenseCategory;
  /** What the War Room counts: QuickBooks' figure, or the estimate standing in for it */
  amount: number;
  /** An estimate, while QuickBooks looks behind */
  estimated: boolean;
}

/** `expenses` are projectExpenses' adjusted ones; `projections` say which of them are estimates. */
export function buildExpenseMonths(expenses: ExpenseEntry[], projections: ExpenseProjection[]): ExpenseMonth[] {
  const estimated = new Set(projections.map((p) => `${p.month}|${p.category}`));
  return expenses
    .map((e) => ({ month: e.month, category: e.category, amount: e.amount, estimated: estimated.has(`${e.month}|${e.category}`) }))
    .sort((a, b) => a.month.localeCompare(b.month) || a.category.localeCompare(b.category));
}

export interface ExpenseTotal {
  category: ExpenseCategory;
  amount: number;
  /** Part of it is an estimate */
  estimated: boolean;
  /** The same category over the period before; null when there is no period before to go by */
  previous: number | null;
}

/** Each category over `months`, biggest first, against `previous` months (empty: nothing to compare). */
export function sumExpenses(rows: ExpenseMonth[], months: string[], previous: string[]): ExpenseTotal[] {
  const wanted = new Set(months);
  const before = new Set(previous);
  const haveBefore = rows.some((r) => before.has(r.month));
  const byCategory = new Map<ExpenseCategory, ExpenseTotal>();
  const at = (category: ExpenseCategory) => {
    let t = byCategory.get(category);
    if (!t) {
      t = { category, amount: 0, estimated: false, previous: haveBefore ? 0 : null };
      byCategory.set(category, t);
    }
    return t;
  };
  for (const r of rows) {
    if (wanted.has(r.month)) {
      const t = at(r.category);
      t.amount += r.amount;
      t.estimated = t.estimated || r.estimated;
    } else if (before.has(r.month)) {
      const t = at(r.category);
      t.previous = (t.previous ?? 0) + r.amount;
    }
  }
  return [...byCategory.values()]
    .filter((t) => t.amount !== 0 || (t.previous ?? 0) !== 0)
    .sort((a, b) => b.amount - a.amount);
}

// ============================================================
// ONE MONTH, OPENED UP
// ============================================================

/**
 * A booked contract, for the windows that list them (Jeff, 2026-12-19): the
 * one a month of the chart opens, and the one an agent's name opens on the
 * Agent Performance table.
 */
export interface MonthContract {
  id: string;
  /** "2026-11": the month it was signed, which is the month it counts in */
  month: string;
  /** The client: the account's name in Salesforce */
  client: string | null;
  /** The opportunity's own name in Salesforce */
  opportunity: string | null;
  /** The salesperson */
  agent: string | null;
  /** The site the client came from, or a source that isn't a site */
  site: string | null;
  stage: string | null;
  /** "2026-05-20"; null until it has closed */
  closingDate: string | null;
  /** When the closing is expected (Estimated Close Date in Salesforce); only on a month's closings (store.ts, listMonthClosings) */
  estimatedCloseDate?: string | null;
  /** The home's price; null when Salesforce has none */
  dealSize: number | null;
  /** Gross commission before the agent's split */
  preSplit: number;
  /** The business's share, which is what the chart's Booked bar adds up */
  postSplit: number;
  /** Commission to the agent; null when Salesforce has none, or the report hasn't carried it yet */
  agentCommission: number | null;
}

/** The name a contract's salesperson goes by on the Agent Performance table: "Not set" when Salesforce has none. */
export const contractAgentName = (agent: string | null) => agent?.trim() || "Not set";

/** A salesperson's contracts among `contracts`, whoever's name is spaced or cased differently between Salesforce and the hub. */
export function contractsOf(contracts: MonthContract[], name: string): MonthContract[] {
  const key = personKey(name);
  return contracts.filter((c) => personKey(contractAgentName(c.agent)) === key);
}

/** A month's spending by category, biggest first, as the chart's Spent bar adds it up. */
export function monthExpenses(rows: ExpenseMonth[], month: string): ExpenseTotal[] {
  return sumExpenses(rows, [month], []);
}

// ============================================================
// SET ASIDE: NOT A COST OF RUNNING THE BUSINESS
// ============================================================

/** Money out that doesn't count toward expenses or profit (Jeff, 2026-12-15), in the order shown. */
export const SET_ASIDE_KINDS = ["distributions", "taxes", "charity"] as const;
export type SetAsideKind = (typeof SET_ASIDE_KINDS)[number];

export const SET_ASIDE_LABELS: Record<SetAsideKind, string> = {
  distributions: "Distributions to leadership",
  taxes: "Taxes",
  charity: "Charitable giving",
};

export interface SetAsideMonth {
  month: string;
  kind: SetAsideKind;
  amount: number;
}

export interface SetAsideTotal {
  kind: SetAsideKind;
  amount: number;
  /** The same kind over the period before; null when there is no period before to go by */
  previous: number | null;
}

/** Each kind over `months`, in the order shown, against `previous` months; kinds with nothing in either are left out. */
export function sumSetAside(rows: SetAsideMonth[], months: string[], previous: string[]): SetAsideTotal[] {
  const wanted = new Set(months);
  const before = new Set(previous);
  return SET_ASIDE_KINDS.map((kind) => {
    const of = rows.filter((r) => r.kind === kind);
    const amount = of.filter((r) => wanted.has(r.month)).reduce((s, r) => s + r.amount, 0);
    const prior = of.filter((r) => before.has(r.month)).reduce((s, r) => s + r.amount, 0);
    return { kind, amount, previous: previous.length === 0 ? null : prior };
  }).filter((t) => t.amount !== 0 || (t.previous ?? 0) !== 0);
}

const monthKey = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}`;

/**
 * The months a period is held against: last month for this month, the
 * month before for last month, the quarter before for this quarter or
 * last, and for a custom range the same number of months just before it.
 * Nothing for the year so far, last year or next year. They may reach into last
 * year: whether there are figures for them is for the caller to see.
 */
export function previousPeriodMonths(period: StatusPeriod, now: Date, custom?: CustomRange | null): string[] {
  const { year, month } = easternParts(now);
  const current = monthKey(year, month);
  const quarter = monthKey(year, Math.floor((month - 1) / 3) * 3 + 1);
  /** `count` months in a row ending just before `before`. */
  const run = (before: string, count: number) => Array.from({ length: count }, (_, i) => shiftMonth(before, i - count));
  switch (period) {
    case "month":
      return run(current, 1);
    case "last_month":
      return run(shiftMonth(current, -1), 1);
    case "quarter":
      return run(quarter, 3);
    case "last_quarter":
      return run(shiftMonth(quarter, -3), 3);
    case "custom": {
      if (!custom) return [];
      const [from, to] = custom.from <= custom.to ? [custom.from, custom.to] : [custom.to, custom.from];
      const length = (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1;
      return run(from, length);
    }
    case "ytd":
    case "last_year":
    case "next_year":
      return [];
  }
}

/**
 * A year's months from the first with anything in it: booked, spent or
 * closed. Last year's months are put before this year's so a period can
 * reach back (last quarter in January, a custom range), but only as far
 * back as there are figures: months from before the hub kept any would
 * read as nothing booked and nothing spent, which isn't so.
 */
export function monthsFromFirstFigure<M extends { contracts: number; adSpend: number; otherExpenses: number; realizedIncome?: number }>(months: M[]): M[] {
  const first = months.findIndex((m) => m.contracts > 0 || m.adSpend !== 0 || m.otherExpenses !== 0 || (m.realizedIncome ?? 0) !== 0);
  return first === -1 ? [] : months.slice(first);
}

/** How much of the month in progress has gone by, 0–1: a part month held against a whole one needs saying. */
export function monthElapsed(now: Date): number {
  const { year, month, day } = easternParts(now);
  return day / daysInMonth(year, month);
}

// ============================================================
// HOW FRESH EACH SOURCE IS
// ============================================================

export interface FeedFreshness {
  /** "Salesforce contracts" */
  label: string;
  /** When it last came through; null: never */
  asOf: string | null;
  /** Why its latest send failed, if it did */
  error?: string | null;
  /** "read by hand" for a source with no feed of its own */
  note?: string;
}
