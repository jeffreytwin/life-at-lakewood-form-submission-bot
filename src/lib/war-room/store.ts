/**
 * The War Room's rows (Jeff, 2026-11-07): the year's goals and the to-do
 * list, in wr_goals and wr_tasks (migration 091); and since 2026-12-14 the
 * booked contracts, monthly expenses and feed syncs in wr_contracts,
 * wr_expenses and wr_syncs (migration 099). Expenses come from QuickBooks
 * since 2026-12-15 (migration 102).
 */

import { supabase } from "@/lib/supabase/client";
import type { ExpenseItem } from "./expense-items";
import type { AgentGoal, MonthContract, SetAsideMonth } from "./bands";
import {
  EXPENSE_CATEGORIES,
  GOAL_METRICS,
  type BookedFigures,
  type ExpenseCategory,
  type ExpenseEntry,
  type GoalMetric,
  type GoalTarget,
} from "./metrics";
import type { BookedContract } from "./parse-booked-report";
import type { ScheduledClosing } from "./parse-closing-schedule";

export type TaskPriority = "high" | "medium" | "low";

export interface WarRoomTask {
  id: string;
  title: string;
  dueDate: string | null;
  priority: TaskPriority;
  doneAt: string | null;
  createdAt: string;
}

/** Finished tasks stay on the list this long, struck through. */
const DONE_VISIBLE_DAYS = 14;

interface TaskRow {
  id: string;
  title: string;
  due_date: string | null;
  priority: TaskPriority;
  done_at: string | null;
  created_at: string;
}

const toTask = (r: TaskRow): WarRoomTask => ({
  id: r.id,
  title: r.title,
  dueDate: r.due_date,
  priority: r.priority,
  doneAt: r.done_at,
  createdAt: r.created_at,
});

export async function getGoals(year: number): Promise<GoalTarget[]> {
  const { data, error } = await supabase.from("wr_goals").select("metric, target, stretch_target").eq("year", year);
  if (error) throw error;
  const byMetric = new Map((data ?? []).map((r) => [r.metric as GoalMetric, r]));
  // In metric order; a metric with no row has no goal yet and is left out.
  return GOAL_METRICS.flatMap((metric) => {
    const r = byMetric.get(metric);
    if (!r) return [];
    return [{ metric, target: Number(r.target), stretchTarget: r.stretch_target === null ? null : Number(r.stretch_target) }];
  });
}

/** Replace the year's goals: metrics not in `goals` are cleared. */
export async function saveGoals(year: number, goals: GoalTarget[]): Promise<void> {
  const now = new Date().toISOString();
  if (goals.length > 0) {
    const { error } = await supabase.from("wr_goals").upsert(
      goals.map((g) => ({ year, metric: g.metric, target: g.target, stretch_target: g.stretchTarget, updated_at: now })),
      { onConflict: "year,metric" },
    );
    if (error) throw error;
  }
  const cleared = GOAL_METRICS.filter((m) => !goals.some((g) => g.metric === m));
  if (cleared.length > 0) {
    const { error } = await supabase.from("wr_goals").delete().eq("year", year).in("metric", cleared);
    if (error) throw error;
  }
}

/** Open tasks by due date (undated last), then recently finished ones. */
export async function listTasks(): Promise<WarRoomTask[]> {
  const since = new Date(Date.now() - DONE_VISIBLE_DAYS * 86_400_000).toISOString();
  const [open, done] = await Promise.all([
    supabase
      .from("wr_tasks")
      .select("*")
      .is("done_at", null)
      .order("due_date", { ascending: true, nullsFirst: false })
      .order("created_at", { ascending: true }),
    supabase.from("wr_tasks").select("*").gte("done_at", since).order("done_at", { ascending: false }),
  ]);
  if (open.error) throw open.error;
  if (done.error) throw done.error;
  return [...(open.data ?? []), ...(done.data ?? [])].map(toTask);
}

export async function createTask(t: { title: string; dueDate: string | null; priority: TaskPriority }): Promise<WarRoomTask> {
  const { data, error } = await supabase
    .from("wr_tasks")
    .insert({ title: t.title, due_date: t.dueDate, priority: t.priority })
    .select("*")
    .single();
  if (error) throw error;
  return toTask(data);
}

export async function updateTask(
  id: string,
  change: { done?: boolean; title?: string; dueDate?: string | null; priority?: TaskPriority },
): Promise<WarRoomTask | null> {
  const row: Record<string, unknown> = {};
  if (change.done !== undefined) row.done_at = change.done ? new Date().toISOString() : null;
  if (change.title !== undefined) row.title = change.title;
  if (change.dueDate !== undefined) row.due_date = change.dueDate;
  if (change.priority !== undefined) row.priority = change.priority;
  const { data, error } = await supabase.from("wr_tasks").update(row).eq("id", id).select("*").maybeSingle();
  if (error) throw error;
  return data ? toTask(data) : null;
}

export async function deleteTask(id: string): Promise<boolean> {
  const { data, error } = await supabase.from("wr_tasks").delete().eq("id", id).select("id");
  if (error) throw error;
  return (data ?? []).length > 0;
}

