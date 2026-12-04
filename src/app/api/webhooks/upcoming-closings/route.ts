import { randomBytes } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase/client";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { isEligible, matchLocation, parseBool, parseClosingDate } from "@/lib/reviews/logic";
import { loadLocationsAndAgents } from "@/lib/reviews/run";

export const dynamic = "force-dynamic";

const text = (value: unknown): string | null => {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const trimmed = String(value).trim();
  return trimmed === "" ? null : trimmed;
};

/** "Pat Lee" → ["Pat", "Lee"], for a report that only has the full name. */
function splitName(full: string | null): [string | null, string | null] {
  if (!full) return [null, null];
  const parts = full.split(/\s+/);
  return [parts[0], parts.slice(1).join(" ") || null];
}

/**
 * POST /api/webhooks/upcoming-closings
 *
 * The Salesforce report of upcoming closings, sent by Zapier at least once
 * a day. Every send is the whole picture: a closing whose date moved is
 * corrected here, and one that stops being reported is left alone by the
 * review texts (reviews/logic.ts, stillReported).
 *
 * { webhook_secret, closings: [{ opportunity_id, account_id, contact_id,
 *   client_first_name, client_last_name (or client_name), client_phone,
 *   closing_date,
 *   lead_source, personal_network, owner_id, owner_name }] }
 *
 * `closings` may be a JSON string (a Zapier Code step), and a single
 * closing may be sent flat without the array. Closings that are not ours to
 * ask about (lead source without "Life", or personal network) are ignored.
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();

    const secret = String(body?.webhook_secret || "").trim();
    const envSecret = String(process.env.ZAPIER_UPCOMING_CLOSINGS_WEBHOOK_SECRET || "").trim();
    if (!secret || !envSecret || secret !== envSecret) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    let closings: unknown = body.closings;
    if (typeof closings === "string") {
      try {
        closings = JSON.parse(closings);
      } catch {
        return NextResponse.json({ error: "Invalid JSON in closings" }, { status: 400 });
      }
    }
    if (!Array.isArray(closings)) {
      if (body.opportunity_id) closings = [body];
      else {
        return NextResponse.json(
          { error: "Invalid payload: send a closings array, or one closing with opportunity_id" },
          { status: 400 }
        );
      }
    }

    const { locations, agents } = await loadLocationsAndAgents();
    const seenAt = new Date().toISOString();
    const rows = new Map<string, Record<string, unknown>>();
    const skipped: { opportunity_id: string | null; reason: string }[] = [];
    let ignored = 0;

    for (const entry of closings as Record<string, unknown>[]) {
      const opportunityId = text(entry?.opportunity_id);
      const closingDate = parseClosingDate(entry?.closing_date);
      if (!opportunityId || !closingDate) {
        skipped.push({
          opportunity_id: opportunityId,
          reason: opportunityId ? "closing_date missing or unreadable" : "opportunity_id missing",
        });
        continue;
      }
      const leadSource = text(entry.lead_source);
      if (!isEligible(leadSource, parseBool(entry.personal_network))) {
        ignored++;
        continue;
      }

      const [splitFirst, splitLast] = splitName(text(entry.client_name));
      const ownerId = text(entry.owner_id);
      // Salesforce ids come 15 or 18 characters long; the first 15 identify the user.
      const agent = ownerId
        ? agents.find((a) => a.salesforce_user_id?.slice(0, 15) === ownerId.slice(0, 15))
        : null;

      rows.set(opportunityId, {
        salesforce_opportunity_id: opportunityId,
        salesforce_account_id: text(entry.account_id),
        salesforce_contact_id: text(entry.contact_id),
        client_first_name: text(entry.client_first_name) ?? splitFirst,
        client_last_name: text(entry.client_last_name) ?? splitLast,
        client_phone: text(entry.client_phone),
        closing_date: closingDate,
        lead_source: leadSource,
        location_id: matchLocation(leadSource, locations)?.id ?? null,
        salesforce_owner_id: ownerId,
        salesforce_owner_name: text(entry.owner_name),
        agent_id: agent?.id ?? null,
        last_seen_at: seenAt,
        updated_at: seenAt,
      });
    }

    const ids = [...rows.keys()];
    const known = new Set<string>();
    if (ids.length > 0) {
      const { data, error } = await supabase
        .from("review_requests")
        .select("salesforce_opportunity_id")
        .in("salesforce_opportunity_id", ids);
      if (error) throw error;
      for (const r of data ?? []) known.add(r.salesforce_opportunity_id as string);
    }

    let added = 0;
    let updated = 0;
    for (const [id, row] of rows) {
      if (known.has(id)) {
        const { error } = await supabase
          .from("review_requests")
          .update(row)
          .eq("salesforce_opportunity_id", id);
        if (error) throw error;
        updated++;
      } else {
        const { error } = await supabase
          .from("review_requests")
          .insert({ ...row, token: randomBytes(18).toString("base64url") });
        if (error) throw error;
        added++;
      }
    }

    logger.info("Upcoming closings synced", { added, updated, ignored, skipped: skipped.length });
    return NextResponse.json({ success: true, added, updated, ignored, skipped });
  } catch (error) {
    logger.error("Upcoming closings webhook failed", { error: describeError(error) });
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
