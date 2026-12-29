import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { InsightsUnavailable, generateInsights } from "@/lib/war-room/generate-insights";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const money = z.number().finite().min(-1e10).max(1e10);
const rate = z.number().finite().min(0).max(100).nullable();

const bodySchema = z.object({
  facts: z.object({
    period: z.string().trim().min(1).max(60),
    year: z.number().int().min(2000).max(2100),
    agents: z
      .array(
        z.object({
          name: z.string().trim().min(1).max(200),
          status: z.enum(["rookie", "veteran", "inactive", "not on the Agents page"]),
          contracts: z.number().int().min(0).max(100000),
          postSplit: money,
          agentCommission: money.nullable(),
          avgDealSize: money.nullable(),
          closeRate12mPct: rate,
          closeRateAllTimePct: rate,
          goal: z.string().max(200).nullable(),
          pace: z.string().max(200).nullable(),
        }),
      )
      .min(1)
      .max(200),
    totals: z.object({ contracts: z.number().int().min(0), postSplit: money, agentCommission: money.nullable() }),
    medianCloseRate12mPct: z.object({ allActive: rate, rookies: rate, veterans: rate }),
    closeRateMarkPct: z.number().finite().min(0).max(100),
  }),
  /** The headlines already on the page */
  previous: z.array(z.string().max(300)).max(40).optional(),
});

/**
 * POST /api/internal/war-room/insights
 * The War Room's Generate insights button (Jeff, 2026-12-29): the Agent
 * Performance table as the page shows it, sent to Claude, and a handful
 * of observations back: { insights: [{ headline, detail }], generatedAt }.
 * Signed-in only, as every /api/internal feed is (middleware). Nothing is
 * stored. 503 with a reason when Claude has nothing to show.
 */
export async function POST(request: NextRequest) {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "The table couldn't be read", details: parsed.error.issues.slice(0, 5) }, { status: 400 });
  }
  try {
    const insights = await generateInsights(parsed.data.facts, parsed.data.previous ?? []);
    return NextResponse.json({ insights, generatedAt: new Date().toISOString() });
  } catch (error) {
    if (error instanceof InsightsUnavailable) {
      logger.warn("War Room: no insights", { reason: error.message });
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    logger.error("War Room: generating insights failed", { error: describeError(error) });
    return NextResponse.json({ error: "Something went wrong asking for insights. Try again." }, { status: 500 });
  }
}
