import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { parseQuickbooksPnl } from "@/lib/war-room/parse-quickbooks-pnl";
import { easternParts } from "@/lib/war-room/sample-metrics";
import {
  EXPENSES_FEED,
  countQuickbooksExpenses,
  recordSyncError,
  recordSyncSuccess,
  replaceIncome,
  replaceQuickbooksExpenses,
} from "@/lib/war-room/store";

export const dynamic = "force-dynamic";

/** Kept on the War Room page; a failure to keep it is only logged. */
async function noteFailure(message: string): Promise<void> {
  try {
    await recordSyncError(EXPENSES_FEED, message);
  } catch (error) {
    logger.error("War Room: recording a QuickBooks report failure failed", { message, error: describeError(error) });
  }
}

/**
 * POST /api/webhooks/war-room/expenses
 *
 * QuickBooks' Profit and Loss with a column per month, sent by a Zap
 * exactly as the QuickBooks API returns it (Jeff, 2026-12-15):
 * { webhook_secret, report }. `report` may be the report's JSON as text,
 * or inside the envelope Zapier's API step wraps it in. The secret is the
 * upcoming-closings Zap's, so no new one is needed.
 *
 * Each expense account is sorted into a War Room category
 * (parse-quickbooks-pnl.ts) and the months with spending are replaced
 * (store.ts, replaceQuickbooksExpenses). The report's total income by
 * month is kept too (replaceIncome), for realized profit. Months still to come are left
 * out: profit counts through the last month with expenses, and a bill
 * dated ahead shouldn't stretch that.
 *
 * A report that can't be read, or whose accounts don't add up to
 * QuickBooks' own total, is refused with 422 and the reason is shown on
 * the War Room, the stored expenses untouched. So is one with no spending
 * at all while QuickBooks amounts are held for its months.
 */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);

  const secret = String(body?.webhook_secret || "").trim();
  const envSecret = String(process.env.ZAPIER_UPCOMING_CLOSINGS_WEBHOOK_SECRET || "").trim();
  if (!secret || !envSecret || secret !== envSecret) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (body.report === undefined || body.report === null || body.report === "") {
    return NextResponse.json({ error: "Invalid payload: send the QuickBooks report as `report`" }, { status: 400 });
  }

  const parsed = parseQuickbooksPnl(body.report);
  try {
    const today = easternParts(new Date());
    const thisMonth = `${today.year}-${String(today.month).padStart(2, "0")}`;
    const months = parsed.months.filter((m) => m <= thisMonth);
    const rows = parsed.expenses.filter((e) => e.month <= thisMonth);
    const problems = [...parsed.problems];
    const ahead = parsed.expenses.length - rows.length;
    if (ahead > 0) problems.push(`${ahead} amount${ahead === 1 ? "" : "s"} dated after this month left out until then`);

    let refusal = parsed.error;
    if (!refusal && rows.length === 0 && months.length > 0) {
      const held = await countQuickbooksExpenses(months);
      if (held > 0) {
        refusal = `The report has no expenses, but ${held} QuickBooks amounts are held for ${months[0]} to ${months[months.length - 1]}; kept them`;
      }
    }
    if (refusal) {
      logger.error("War Room: QuickBooks report refused", { error: refusal, problems });
      await noteFailure(refusal);
      return NextResponse.json({ error: refusal, problems }, { status: 422 });
    }

    const { removed } = await replaceQuickbooksExpenses(months, rows);
    // The same report's income, for realized profit. Its failure doesn't undo the expenses.
    const income = parsed.income.filter((i) => i.month <= thisMonth);
    try {
      await replaceIncome(months, income);
    } catch (error) {
      logger.error("War Room: saving QuickBooks income failed", { error: describeError(error) });
      problems.push(`The income couldn't be saved (${describeError(error)}); realized profit keeps its last figures`);
    }
    await recordSyncSuccess(EXPENSES_FEED, rows.length);
    const through = rows.reduce<string | null>((last, r) => (last === null || r.month > last ? r.month : last), null);
    logger.info("War Room: QuickBooks expenses synced", { amounts: rows.length, removed, through, problems });
    return NextResponse.json({
      success: true,
      amounts: rows.length,
      removed,
      income_months: income.length,
      months: { from: months[0] ?? null, through },
      accounts: parsed.accounts,
      problems,
    });
  } catch (error) {
    logger.error("War Room: QuickBooks report sync failed", { error: describeError(error) });
    await noteFailure(`Saving the report failed: ${describeError(error)}`);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
