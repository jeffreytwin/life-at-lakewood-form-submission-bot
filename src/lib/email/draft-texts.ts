/**
 * Texts to the frontlines "draft success" phones about a draft whose approval
 * was taken back: the hold, the approval that ends it, and the discard that
 * ends it without one.
 */

import { supabase } from "@/lib/supabase/client";
import { getTwilioClient, getTwilioPhoneNumber } from "@/lib/twilio/client";
import { logger } from "@/lib/shared/logger";

/** Sent when an approved draft is unapproved. */
export function holdText(leadName: string | null): string {
  const who = leadName ? ` for ${leadName}` : "";
  return `HOLD UP - don't send that latest draft${who}. It's been unapproved by the frontlines team.`;
}

/** Sent when a draft that was on hold is approved again. */
export function updatedDraftReadyText(
  locationName: string | null,
  leadName: string | null
): string {
  let body = locationName ? `${locationName} Updated Draft Ready` : "Updated Draft Ready";
  if (leadName) body += ` (${leadName})`;
  return body;
}

/** Sent when a draft that was on hold is discarded instead of re-approved. */
export function disregardText(leadName: string | null): string {
  const who = leadName ? ` for ${leadName}` : "";
  return `Disregard - the draft${who} has been discarded. Nothing to send.`;
}

export interface DraftTextResult {
  agentName: string;
  success: boolean;
  error?: string;
}

/**
 * Text every active frontlines agent who has draft success texts turned on.
 * One failed send does not stop the rest; an empty result means nobody is
 * set up to receive them.
 */
export async function sendFrontlinesDraftText(
  body: string,
  context: { draftId: string; kind: string }
): Promise<DraftTextResult[]> {
  const { data: agents, error } = await supabase
    .from("agents")
    .select("id, name, draft_success_phone, send_draft_success_texts")
    .eq("is_active", true)
    .eq("is_frontlines", true)
    .eq("send_draft_success_texts", true);

  if (error) throw error;

  const eligible = (agents ?? []).filter((a) => a.draft_success_phone?.trim());
  const results: DraftTextResult[] = [];

  for (const agent of eligible) {
    try {
      await getTwilioClient().messages.create({
        to: agent.draft_success_phone!,
        from: getTwilioPhoneNumber(),
        body,
      });
      results.push({ agentName: agent.name, success: true });
      logger.info("Draft SMS sent", { ...context, agentName: agent.name });
    } catch (smsError) {
      const errMsg = smsError instanceof Error ? smsError.message : String(smsError);
      results.push({ agentName: agent.name, success: false, error: errMsg });
      logger.error("Draft SMS failed", { ...context, agentName: agent.name, error: errMsg });
    }
  }

  return results;
}
