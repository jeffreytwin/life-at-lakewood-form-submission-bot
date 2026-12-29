import { NextRequest, NextResponse } from "next/server";
import { syncClosingSchedule } from "@/lib/war-room/closing-schedule";

export const dynamic = "force-dynamic";

/**
 * POST /api/webhooks/war-room/closings
 *
 * The Salesforce report "Commission Check Schedule - Owner", exactly as
 * the Analytics API returns it, run with details (Jeff, 2026-12-29: it is
 * the basis for all realized income): { webhook_secret, report }. The
 * relay Zap sends it here when the War Room's Refresh button asks
 * (internal/war-room/refresh); the nightly send of the same report to
 * webhooks/upcoming-closings, for the review texts, keeps it too, so
 * nothing new has to be scheduled. The secret is the upcoming-closings
 * Zap's.
 *
 * Every send is the whole picture for the dates the report covers
 * (lib/war-room/closing-schedule.ts). A report that can't be read is
 * refused with 422 and the reason is shown on the War Room, the stored
 * closings untouched.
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

  const sync = await syncClosingSchedule(body.report);
  if (!sync.ok) {
    return NextResponse.json(
      sync.status === 500 ? { error: "Internal server error" } : { error: sync.error, columns_found: sync.columns, problems: sync.problems },
      { status: sync.status },
    );
  }
  return NextResponse.json({ success: true, closings: sync.closings, removed: sync.removed, window: sync.window, problems: sync.problems });
}