/** UTC instant of midnight Eastern on `date` ("2026-11-07"). */
export function easternMidnight(date: string): string {
  // 05:00 UTC is midnight or 1 a.m. Eastern: before a 2 a.m. clock change,
  // so the offset read there is the one midnight had.
  const probe = new Date(`${date}T05:00:00Z`);
  const offset = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeZoneName: "shortOffset" })
    .formatToParts(probe)
    .find((p) => p.type === "timeZoneName")?.value; // "GMT-5"
  const hours = Number(offset?.replace("GMT", "") || "-5");
  return new Date(Date.parse(`${date}T00:00:00Z`) - hours * 3_600_000).toISOString();
}

/**
 * Form submissions since midnight Eastern, not counting ones marked bad data
 * or ones saved as tests while their location was in testing mode.
 */
export async function countLeadsToday(today: string): Promise<number> {
  const { count, error } = await supabase
    .from("leads")
    .select("id", { count: "exact", head: true })
    .gte("created_at", easternMidnight(today))
    .not("routing_status", "in", "(bad_data,test)");
  if (error) throw error;
  return count ?? 0;
}

// ============================================================
// BOOKED CONTRACTS, EXPENSES AND SYNCS (migration 099)
// ============================================================

/** The Salesforce booked commission report's feed in wr_syncs. */
export const BOOKED_FEED = "booked_contracts";

export interface FeedSync {
  /** Last successful sync; null if there has never been one */
  syncedAt: string | null;
  rowCount: number | null;
  /** Why the last attempt failed; cleared by the next success */
  error: string | null;
}

export async function getSync(feed: string): Promise<FeedSync | null> {
  const { data, error } = await supabase.from("wr_syncs").select("synced_at, row_count, error").eq("feed", feed).maybeSingle();
  if (error) throw error;
  return data ? { syncedAt: data.synced_at, rowCount: data.row_count, error: data.error } : null;
}

/** A failed sync: the error is kept, and the last good sync's time stays. */
export async function recordSyncError(feed: string, message: string): Promise<void> {
  const { error } = await supabase.from("wr_syncs").upsert({ feed, error: message }, { onConflict: "feed" });
  if (error) throw error;
}

export async function recordSyncSuccess(feed: string, rowCount: number): Promise<void> {
  const { error } = await supabase
    .from("wr_syncs")
    .upsert({ feed, synced_at: new Date().toISOString(), row_count: rowCount, error: null }, { onConflict: "feed" });
  if (error) throw error;
}

/**
 * The Salesforce reports the hub asks the relay Zap for by an id kept in
 * system_settings rather than written in relay.ts:
 * - `booked`: the booked commission report (migration 110), learned from
 *   the report itself each time it comes through;
 * - `allTimeCloseRate`: the copy of the close rate report with its dates
 *   set to All Time (migration 111), once there is one.
 * Each is null until then.
 */
export interface SavedReportIds {
  booked: string | null;
  allTimeCloseRate: string | null;
}

export async function getSavedReportIds(): Promise<SavedReportIds> {
  const { data, error } = await supabase
    .from("system_settings")
    .select("wr_booked_report_id, wr_all_time_close_rate_report_id")
    .eq("id", 1)
    .maybeSingle();
  if (error) throw error;
  return {
    booked: (data?.wr_booked_report_id as string | null) ?? null,
    allTimeCloseRate: (data?.wr_all_time_close_rate_report_id as string | null) ?? null,
  };
}

export async function saveBookedReportId(reportId: string): Promise<void> {
  const { error } = await supabase.from("system_settings").update({ wr_booked_report_id: reportId }).eq("id", 1);
  if (error) throw error;
}

/** The overall close rates' feed in wr_syncs (webhooks/war-room/close-rates). */
export const ALL_TIME_CLOSE_RATE_FEED = "close_rate_all_time";

/**
 * Each agent's overall close rate, by Salesforce user id. Only agents the
 * hub already has are touched; how many were is returned.
 */
export async function saveAllTimeCloseRates(rates: { salesforceUserId: string; rate: number }[]): Promise<number> {
  let updated = 0;
  for (const r of rates) {
    const { data, error } = await supabase
      .from("agents")
      .update({ close_rate_all_time: r.rate })
      .eq("salesforce_user_id", r.salesforceUserId)
      .select("id");
    if (error) throw error;
    updated += (data ?? []).length;
  }
  return updated;
}

/**
 * Which agents to mark as on the close rate report and which as off it,
 * given the Salesforce user ids the report named: every agent with one of
 * those ids is on, every other agent with a Salesforce user id is off, and
 * an agent with none (the frontlines bot) is left alone. Only the ones
 * whose mark would change are returned.
 */
export function closeRateReportMarks(
  agents: { id: string; salesforceUserId: string | null; onCloseRateReport: boolean | null }[],
  namedIds: string[],
): { on: string[]; off: string[] } {
  const named = new Set(namedIds);
  const marks = { on: [] as string[], off: [] as string[] };
  for (const a of agents) {
    if (!a.salesforceUserId) continue;
    const on = named.has(a.salesforceUserId);
    if (a.onCloseRateReport !== on) (on ? marks.on : marks.off).push(a.id);
  }
  return marks;
}

