import { NextRequest, NextResponse } from "next/server";
import { describeError } from "@/lib/shared/describe-error";
import { sendManualFollowUp } from "@/lib/reviews/run";

export const dynamic = "force-dynamic";

/**
 * POST /api/internal/reviews/[id]/follow-up
 *
 * The Reviews page's "Follow up" button: texts the agent the 5-star
 * question again, now, and keeps a record of it.
 */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    await sendManualFollowUp(id);
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ error: describeError(error) }, { status: 400 });
  }
}
