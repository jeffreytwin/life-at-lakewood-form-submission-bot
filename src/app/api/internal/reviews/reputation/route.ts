import { NextResponse } from "next/server";
import { describeError } from "@/lib/shared/describe-error";
import { refreshReputation } from "@/lib/reviews/reputation";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** POST /api/internal/reviews/reputation — the Reviews page's "Check Google now". */
export async function POST() {
  try {
    return NextResponse.json(await refreshReputation());
  } catch (error) {
    return NextResponse.json({ error: describeError(error) }, { status: 500 });
  }
}