/**
 * Marks who is on the close rate report after it has come through
 * (webhooks/close-rates): the War Room leaves off its Agent Performance
 * table anyone who isn't (Jeff, 2026-12-29). A report that names nobody
 * marks nobody: that is a report gone wrong, not a team gone.
 */
export async function markCloseRateReport(namedIds: string[]): Promise<{ on: number; off: number }> {
  if (namedIds.length === 0) return { on: 0, off: 0 };
  const { data, error } = await supabase.from("agents").select("id, salesforce_user_id, on_close_rate_report");
  if (error) throw error;
  const marks = closeRateReportMarks(
    (data ?? []).map((r) => ({
      id: r.id as string,
      salesforceUserId: (r.salesforce_user_id as string | null) ?? null,
      onCloseRateReport: typeof r.on_close_rate_report === "boolean" ? r.on_close_rate_report : null,
    })),
    namedIds,
  );
  for (const [ids, on] of [[marks.on, true], [marks.off, false]] as const) {
    if (ids.length === 0) continue;
    const { error: failed } = await supabase.from("agents").update({ on_close_rate_report: on }).in("id", ids);
    if (failed) throw failed;
  }
  return { on: marks.on.length, off: marks.off.length };
}

// A year's contracts run to a few hundred rows, well inside the API's
// 1,000-row page; .range asks for more in case that grows.
const MAX_ROWS = 5000;

/** How many contracts are held for these months. */
export async function countContracts(months: string[]): Promise<number> {
  if (months.length === 0) return 0;
  const { count, error } = await supabase
    .from("wr_contracts")
    .select("salesforce_opportunity_id", { count: "exact", head: true })
    .in("contract_month", months);
  if (error) throw error;
  return count ?? 0;
}

/**
 * The report is the whole picture for its months: its contracts are
 * written, then any other contract held for those months (one whose
 * executed date moved out, or that was deleted) is dropped. Written before
 * dropping, so a failure partway leaves extra rows, never missing ones.
 */
export async function replaceContracts(months: string[], rows: BookedContract[]): Promise<{ removed: number }> {
  const syncedAt = new Date().toISOString();
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await supabase
      .from("wr_contracts")
      .upsert(
        rows.slice(i, i + 500).map((r) => ({ ...r, synced_at: syncedAt })),
        { onConflict: "salesforce_opportunity_id" },
      );
    if (error) throw error;
  }
  if (months.length === 0) return { removed: 0 };
  const { data, error } = await supabase
    .from("wr_contracts")
    .select("salesforce_opportunity_id")
    .in("contract_month", months)
    .range(0, MAX_ROWS - 1);
  if (error) throw error;
  const keep = new Set(rows.map((r) => r.salesforce_opportunity_id));
  const stale = (data ?? []).map((r) => r.salesforce_opportunity_id as string).filter((id) => !keep.has(id));
  for (let i = 0; i < stale.length; i += 200) {
    const { error: deleteError } = await supabase
      .from("wr_contracts")
      .delete()
      .in("salesforce_opportunity_id", stale.slice(i, i + 200));
    if (deleteError) throw deleteError;
  }
  return { removed: stale.length };
}

interface ContractRow {
  contract_month: string;
  closing_date: string | null;
  estimated_close_date?: string | null;
  stage: string | null;
  lead_source: string | null;
  owner_name: string | null;
  revenue: number | string | null;
  owner_commission: number | string;
  offering_amount: number | string | null;
  agent_commission: number | string | null;
}

/** A NUMERIC column as a number; null when it is empty. */
const amount = (v: number | string | null): number | null => (v === null || !Number.isFinite(Number(v)) ? null : Number(v));

const toFigures = (r: ContractRow): BookedFigures => ({
  contractMonth: r.contract_month,
  closingDate: r.closing_date,
  estimatedCloseDate: r.estimated_close_date ?? null,
  stage: r.stage,
  leadSource: r.lead_source,
  ownerName: r.owner_name,
  revenue: Number(r.revenue) || 0,
  ownerCommission: Number(r.owner_commission) || 0,
  offeringAmount: amount(r.offering_amount),
  agentCommission: amount(r.agent_commission),
});

/**
 * The contracts booked in `months` ("2026-11"), newest month first and the
 * biggest share to the business first within a month: what is behind a
 * month of the chart, or an agent's line on the Agent Performance table.
 */
export async function listMonthContracts(months: string[]): Promise<MonthContract[]> {
  if (months.length === 0) return [];
  const { data, error } = await supabase
    .from("wr_contracts")
    .select(
      "salesforce_opportunity_id, contract_month, opportunity_name, account_name, owner_name, lead_source, stage, closing_date, offering_amount, revenue, owner_commission, agent_commission",
    )
    .in("contract_month", months)
    .order("contract_month", { ascending: false })
    .order("owner_commission", { ascending: false })
    .range(0, MAX_ROWS - 1);
  if (error) throw error;
  return (data ?? []).map((r) => ({
    id: r.salesforce_opportunity_id,
    month: r.contract_month,
    client: r.account_name,
    opportunity: r.opportunity_name,
    agent: r.owner_name,
    site: r.lead_source,
    stage: r.stage,
    closingDate: r.closing_date,
    dealSize: amount(r.offering_amount),
    preSplit: Number(r.revenue) || 0,
    postSplit: Number(r.owner_commission) || 0,
    agentCommission: amount(r.agent_commission),
  }));
}

