import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ADMINS_ONLY, accessManager } from "@/lib/auth/owner";
import { newSetupLink, setUserActive, setUserAdmin } from "@/lib/auth/users";
import { describeError } from "@/lib/shared/describe-error";
import { logger } from "@/lib/shared/logger";

export const dynamic = "force-dynamic";

const bodySchema = z.union([
  z.object({ active: z.boolean() }).strict(),
  z.object({ admin: z.boolean() }).strict(),
  z.object({ newLink: z.literal(true) }).strict(),
]);

/**
 * PATCH /api/internal/users/:id  { active }, { admin } or { newLink: true }
 * Removes someone's access or gives it back; makes them an admin or no
 * longer one; or makes them a new one-time set-password link (`token`,
 * returned this once), for a link that ran out or a forgotten password.
 * For the owner's login and admins only.
 *
 * An admin can't remove their own access or their own admin status: a
 * slip there would lock them out of this page. Another admin, or the
 * owner's login, does it.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const manager = await accessManager(request);
  if (!manager) return NextResponse.json({ error: ADMINS_ONLY }, { status: 403 });
  const { id } = await params;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || !z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const change = parsed.data;
  const by = manager.userId ?? "owner";
  if (manager.userId === id && (("active" in change && !change.active) || ("admin" in change && !change.admin))) {
    return NextResponse.json(
      { error: "You can't remove your own access or admin status. Another admin can do it for you." },
      { status: 400 },
    );
  }
  try {
    if ("newLink" in change) {
      const made = await newSetupLink(id);
      if (!made) return NextResponse.json({ error: "No one with access by that id" }, { status: 404 });
      logger.info("Hub users: new set-password link", { id, by });
      return NextResponse.json(made);
    }
    if ("admin" in change) {
      const user = await setUserAdmin(id, change.admin);
      if (!user) return NextResponse.json({ error: "No one by that id" }, { status: 404 });
      logger.info(change.admin ? "Hub users: made an admin" : "Hub users: no longer an admin", { id, by });
      return NextResponse.json({ user });
    }
    const user = await setUserActive(id, change.active);
    if (!user) return NextResponse.json({ error: "No one by that id" }, { status: 404 });
    logger.info(change.active ? "Hub users: access given back" : "Hub users: access removed", { id, by });
    return NextResponse.json({ user });
  } catch (error) {
    logger.error("Hub users: change failed", { id, error: describeError(error) });
    return NextResponse.json({ error: describeError(error) }, { status: 500 });
  }
}
