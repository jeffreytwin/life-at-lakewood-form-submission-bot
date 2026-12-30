/**
 * The form submissions' and the emails' numbers for the AI
 * Recommendations (Jeff, 2026-12-29): the last four weeks beside the four
 * before. Counts and times only. No client's name, address or message is
 * read here, so none can be sent to Claude.
 */

import { isBusinessHours } from "@/lib/shared/business-hours";
import { supabase } from "@/lib/supabase/client";
import { median } from "./bands";

const DAY_MS = 86_400_000;
export const WINDOW_DAYS = 28;

export interface LeadRow {
  id: string;
  created_at: string;
  routing_status: string;
  form_name: string | null;
  timeline: string | null;
  arrived_during_quiet_hours: boolean | null;
  location: string | null;
}

export interface AttemptRow {
  lead_id: string;
  status: string;
  created_at: string;
  updated_at: string;
  agent: string | null;
}

export interface DraftRow {
  thread_id: string | null;
  status: string;
  created_at: string;
  sent_at: string | null;
  agent_handoff_transferred: boolean | null;
  agent_handoff_transferred_at: string | null;
  /** The agent handed to, when it was */
  agent: string | null;
}

/** An email on a conversation with someone who is a lead in Salesforce. */
export interface MessageRow {
  thread_id: string;
  direction: string;
  received_at: string;
}

export interface FrontLineRows {
  leads: LeadRow[];
  /** When each lead was accepted, from the audit log */
  acceptances: { lead_id: string; created_at: string }[];
  attempts: AttemptRow[];
  drafts: DraftRow[];
  messages: MessageRow[];
}

const tenth = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);
const minutes = (from: string, to: string) => Math.max(0, Date.parse(to) - Date.parse(from)) / 60_000;

