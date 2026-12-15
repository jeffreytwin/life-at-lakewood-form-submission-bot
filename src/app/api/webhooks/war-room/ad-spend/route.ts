import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { adSpendFeed, recordSyncError, recordSyncSuccess, replaceAdSpend } from "@/lib/war-room/store";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  // The ad account, as it names itself ("Life At Lakewood")
  account: z.string().trim().min(1).max(120),
  months: z
    .array(
      z.object({
        month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Month as 2026-03"),
        cost: z.number().nonnegative().max(100_000_000),
      }),
    )
    .min(1)
    .max(60),
});

/** The same key, compared without leaking where they differ. */
function sameKey(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * POST /api/webhooks/war-room/ad-spend
 *
 * A Google Ads account's spend by month, sent once a day by a script in
 * the account (Jeff, 2026-12-15): { key, account, months: [{ month:
 * "2026-10", cost: 17368.79 }, …] }, every month from January of last year
 * to the month in progress, zeros included. `key` is this feed's own
 * (AD_SPEND_WEBHOOK_KEY), so a script in an ad account holds nothing that
 * opens any other door.
 *
 * The account's months are replaced (store.ts, replaceAdSpend). The War
 * Room uses the spend to estimate Marketing where QuickBooks is behind
 * (metrics.ts, projectExpenses); it is not an expense by itself.
 */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);

  const key = String(body?.key || "").trim();
  const envKey = String(process.env.AD_SPEND_WEBHOOK_KEY || "").trim();
  if (!key || !envKey || !sameKey(key, envKey)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return NextResponse.json(
      { error: `Invalid payload: ${issue?.path.join(".") || "body"}: ${issue?.message ?? "not as expected"}` },
      { status: 400 },
    );
  }
  const { account, months } = parsed.data;
  // A month named twice: the later one stands.
  const rows = [...new Map(months.map((m) => [m.month, { month: m.month, cost: Math.round(m.cost * 100) / 100 }])).values()];

  try {
    await replaceAdSpend(account, rows);
    await recordSyncSuccess(adSpendFeed(account), rows.length);
    const sorted = rows.map((r) => r.month).sort();
    logger.info("War Room: ad spend synced", { account, months: rows.length, from: sorted[0], to: sorted[sorted.length - 1] });
    return NextResponse.json({ success: true, account, months: rows.length, from: sorted[0], to: sorted[sorted.length - 1] });
  } catch (error) {
    logger.error("War Room: ad spend sync failed", { account, error: describeError(error) });
    try {
      await recordSyncError(adSpendFeed(account), `Saving the spend failed: ${describeError(error)}`);
    } catch {
      /* already logged above */
    }
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
