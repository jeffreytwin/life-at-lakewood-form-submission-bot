import { supabase } from "@/lib/supabase/client";
import { getTwilioClient, getTwilioPhoneNumber } from "@/lib/twilio/client";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import {
  DEFAULT_CLIENT_TEXT,
  DEFAULT_INSTRUCTIONS_TEXT,
  DEFAULT_PHONE_TEXT,
  GIVE_UP_DAYS_AFTER_CLOSING,
  NO_FOLLOW_UPS,
  canFollowUp,
  canGoManual,
  formatPhone,
  tallyFollowUps,
  type FollowUps,
  askText,
  clientName,
  etDate,
  etHour,
  firstName,
  nextStep,
  reminderText,
  renderTemplate,
  type ReviewRequestRow,
  type RowContext,
} from "./logic";

/** Texts go out between 9am and 7pm Eastern, whenever the cron fires. */
const SEND_FROM_HOUR = 9;
const SEND_UNTIL_HOUR = 19;

export interface ReviewSettings {
  reviews_enabled: boolean;
  review_instructions_text: string | null;
  review_client_text: string | null;
  review_phone_text: string | null;
  /** Owners, by name, whose closings are left out without a flag. */
  review_skip_owners: string[];
}

export async function getReviewSettings(): Promise<ReviewSettings> {
  const { data, error } = await supabase
    .from("system_settings")
    .select(
      "reviews_enabled, review_instructions_text, review_client_text, review_phone_text, review_skip_owners"
    )
    .eq("id", 1)
    .single();
  if (error) throw error;
  return { ...data, review_skip_owners: data.review_skip_owners ?? [] } as ReviewSettings;
}

export interface ReviewLocation {
  id: string;
  name: string;
  review_link: string | null;
}

export interface ReviewAgent {
  id: string;
  name: string;
  phone: string | null;
  is_active: boolean;
  salesforce_user_id: string | null;
}

export async function loadLocationsAndAgents(): Promise<{
  locations: ReviewLocation[];
  agents: ReviewAgent[];
}> {
  const [locations, agents] = await Promise.all([
    supabase.from("locations").select("id, name, review_link").order("name"),
    supabase.from("agents").select("id, name, phone, is_active, salesforce_user_id"),
  ]);
  if (locations.error) throw locations.error;
  if (agents.error) throw agents.error;
  return {
    locations: (locations.data ?? []) as ReviewLocation[],
    agents: (agents.data ?? []) as ReviewAgent[],
  };
}

export function contextFor(
  row: Pick<ReviewRequestRow, "location_id" | "agent_id">,
  locations: ReviewLocation[],
  agents: ReviewAgent[]
): RowContext & { location: ReviewLocation | null; agent: ReviewAgent | null } {
  const location = locations.find((l) => l.id === row.location_id) ?? null;
  const agent = agents.find((a) => a.id === row.agent_id && a.is_active) ?? null;
  return {
    location,
    agent,
    reviewLink: location?.review_link?.trim() || null,
    hasAgent: !!agent,
    hasPhone: !!agent?.phone?.trim(),
  };
}

/** Where the Hub lives, for the tap link; null when the deployment does not say. */
export function hubUrl(): string | null {
  const explicit = process.env.HUB_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? process.env.APP_URL;
  if (explicit) return explicit.replace(/\/+$/, "");
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return vercel ? `https://${vercel}` : null;
}

async function sendText(to: string, body: string): Promise<void> {
  await getTwilioClient().messages.create({ to, from: getTwilioPhoneNumber(), body });
}

/** Every closing's follow-ups so far, by closing id. */
export async function loadFollowUps(ids: string[]): Promise<Map<string, FollowUps>> {
  const byRequest = new Map<string, { kind: "auto" | "manual"; sent_at: string }[]>();
  // In batches, so a long list of ids never outgrows the request's address.
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabase
      .from("review_followups")
      .select("review_request_id, kind, sent_at")
      .in("review_request_id", ids.slice(i, i + 100));
    if (error) throw error;
    for (const r of data ?? []) {
      const list = byRequest.get(r.review_request_id as string) ?? [];
      list.push({ kind: r.kind as "auto" | "manual", sent_at: r.sent_at as string });
      byRequest.set(r.review_request_id as string, list);
    }
  }
  return new Map([...byRequest].map(([id, list]) => [id, tallyFollowUps(list)]));
}

