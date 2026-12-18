import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { parseBookedReport } from "@/lib/war-room/parse-booked-report";
import { easternParts } from "@/lib/war-room/sample-metrics";
import {
  BOOKED_FEED,
  countContracts,
  recordSyncError,
  recordSyncSuccess,
  replaceContracts,
  saveBookedReportId,
} from "@/lib/war-room/store";

export const dynamic = "force-dynamic";

/** Kept on the War Room page; a failure to keep it is only logged. */
async function noteFailure(message: string): Promise<void> {
  try {
    await recordSyncError(BOOKED_FEED, message);
  } catch (error) {
    logger.error("War Room: recording a booked report failure failed", { message, error: describeError(error) });
  }
}

/**
 * POST /api/webhooks/war-room/booked-revenue
 *
 * The Salesforce report "Booked Commission This Year - Owner", sent by a
 * Zap exactly as the Analytics API returns it, run with details (Jeff,
 * 2026-12-14): { webhook_secret, report }. `report` may be the report's
 * JSON as text, or inside the envelope Zapier's API step wraps it in.
 * The secret is the upcoming-closings Zap's, so no new one is needed.
 *
 * Every send is the whole picture for the report's months: its contracts
 * are stored and any other held for those months is dropped
 * (store.ts, replaceContracts). The War Room shows these numbers once
 * one send has gone through; until then it shows its sample figures.
 * A send that goes through also leaves the report's Salesforce id behind,
 * which is how the War Room's Refresh button knows what to ask for
 * (internal/war-room/refresh).
 *
 * A report that can't be read is refused with 422 and the reason is shown
 * on the War Room, the stored contracts untouched. So is one with no
 * contracts at all while contracts are held for its months, unless it is
 * January, when a year's report starts out empty: more likely a broken
 * report than a year's bookings gone.
 */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);

  const secret = String(body?.webhook_secret || "").trim();
  const envSecret = String(process.env.ZAPIER_UPCOMING_CLOSINGS_WEBHOOK_SECRET || "").trim();
  if (!secret || !envSecret || secret !== envSecret) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (body.report === undefined || body.report === null || body.report === "") {
    return NextResponse.json({ error: "Invalid payload: send the Salesforce report as `report`" }, { status: 400 });
  }

  const parsed = parseBookedReport(body.report);
  try {
    let refusal = parsed.error;
    if (!refusal && parsed.months.length === 0) {
      refusal = "The report has no contracts and no Contract Executed Date window, so there is nothing to replace";
    }
    if (!refusal && parsed.rows.length === 0 && easternParts(new Date()).month !== 1) {
      const held = await countContracts(parsed.months);
      if (held > 0) {
        refusal = `The report has no contracts, but ${held} are held for ${parsed.months[0]} to ${parsed.months[parsed.months.length - 1]}; kept them`;
      }
    }
    if (refusal) {
      logger.error("War Room: booked report refused", { error: refusal, problems: parsed.problems });
      await noteFailure(refusal);
      return NextResponse.json(
        { error: refusal, columns_found: parsed.columns, problems: parsed.problems },
        { status: 422 },
      );
    }

    const { removed } = await replaceContracts(parsed.months, parsed.rows);
    await recordSyncSuccess(BOOKED_FEED, parsed.rows.length);
    // The report's own id, for the War Room's Refresh button (relay.ts,
    // bookedReport). Not being able to keep it doesn't undo the sync.
    if (parsed.reportId) {
      await saveBookedReportId(parsed.reportId).catch((error) =>
        logger.warn("War Room: keeping the booked report's id failed", { error: describeError(error) }),
      );
    }
    logger.info("War Room: booked contracts synced", {
      contracts: parsed.rows.length,
      removed,
      from: parsed.months[0],
      to: parsed.months[parsed.months.length - 1],
      problems: parsed.problems,
    });
    return NextResponse.json({
      success: true,
      contracts: parsed.rows.length,
      removed,
      months: { from: parsed.months[0], to: parsed.months[parsed.months.length - 1] },
      problems: parsed.problems,
    });
  } catch (error) {
    logger.error("War Room: booked report sync failed", { error: describeError(error) });
    await noteFailure(`Saving the report failed: ${describeError(error)}`);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
