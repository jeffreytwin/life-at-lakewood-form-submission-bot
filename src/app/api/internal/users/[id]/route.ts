import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { OWNER_ONLY, isOwnerRequest } from "@/lib/auth/owner";
import { newSetupLink, setUserActive } from "@/lib/auth/users";
import { describeError } from "@/lib/shared/describe-error";
import { logger } from "@/lib/shared/logger";

export const dynamic = "force-dynamic";

const bodySchema = z.union([z.object({ active: z.boolean() }).strict(), z.object({ newLink: z.literal(true) }).strict()]);

/**
 * PATCH /api/internal/users/:id  { active } or { newLink: true }
 * Removes someone's access or gives it back; or makes them a new one-time
 * set-password link (`token`, returned this once), for a link that ran out
 * or a forgotten password. For the shared login only.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await isOwnerRequest(request))) return NextResponse.json({ error: OWNER_ONLY }, { status: 403 });
  const { id } = await params;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || !z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  try {
    if ("newLink" in parsed.data) {
      const made = await newSetupLink(id);
      if (!made) return NextResponse.json({ error: "No one with access by that id" }, { status: 404 });
      logger.info("Hub users: new set-password link", { id });
      return NextResponse.json(made);
    }
    const user = await setUserActive(id, parsed.data.active);
    if (!user) return NextResponse.json({ error: "No one by that id" }, { status: 404 });
    logger.info(parsed.data.active ? "Hub users: access given back" : "Hub users: access removed", { id });
    return NextResponse.json({ user });
  } catch (error) {
    logger.error("Hub users: change failed", { id, error: describeError(error) });
    return NextResponse.json({ error: describeError(error) }, { status: 500 });
  }
}
