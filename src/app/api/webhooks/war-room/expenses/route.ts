import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import type { SetAsideMonth } from "@/lib/war-room/bands";
import { buildExpenseItems, itemGaps } from "@/lib/war-room/expense-items";
import { isLeadershipPayment, splitLeadershipPay } from "@/lib/war-room/leadership";
import { parseQuickbooksDetail } from "@/lib/war-room/parse-quickbooks-detail";
import { parseQuickbooksLedger } from "@/lib/war-room/parse-quickbooks-ledger";
import { parseQuickbooksPnl } from "@/lib/war-room/parse-quickbooks-pnl";
import { sortMarketingByPayee } from "@/lib/war-room/payee-sorting";
import { easternParts } from "@/lib/war-room/sample-metrics";
import {
  EXPENSES_FEED,
  countQuickbooksExpenses,
  recordSyncError,
  recordSyncSuccess,
  replaceExpenseItems,
  replaceIncome,
  replaceQuickbooksExpenses,
  replaceSetAside,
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
 * { webhook_secret, report, detail?, draws? }. `report` may be the report's JSON
 * as text, or inside the envelope Zapier's API step wraps it in. `detail`
 * is the Profit and Loss Detail report for the same dates, sent the same
 * way: with it, payments to the leadership team count as Payroll and
 * distributions to them are left off (leadership.ts). `draws` is the
 * General Ledger report for the owner's draw accounts: with it, her
 * monthly pay counts as Payroll too. The secret is the
 * upcoming-closings Zap's, so no new one is needed.
 *
 * Each expense account is sorted into a War Room category
 * (parse-quickbooks-pnl.ts) and the months with spending are replaced
 * (store.ts, replaceQuickbooksExpenses). The report's total income by
 * month is kept too (replaceIncome), though the War Room no longer shows
 * it: its revenue is Salesforce's alone (Jeff, 2026-12-29). Months still to come are left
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
    const sorted = parsed.expenses.filter((e) => e.month <= thisMonth);
    const problems = [...parsed.problems];
    const ahead = parsed.expenses.length - sorted.length;
    if (ahead > 0) problems.push(`${ahead} amount${ahead === 1 ? "" : "s"} dated after this month left out until then`);

    // Leadership pay moves from Contractors to Payroll, and a distribution
    // to one of them comes off the dashboard, going by who each payment was
    // to (leadership.ts). That needs the detail report: without it the
    // expenses are stored as the summary sorts them.
    const detail = body.detail === undefined || body.detail === null || body.detail === "" ? null : parseQuickbooksDetail(body.detail);
    if (detail?.error) problems.push(detail.error);
    // The owner's monthly pay is a draw in QuickBooks, so it comes from her draw accounts' ledger.
    const ledger = body.draws === undefined || body.draws === null || body.draws === "" ? null : parseQuickbooksLedger(body.draws);
    if (ledger?.error) problems.push(ledger.error);
    const split = splitLeadershipPay({
      expenses: sorted,
      payments: detail && !detail.error ? detail.payments : null,
      draws: ledger && !ledger.error ? ledger.draws : null,
      months: [...new Set(sorted.map((e) => e.month))].sort(),
    });
    problems.push(...split.problems);
    // What is left in Advertising & Marketing is sorted by who was paid, so
    // the Marketing line is ad spend only (payee-sorting.ts).
    const marketing = sortMarketingByPayee({
      expenses: split.expenses,
      payments: detail && !detail.error ? detail.payments : null,
      months: [...new Set(sorted.map((e) => e.month))].sort(),
      skip: isLeadershipPayment,
    });
    const rows = marketing.expenses;

    // Giving, taxes and distributions: out of expenses and profit, shown in their own section.
    const aside = new Map<string, number>();
    for (const l of parsed.leftOff) if (l.month <= thisMonth) aside.set(`${l.month}|${l.kind}`, (aside.get(`${l.month}|${l.kind}`) ?? 0) + l.amount);
    for (const d of split.distributions) {
      const key = `${d.date.slice(0, 7)}|distributions`;
      aside.set(key, (aside.get(key) ?? 0) + d.amount);
    }
    const setAside: SetAsideMonth[] = [...aside.entries()]
      .map(([key, n]) => ({ month: key.split("|")[0], kind: key.split("|")[1] as SetAsideMonth["kind"], amount: Math.round(n * 100) / 100 }))
      .filter((r) => r.amount !== 0);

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
    // The same report's income, kept and not shown (Jeff, 2026-12-29). Its failure doesn't undo the expenses.
    const income = parsed.income.filter((i) => i.month <= thisMonth);
    try {
      await replaceIncome(months, income);
    } catch (error) {
      logger.error("War Room: saving QuickBooks income failed", { error: describeError(error) });
      problems.push(`The income couldn't be saved (${describeError(error)})`);
    }
    try {
      await replaceSetAside(months, setAside);
    } catch (error) {
      logger.error("War Room: saving giving, taxes and distributions failed", { error: describeError(error) });
      problems.push(`Giving, taxes and distributions couldn't be saved (${describeError(error)}); that section keeps its last figures`);
    }
    // The entries behind each line, for opening a line on the War Room.
    const items = detail && !detail.error ? buildExpenseItems({ payments: detail.payments, ownerItems: split.ownerItems, months }) : null;
    const gaps = items ? itemGaps(items, rows) : [];
    if (items) {
      try {
        await replaceExpenseItems(months, items);
      } catch (error) {
        logger.error("War Room: saving the individual entries failed", { error: describeError(error) });
        problems.push(`The individual entries couldn't be saved (${describeError(error)}); opening a line shows its last ones`);
      }
    }
    await recordSyncSuccess(EXPENSES_FEED, rows.length);
    const through = rows.reduce<string | null>((last, r) => (last === null || r.month > last ? r.month : last), null);
    logger.info("War Room: QuickBooks expenses synced", { amounts: rows.length, removed, through, problems });
    return NextResponse.json({
      success: true,
      amounts: rows.length,
      removed,
      income_months: income.length,
      leadership_pay: {
        moved_to_payroll: split.moved,
        distributions_left_off: split.distributions,
        by_account: split.byAccount,
        named_by_memo: split.namedByMemo,
        phantom_entries_left_out: split.phantoms,
        owner_pay_months: split.ownerPay.length,
        owner_pay_total: split.ownerPay.reduce((s, p) => s + p.amount, 0),
        owner_other_draws_not_counted: split.ownerOtherDraws,
      },
      commission_splits_left_out: split.commissionSplits,
      entries: items?.length ?? null,
      entry_gaps: gaps,
      contractor_payees: split.contractorPayees,
      marketing_moved: marketing.moved,
      marketing_payees: marketing.payees,
      set_aside: ["distributions", "taxes", "charity"].map((kind) => ({
        kind,
        total: Math.round(setAside.filter((r) => r.kind === kind).reduce((s, r) => s + r.amount, 0) * 100) / 100,
      })),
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
