/** The AI Recommendations' rows (Jeff, 2026-12-29): wr_recommendation_runs and wr_recommendations, migration 120. */

import { supabase } from "@/lib/supabase/client";
import type { Recommendation, RecommendationBoard, WrittenRecommendation } from "./recommendations";

/** A run still marked running after this long was cut off: it is counted as failed. */
export const STALE_RUN_MS = 11 * 60_000;
const REMOVED_SHOWN_DAYS = 30;
const DAY_MS = 86_400_000;

const COLUMNS = "id, area, impact, headline, insight, orders, payoff, status, created_at";

type Row = Omit<Recommendation, "createdAt"> & { created_at: string };
const fromRow = ({ created_at, ...r }: Row): Recommendation => ({ ...r, createdAt: created_at });

export type RunTrigger = "weekly" | "manual";

/** Starts a run and gives its id; null when one is already at work. */
export async function startRun(trigger: RunTrigger, now = new Date()): Promise<string | null> {
  const { error: staleError } = await supabase
    .from("wr_recommendation_runs")
    .update({ status: "failed", error: "The last run was cut off before it finished. Try again.", finished_at: now.toISOString() })
    .eq("status", "running")
    .lt("started_at", new Date(now.getTime() - STALE_RUN_MS).toISOString());
  if (staleError) throw staleError;
  const { data, error } = await supabase.from("wr_recommendation_runs").insert({ trigger, status: "running" }).select("id").single();
  // Only one run may be marked running (a unique index): the other one has it.
  if (error?.code === "23505") return null;
  if (error) throw error;
  return data.id as string;
}

/** Writes the run's insights, then lets the last ones nobody kept go. */
export async function finishRun(runId: string, result: { briefing: string; model: string; recommendations: WrittenRecommendation[] }): Promise<void> {
  const { error } = await supabase
    .from("wr_recommendations")
    .insert(result.recommendations.map((r, position) => ({ ...r, position, run_id: runId })));
  if (error) throw error;
  const now = new Date().toISOString();
  const { error: retireError } = await supabase
    .from("wr_recommendations")
    .update({ status: "retired", status_at: now })
    .eq("status", "open")
    .neq("run_id", runId);
  if (retireError) throw retireError;
  const { error: runError } = await supabase
    .from("wr_recommendation_runs")
    .update({ status: "done", briefing: result.briefing, model: result.model, finished_at: now })
    .eq("id", runId);
  if (runError) throw runError;
}

export async function failRun(runId: string, reason: string): Promise<void> {
  const { error } = await supabase
    .from("wr_recommendation_runs")
    .update({ status: "failed", error: reason, finished_at: new Date().toISOString() })
    .eq("id", runId);
  if (error) throw error;
}

/** Whether a weekly run has finished since `since`: the Monday job's later tries stand down. */
export async function weeklyRunDoneSince(since: Date): Promise<boolean> {
  const { count, error } = await supabase
    .from("wr_recommendation_runs")
    .select("id", { count: "exact", head: true })
    .eq("trigger", "weekly")
    .eq("status", "done")
    .gte("started_at", since.toISOString());
  if (error) throw error;
  return (count ?? 0) > 0;
}

async function listByStatus(status: Recommendation["status"]): Promise<Recommendation[]> {
  const { data, error } = await supabase
    .from("wr_recommendations")
    .select(COLUMNS)
    .eq("status", status)
    .order("created_at", { ascending: false })
    .order("position", { ascending: true })
    .limit(100);
  if (error) throw error;
  return ((data ?? []) as Row[]).map(fromRow);
}

async function listRemoved(since: Date): Promise<Recommendation[]> {
  const { data, error } = await supabase
    .from("wr_recommendations")
    .select(COLUMNS)
    .eq("status", "removed")
    .gte("status_at", since.toISOString())
    .order("status_at", { ascending: false })
    .limit(100);
  if (error) throw error;
  return ((data ?? []) as Row[]).map(fromRow);
}

export async function getBoard(now = new Date()): Promise<RecommendationBoard> {
  const run = async (status: "done" | null) => {
    let query = supabase.from("wr_recommendation_runs").select("status, briefing, error, started_at, finished_at");
    if (status) query = query.eq("status", status);
    const { data, error } = await query.order("started_at", { ascending: false }).limit(1);
    if (error) throw error;
    return data?.[0] ?? null;
  };
  const [latest, done, kept, open, removed] = await Promise.all([
    run(null),
    run("done"),
    listByStatus("kept"),
    listByStatus("open"),
    listRemoved(new Date(now.getTime() - REMOVED_SHOWN_DAYS * DAY_MS)),
  ]);
  const cutOff = latest?.status === "running" && now.getTime() - Date.parse(latest.started_at) > STALE_RUN_MS;
  return {
    briefing: done?.briefing ?? null,
    briefedAt: done?.finished_at ?? null,
    running: latest?.status === "running" && !cutOff,
    error: cutOff ? "The last run was cut off before it finished. Try again." : latest?.status === "failed" ? (latest.error ?? "The last run failed.") : null,
    kept,
    open,
    removed,
  };
}

/** What a new run is told of the ones before it, as "headline: orders". */
export async function earlierRecommendations(now = new Date()): Promise<{ kept: string[]; removed: string[]; lastTime: string[] }> {
  const [kept, removed, lastTime] = await Promise.all([
    listByStatus("kept"),
    listRemoved(new Date(now.getTime() - 90 * DAY_MS)),
    listByStatus("open"),
  ]);
  const say = (list: Recommendation[]) => list.slice(0, 30).map((r) => `${r.headline}: ${r.orders}`);
  return { kept: say(kept), removed: say(removed), lastTime: say(lastTime) };
}

/** Keeps, removes or puts back one; false when there is no such one. */
export async function setRecommendationStatus(id: string, status: "open" | "kept" | "removed"): Promise<boolean> {
  const { data, error } = await supabase
    .from("wr_recommendations")
    .update({ status, status_at: new Date().toISOString() })
    .eq("id", id)
    // One the next run has replaced isn't on the page to be acted on.
    .neq("status", "retired")
    .select("id");
  if (error) throw error;
  return (data ?? []).length > 0;
}
