import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { EXPENSE_CATEGORIES, shownExpenses } from "@/lib/war-room/metrics";
import { easternParts } from "@/lib/war-room/sample-metrics";
import { EXPENSES_FEED, adSpendForEstimates, getSync, listExpenses, saveExpenses } from "@/lib/war-room/store";

export const dynamic = "force-dynamic";

// Below zero is allowed: QuickBooks shows a refund as a negative (migration 102).
const amount = z.number().min(-100_000_000).max(100_000_000).nullable().optional();

const bodySchema = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Month as 2026-03"),
  amounts: z.object(Object.fromEntries(EXPENSE_CATEGORIES.map((c) => [c, amount])) as Record<
    (typeof EXPENSE_CATEGORIES)[number],
    typeof amount
  >),
});

/**
 * GET /api/internal/war-room/expenses?year=2026
 * The year's expenses as stored: [{ month, category, amount }], one per
 * category entered for a month. `projections` lists the ones the War Room
 * is estimating while QuickBooks looks behind (metrics.ts,
 * projectExpenses): [{ month, category, actual, estimate, adSpend? }].
 * None while estimates are off (metrics.ts, EXPENSE_ESTIMATES).
 */
export async function GET(request: NextRequest) {
  const year = Number(request.nextUrl.searchParams.get("year")) || easternParts(new Date()).year;
  try {
    const [expenses, sync] = await Promise.all([listExpenses(year), getSync(EXPENSES_FEED).catch(() => null)]);
    const now = new Date();
    const projections = sync?.syncedAt
      ? shownExpenses({
          year,
          now,
          expenses,
          history: await listExpenses(year - 1),
          ...(await adSpendForEstimates(year, now)),
        }).projections
      : [];
    return NextResponse.json({ year, expenses, projections });
  } catch (error) {
    logger.error("War Room: loading expenses failed", { year, error: describeError(error) });
    return NextResponse.json({ error: describeError(error) }, { status: 500 });
  }
}

/**
 * PUT /api/internal/war-room/expenses
 * Body: { month: "2026-03", amounts: { marketing: 41000, software: null, … } }.
 * Replaces the month's expenses, in dollars; a category null or left out
 * is cleared. QuickBooks' next send replaces a month it has spending in.
 */
export async function PUT(request: NextRequest) {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid expenses" }, { status: 400 });
  }
  const { month, amounts } = parsed.data;
  try {
    await saveExpenses(month, amounts);
    return NextResponse.json({ ok: true });
  } catch (error) {
    logger.error("War Room: saving expenses failed", { month, error: describeError(error) });
    return NextResponse.json({ error: describeError(error) }, { status: 500 });
  }
}
