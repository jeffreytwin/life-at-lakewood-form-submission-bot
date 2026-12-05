import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase/client";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { canChangeAnswer, etDate, looksAutomated, type ReviewRequestRow } from "@/lib/reviews/logic";
import { contextFor, loadLocationsAndAgents, syncAnswerToSalesforce } from "@/lib/reviews/run";

export const dynamic = "force-dynamic";

/**
 * POST /api/reviews/[token]  { answer: "yes" | "no" }
 *
 * The agent's answer to the 5-star question, from the tap link in their
 * text. The token in the link is the only credential. Either answer can be
 * changed to the other while canChangeAnswer allows it, and Salesforce is
 * told again each time; after that the answer stands and `locked` says so.
 *
 * `auto` marks an answer the page sent on its own because the agent opened
 * the Yes or No link. Link previews open links too, so one from a browser
 * that looks like a machine is refused and the page shows its buttons.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params;
    const body = await request.json().catch(() => null);
    const answer = body?.answer;
    if (answer !== "yes" && answer !== "no") {
      return NextResponse.json({ error: "Answer must be yes or no" }, { status: 400 });
    }
    if (body.auto === true && looksAutomated(request.headers.get("user-agent"))) {
      return NextResponse.json({ error: "Tap to confirm", confirm: true }, { status: 409 });
    }

    const { data: found, error } = await supabase
      .from("review_requests")
      .select("*")
      .eq("token", token)
      .maybeSingle();
    if (error) throw error;
    if (!found) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const row = found as ReviewRequestRow;

    if (row.answer === answer) return NextResponse.json({ answer: row.answer });
    if (row.answer && !canChangeAnswer(row, etDate(new Date()))) {
      return NextResponse.json({ answer: row.answer, locked: true });
    }

    const answeredAt = new Date().toISOString();
    let update = supabase
      .from("review_requests")
      .update({
        answer,
        answered_at: answeredAt,
        updated_at: answeredAt,
        // A changed answer has to be told to Salesforce again.
        salesforce_synced_at: null,
        salesforce_sync_error: null,
        // An answer from a text sent before the closing date moved and the
        // ask was started over: the agent was asked, and isn't asked again.
        ...(row.asked_at ? {} : { asked_at: answeredAt }),
      })
      .eq("id", row.id);
    update = row.answer === null ? update.is("answer", null) : update.eq("answer", row.answer);
    const { data: changed, error: updateError } = await update.select("*");
    if (updateError) throw updateError;
    if (!changed || changed.length === 0) {
      // Two taps at once: the other one landed first.
      const { data: now } = await supabase
        .from("review_requests")
        .select("answer")
        .eq("id", row.id)
        .single();
      return NextResponse.json({ answer: now?.answer ?? answer });
    }

    logger.info("Review question answered", { id: row.id, answer });

    // Yes or no, Salesforce is told. Best effort here; the hourly run
    // retries an answer Zapier did not take.
    {
      try {
        const { locations, agents } = await loadLocationsAndAgents();
        const ctx = contextFor(row, locations, agents);
        await syncAnswerToSalesforce(changed[0] as ReviewRequestRow, ctx.location, ctx.agent);
      } catch (syncError) {
        logger.error("Review answer sync failed", { id: row.id, error: describeError(syncError) });
      }
    }

    return NextResponse.json({ answer });
  } catch (error) {
    logger.error("Review answer failed", { error: describeError(error) });
    return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
  }
}
