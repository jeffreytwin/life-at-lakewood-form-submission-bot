import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { runReviewRequests } from "@/lib/reviews/run";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * GET /api/cron/review-requests
 *
 * Hourly: texts each upcoming closing's agent whatever it is due (the
 * 5-star question, one reminder, or the day-after message to copy to the
 * client), and retries any yes Zapier has not taken (reviews/run.ts).
 */
export async function GET(request: NextRequest) {
  const authHeader = request.headers.get("authorization");
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    return NextResponse.json(await runReviewRequests());
  } catch (error) {
    logger.error("Review requests run failed", { error: describeError(error) });
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
