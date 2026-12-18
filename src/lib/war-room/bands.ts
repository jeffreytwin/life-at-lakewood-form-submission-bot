/**
 * The arithmetic behind the War Room's lower bands (Jeff, 2026-12-15):
 * what each site spent, drew and booked; what each salesperson booked; and
 * where the money went, month by month, so the page can add up whichever
 * period is picked. No database here, and nothing the browser can't run.
 */

import { daysInMonth, easternParts } from "./sample-metrics";
import { paceStatus, type BookedFigures, type ExpenseCategory, type ExpenseEntry, type ExpenseProjection, type PaceStatus, type StatusPeriod } from "./metrics";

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
  }[],
  today: string,
  allTimeReady = false,
): AgentStanding[] {
  return agents
    .filter((a) => !a.isFrontlines)
    .map((a) => {
      const started = a.startDate && /^\d{4}-\d{2}-\d{2}$/.test(a.startDate) ? a.startDate : null;
      return {
        name: a.name,
        inactive: !a.isActive,
        rookie: a.isActive && started !== null && started <= today && today < rookieUntil(started),
        photo: a.photo ?? null,
        closeRate12m: a.closeRate12m ?? null,
        closeRateAllTime: allTimeReady ? (a.closeRateAllTime ?? null) : null,
      };
    });
}

/** A salesperson's hand raises in a month. */
export interface AgentHandRaiseMonth {
  month: string;
  name: string;
  count: number;
}

/**
 * Salesforce's hand raises by lead owner, under the name each salesperson
 * goes by on the table: the hub's name for an owner who is one of its
 * agents (matched by Salesforce user id), else the owner's name in
 * Salesforce. The frontlines bot's are left out: leads nobody has taken.
 */
export function buildAgentHandRaiseMonths(
  rows: { month: string; salesforceUserId: string | null; ownerName: string | null; count: number }[],
  agents: { name: string; isFrontlines?: boolean; salesforceUserId?: string | null }[],
): AgentHandRaiseMonth[] {
  const byId = new Map(agents.filter((a) => a.salesforceUserId).map((a) => [a.salesforceUserId as string, a]));
  const totals = new Map<string, AgentHandRaiseMonth>();
  for (const r of rows) {
    const agent = r.salesforceUserId ? byId.get(r.salesforceUserId) : undefined;
    if (agent?.isFrontlines) continue;
    const name = agent?.name ?? r.ownerName?.trim();
    if (!name) continue;
    const key = `${r.month}|${personKey(name)}`;
    const held = totals.get(key) ?? { month: r.month, name, count: 0 };
    held.count += r.count;
    totals.set(key, held);
  }
  return [...totals.values()].sort((a, b) => a.month.localeCompare(b.month) || a.name.localeCompare(b.name));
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
  /** In the period; null when nothing is held for them (someone who isn't an agent in the hub and owns no hand raises) */
  handRaises: number | null;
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
 * The Agent Performance table: everyone who booked a contract in `months`,
 * biggest post-split first, then the active agents who haven't, most hand
 * raises first. Hand raises, contracts, post-split, commission and deal
 * size are for `months`; the goal is for the year and pace is the year so
 * far against it, in contracts or in commission to the agent as the goal
 * is, whatever the period. The people in
 * OFF_AGENT_PERFORMANCE are left out.
 */
export function agentPerformance(input: {
  people: PersonMonth[];
  /** The period picked */
  months: string[];
  /** Every month of the year, for pace */
  yearMonths: string[];
  agents: AgentStanding[];
  handRaises: AgentHandRaiseMonth[];
  goals: AgentGoal[];
  /** The share of the year gone by, 0–1 */
  yearShare: number;
}): AgentRow[] {
  const wanted = new Set(input.months);
  const standing = new Map(input.agents.map((a) => [personKey(a.name), a]));
  const goals = new Map(
    input.goals.filter((g) => g.target > 0).map((g) => [personKey(g.name), { kind: g.kind, target: g.target }]),
  );
  const raises = new Map<string, number>();
  const ownsRaises = new Set<string>();
  for (const h of input.handRaises) {
    const key = personKey(h.name);
    ownsRaises.add(key);
    if (wanted.has(h.month)) raises.set(key, (raises.get(key) ?? 0) + h.count);
  }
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
      handRaises: who || ownsRaises.has(key) ? (raises.get(key) ?? 0) : null,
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
    .map(row);
  const listed = new Set(booked.map((r) => personKey(r.name)));
  const waiting = input.agents
    .filter((a) => !a.inactive && !listed.has(personKey(a.name)) && !offAgentPerformance.has(personKey(a.name)))
    .map((a) => row({ name: a.name, contracts: 0, preSplit: 0, postSplit: 0, avgDealSize: null, agentCommission: null }))
    .sort((a, b) => (b.handRaises ?? 0) - (a.handRaises ?? 0) || a.name.localeCompare(b.name));
  return [...booked, ...waiting];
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
 * month before for last month, the quarter before for this quarter.
 * Nothing for the year to date, or when it would reach into last year.
 */
export function previousPeriodMonths(period: StatusPeriod, now: Date): string[] {
  const { year, month } = easternParts(now);
  const back = (n: number) => (month - n >= 1 ? [monthKey(year, month - n)] : []);
  switch (period) {
    case "month":
      return back(1);
    case "last_month":
      return back(2);
    case "quarter": {
      const first = Math.floor((month - 1) / 3) * 3 + 1;
      return first > 3 ? [monthKey(year, first - 3), monthKey(year, first - 2), monthKey(year, first - 1)] : [];
    }
    case "ytd":
      return [];
  }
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