/** How many of each, biggest first. */
function tally(values: (string | null)[], none: string): Record<string, number> {
  const counts = new Map<string, number>();
  for (const v of values) {
    const key = v?.trim() || none;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return Object.fromEntries([...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
}

type Within = (iso: string | null) => boolean;

function formFigures(rows: FrontLineRows, within: Within) {
  // As the hub's own counts have it: a test submission isn't one, and bad data is told apart.
  const all = rows.leads.filter((l) => within(l.created_at) && l.routing_status !== "test");
  const real = all.filter((l) => l.routing_status !== "bad_data");
  const acceptedAt = new Map<string, string>();
  for (const a of [...rows.acceptances].sort((x, y) => x.created_at.localeCompare(y.created_at))) {
    if (!acceptedAt.has(a.lead_id)) acceptedAt.set(a.lead_id, a.created_at);
  }
  // Someone who wrote in quiet hours waits for the morning by design, so they are in no time.
  const waits = real.flatMap((l) => {
    const at = acceptedAt.get(l.id);
    return at && !l.arrived_during_quiet_hours ? [minutes(l.created_at, at)] : [];
  });
  const status = (s: string) => real.filter((l) => l.routing_status === s).length;
  const ids = new Set(real.filter((l) => !l.arrived_during_quiet_hours).map((l) => l.id));
  const offers = rows.attempts.filter((a) => ids.has(a.lead_id) && ["accepted", "declined", "timed_out"].includes(a.status));
  const byAgent = new Map<string, AttemptRow[]>();
  for (const o of offers) {
    const name = o.agent ?? "Unknown";
    byAgent.set(name, [...(byAgent.get(name) ?? []), o]);
  }
  const answered = (list: AttemptRow[]) => list.filter((o) => o.status !== "timed_out").map((o) => minutes(o.created_at, o.updated_at));
  return {
    submissions: real.length,
    badDataSubmissions: all.length - real.length,
    acceptedByAnAgent: status("accepted"),
    alreadyOwnedByAnAgent: status("owned_by_other"),
    failedToRoute: status("failed") + status("manual"),
    arrivedInQuietHours: real.filter((l) => l.arrived_during_quiet_hours).length,
    medianMinutesToAcceptance: tenth(median(waits)),
    acceptancesTimed: waits.length,
    bySite: tally(real.map((l) => l.location), "No site"),
    byForm: tally(real.map((l) => l.form_name), "No form name"),
    byTimeline: tally(real.map((l) => l.timeline), "Not asked or not given"),
    offersToAgents: {
      made: offers.length,
      accepted: offers.filter((o) => o.status === "accepted").length,
      declined: offers.filter((o) => o.status === "declined").length,
      timedOutUnanswered: offers.filter((o) => o.status === "timed_out").length,
      byAgent: [...byAgent]
        .map(([agent, list]) => ({
          agent,
          offers: list.length,
          accepted: list.filter((o) => o.status === "accepted").length,
          declined: list.filter((o) => o.status === "declined").length,
          timedOutUnanswered: list.filter((o) => o.status === "timed_out").length,
          medianMinutesToAnswer: tenth(median(answered(list))),
        }))
        .sort((a, b) => b.offers - a.offers || a.agent.localeCompare(b.agent)),
    },
  };
}

function emailFigures(rows: FrontLineRows, within: Within) {
  const inbound = new Map<string, string[]>();
  const outbound = new Map<string, string[]>();
  for (const m of [...rows.messages].sort((a, b) => a.received_at.localeCompare(b.received_at))) {
    const side = m.direction === "inbound" ? inbound : outbound;
    side.set(m.thread_id, [...(side.get(m.thread_id) ?? []), m.received_at]);
  }
  const received = rows.messages.filter((m) => m.direction === "inbound" && within(m.received_at));

  // A conversation with something from the lead in the window: was it written back to, and how soon after their first.
  let conversations = 0;
  const firstReplies: number[] = [];
  for (const [thread, times] of inbound) {
    const first = times.find((t) => within(t));
    if (!first) continue;
    conversations++;
    const reply = (outbound.get(thread) ?? []).find((t) => t > first);
    if (reply) firstReplies.push(minutes(first, reply));
  }

  const sent = rows.drafts.filter((d) => d.status === "sent" && within(d.sent_at));
  // As the Overview page's response time: draft written to sent, for emails that came in business hours.
  const approvals = sent.flatMap((d) => {
    const trigger = d.thread_id ? (inbound.get(d.thread_id) ?? []).filter((t) => t <= d.created_at).pop() : undefined;
    return trigger && isBusinessHours(new Date(trigger)) && d.sent_at! > d.created_at ? [minutes(d.created_at, d.sent_at!)] : [];
  });
  const handoffs = rows.drafts.filter((d) => d.agent_handoff_transferred && within(d.agent_handoff_transferred_at));
  return {
    emailsReceivedFromLeads: received.length,
    conversationsWithLeads: conversations,
    conversationsWrittenBackTo: firstReplies.length,
    medianMinutesToFirstReply: tenth(median(firstReplies)),
    // Whether a draft was edited first is not here: the hub marks every sent email as changed, so it says nothing.
    repliesSentFromHub: sent.length,
    draftsDiscarded: rows.drafts.filter((d) => d.status === "discarded" && within(d.created_at)).length,
    medianMinutesFromDraftToSent: tenth(median(approvals)),
    handoffsToAgents: handoffs.length,
    handoffsByAgent: tally(handoffs.map((d) => d.agent), "Unknown"),
  };
}

/** The two windows of each, from the rows (pure, for the tests). */
export function frontLineFigures(rows: FrontLineRows, now: Date) {
  const edge = (days: number) => now.getTime() - days * DAY_MS;
  const between =
    (from: number, to: number): Within =>
    (iso) =>
      iso !== null && Date.parse(iso) >= from && Date.parse(iso) < to;
  const latest = between(edge(WINDOW_DAYS), now.getTime() + 1);
  const before = between(edge(WINDOW_DAYS * 2), edge(WINDOW_DAYS));
  return {
    formSubmissions: { last28Days: formFigures(rows, latest), the28DaysBefore: formFigures(rows, before) },
    email: { last28Days: emailFigures(rows, latest), the28DaysBefore: emailFigures(rows, before) },
  };
}

export type FrontLineFigures = ReturnType<typeof frontLineFigures>;

const PAGE = 1000;

/** Every row of a query, a page at a time: the database gives a thousand at most, and says nothing of the rest. */
async function everyRow<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw error;
    const got = (data ?? []) as T[];
    rows.push(...got);
    if (got.length < PAGE) return rows;
  }
}

type Named = { name: string } | null;

export async function loadFrontLine(now: Date): Promise<FrontLineFigures> {
  const since = new Date(now.getTime() - WINDOW_DAYS * 2 * DAY_MS).toISOString();
  // A reply sent early in the window can answer an email from before it.
  const earlier = new Date(now.getTime() - (WINDOW_DAYS * 2 + 14) * DAY_MS).toISOString();
  const [leads, acceptances, attempts, drafts, messages] = await Promise.all([
    everyRow<Omit<LeadRow, "location"> & { locations: Named }>((from, to) =>
      supabase
        .from("leads")
        .select("id, created_at, routing_status, form_name, timeline, arrived_during_quiet_hours, locations:location_id(name)")
        .gte("created_at", since)
        .order("id")
        .range(from, to),
    ),
    everyRow<{ lead_id: string; created_at: string }>((from, to) =>
      supabase
        .from("audit_log")
        .select("id, lead_id, created_at")
        .eq("event_type", "accepted")
        .not("lead_id", "is", null)
        .gte("created_at", since)
        .order("id")
        .range(from, to),
    ),
    everyRow<Omit<AttemptRow, "agent"> & { agent: Named }>((from, to) =>
      supabase
        .from("routing_attempts")
        .select("lead_id, status, created_at, updated_at, agent:agents!routing_attempts_agent_id_fkey(name)")
        .gte("created_at", since)
        .order("id")
        .range(from, to),
    ),
    everyRow<Omit<DraftRow, "agent"> & { agent: Named }>((from, to) =>
      supabase
        .from("email_drafts")
        .select(
          "thread_id, status, created_at, sent_at, agent_handoff_transferred, agent_handoff_transferred_at, agent:agents!email_drafts_agent_handoff_id_fkey(name)",
        )
        .eq("is_simulation", false)
        .gte("created_at", earlier)
        .order("id")
        .range(from, to),
    ),
    everyRow<MessageRow>((from, to) =>
      supabase
        .from("email_messages")
        .select("thread_id, direction, received_at, email_threads!inner(salesforce_lead_id)")
        .not("email_threads.salesforce_lead_id", "is", null)
        .gte("received_at", earlier)
        .order("id")
        .range(from, to),
    ),
  ]);
  return frontLineFigures(
    {
      leads: leads.map(({ locations, ...l }) => ({ ...l, location: locations?.name ?? null })),
      acceptances,
      attempts: attempts.map((a) => ({ ...a, agent: a.agent?.name ?? null })),
      drafts: drafts.map((d) => ({ ...d, agent: d.agent?.name ?? null })),
      messages,
    },
    now,
  );
}
