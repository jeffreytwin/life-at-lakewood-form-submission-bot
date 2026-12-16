import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { SET_ASIDE_KINDS } from "@/lib/war-room/bands";
import { EXPENSE_CATEGORIES } from "@/lib/war-room/metrics";
import { listExpenseItems } from "@/lib/war-room/store";

export const dynamic = "force-dynamic";

const LINES = new Set<string>([...EXPENSE_CATEGORIES, ...SET_ASIDE_KINDS]);

/**
 * GET /api/internal/war-room/expense-items?line=payroll&months=2026-01,2026-02
 * The QuickBooks entries behind one line of Where The Money Goes, for the
 * months asked for, newest first (Jeff, 2026-12-15).
 */
export async function GET(request: NextRequest) {
  const line = request.nextUrl.searchParams.get("line") ?? "";
  const months = (request.nextUrl.searchParams.get("months") ?? "").split(",").filter((m) => /^\d{4}-\d{2}$/.test(m));
  if (!LINES.has(line)) return NextResponse.json({ error: "Unknown line" }, { status: 400 });
  if (months.length === 0 || months.length > 24) return NextResponse.json({ error: "Send the months to list" }, { status: 400 });
  try {
    const items = await listExpenseItems(line, months);
    return NextResponse.json({ line, months, items });
  } catch (error) {
    logger.error("War Room: listing a line's entries failed", { line, error: describeError(error) });
    return NextResponse.json({ error: describeError(error) }, { status: 500 });
  }
}
