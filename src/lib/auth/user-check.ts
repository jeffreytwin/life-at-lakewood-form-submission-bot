import type { Session } from "./session";

/**
 * Whether the person a session belongs to may still use the Hub
 * (2026-12-19): their login is active, and the session was signed after
 * their password was last set and their access last removed. Asked by the
 * middleware on every request, so the answer is kept for a minute: removing
 * someone, or a new password, takes hold within that minute.
 *
 * Plain fetch against Supabase's REST API rather than the client library:
 * this runs in the middleware (edge runtime). The shared login's session
 * names no one and is not checked here.
 */

const KEEP_MS = 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Standing {
  active: boolean;
  /** Sessions signed before this, in seconds, no longer count */
  validFrom: number;
  at: number;
}

const known = new Map<string, Standing>();

/** For tests: forget what is kept. */
export function forgetUserStandings() {
  known.clear();
}

async function readStanding(userId: string, now: number): Promise<Standing | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Missing Supabase environment variables");
  const res = await fetch(`${url}/rest/v1/hub_users?id=eq.${userId}&select=is_active,sessions_valid_from`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Supabase answered ${res.status}`);
  const rows = (await res.json()) as { is_active: boolean; sessions_valid_from: string }[];
  const row = rows[0];
  // No such person any more: not allowed, and that is an answer worth keeping.
  if (!row) return { active: false, validFrom: 0, at: now };
  return { active: row.is_active === true, validFrom: Math.floor(Date.parse(row.sessions_valid_from) / 1000), at: now };
}

export async function sessionStillAllowed(session: Session, now = Date.now()): Promise<boolean> {
  if (session.userId === null) return true;
  if (!UUID.test(session.userId) || session.issuedAt === null) return false;
  let standing = known.get(session.userId);
  if (!standing || now - standing.at > KEEP_MS) {
    try {
      const fresh = await readStanding(session.userId, now);
      if (fresh) {
        standing = fresh;
        known.set(session.userId, fresh);
      }
    } catch (error) {
      // Supabase couldn't be asked. The last answer stands if there is one;
      // with none, no one is let in on a guess.
      console.error("Hub login: checking a person's access failed", error instanceof Error ? error.message : error);
      if (!standing) return false;
    }
  }
  if (!standing) return false;
  return standing.active && session.issuedAt >= standing.validFrom;
}
