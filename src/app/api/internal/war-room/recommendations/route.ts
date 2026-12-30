import { after, NextResponse } from "next/server";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { getBoard, startRun } from "@/lib/war-room/recommendations-store";
import { carryOutRun } from "@/lib/war-room/run-recommendations";

export const dynamic = "force-dynamic";
// Claude is given up to four minutes, and one more try.
export const maxDuration = 600;

/** GET /api/internal/war-room/recommendations: the AI Recommendations as they stand (RecommendationBoard). */
export async function GET() {
  try {
    return NextResponse.json(await getBoard());
  } catch (error) {
    logger.error("War Room: reading the recommendations failed", { error: describeError(error) });
    return NextResponse.json({ error: describeError(error) }, { status: 500 });
  }
}

/**
 * POST /api/internal/war-room/recommendations
 * The New Briefing button (Jeff, 2026-12-29): a run now, rather than on
 * Monday. Answers at once and goes on without the page, which asks GET
 * until it is no longer running. 409 when one is already at work.
 */
export async function POST() {
  try {
    const runId = await startRun("manual");
    if (!runId) return NextResponse.json({ error: "A briefing is already being written" }, { status: 409 });
    after(() => carryOutRun(runId));
    return NextResponse.json({ running: true }, { status: 202 });
  } catch (error) {
    logger.error("War Room: starting the recommendations failed", { error: describeError(error) });
    return NextResponse.json({ error: describeError(error) }, { status: 500 });
  }
}
