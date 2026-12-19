import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ADMINS_ONLY, accessManager } from "@/lib/auth/owner";
import { HubUserError, createUser, listUsers } from "@/lib/auth/users";
import { describeError } from "@/lib/shared/describe-error";
import { logger } from "@/lib/shared/logger";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  name: z.string().trim().min(1, "Enter their name").max(120),
  email: z.string().trim().max(200).email("Enter their email address"),
  admin: z.boolean().optional(),
});

/**
 * GET /api/internal/users
 * Everyone with a login of their own (Jeff, 2026-12-19), and who is
 * asking: `owner` for the shared login, `you` for an admin's own id (null
 * for the owner). For the owner's login and admins only, as is everything
 * else here (lib/auth/owner.ts).
 */
export async function GET(request: NextRequest) {
  const manager = await accessManager(request);
  if (!manager) return NextResponse.json({ error: ADMINS_ONLY }, { status: 403 });
  try {
    return NextResponse.json({ users: await listUsers(), owner: manager.owner, you: manager.userId });
  } catch (error) {
    logger.error("Hub users: listing failed", { error: describeError(error) });
    return NextResponse.json({ error: describeError(error) }, { status: 500 });
  }
}

/**
 * POST /api/internal/users  { name, email, admin? }
 * Adds someone, as an admin if `admin` is true. `token` is for their
 * one-time set-password link (/set-password?token=…): it comes back this
 * once and is not kept.
 */
export async function POST(request: NextRequest) {
  const manager = await accessManager(request);
  if (!manager) return NextResponse.json({ error: ADMINS_ONLY }, { status: 403 });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Enter a name and an email address" }, { status: 400 });
  }
  try {
    const { user, token } = await createUser(parsed.data);
    logger.info("Hub users: added", { id: user.id, admin: user.isAdmin, by: manager.userId ?? "owner" });
    return NextResponse.json({ user, token });
  } catch (error) {
    if (error instanceof HubUserError) return NextResponse.json({ error: error.message }, { status: 409 });
    logger.error("Hub users: adding failed", { error: describeError(error) });
    return NextResponse.json({ error: describeError(error) }, { status: 500 });
  }
}
