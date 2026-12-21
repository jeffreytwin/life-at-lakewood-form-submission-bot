import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { contractsOf } from "@/lib/war-room/bands";
import { easternDate } from "@/lib/war-room/metrics";
import { listMonthContracts, listOpenClosings } from "@/lib/war-room/store";

export const dynamic = "force-dynamic";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * GET /api/internal/war-room/contracts?month=2026-11
 * GET /api/internal/war-room/contracts?months=2026-10,2026-11&agent=Ada%20Park
 *
 * The contracts booked in a month, or in several, newest month first and
 * the biggest share to the business first within a month: who the client
 * is, whose contract it is, the site it came from, and what it is worth
 * before and after the split, with the commission to the agent (Jeff,
 * 2026-12-19). What is behind a month of the War Room's chart, and with
 * `agent`, behind one salesperson's line on the Agent Performance table
 * ("Not set" for the contracts Salesforce names no one on).
 *
 * GET /api/internal/war-room/contracts?closing=2026-12,2027-01
 *
 * The contracts expected to close in those months (by Estimated Close
 * Date, and Closing Date without one) that Salesforce doesn't have down
 * as Closed - Won, soonest first (Jeff, 2026-12-21): what is behind the
 * income a period still expects. `today` is the date in Eastern time: a
 * closing expected before it has lapsed, and isn't counted as still to
 * come.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const closing = params.get("closing");
  if (closing !== null) {
    const closingMonths = closing.split(",").filter((m) => m !== "");
    if (closingMonths.length === 0 || closingMonths.length > 24 || !closingMonths.every((m) => MONTH.test(m))) {
      return NextResponse.json({ error: "Which month?" }, { status: 400 });
    }
    try {
      return NextResponse.json({ closing: closingMonths, today: easternDate(new Date()), contracts: await listOpenClosings(closingMonths) });
    } catch (error) {
      logger.error("War Room: listing closings failed", { months: closingMonths, error: describeError(error) });
      return NextResponse.json({ error: describeError(error) }, { status: 500 });
    }
  }
  const month = params.get("month");
  const months = month !== null ? [month] : (params.get("months") ?? "").split(",").filter((m) => m !== "");
  if (months.length === 0 || months.length > 24 || !months.every((m) => MONTH.test(m))) {
    return NextResponse.json({ error: "Which month?" }, { status: 400 });
  }
  const agent = params.get("agent");
  if (agent !== null && agent.trim() === "") return NextResponse.json({ error: "Whose contracts?" }, { status: 400 });
  try {
    const all = await listMonthContracts(months);
    const contracts = agent === null ? all : contractsOf(all, agent);
    return NextResponse.json(month !== null ? { month, contracts } : { months, ...(agent !== null ? { agent } : {}), contracts });
  } catch (error) {
    logger.error("War Room: listing contracts failed", { months, error: describeError(error) });
    return NextResponse.json({ error: describeError(error) }, { status: 500 });
  }
}
