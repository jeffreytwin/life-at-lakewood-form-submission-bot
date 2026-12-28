import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase/client";
import { pushDraftToGmail } from "@/lib/gmail/push-draft";
import {
  draftReadyText,
  sendFrontlinesDraftText,
  updatedDraftReadyText,
} from "@/lib/email/draft-texts";
import { loadThreadOwner, ownerIsCcd } from "@/lib/email/owner-agent";
import { logger } from "@/lib/shared/logger";
import type { EmailAccount, EmailDraft } from "@/lib/supabase/types";

/**
 * POST /api/internal/email-hub/drafts/:id/approve
 *
 * Approves a draft (status → 'approved') and sends an SMS to all frontlines
 * agents who have send_draft_success_texts enabled, notifying them a draft
 * is ready in Gmail. When the lead already belongs to an agent the text says
 * who, and whether they are CC'd.
 *
 * A draft that was unapproved is on hold and out of Gmail: approving it puts
 * it back in Gmail first, then texts "Updated Draft Ready".
 */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;

    // Load the draft with account + location info
    const { data: draft, error: draftError } = await supabase
      .from("email_drafts")
      .select("*, email_accounts(email_address, display_name, location_id, locations(name))")
      .eq("id", id)
      .single();

    if (draftError || !draft) {
      return NextResponse.json({ error: "Draft not found" }, { status: 404 });
    }

    if (draft.status === "sent") {
      return NextResponse.json(
        { error: "Draft has already been sent" },
        { status: 400 }
      );
    }

    const wasOnHold = draft.status === "drafted" && !!draft.unapproved_at;

    // A held draft was pulled from Gmail. Put it back before anyone is told
    // it's ready; if that fails it stays on hold.
    if (wasOnHold && !draft.provider_draft_id && draft.email_account_id && draft.thread_id) {
      const { data: fullAccount } = await supabase
        .from("email_accounts")
        .select("*")
        .eq("id", draft.email_account_id)
        .single();

      if (!fullAccount?.credentials) {
        return NextResponse.json(
          { error: "This inbox has no Gmail credentials, so the draft can't be put back in Gmail." },
          { status: 500 }
        );
      }

      try {
        await pushDraftToGmail(fullAccount as EmailAccount, draft as EmailDraft);
      } catch (pushError) {
        const msg = pushError instanceof Error ? pushError.message : String(pushError);
        logger.error("Re-approval push to Gmail failed", { draftId: id, error: msg });
        return NextResponse.json(
          { error: `Couldn't put the draft back in Gmail, so it is still on hold: ${msg}` },
          { status: 502 }
        );
      }
    }

    // Update draft status to "approved"
    const { error: updateError } = await supabase
      .from("email_drafts")
      .update({
        status: "approved" as string,
        approved_at: new Date().toISOString(),
        unapproved_at: null,
      })
      .eq("id", id);

    if (updateError) throw updateError;

    // Determine location name and lead name for SMS
    const account = draft.email_accounts as {
      email_address: string;
      display_name: string | null;
      location_id: string | null;
      locations: { name: string } | null;
    } | null;
    const locationName = account?.locations?.name ?? null;

    // Get the lead name from the email thread
    let leadName: string | null = null;
    if (draft.thread_id) {
      const { data: thread } = await supabase
        .from("email_threads")
        .select("sender_name, sender_email")
        .eq("id", draft.thread_id)
        .single();
      leadName = thread?.sender_name || thread?.sender_email || null;
    }

    const owner = await loadThreadOwner(draft.thread_id);
    const ownerNote = owner
      ? { name: owner.name, offboarded: owner.offboarded, ccd: ownerIsCcd(owner, draft.cc_emails) }
      : null;

    // SMS body: "[LOCATION] Draft Ready (LEAD NAME)" or just "Draft Ready";
    // "Updated Draft Ready" when this approval ends a hold.
    const smsBody = wasOnHold
      ? updatedDraftReadyText(locationName, leadName, ownerNote)
      : draftReadyText(locationName, leadName, ownerNote);

    const results = await sendFrontlinesDraftText(smsBody, {
      draftId: id,
      kind: wasOnHold ? "re-approval" : "approval",
    });

    if (results.length === 0) {
      return NextResponse.json({
        approved: true,
        sms_sent: false,
        message:
          "Draft approved, but no frontlines agents have draft success texts enabled.",
      });
    }

    return NextResponse.json({
      approved: true,
      sms_sent: true,
      results,
    });
  } catch (error) {
    logger.error("Draft approval failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}
