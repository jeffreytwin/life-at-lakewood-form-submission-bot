import { randomBytes } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase/client";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import {
  GIVE_UP_DAYS_AFTER_CLOSING,
  daysBetween,
  etDate,
  formatPhone,
  isEligible,
  matchLocation,
  parseBool,
  parseClosingDate,
  shouldStartOver,
  type ReviewRequestRow,
} from "@/lib/reviews/logic";
import { getReviewSettings, loadLocationsAndAgents } from "@/lib/reviews/run";
import { parseClosingsReport } from "@/lib/reviews/parse-closings-report";
import { syncClosingSchedule } from "@/lib/war-room/closing-schedule";

export const dynamic = "force-dynamic";

const text = (value: unknown): string | null => {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const trimmed = String(value).trim();
  return trimmed === "" ? null : trimmed;
};

/** What the Hub needs to know about a closing it already holds. */
type HeldClosing = Pick<
  ReviewRequestRow,
  "id" | "salesforce_opportunity_id" | "asked_at" | "answer" | "went_manual_at"
>;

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
 * Agents correct a wrong closing date when the first text shows it to them
 * (Jeff, 2026-12-05). If the agent hasn't answered and the new date is more
 * than three days out, the ask and its follow-ups are forgotten, so they
 * are asked afresh with the right date when the real closing nears
 * (shouldStartOver). An answer already given stands and follows the date.
 *
 * { webhook_secret, closings: [{ opportunity_id, account_id, contact_id,
 *   client_first_name, client_last_name (or client_name), client_phone,
 *   closing_date,
 *   lead_source, personal_network, already_asked, owner_id, owner_name }] }
 *
 * A client is asked for a review once, ever (Jeff, 2026-12-04). So a closing
 * new to the Hub is left out when its Account has been asked before: the
 * report says so in `already_asked` (the Account's Asked_About_Review__c),
 * or the Hub asked about another of that Account's closings itself. A
 * closing the Hub already holds is kept either way, since its own answer is
 * what checked that box.
 *
 * Or, in place of `closings`, `report`: the Salesforce report exactly as
 * its Analytics API returns it, run with details (parse-closings-report.ts).
 * That report is the Commission Check Schedule, which is also the basis
 * for the War Room's realized income (Jeff, 2026-12-29): the same send
 * keeps its money for the War Room (lib/war-room/closing-schedule.ts),
 * whatever becomes of the review texts' part, and never the other way
 * round. `war_room` in the answer says how that went.
 *
 * The report may reach back as far as it likes (the commission schedule
 * covers the fiscal year): a closing new to the Hub that is already too old
 * to ask about is left out, not listed as one nobody answered.
 *
 * Closings owned by someone on the Reviews page's skip list (people in the
 * report who are not agents to be texted) are left out, and one already
 * held but not yet asked about is dropped.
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
    // The War Room's part first, so a report the review texts can't use still counts there. It never throws.
    const warRoom = body.report !== undefined ? await syncClosingSchedule(body.report) : null;
    const forWarRoom = warRoom ? { war_room: warRoom.ok ? { closings: warRoom.closings, removed: warRoom.removed } : { error: warRoom.error } } : {};
    if (body.report !== undefined) {
      const parsed = parseClosingsReport(body.report);
      if (parsed.missing.length > 0) {
        logger.error("Upcoming closings report is missing columns", { missing: parsed.missing });
        return NextResponse.json(
          {
            error: `The report is missing: ${parsed.missing.join(", ")}`,
            missing_columns: parsed.missing,
            columns_found: parsed.columns,
            ...forWarRoom,
          },
          { status: 400 }
        );
      }
      closings = parsed.closings;
    }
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
    const skipOwners = new Set(
      (await getReviewSettings()).review_skip_owners.map((n) => n.trim().toLowerCase())
    );
    const skippedOwnerIds: string[] = [];
    const seenAt = new Date().toISOString();
    const rows = new Map<string, Record<string, unknown>>();
    const skipped: { opportunity_id: string | null; reason: string }[] = [];
    let ignored = 0;
    const askedInSalesforce = new Set<string>();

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
      const ownerName = text(entry.owner_name);
      if (ownerName && skipOwners.has(ownerName.toLowerCase())) {
        skippedOwnerIds.push(opportunityId);
        continue;
      }
      // Salesforce ids come 15 or 18 characters long; the first 15 identify
      // the user. A report can name the owner without their id (its Account
      // Owner column does), so the name is the fallback.
      const agent =
        (ownerId
          ? agents.find((a) => a.salesforce_user_id?.slice(0, 15) === ownerId.slice(0, 15))
          : null) ??
        (ownerName
          ? agents.find((a) => a.name.trim().toLowerCase() === ownerName.toLowerCase())
          : null);

      if (parseBool(entry.already_asked) === true) askedInSalesforce.add(opportunityId);
      rows.set(opportunityId, {
        salesforce_opportunity_id: opportunityId,
        salesforce_account_id: text(entry.account_id),
        salesforce_contact_id: text(entry.contact_id),
        client_first_name: text(entry.client_first_name) ?? splitFirst,
        client_last_name: text(entry.client_last_name) ?? splitLast,
        client_phone: formatPhone(text(entry.client_phone)),
        closing_date: closingDate,
        lead_source: leadSource,
        location_id: matchLocation(leadSource, locations)?.id ?? null,
        salesforce_owner_id: ownerId,
        salesforce_owner_name: ownerName,
        agent_id: agent?.id ?? null,
        last_seen_at: seenAt,
        updated_at: seenAt,
      });
    }

    if (skippedOwnerIds.length > 0) {
      const { error } = await supabase
        .from("review_requests")
        .delete()
        .in("salesforce_opportunity_id", skippedOwnerIds)
        .is("asked_at", null);
      if (error) throw error;
    }

    const ids = [...rows.keys()];
    const known = new Map<string, HeldClosing>();
    if (ids.length > 0) {
      const { data, error } = await supabase
        .from("review_requests")
        .select("id, salesforce_opportunity_id, asked_at, answer, went_manual_at")
        .in("salesforce_opportunity_id", ids);
      if (error) throw error;
      for (const r of (data ?? []) as HeldClosing[]) known.set(r.salesforce_opportunity_id, r);
    }

    // Accounts the Hub has already asked about, through another closing.
    const askedAccounts = new Set<string>();
    const newAccounts = [...rows.entries()]
      .filter(([id]) => !known.has(id))
      .map(([, row]) => row.salesforce_account_id)
      .filter((id): id is string => typeof id === "string");
    if (newAccounts.length > 0) {
      const { data, error } = await supabase
        .from("review_requests")
        .select("salesforce_account_id")
        .in("salesforce_account_id", newAccounts)
        .not("asked_at", "is", null);
      if (error) throw error;
      for (const r of data ?? []) askedAccounts.add(r.salesforce_account_id as string);
    }

    let added = 0;
    let updated = 0;
    let repeatClients = 0;
    let tooOld = 0;
    let startedOver = 0;
    const today = etDate(new Date());
    for (const [id, row] of rows) {
      const held = known.get(id);
      if (held) {
        // An unanswered ask whose closing moved back out of its three days
        // is forgotten, follow-ups and all, so the agent is asked afresh
        // with the right date. The follow-ups go first: if the rest fails,
        // the next report starts it over again.
        let startOver = shouldStartOver(held, row.closing_date as string, today);
        if (startOver) {
          const { error: followUpError } = await supabase
            .from("review_followups")
            .delete()
            .eq("review_request_id", held.id);
          if (followUpError) throw followUpError;
          const { data: reset, error } = await supabase
            .from("review_requests")
            .update({ ...row, asked_at: null, last_error: null })
            .eq("id", held.id)
            .is("answer", null)
            .is("went_manual_at", null)
            .select("id");
          if (error) throw error;
          // Answered or taken manual in the meantime: it keeps its ask.
          startOver = (reset ?? []).length > 0;
          if (startOver) startedOver++;
        }
        if (!startOver) {
          const { error } = await supabase
            .from("review_requests")
            .update(row)
            .eq("salesforce_opportunity_id", id);
          if (error) throw error;
        }
        updated++;
      } else if (
        askedInSalesforce.has(id) ||
        askedAccounts.has(row.salesforce_account_id as string)
      ) {
        repeatClients++;
      } else if (daysBetween(row.closing_date as string, today) > GIVE_UP_DAYS_AFTER_CLOSING) {
        tooOld++;
      } else {
        const { error } = await supabase
          .from("review_requests")
          .insert({ ...row, token: randomBytes(18).toString("base64url") });
        if (error) throw error;
        added++;
      }
    }

    logger.info("Upcoming closings synced", {
      added,
      updated,
      startedOver,
      ignored,
      repeatClients,
      tooOld,
      skippedOwners: skippedOwnerIds.length,
      skipped: skipped.length,
    });
    return NextResponse.json({
      success: true,
      added,
      updated,
      started_over: startedOver,
      ignored,
      repeat_clients: repeatClients,
      too_old: tooOld,
      skipped_owners: skippedOwnerIds.length,
      skipped,
      ...forWarRoom,
    });
  } catch (error) {
    logger.error("Upcoming closings webhook failed", { error: describeError(error) });
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
