import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { startRun, weeklyRunDoneSince } from "@/lib/war-room/recommendations-store";
import { carryOutRun } from "@/lib/war-room/run-recommendations";

export const dynamic = "force-dynamic";
export const maxDuration = 600;

const DAY_MS = 86_400_000;

/**
 * GET /api/cron/war-room-recommendations
 *
 * Mondays before the day starts, after the night's Salesforce and
 * QuickBooks pulls: the War Room's AI Recommendations for the week (Jeff,
 * 2026-12-29). It is called three times that morning so one failure
 * doesn't cost the week; once a run is in, the later calls do nothing.
 */
export async function GET(request: NextRequest) {
  const authHeader = request.headers.get("authorization");
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    if (await weeklyRunDoneSince(new Date(Date.now() - DAY_MS))) return NextResponse.json({ skipped: "already done this week" });
    const runId = await startRun("weekly");
    if (!runId) return NextResponse.json({ skipped: "a run is already at work" });
    const result = await carryOutRun(runId);
    return NextResponse.json(result, { status: result.ok ? 200 : 500 });
  } catch (error) {
    logger.error("War Room recommendations: the weekly run failed", { error: describeError(error) });
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
