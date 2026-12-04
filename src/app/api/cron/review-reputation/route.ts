import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { refreshReputation } from "@/lib/reviews/reputation";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * GET /api/cron/review-reputation
 *
 * Once a day: asks Google for each location's rating and review count and
 * keeps the answer for the Reviews page (reviews/reputation.ts).
 */
export async function GET(request: NextRequest) {
  const authHeader = request.headers.get("authorization");
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    return NextResponse.json(await refreshReputation());
  } catch (error) {
    logger.error("Reputation run failed", { error: describeError(error) });
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
