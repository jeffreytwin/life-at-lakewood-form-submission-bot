/**
 * Texts to the frontlines "draft success" phones about a draft: that it is
 * ready, and, when its approval was taken back, the hold, the approval that
 * ends it, and the discard that ends it without one.
 */

import { supabase } from "@/lib/supabase/client";
import { getTwilioClient, getTwilioPhoneNumber } from "@/lib/twilio/client";
import { logger } from "@/lib/shared/logger";

/**
 * Who already owns the lead, as a "draft ready" text says it. The person
 * reading the text sends the reply from Gmail and never sees the dashboard's
 * "Owned by" badge, so the text is the only place they learn of it.
 */
export interface OwnerNote {
  name: string;
  /** The owner is CC'd on the draft. */
  ccd: boolean;
  /** The owner left; nobody is there to CC. */
  offboarded?: boolean;
}

export function ownerNoteText(owner: OwnerNote | null | undefined): string {
  if (!owner) return "";
  if (owner.offboarded) return `Owned by ${owner.name} (offboarded)`;
  return owner.ccd
    ? `Owned by ${owner.name} - CC'd on this draft`
    : `Owned by ${owner.name} - NOT CC'd on this draft`;
}

/** "[LOCATION] Draft Ready (LEAD NAME)", with the owner on a line of its own. */
export function draftReadyText(
  locationName: string | null,
  leadName: string | null,
  owner?: OwnerNote | null
): string {
  let body = locationName ? `${locationName} Draft Ready` : "Draft Ready";
  if (leadName) body += ` (${leadName})`;
  const note = ownerNoteText(owner);
  return note ? `${body}\n\n${note}` : body;
}

/** Why Jeff hasn't read an auto-approved draft, overnight. */
export const JEFF_ASLEEP_LINE = "Jeff is likely sleeping";

/**
 * Why Jeff hasn't read an auto-approved draft, in the daytime. One is picked
 * at random for each text. Each is followed by " - please review the draft
 * carefully before sending", so none ends in punctuation. Keep them obviously
 * made up (nobody should think Jeff is really at a closing) and in plain
 * keyboard characters: an emoji or curly quote makes the text cost more.
 */
export const JEFF_DAYTIME_LINES: readonly string[] = [
  "Jeff is out saving the world before bedtime",
  "Jeff is teaching an alligator to use a turn signal",
  "Jeff is negotiating a peace treaty between the sandhill cranes and the golfers",
  "Jeff is wrestling a bear (the bear started it)",
  "Jeff is on a secret mission and was never here",
  "Jeff is sneaking past a very suspicious goose",
  "Jeff is getting his cape dry cleaned",
  "Jeff is training for the Olympic napping team",
  "Jeff is fighting crime in a very tight costume",
  "Jeff is giving Batman some pointers",
  "Jeff is arm wrestling a manatee and losing",
  "Jeff is stuck in a staring contest with a pelican",
  "Jeff is searching for buried treasure on Siesta Key",
  "Jeff is being chased by a flock of angry flamingos",
  "Jeff is hiding from the robots he built",
  "Jeff is on the moon, where the cell service is terrible",
  "Jeff is riding a dolphin to his next appointment",
  "Jeff is busy inventing the eighth day of the week",
  "Jeff is explaining the internet to a tortoise",
  "Jeff is auditioning to be the next James Bond",
  "Jeff is rescuing a kitten from a very tall palm tree",
  "Jeff is stopping an asteroid with a pickleball paddle",
  "Jeff is teaching squirrels to waterski",
  "Jeff is locked in a dance battle he cannot afford to lose",
  "Jeff is lost in a corn maze and too proud to ask for directions",
  "Jeff is time traveling and will be back yesterday",
  "Jeff is hunting for Bigfoot and has a really good feeling about today",
  "Jeff is helping Santa debug the naughty list",
  "Jeff is herding cats, and the cats are winning",
  "Jeff is hosting a tea party for some very demanding pirates",
];

/** Jeff's whereabouts for an auto-approved text: asleep in quiet hours, up to something otherwise. */
export function jeffAwayLine(quietHours: boolean): string {
  if (quietHours) return JEFF_ASLEEP_LINE;
  return JEFF_DAYTIME_LINES[Math.floor(Math.random() * JEFF_DAYTIME_LINES.length)];
}

/**
 * Sent when a new draft is approved automatically, with nobody having read
 * it first. The owner comes before the warning so it is not the last line of
 * a long text. `awayLine` comes from jeffAwayLine.
 */
export function autoApprovedDraftReadyText(
  locationName: string | null,
  leadName: string | null,
  owner: OwnerNote | null | undefined,
  awayLine: string
): string {
  return `${draftReadyText(locationName, leadName, owner)}\n\n${awayLine} - please review the draft carefully before sending`;
}

/** Sent as a nudge about an approved draft that has not gone out. */
export function reminderText(
  locationName: string | null,
  leadName: string | null,
  owner?: OwnerNote | null
): string {
  const body = `Reminder: ${draftReadyText(locationName, leadName)} — still waiting to be sent.`;
  const note = ownerNoteText(owner);
  return note ? `${body}\n\n${note}` : body;
}

/** Sent when an approved draft is unapproved. */
export function holdText(leadName: string | null): string {
  const who = leadName ? ` for ${leadName}` : "";
  return `HOLD UP - don't send that latest draft${who}. It's been unapproved by the frontlines team.`;
}

/** Sent when a draft that was on hold is approved again. */
export function updatedDraftReadyText(
  locationName: string | null,
  leadName: string | null,
  owner?: OwnerNote | null
): string {
  let body = locationName ? `${locationName} Updated Draft Ready` : "Updated Draft Ready";
  if (leadName) body += ` (${leadName})`;
  const note = ownerNoteText(owner);
  return note ? `${body}\n\n${note}` : body;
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
