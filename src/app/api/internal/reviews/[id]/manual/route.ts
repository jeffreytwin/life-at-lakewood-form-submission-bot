import { NextRequest, NextResponse } from "next/server";
import { describeError } from "@/lib/shared/describe-error";
import { setWentManual } from "@/lib/reviews/run";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

async function respond(id: string, manual: boolean) {
  try {
    await setWentManual(id, manual);
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ error: describeError(error) }, { status: 400 });
  }
}

/**
 * POST /api/internal/reviews/[id]/manual
 *
 * The Reviews page's "Go manual" button: the agent is handling this client's
 * review themselves, so no more follow-ups are texted.
 */
export async function POST(_request: NextRequest, { params }: Params) {
  return respond((await params).id, true);
}

/** DELETE /api/internal/reviews/[id]/manual — "Resume follow-ups": takes it back. */
export async function DELETE(_request: NextRequest, { params }: Params) {
  return respond((await params).id, false);
}