/**
 * Records a follow-up before it is sent. Null when today's automatic one is
 * already on record (another run got there first); otherwise the record's
 * id, to take back if the text then fails.
 */
async function recordFollowUp(
  requestId: string,
  kind: "auto" | "manual",
  now: Date
): Promise<string | null> {
  const { data, error } = await supabase
    .from("review_followups")
    .insert({ review_request_id: requestId, kind, sent_on: etDate(now), sent_at: now.toISOString() })
    .select("id")
    .single();
  if (error) {
    if ((error as { code?: string }).code === "23505") return null;
    throw error;
  }
  return data.id as string;
}

/**
 * A follow-up sent by hand from the Reviews page, whatever the hour and
 * however many have gone before. Throws with the reason when it can't be.
 */
export async function sendManualFollowUp(requestId: string): Promise<void> {
  const { data, error } = await supabase
    .from("review_requests")
    .select("*")
    .eq("id", requestId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("That closing is no longer here");
  const row = data as ReviewRequestRow;
  const { locations, agents } = await loadLocationsAndAgents();
  const ctx = contextFor(row, locations, agents);
  if (row.answer) throw new Error("The agent has already answered");
  if (row.went_manual_at) throw new Error("This one has gone manual, so follow-ups are off");
  if (!canFollowUp(row, ctx) || !ctx.agent?.phone) {
    throw new Error("This agent can't be followed up with yet");
  }
  const base = hubUrl();
  if (!base) throw new Error("The Hub's address is not set (HUB_URL), so there is no link to send");

  const now = new Date();
  const recordId = await recordFollowUp(row.id, "manual", now);
  try {
    await sendText(
      ctx.agent.phone,
      reminderText(firstName(ctx.agent.name), row, `${base}/r/${row.token}`)
    );
  } catch (sendError) {
    if (recordId) await supabase.from("review_followups").delete().eq("id", recordId);
    throw sendError;
  }
  logger.info("Review follow-up sent by hand", { id: row.id, agent: ctx.agent.name });
}

/**
 * "Go manual" from the Reviews page: the agent is handling this client's
 * review outside the texts, so the follow-ups stop. `manual: false` takes
 * it back and the routine picks up where it left off. Throws with the
 * reason when it can't be.
 */
export async function setWentManual(requestId: string, manual: boolean): Promise<void> {
  const { data, error } = await supabase
    .from("review_requests")
    .select("*")
    .eq("id", requestId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("That closing is no longer here");
  const row = data as ReviewRequestRow;
  if (row.answer) throw new Error("The agent has already answered");
  if (manual && !canGoManual(row)) {
    throw new Error(row.went_manual_at ? "This one has already gone manual" : "The agent hasn't been asked yet");
  }
  const { error: updateError } = await supabase
    .from("review_requests")
    .update({ went_manual_at: manual ? new Date().toISOString() : null })
    .eq("id", row.id)
    .is("answer", null);
  if (updateError) throw updateError;
  logger.info(manual ? "Review went manual" : "Review follow-ups resumed", { id: row.id });
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Tells Zapier how an agent answered, so it sets the two checkboxes on the
 * Salesforce Account: Asked_About_Review__c on any answer, and
 * Ask_for_Review__c on a yes (which is what ActiveCampaign waits for, once
 * Salesforce's flows copy it to the Contact). Records on the row whether
 * Zapier took it; a failure is retried by the hourly run.
 */
export async function syncAnswerToSalesforce(
  row: ReviewRequestRow,
  location: ReviewLocation | null,
  agent: ReviewAgent | null
): Promise<boolean> {
  let failure: string | null = null;
  const hook = process.env.ZAPIER_REVIEW_ANSWER_HOOK;
  if (!row.answer) return false;
  if (!hook) {
    failure = "ZAPIER_REVIEW_ANSWER_HOOK is not set";
  } else {
    try {
      const response = await fetch(hook, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          salesforce_opportunity_id: row.salesforce_opportunity_id,
          salesforce_account_id: row.salesforce_account_id,
          salesforce_contact_id: row.salesforce_contact_id,
          client_name: clientName(row),
          agent_name: agent?.name ?? row.salesforce_owner_name,
          location: location?.name ?? null,
          review_link: location?.review_link ?? null,
          closing_date: row.closing_date,
          answer: row.answer,
          asked_about_review: true,
          ask_for_review: row.answer === "yes",
          answered_at: row.answered_at,
        }),
      });
      if (!response.ok) failure = `Zapier answered ${response.status}`;
    } catch (error) {
      failure = `Zapier could not be reached: ${describeError(error)}`;
    }
  }

  await supabase
    .from("review_requests")
    .update(
      failure
        ? { salesforce_sync_error: failure }
        : { salesforce_synced_at: new Date().toISOString(), salesforce_sync_error: null }
    )
    .eq("id", row.id);
  if (failure) logger.error("Review answer not passed to Salesforce", { id: row.id, failure });
  return !failure;
}

/**
 * Marks a text as sent before sending it, so two overlapping runs can't
 * both send. False when another run got there first.
 */
async function claim(id: string, column: "asked_at" | "request_sent_at"): Promise<boolean> {
  const { data, error } = await supabase
    .from("review_requests")
    .update({ [column]: new Date().toISOString(), last_error: null })
    .eq("id", id)
    .is(column, null)
    .select("id");
  if (error) throw error;
  return (data ?? []).length > 0;
}

async function unclaim(id: string, column: string, error: unknown): Promise<void> {
  await supabase
    .from("review_requests")
    .update({ [column]: null, last_error: describeError(error) })
    .eq("id", id);
}

export interface RunSummary {
  enabled: boolean;
  asked: number;
  reminded: number;
  requestsSent: number;
  salesforceRetried: number;
  failed: number;
  note?: string;
}

/**
 * The hourly run: sends each closing whatever text it is due, and retries
 * any answer Zapier has not taken yet. Does nothing while reviews are switched
 * off, and sends no texts outside daytime Eastern hours.
 */
export async function runReviewRequests(now: Date = new Date()): Promise<RunSummary> {
  const summary: RunSummary = {
    enabled: false,
    asked: 0,
    reminded: 0,
    requestsSent: 0,
    salesforceRetried: 0,
    failed: 0,
  };

  const settings = await getReviewSettings();
  if (!settings.reviews_enabled) return summary;
  summary.enabled = true;

  const today = etDate(now);
  // Closings recent enough to act on, and any yes given recently enough: a
  // yes outlasts a closing date corrected to weeks back (pastGivingUp).
  const oldest = etDate(new Date(now.getTime() - (GIVE_UP_DAYS_AFTER_CLOSING + 2) * 86_400_000));
  const { data, error } = await supabase
    .from("review_requests")
    .select("*")
    .is("request_sent_at", null)
    .or(`closing_date.gte.${oldest},and(answer.eq.yes,answered_at.gte.${oldest})`);
  if (error) throw error;
  const rows = (data ?? []) as ReviewRequestRow[];
  const { locations, agents } = await loadLocationsAndAgents();
  const followUps = await loadFollowUps(rows.filter((r) => r.asked_at && !r.answer).map((r) => r.id));

  for (const row of rows) {
    if (row.answer && !row.salesforce_synced_at) {
      const ctx = contextFor(row, locations, agents);
      summary.salesforceRetried++;
      if (!(await syncAnswerToSalesforce(row, ctx.location, ctx.agent))) summary.failed++;
    }
  }

  const hour = etHour(now);
  if (hour < SEND_FROM_HOUR || hour >= SEND_UNTIL_HOUR) {
    summary.note = "Outside texting hours";
    return summary;
  }

  const base = hubUrl();
  for (const row of rows) {
    const ctx = contextFor(row, locations, agents);
    const step = nextStep(row, today, ctx, followUps.get(row.id) ?? NO_FOLLOW_UPS);
    if (!step || !ctx.agent?.phone || !ctx.reviewLink) continue;
    const phone = ctx.agent.phone;
    const agentFirst = firstName(ctx.agent.name);

    const column = step === "ask" ? "asked_at" : "request_sent_at";
    let followUpId: string | null = null;
    try {
      if (step !== "send_request" && !base) {
        throw new Error("The Hub's address is not set (HUB_URL), so there is no link to send");
      }
      // Two closings for one client at once: only the first is asked about,
      // and the other is dropped (the intake won't take it back).
      if (step === "ask" && row.salesforce_account_id) {
        const { data: before, error: beforeError } = await supabase
          .from("review_requests")
          .select("id")
          .eq("salesforce_account_id", row.salesforce_account_id)
          .not("asked_at", "is", null)
          .neq("id", row.id)
          .limit(1);
        if (beforeError) throw beforeError;
        if (before && before.length > 0) {
          await supabase.from("review_requests").delete().eq("id", row.id);
          continue;
        }
      }
      if (step === "remind") {
        followUpId = await recordFollowUp(row.id, "auto", now);
        if (!followUpId) continue;
      } else if (!(await claim(row.id, column))) continue;
      // A first ask has no follow-ups behind it. One started over after its
      // closing date moved had its old ones cleared then; this catches any
      // that slipped in since, so it gets all three again.
      if (step === "ask") {
        const { error: staleError } = await supabase
          .from("review_followups")
          .delete()
          .eq("review_request_id", row.id);
        if (staleError) logger.error("Old review follow-ups not cleared", { id: row.id });
      }
    } catch (claimError) {
      summary.failed++;
      await supabase
        .from("review_requests")
        .update({ last_error: describeError(claimError) })
        .eq("id", row.id);
      continue;
    }

    try {
      if (step === "ask") {
        await sendText(phone, askText(agentFirst, row, `${base}/r/${row.token}`));
        summary.asked++;
      } else if (step === "remind") {
        await sendText(phone, reminderText(agentFirst, row, `${base}/r/${row.token}`));
        summary.reminded++;
      } else {
        const values = {
          client_first: firstName(row.client_first_name),
          client_name: clientName(row),
          client_phone: formatPhone(row.client_phone) ?? "",
          agent_first: agentFirst,
          location: ctx.location?.name ?? "",
          review_link: ctx.reviewLink,
        };
        await sendText(
          phone,
          renderTemplate(settings.review_instructions_text?.trim() || DEFAULT_INSTRUCTIONS_TEXT, values)
        );
        // Texts sent together can land in any order; the pauses keep them
        // in theirs.
        await pause(2500);
        await sendText(
          phone,
          renderTemplate(settings.review_client_text?.trim() || DEFAULT_CLIENT_TEXT, values)
        );
        if (row.client_phone) {
          await pause(2500);
          await sendText(
            phone,
            renderTemplate(settings.review_phone_text?.trim() || DEFAULT_PHONE_TEXT, values)
          );
        }
        summary.requestsSent++;
      }
      logger.info("Review text sent", { id: row.id, step, agent: ctx.agent.name });
    } catch (sendError) {
      summary.failed++;
      logger.error("Review text failed", { id: row.id, step, error: describeError(sendError) });
      if (followUpId) {
        await supabase.from("review_followups").delete().eq("id", followUpId);
        await supabase
          .from("review_requests")
          .update({ last_error: describeError(sendError) })
          .eq("id", row.id);
      } else {
        await unclaim(row.id, column, sendError);
      }
    }
  }

  return summary;
}
