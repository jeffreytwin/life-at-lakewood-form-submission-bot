import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase/client";
import { describeError } from "@/lib/shared/describe-error";
import {
  DEFAULT_CLIENT_TEXT,
  DEFAULT_INSTRUCTIONS_TEXT,
  DEFAULT_PHONE_TEXT,
  NO_FOLLOW_UPS,
  blockerFor,
  canFollowUp,
  canGoManual,
  etDate,
  inLocationOrder,
  stageOf,
  stillReported,
  type ReviewRequestRow,
} from "@/lib/reviews/logic";
import { googleConnected, loadReputation } from "@/lib/reviews/reputation";
import { contextFor, getReviewSettings, loadFollowUps, loadLocationsAndAgents } from "@/lib/reviews/run";

export const dynamic = "force-dynamic";

/** How far back the Reviews page looks. */
const HISTORY_DAYS = 180;

/**
 * GET /api/internal/reviews
 *
 * Everything the Reviews page shows: the switch and texts, each location's
 * review link, and every closing from the last six months with where it
 * stands.
 */
export async function GET() {
  try {
    const since = etDate(new Date(Date.now() - HISTORY_DAYS * 86_400_000));
    const [settings, people, reputation, requests] = await Promise.all([
      getReviewSettings(),
      loadLocationsAndAgents(),
      loadReputation(),
      supabase
        .from("review_requests")
        .select("*")
        .gte("closing_date", since)
        .order("closing_date", { ascending: false }),
    ]);
    if (requests.error) throw requests.error;

    const today = etDate(new Date());
    const all = (requests.data ?? []) as ReviewRequestRow[];
    const followUps = await loadFollowUps(all.filter((r) => r.asked_at).map((r) => r.id));
    const rows = all.map((row) => {
      const ctx = contextFor(row, people.locations, people.agents);
      const stage = stageOf(row, today, ctx);
      // The token is the agent's key to answer; the page has no use for it.
      const { token: _token, ...rest } = row;
      void _token;
      return {
        ...rest,
        agent_name: ctx.agent?.name ?? row.salesforce_owner_name,
        location_name: ctx.location?.name ?? null,
        stage,
        // The run won't text a yes whose closing Salesforce stopped listing
        // before it closed; the page has to say so rather than "going out".
        request_held: stage === "yes_text_due" && !stillReported(row, today),
        blocker: blockerFor(row, ctx),
        follow_ups: followUps.get(row.id) ?? NO_FOLLOW_UPS,
        can_follow_up: canFollowUp(row, ctx),
        can_go_manual: canGoManual(row),
      };
    });

    return NextResponse.json({
      today,
      settings,
      defaults: {
        instructions: DEFAULT_INSTRUCTIONS_TEXT,
        client: DEFAULT_CLIENT_TEXT,
        phone: DEFAULT_PHONE_TEXT,
      },
      locations: inLocationOrder(people.locations),
      reputation,
      google_connected: googleConnected(),
      requests: rows,
    });
  } catch (error) {
    return NextResponse.json({ error: describeError(error) }, { status: 500 });
  }
}

/** PATCH /api/internal/reviews — the switch, the three texts and the owners to skip. */
export async function PATCH(request: NextRequest) {
  try {
    const body = await request.json();
    const update: Record<string, unknown> = {};
    if (typeof body.reviews_enabled === "boolean") update.reviews_enabled = body.reviews_enabled;
    for (const key of ["review_instructions_text", "review_client_text", "review_phone_text"] as const) {
      if (typeof body[key] === "string") update[key] = body[key].trim() ? body[key] : null;
      else if (body[key] === null) update[key] = null;
    }
    if (Array.isArray(body.review_skip_owners)) {
      update.review_skip_owners = [
        ...new Set(
          (body.review_skip_owners as unknown[])
            .filter((n): n is string => typeof n === "string")
            .map((n) => n.trim())
            .filter(Boolean)
        ),
      ];
    }
    if (Object.keys(update).length === 0) {
      return NextResponse.json({ error: "No valid fields to update" }, { status: 400 });
    }
    update.updated_at = new Date().toISOString();

    const { error } = await supabase.from("system_settings").update(update).eq("id", 1);
    if (error) throw error;
    return NextResponse.json(await getReviewSettings());
  } catch (error) {
    return NextResponse.json({ error: describeError(error) }, { status: 500 });
  }
}