/**
 * A filter for the contracts expected to close from `from` through
 * `through` ("2026-01-01"): by Estimated Close Date, and by Closing Date
 * for a contract without one (metrics.ts, expectedCloseDate).
 */
const expectedBetween = (from: string, through: string) =>
  `and(estimated_close_date.gte.${from},estimated_close_date.lte.${through}),` +
  `and(estimated_close_date.is.null,closing_date.gte.${from},closing_date.lte.${through})`;

/**
 * The closings expected in `months`, soonest first: the Commission Check
 * Schedule's, which are what is behind a month's income, closed and still
 * to come (metrics.ts, closingsOutlook; listClosings below).
 */
export async function listMonthClosings(months: string[]): Promise<MonthContract[]> {
  if (months.length === 0) return [];
  const sorted = [...months].sort();
  const [y, m] = sorted[sorted.length - 1].split("-").map(Number);
  const lastDay = `${sorted[sorted.length - 1]}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
  const columns =
    "salesforce_opportunity_id, opportunity_name, account_name, owner_name, lead_source, stage, closing_date, estimated_close_date, offering_amount, revenue, owner_commission, agent_commission";
  type Row = {
    salesforce_opportunity_id: string;
    opportunity_name: string | null;
    account_name: string | null;
    owner_name: string | null;
    lead_source: string | null;
    stage: string | null;
    closing_date: string | null;
    estimated_close_date: string | null;
    offering_amount: number | string | null;
    revenue: number | string | null;
    owner_commission: number | string;
    agent_commission: number | string | null;
  };
  const closing = (r: Row): MonthContract => ({
    id: r.salesforce_opportunity_id,
    // The schedule doesn't say when a contract was signed.
    month: "",
    client: r.account_name,
    opportunity: r.opportunity_name,
    agent: r.owner_name,
    site: r.lead_source,
    stage: r.stage,
    closingDate: r.closing_date,
    estimatedCloseDate: r.estimated_close_date,
    dealSize: amount(r.offering_amount),
    preSplit: Number(r.revenue) || 0,
    postSplit: Number(r.owner_commission) || 0,
    agentCommission: amount(r.agent_commission),
  });
  const { data, error } = await supabase
    .from("wr_closings")
    .select(columns)
    .or(expectedBetween(`${sorted[0]}-01`, lastDay))
    .range(0, MAX_ROWS - 1);
  if (error) throw error;
  const due = (c: MonthContract) => c.estimatedCloseDate ?? c.closingDate ?? "";
  return ((data ?? []) as unknown as Row[])
    .map(closing)
    .filter((c) => months.includes(due(c).slice(0, 7)))
    .sort((a, b) => due(a).localeCompare(due(b)) || b.postSplit - a.postSplit);
}

const CONTRACT_COLUMNS =
  "salesforce_opportunity_id, contract_month, closing_date, estimated_close_date, stage, lead_source, owner_name, revenue, owner_commission, offering_amount, agent_commission";

/**
 * The closings expected from `from` through `through` ("2026-01-01"):
 * what the War Room's income is read from, closed and still to come, this
 * year's and next year's. They are the Commission Check Schedule's and no
 * other report's (Jeff, 2026-12-29: one report for realized income and
 * upcoming realized income, one for booked commissions), so a closing the
 * schedule doesn't list isn't counted, whatever the booked report says of
 * it. Null until the schedule has come through once: income isn't known
 * then, which is not the same as none.
 */
export async function listClosings(from: string, through: string): Promise<BookedFigures[] | null> {
  const [sync, closings] = await Promise.all([
    getSync(CLOSINGS_FEED),
    supabase.from("wr_closings").select(CLOSING_COLUMNS).or(expectedBetween(from, through)).range(0, MAX_ROWS - 1),
  ]);
  if (closings.error) throw closings.error;
  if (!sync?.syncedAt) return null;
  // The schedule doesn't say when a contract was signed, and income doesn't go by it.
  return ((closings.data ?? []) as Omit<ContractRow, "contract_month">[]).map((r) => toFigures({ ...r, contract_month: "" }));
}

// ============================================================
// THE COMMISSION CHECK SCHEDULE'S CLOSINGS (migration 118)
// ============================================================

/** The Commission Check Schedule report's feed in wr_syncs. */
export const CLOSINGS_FEED = "closing_schedule";

const CLOSING_COLUMNS =
  "salesforce_opportunity_id, closing_date, estimated_close_date, stage, lead_source, owner_name, revenue, owner_commission, offering_amount, agent_commission";

/** How many of the schedule's closings are held for these dates. */
export async function countScheduledClosings(window: { from: string; to: string }): Promise<number> {
  const { count, error } = await supabase
    .from("wr_closings")
    .select("salesforce_opportunity_id", { count: "exact", head: true })
    .or(expectedBetween(window.from, window.to));
  if (error) throw error;
  return count ?? 0;
}

/**
 * The report is the whole picture for the dates it covers: its closings
 * are written, then any other held for those dates (one whose date moved
 * out of them, or that fell through) is dropped. A closing outside them
 * is left as it was. Written before dropping, so a failure partway leaves
 * extra rows, never missing ones.
 */
export async function replaceScheduledClosings(
  window: { from: string; to: string } | null,
  rows: ScheduledClosing[],
): Promise<{ removed: number }> {
  const syncedAt = new Date().toISOString();
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await supabase
      .from("wr_closings")
      .upsert(
        rows.slice(i, i + 500).map((r) => ({ ...r, synced_at: syncedAt })),
        { onConflict: "salesforce_opportunity_id" },
      );
    if (error) throw error;
  }
  if (!window) return { removed: 0 };
  const { data, error } = await supabase
    .from("wr_closings")
    .select("salesforce_opportunity_id")
    .or(expectedBetween(window.from, window.to))
    .range(0, MAX_ROWS - 1);
  if (error) throw error;
  const keep = new Set(rows.map((r) => r.salesforce_opportunity_id));
  const stale = (data ?? []).map((r) => r.salesforce_opportunity_id as string).filter((id) => !keep.has(id));
  for (let i = 0; i < stale.length; i += 200) {
    const { error: deleteError } = await supabase.from("wr_closings").delete().in("salesforce_opportunity_id", stale.slice(i, i + 200));
    if (deleteError) throw deleteError;
  }
  return { removed: stale.length };
}

/** Contracts booked in `year`, and any others that closed in it. */
export async function listContracts(year: number): Promise<BookedFigures[]> {
  const [booked, closed] = await Promise.all([
    supabase
      .from("wr_contracts")
      .select(CONTRACT_COLUMNS)
      .gte("contract_month", `${year}-01`)
      .lte("contract_month", `${year}-12`)
      .range(0, MAX_ROWS - 1),
    supabase
      .from("wr_contracts")
      .select(CONTRACT_COLUMNS)
      .gte("closing_date", `${year}-01-01`)
      .lte("closing_date", `${year}-12-31`)
      .range(0, MAX_ROWS - 1),
  ]);
  if (booked.error) throw booked.error;
  if (closed.error) throw closed.error;
  const byId = new Map<string, ContractRow>();
  for (const r of [...(booked.data ?? []), ...(closed.data ?? [])]) byId.set(r.salesforce_opportunity_id, r);
  return [...byId.values()].map(toFigures);
}

/** An agent as the Agents page has them, for the Agent Performance table. */
export interface RosterAgent {
  name: string;
  isActive: boolean;
  /** The bot that holds unassigned leads: not a salesperson */
  isFrontlines: boolean;
  salesforceUserId: string | null;
  /** The day they started (migration 109); null until entered */
  startDate: string | null;
  /** Their picture, small; null with none uploaded */
  photo: string | null;
  /** Salesforce's close rate over the last twelve months, 0–1 */
  closeRate12m: number;
  /** Salesforce's close rate over all time, 0–1; 0 until that report is connected */
  closeRateAllTime: number;
  /**
   * On Salesforce's Close Rate (Trailing 12 Months) report the last time
   * it came through (migration 119). Null is not known: no Salesforce
   * user id, or the report hasn't spoken for them yet.
   */
  onCloseRateReport: boolean | null;
}

/** Every agent in the hub, the frontlines bot included. */
export async function listAgentRoster(): Promise<RosterAgent[]> {
  const { data, error } = await supabase
    .from("agents")
    .select(
      "name, is_active, is_frontlines, salesforce_user_id, start_date, photo_url, photo_thumb_url, close_rate_trailing_12m, close_rate_all_time, on_close_rate_report",
    );
  if (error) throw error;
  return (data ?? []).map((r) => ({
    onCloseRateReport: typeof r.on_close_rate_report === "boolean" ? r.on_close_rate_report : null,
    name: r.name,
    isActive: r.is_active,
    isFrontlines: r.is_frontlines,
    salesforceUserId: r.salesforce_user_id,
    startDate: r.start_date,
    photo: r.photo_thumb_url ?? r.photo_url ?? null,
    closeRate12m: Number(r.close_rate_trailing_12m) || 0,
    closeRateAllTime: Number(r.close_rate_all_time) || 0,
  }));
}

/** The lower-case, letters-only name a goal is kept under (bands.ts, personKey). */
const goalKey = (name: string) => name.toLowerCase().replace(/[^a-z]/g, "");

/** Each salesperson's goal for the year: a number of contracts, or a commission-to-agent amount (migrations 111, 112). */
export async function listAgentGoals(year: number): Promise<AgentGoal[]> {
  const { data, error } = await supabase.from("wr_agent_goals").select("name, contracts, commission").eq("year", year);
  if (error) throw error;
  return (data ?? []).flatMap((r): AgentGoal[] => {
    const commission = r.commission === null || r.commission === undefined ? null : Number(r.commission);
    if (commission !== null && commission > 0) return [{ name: r.name, kind: "commission", target: commission }];
    const contracts = Number(r.contracts);
    return contracts > 0 ? [{ name: r.name, kind: "contracts", target: contracts }] : [];
  });
}

/** Replace the year's goals: anyone not in `goals` has theirs cleared. */
export async function saveAgentGoals(year: number, goals: AgentGoal[]): Promise<void> {
  const now = new Date().toISOString();
  // Both columns every time: a goal that changes kind leaves nothing of the old one behind.
  const rows = goals.map((g) => ({
    year,
    person_key: goalKey(g.name),
    name: g.name,
    contracts: g.kind === "contracts" ? g.target : null,
    commission: g.kind === "commission" ? g.target : null,
    updated_at: now,
  }));
  if (rows.length > 0) {
    const { error } = await supabase.from("wr_agent_goals").upsert(rows, { onConflict: "year,person_key" });
    if (error) throw error;
  }
  const { data, error } = await supabase.from("wr_agent_goals").select("person_key").eq("year", year);
  if (error) throw error;
  const keep = new Set(rows.map((r) => r.person_key));
  const cleared = (data ?? []).map((r) => r.person_key as string).filter((k) => !keep.has(k));
  if (cleared.length > 0) {
    const { error: deleteError } = await supabase.from("wr_agent_goals").delete().eq("year", year).in("person_key", cleared);
    if (deleteError) throw deleteError;
  }
}

/** The year's expenses, every month and category entered. */
export async function listExpenses(year: number): Promise<ExpenseEntry[]> {
  const { data, error } = await supabase
    .from("wr_expenses")
    .select("month, category, amount")
    .gte("month", `${year}-01`)
    .lte("month", `${year}-12`);
  if (error) throw error;
  return (data ?? []).map((r) => ({ month: r.month, category: r.category as ExpenseCategory, amount: Number(r.amount) }));
}

/**
 * Replace a month's expenses: a category given a number is saved, one
 * left null or out is cleared. A month with nothing entered has no rows,
 * which is how the page knows how far expenses go.
 */
export async function saveExpenses(month: string, amounts: Partial<Record<ExpenseCategory, number | null>>): Promise<void> {
  const now = new Date().toISOString();
  const entered = EXPENSE_CATEGORIES.filter((c) => typeof amounts[c] === "number");
  if (entered.length > 0) {
    const { error } = await supabase.from("wr_expenses").upsert(
      entered.map((category) => ({ month, category, amount: amounts[category], source: "manual", updated_at: now })),
      { onConflict: "month,category" },
    );
    if (error) throw error;
  }
  const cleared = EXPENSE_CATEGORIES.filter((c) => !entered.includes(c));
  if (cleared.length > 0) {
    const { error } = await supabase.from("wr_expenses").delete().eq("month", month).in("category", cleared);
    if (error) throw error;
  }
}

/** QuickBooks' Profit and Loss feed in wr_syncs. */
export const EXPENSES_FEED = "quickbooks_expenses";

/** How many QuickBooks amounts are held for these months. */
export async function countQuickbooksExpenses(months: string[]): Promise<number> {
  if (months.length === 0) return 0;
  const { count, error } = await supabase
    .from("wr_expenses")
    .select("month", { count: "exact", head: true })
    .in("month", months)
    .eq("source", "quickbooks");
  if (error) throw error;
  return count ?? 0;
}

/**
 * QuickBooks is the whole picture for the months it has spending in: its
 * amounts are written, then anything else held for those months (a
 * category QuickBooks no longer has anything in, or a figure typed in or
 * brought over from the old sheet) is dropped. For a month of the report
 * with nothing in QuickBooks yet, only an earlier QuickBooks amount is
 * dropped: a figure typed in ahead of the books stays. Written before
 * dropping, so a failure partway leaves extra rows, never missing ones.
 */
export async function replaceQuickbooksExpenses(months: string[], rows: ExpenseEntry[]): Promise<{ removed: number }> {
  const now = new Date().toISOString();
  if (rows.length > 0) {
    const { error } = await supabase.from("wr_expenses").upsert(
      rows.map((r) => ({ month: r.month, category: r.category, amount: r.amount, source: "quickbooks", updated_at: now })),
      { onConflict: "month,category" },
    );
    if (error) throw error;
  }
  if (months.length === 0) return { removed: 0 };
  const { data, error } = await supabase.from("wr_expenses").select("month, category, source").in("month", months);
  if (error) throw error;
  const keep = new Set(rows.map((r) => `${r.month}|${r.category}`));
  const covered = new Set(rows.map((r) => r.month));
  const stale = new Map<string, string[]>();
  for (const r of data ?? []) {
    if (keep.has(`${r.month}|${r.category}`)) continue;
    if (!covered.has(r.month) && r.source !== "quickbooks") continue;
    stale.set(r.month, [...(stale.get(r.month) ?? []), r.category]);
  }
  let removed = 0;
  for (const [month, categories] of stale) {
    const { error: deleteError } = await supabase.from("wr_expenses").delete().eq("month", month).in("category", categories);
    if (deleteError) throw deleteError;
    removed += categories.length;
  }
  return { removed };
}

// ============================================================
// AD SPEND FROM THE AD PLATFORMS (migrations 103, 105)
// ============================================================

/** The ad platforms spend is kept for. */
export const AD_SOURCES = ["google_ads", "meta_ads", "microsoft_ads"] as const;
export type AdSource = (typeof AD_SOURCES)[number];

export const AD_SOURCE_LABELS: Record<AdSource, string> = {
  google_ads: "Google Ads",
  meta_ads: "Meta Ads",
  microsoft_ads: "Microsoft Ads",
};

/** An ad account's feed in wr_syncs: "ad_spend:google_ads:Life At Lakewood". */
export const adSpendFeed = (source: AdSource, account: string) => `ad_spend:${source}:${account}`;

export interface AdSpendMonth {
  /** "2026-10" */
  month: string;
  /** Dollars across the ad accounts counted, to date for the month in progress */
  cost: number;
}

/** One ad account's spend for a month, as its platform reports it. */
export interface AdSpendRow {
  source: AdSource;
  /** The ad account, named for its site ("Life At Lakewood") */
  account: string;
  month: string;
  cost: number;
  syncedAt: string;
}

/**
 * An account's months as they are sent: every month named is written, and
 * a month held for the account inside the same span and not named (nothing
 * spent) is dropped.
 */
export async function replaceAdSpend(
  source: AdSource,
  account: string,
  rows: { month: string; cost: number }[],
): Promise<void> {
  if (rows.length === 0) return;
  const now = new Date().toISOString();
  const { error } = await supabase.from("wr_ad_spend").upsert(
    rows.map((r) => ({ source, account, month: r.month, cost: r.cost, synced_at: now })),
    { onConflict: "source,account,month" },
  );
  if (error) throw error;
  const months = rows.map((r) => r.month).sort();
  const { error: deleteError } = await supabase
    .from("wr_ad_spend")
    .delete()
    .eq("source", source)
    .eq("account", account)
    .gte("month", months[0])
    .lte("month", months[months.length - 1])
    .not("month", "in", `(${months.join(",")})`);
  if (deleteError) throw deleteError;
}

/** Every account's spend by month from `from` ("2025-01") on. */
export async function listAdSpendRows(from: string): Promise<AdSpendRow[]> {
  const { data, error } = await supabase
    .from("wr_ad_spend")
    .select("source, account, month, cost, synced_at")
    .gte("month", from)
    .range(0, MAX_ROWS - 1);
  if (error) throw error;
  return (data ?? []).map((r) => ({
    source: r.source as AdSource,
    account: r.account,
    month: r.month,
    cost: Number(r.cost),
    syncedAt: r.synced_at,
  }));
}

/** An ad account silent for longer than this leaves the month in progress untrusted. */
const AD_SPEND_FRESH_HOURS = 72;

/** When each platform's least recently heard-from account last reported. */
export function adSourceSyncs(rows: AdSpendRow[]): { source: AdSource; syncedAt: string }[] {
  const latestByAccount = new Map<string, { source: AdSource; syncedAt: string }>();
  for (const r of rows) {
    const key = `${r.source}|${r.account}`;
    const held = latestByAccount.get(key);
    if (!held || Date.parse(r.syncedAt) > Date.parse(held.syncedAt)) latestByAccount.set(key, { source: r.source, syncedAt: r.syncedAt });
  }
  const oldest = new Map<AdSource, string>();
  for (const { source, syncedAt } of latestByAccount.values()) {
    const held = oldest.get(source);
    if (!held || Date.parse(syncedAt) < Date.parse(held)) oldest.set(source, syncedAt);
  }
  return AD_SOURCES.flatMap((source) => (oldest.has(source) ? [{ source, syncedAt: oldest.get(source)! }] : []));
}

/**
 * The month-by-month ad spend projectExpenses goes by. A platform whose
 * accounts have all reported lately counts in full, the month in progress
 * included. One that has gone quiet (Meta, read by hand now and then) is
 * left out of every month, so its spend sits with "the rest of marketing"
 * on both sides of the sum and the month in progress doesn't read low.
 * With no platform current, all are counted and the month in progress is
 * not trusted.
 */
export function adSpendForRows(rows: AdSpendRow[], now: Date): { adSpend: AdSpendMonth[]; adSpendCurrent: boolean } {
  const fresh = new Set(
    adSourceSyncs(rows)
      .filter((s) => now.getTime() - Date.parse(s.syncedAt) <= AD_SPEND_FRESH_HOURS * 3_600_000)
      .map((s) => s.source),
  );
  const counted = fresh.size > 0 ? rows.filter((r) => fresh.has(r.source)) : rows;
  const byMonth = new Map<string, number>();
  for (const r of counted) byMonth.set(r.month, (byMonth.get(r.month) ?? 0) + r.cost);
  return {
    adSpend: [...byMonth.entries()].map(([month, cost]) => ({ month, cost })).sort((a, b) => a.month.localeCompare(b.month)),
    adSpendCurrent: fresh.size > 0,
  };
}

/**
 * What projectExpenses needs of the ad spend, from January of last year.
 * Nothing at all (and no error) when the spend can't be read: the
 * estimates then fall back to the usual figures.
 */
export async function adSpendForEstimates(
  year: number,
  now: Date,
): Promise<{ adSpend: AdSpendMonth[]; adSpendCurrent: boolean }> {
  try {
    return adSpendForRows(await listAdSpendRows(`${year - 1}-01`), now);
  } catch {
    return { adSpend: [], adSpendCurrent: false };
  }
}

// ============================================================
// THE HUB'S OWN SIGN-IN TO GOOGLE ADS (migration 117)
// ============================================================

/** The hub's pull of Google Ads spend, as a whole, in wr_syncs; each site's part is its adSpendFeed. */
export const GOOGLE_ADS_FEED = "google_ads_pull";

/** The refresh token of the hub's sign-in to Google Ads; null until someone has connected it. */
export async function getGoogleAdsRefreshToken(): Promise<string | null> {
  const { data, error } = await supabase.from("wr_google_ads_connection").select("refresh_token").eq("id", 1).maybeSingle();
  if (error) throw error;
  return (data?.refresh_token as string | null) ?? null;
}

/** Keeps a new sign-in, in place of any before it. */
export async function saveGoogleAdsRefreshToken(refreshToken: string): Promise<void> {
  const { error } = await supabase
    .from("wr_google_ads_connection")
    .upsert({ id: 1, refresh_token: refreshToken, connected_at: new Date().toISOString() }, { onConflict: "id" });
  if (error) throw error;
}

// ============================================================
// INCOME FROM QUICKBOOKS (migration 104)
// ============================================================

export interface IncomeMonth {
  /** "2026-10" */
  month: string;
  /** Dollars of income QuickBooks has for the month */
  amount: number;
}

/** The report's income for its months: written, and a month of the report with none left is dropped. */
export async function replaceIncome(months: string[], rows: IncomeMonth[]): Promise<void> {
  const now = new Date().toISOString();
  if (rows.length > 0) {
    const { error } = await supabase
      .from("wr_income")
      .upsert(rows.map((r) => ({ month: r.month, amount: r.amount, source: "quickbooks", updated_at: now })), { onConflict: "month" });
    if (error) throw error;
  }
  const gone = months.filter((m) => !rows.some((r) => r.month === m));
  if (gone.length > 0) {
    const { error } = await supabase.from("wr_income").delete().in("month", gone);
    if (error) throw error;
  }
}

// QuickBooks' income is still kept as each pull sends it, and is not read:
// the War Room's revenue is Salesforce's alone (Jeff, 2026-12-29).

// ============================================================
// SET ASIDE: GIVING, TAXES, DISTRIBUTIONS (migration 106)
// ============================================================

/** The pull's set-aside amounts for its months: written, and one of those months' amounts no longer in it is dropped. */
export async function replaceSetAside(months: string[], rows: SetAsideMonth[]): Promise<void> {
  const now = new Date().toISOString();
  if (rows.length > 0) {
    const { error } = await supabase
      .from("wr_set_aside")
      .upsert(rows.map((r) => ({ month: r.month, kind: r.kind, amount: r.amount, source: "quickbooks", updated_at: now })), {
        onConflict: "month,kind",
      });
    if (error) throw error;
  }
  if (months.length === 0) return;
  const { data, error } = await supabase.from("wr_set_aside").select("month, kind").in("month", months);
  if (error) throw error;
  const keep = new Set(rows.map((r) => `${r.month}|${r.kind}`));
  for (const gone of (data ?? []).filter((r) => !keep.has(`${r.month}|${r.kind}`))) {
    const { error: failed } = await supabase.from("wr_set_aside").delete().eq("month", gone.month).eq("kind", gone.kind);
    if (failed) throw failed;
  }
}

/** The year's set-aside amounts by month; empty (and no error) when they can't be read, so the page still loads. */
export async function listSetAside(year: number): Promise<SetAsideMonth[]> {
  try {
    const { data, error } = await supabase
      .from("wr_set_aside")
      .select("month, kind, amount")
      .gte("month", `${year}-01`)
      .lte("month", `${year}-12`);
    if (error) throw error;
    return (data ?? []).map((r) => ({ month: r.month, kind: r.kind as SetAsideMonth["kind"], amount: Number(r.amount) }));
  } catch {
    return [];
  }
}

// ============================================================
// THE ENTRIES BEHIND EACH EXPENSE LINE (migration 108)
// ============================================================

/** The pull's entries for its months: those months' old entries go, then the new ones are written. */
export async function replaceExpenseItems(months: string[], items: ExpenseItem[]): Promise<void> {
  if (months.length === 0) return;
  const { error: cleared } = await supabase.from("wr_expense_items").delete().in("month", months);
  if (cleared) throw cleared;
  const now = new Date().toISOString();
  for (let i = 0; i < items.length; i += 500) {
    const { error } = await supabase.from("wr_expense_items").insert(
      items.slice(i, i + 500).map((it) => ({
        month: it.month,
        date: it.date,
        line: it.line,
        payee: it.payee,
        memo: it.memo,
        account: it.account,
        amount: it.amount,
        updated_at: now,
      })),
    );
    if (error) throw error;
  }
}

/** One line's entries over `months`, newest first. */
export async function listExpenseItems(line: string, months: string[]): Promise<ExpenseItem[]> {
  if (months.length === 0) return [];
  const items: ExpenseItem[] = [];
  // Read a page at a time: a year of ad charges runs past one page.
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from("wr_expense_items")
      .select("month, date, line, payee, memo, account, amount")
      .eq("line", line)
      .in("month", months)
      .order("date", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + 999);
    if (error) throw error;
    for (const r of data ?? []) {
      items.push({ month: r.month, date: r.date, line: r.line as ExpenseItem["line"], payee: r.payee, memo: r.memo, account: r.account, amount: Number(r.amount) });
    }
    if (!data || data.length < 1000) break;
  }
  return items;
}
