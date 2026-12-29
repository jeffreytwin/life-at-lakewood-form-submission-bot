import { createHash, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { siteForAccount } from "@/lib/google-ads/pull";
import { SITES } from "@/lib/site-metrics/parse-metric-report";
import { AD_SOURCES, adSpendFeed, recordSyncError, recordSyncSuccess, replaceAdSpend } from "@/lib/war-room/store";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  // The ad platform; Google Ads when left out, as its scripts send it
  source: z.enum(AD_SOURCES).default("google_ads"),
  // The ad account, named for its site ("Life At Lakewood")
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

/**
 * The SHA-256 of this feed's key (made 2026-12-15, 256 random bits). Only
 * the fingerprint is kept here: it can't be turned back into the key, which
 * lives in the Google Ads scripts alone. To change the key, make a new one,
 * put its fingerprint here and paste the key into each script; or set
 * AD_SPEND_WEBHOOK_KEY on the hub to the key itself, which is also accepted.
 */
const KEY_SHA256 = "a06c060f262a06537ac82db03afffed51d2e1558a2e4e3b323231ba2bd9d4008";

/** The same text, compared without leaking where they differ. */
function same(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function keyAccepted(key: string): boolean {
  if (!key) return false;
  const envKey = String(process.env.AD_SPEND_WEBHOOK_KEY || "").trim();
  if (envKey && same(key, envKey)) return true;
  return same(createHash("sha256").update(key).digest("hex"), KEY_SHA256);
}

/**
 * POST /api/webhooks/war-room/ad-spend
 *
 * An ad account's spend by month (Jeff, 2026-12-15): { key, source?,
 * account, months: [{ month: "2026-10", cost: 17368.79 }, …] }. A script in
 * each Google Ads account sends it once a day, every month from January of
 * last year to the month in progress, zeros included; `source` is
 * "meta_ads" or "microsoft_ads" for the other two platforms. `key` is this feed's own (see
 * KEY_SHA256), so a script in an ad account holds nothing that opens any
 * other door.
 *
 * Since 2026-12-28 the hub reads Google Ads spend itself
 * (lib/google-ads/pull.ts), writing the same rows; this door stays for
 * Meta and Microsoft, which are still read by hand.
 *
 * The spend is kept under the site the account is named for, as the hub's
 * own pull keeps it (google-ads/pull.ts, siteForAccount): a Google Ads
 * account is named as its owner named it, which need not be the site's
 * name letter for letter, and spend kept under another spelling would sit
 * beside the site's instead of replacing it. An account named for no site
 * is refused with 422, and nothing is stored.
 *
 * The account's months are replaced (store.ts, replaceAdSpend). The War
 * Room uses the spend to estimate Marketing where QuickBooks is behind
 * (metrics.ts, projectExpenses); it is not an expense by itself.
 */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);

  if (!keyAccepted(String(body?.key || "").trim())) {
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
  const { source, months } = parsed.data;
  const account = siteForAccount(parsed.data.account);
  if (!account) {
    logger.warn("War Room: ad spend from an account named for no site", { source, account: parsed.data.account });
    return NextResponse.json(
      { error: `"${parsed.data.account}" isn't named for one of the sites (${SITES.join(", ")}), so its spend wasn't stored` },
      { status: 422 },
    );
  }
  // A month named twice: the later one stands.
  const rows = [...new Map(months.map((m) => [m.month, { month: m.month, cost: Math.round(m.cost * 100) / 100 }])).values()];

  try {
    await replaceAdSpend(source, account, rows);
    await recordSyncSuccess(adSpendFeed(source, account), rows.length);
    const sorted = rows.map((r) => r.month).sort();
    logger.info("War Room: ad spend synced", { source, account, months: rows.length, from: sorted[0], to: sorted[sorted.length - 1] });
    return NextResponse.json({ success: true, source, account, months: rows.length, from: sorted[0], to: sorted[sorted.length - 1] });
  } catch (error) {
    logger.error("War Room: ad spend sync failed", { source, account, error: describeError(error) });
    try {
      await recordSyncError(adSpendFeed(source, account), `Saving the spend failed: ${describeError(error)}`);
    } catch {
      /* already logged above */
    }
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
