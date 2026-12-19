import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { AGENT_GOAL_KINDS, personKey } from "@/lib/war-room/bands";
import { listAgentGoals, saveAgentGoals } from "@/lib/war-room/store";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  year: z.number().int().min(2000).max(2100),
  goals: z
    .array(
      z
        .object({
          name: z.string().trim().min(1).max(200),
          kind: z.enum(AGENT_GOAL_KINDS),
          target: z.number().positive().max(1_000_000_000),
        })
        .refine((g) => g.kind !== "contracts" || Number.isInteger(g.target), "A contracts goal is a whole number"),
    )
    .max(500)
    .refine((gs) => gs.every((g) => personKey(g.name) !== ""), "Each goal needs a name")
    .refine((gs) => new Set(gs.map((g) => personKey(g.name))).size === gs.length, "Each salesperson once"),
});

/**
 * GET /api/internal/war-room/agent-goals?year=2027
 * A year's agent goals on their own, for the Edit Goals window: next
 * year's are set before it begins (Jeff, 2026-12-19), and the bands only
 * carry the year in progress.
 */
export async function GET(request: NextRequest) {
  const year = Number(request.nextUrl.searchParams.get("year"));
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    return NextResponse.json({ error: "Which year?" }, { status: 400 });
  }
  try {
    return NextResponse.json({ year, goals: await listAgentGoals(year) });
  } catch (error) {
    logger.error("War Room: loading agent goals failed", { year, error: describeError(error) });
    return NextResponse.json({ error: describeError(error) }, { status: 500 });
  }
}

/**
 * PUT /api/internal/war-room/agent-goals
 * Body: { year, goals: [{ name, kind, target }] }. Each salesperson's goal
 * for the year, set from the War Room's Agent Performance table (Jeff,
 * 2026-12-18): `kind` "contracts" with a whole number of contracts booked,
 * or "commission" with dollars of commission to the agent. Replaces the
 * year's goals: anyone left out has theirs cleared.
 */
export async function PUT(request: NextRequest) {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid goals" }, { status: 400 });
  }
  const { year, goals } = parsed.data;
  try {
    await saveAgentGoals(year, goals);
    return NextResponse.json({ ok: true });
  } catch (error) {
    logger.error("War Room: saving agent goals failed", { year, error: describeError(error) });
    return NextResponse.json({ error: describeError(error) }, { status: 500 });
  }
}
