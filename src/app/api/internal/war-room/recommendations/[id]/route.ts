import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logger } from "@/lib/shared/logger";
import { describeError } from "@/lib/shared/describe-error";
import { setRecommendationStatus } from "@/lib/war-room/recommendations-store";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ status: z.enum(["open", "kept", "removed"]) });

/** PATCH /api/internal/war-room/recommendations/:id  Body: { status }: keeps one, removes it, or puts it back. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = z.uuid().safeParse((await params).id);
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!id.success || !body.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  try {
    const found = await setRecommendationStatus(id.data, body.data.status);
    return found
      ? NextResponse.json({ ok: true })
      : NextResponse.json({ error: "A newer briefing has replaced that insight. Reload to see it." }, { status: 404 });
  } catch (error) {
    logger.error("War Room: changing a recommendation failed", { error: describeError(error) });
    return NextResponse.json({ error: describeError(error) }, { status: 500 });
  }
}
