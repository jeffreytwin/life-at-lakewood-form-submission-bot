import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { listMonthContracts } from "@/lib/war-room/store";

export const dynamic = "force-dynamic";

/**
 * GET /api/internal/war-room/contracts?month=2026-11
 * The contracts booked in one month, biggest share to the business first:
 * who the client is, whose contract it is, the site it came from, and what
 * it is worth before and after the split (Jeff, 2026-12-19). What is
 * behind a month of the War Room's chart.
 */
export async function GET(request: NextRequest) {
  const month = request.nextUrl.searchParams.get("month") ?? "";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return NextResponse.json({ error: "Which month?" }, { status: 400 });
  try {
    return NextResponse.json({ month, contracts: await listMonthContracts(month) });
  } catch (error) {
    logger.error("War Room: listing a month's contracts failed", { month, error: describeError(error) });
    return NextResponse.json({ error: describeError(error) }, { status: 500 });
  }
}
