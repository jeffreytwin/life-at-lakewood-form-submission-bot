import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase/client";
import { deleteDraft, draftExists } from "@/lib/gmail/client";
import { holdText, sendFrontlinesDraftText } from "@/lib/email/draft-texts";
import { logger } from "@/lib/shared/logger";
import type { GmailCredentials } from "@/lib/supabase/types";

/**
 * POST /api/internal/email-hub/drafts/:id/unapprove
 *
 * Takes an approved draft back to 'drafted' and puts it on hold: the draft is
 * pulled from Gmail so the stale version can't be sent, and frontlines is
 * texted not to send it. It stays out of Gmail until it is approved again.
 *
 * Refuses (409) when the Gmail draft is already gone, which means it was sent
 * (or deleted there) before the hold could land.
 */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;

    const { data: draft, error: draftError } = await supabase
      .from("email_drafts")
      .select("*, email_accounts(id, credentials), email_threads:thread_id(sender_name, sender_email)")
      .eq("id", id)
      .single();

    if (draftError || !draft) {
      return NextResponse.json({ error: "Draft not found" }, { status: 404 });
    }

    if (draft.status !== "approved") {
      return NextResponse.json(
        { error: "Only approved drafts can be unapproved" },
        { status: 400 }
      );
    }

    // Pull the draft from Gmail first: if that can't be done, the hold can't
    // be promised, so nothing changes and no text goes out.
    if (draft.provider_draft_id && draft.email_account_id) {
      const account = draft.email_accounts as {
        id: string;
        credentials: GmailCredentials | null;
      } | null;
      if (!account?.credentials) {
        return NextResponse.json(
          { error: "This inbox has no Gmail credentials, so the draft can't be pulled from Gmail." },
          { status: 500 }
        );
      }

      const exists = await draftExists(
        draft.email_account_id,
        account.credentials,
        draft.provider_draft_id
      );
      if (!exists) {
        return NextResponse.json(
          {
            error:
              "Too late - this draft is no longer in Gmail, so it was most likely already sent. No hold text was sent.",
          },
          { status: 409 }
        );
      }

      await deleteDraft(draft.email_account_id, account.credentials, draft.provider_draft_id);
    }

    const { data: updated, error: updateError } = await supabase
      .from("email_drafts")
      .update({
        status: "drafted",
        approved_at: null,
        unapproved_at: new Date().toISOString(),
        provider_draft_id: null,
      })
      .eq("id", id)
      .eq("status", "approved")
      .select("id");

    if (updateError) throw updateError;
    if (!updated || updated.length === 0) {
      return NextResponse.json(
        { error: "Draft is no longer approved - refresh and try again." },
        { status: 409 }
      );
    }

    logger.info("Draft unapproved and put on hold", { draftId: id });

    const thread = draft.email_threads as {
      sender_name: string | null;
      sender_email: string | null;
    } | null;
    const leadName = thread?.sender_name || thread?.sender_email || null;

    // The draft is already on hold; a texting failure must not hide that.
    let results: Awaited<ReturnType<typeof sendFrontlinesDraftText>> = [];
    let smsError: string | null = null;
    try {
      results = await sendFrontlinesDraftText(holdText(leadName), {
        draftId: id,
        kind: "hold",
      });
    } catch (err) {
      smsError = err instanceof Error ? err.message : String(err);
      logger.error("Hold SMS failed", { draftId: id, error: smsError });
    }

    return NextResponse.json({
      unapproved: true,
      sms_sent: results.some((r) => r.success),
      sms_error: smsError,
      results,
    });
  } catch (error) {
    logger.error("Draft unapprove failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}
