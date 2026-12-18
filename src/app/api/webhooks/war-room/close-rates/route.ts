import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { asRecord, unwrapReport } from "@/lib/reviews/parse-closings-report";
import { parseCloseRateReport } from "@/lib/salesforce/parse-close-rate-report";
import { ALL_TIME_CLOSE_RATE_FEED, recordSyncError, recordSyncSuccess, saveAllTimeCloseRates } from "@/lib/war-room/store";

export const dynamic = "force-dynamic";

/** Kept for the War Room; a failure to keep it is only logged. */
async function noteFailure(message: string): Promise<void> {
  try {
    await recordSyncError(ALL_TIME_CLOSE_RATE_FEED, message);
  } catch (error) {
    logger.error("War Room: recording a close rate report failure failed", { message, error: describeError(error) });
  }
}

/**
 * POST /api/webhooks/war-room/close-rates
 *
 * The agents' overall close rates, for the War Room's Agent Performance
 * table (Jeff, 2026-12-18): a copy of the Salesforce report "Close Rate
 * (Trailing 12 Months)" with its dates set to All Time, sent by the report
 * relay Zap exactly as the Analytics API returns it: { webhook_secret,
 * report }. The secret is the upcoming-closings Zap's, as for the relay's
 * other reports. The twelve-month rates still come by their own Zap
 * (webhooks/close-rates), which routing scores by; this one only fills
 * agents.close_rate_all_time, which nothing scores by.
 *
 * Each agent's rate is read as that report's is (salesforce/
 * parse-close-rate-report.ts) and written to the agent with that
 * Salesforce user id; an owner who isn't an agent in the hub is skipped.
 *
 * Refused with 422, and the reason kept, when the report can't be read,
 * names no agent the hub has, or still has a start date on its date range:
 * that is some other span of time, not all of it.
 */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);

  const secret = String(body?.webhook_secret || "").trim();
  const envSecret = String(process.env.ZAPIER_UPCOMING_CLOSINGS_WEBHOOK_SECRET || "").trim();
  if (!secret || !envSecret || secret !== envSecret) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (body.report === undefined || body.report === null || body.report === "") {
    return NextResponse.json({ error: "Invalid payload: send the Salesforce report as `report`" }, { status: 400 });
  }

  const refuse = async (error: string) => {
    logger.error("War Room: close rate report refused", { error });
    await noteFailure(error);
    return NextResponse.json({ error }, { status: 422 });
  };

  const report = unwrapReport(body.report);
  if (!report) return refuse("No Salesforce report found in the payload");
  const dates = asRecord(asRecord(report.reportMetadata)?.standardDateFilter);
  if (typeof dates?.startDate === "string" && dates.startDate) {
    return refuse(`The report only goes back to ${dates.startDate}: set its date range to All Time`);
  }

  let rates: { salesforceUserId: string; rate: number }[];
  try {
    rates = parseCloseRateReport(report)
      .filter((a) => Number.isFinite(a.close_rate_trailing_12m) && a.close_rate_trailing_12m >= 0 && a.close_rate_trailing_12m <= 1)
      .map((a) => ({ salesforceUserId: a.salesforce_user_id, rate: a.close_rate_trailing_12m }));
  } catch (error) {
    return refuse(`The report couldn't be read: ${describeError(error)}`);
  }
  if (rates.length === 0) return refuse("The report has no close rates by agent");

  try {
    const updated = await saveAllTimeCloseRates(rates);
    if (updated === 0) return refuse("None of the report's owners is an agent in the hub");
    await recordSyncSuccess(ALL_TIME_CLOSE_RATE_FEED, updated);
    logger.info("War Room: overall close rates synced", { inReport: rates.length, updated });
    return NextResponse.json({ success: true, agents: updated, skipped: rates.length - updated });
  } catch (error) {
    logger.error("War Room: saving overall close rates failed", { error: describeError(error) });
    await noteFailure(`Saving the report failed: ${describeError(error)}`);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
