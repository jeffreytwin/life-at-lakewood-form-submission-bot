import { createHash, randomBytes } from "node:crypto";
import { supabase } from "@/lib/supabase/client";
import { decoyHash, hashPassword, passwordProblem, verifyPassword } from "./passwords";

/**
 * The people with a Hub login of their own (Jeff, 2026-12-19; migration
 * 113, hub_users). Someone is added with a name and an email and gets a
 * one-time link to a page where they choose their password; nobody is ever
 * sent one. The shared login (LOGIN_USERNAME, LOGIN_PASSWORD) is separate
 * and still works: it is the owner's. It manages this list, and so does
 * anyone on it who is an admin (migration 114), so that access to the Hub
 * does not hang on one person.
 */

/** How long a set-password link is good for. */
export const SETUP_LINK_DAYS = 7;
/** Wrong passwords in a row before sign-in is refused for a while. */
const MAX_FAILED_LOGINS = 8;
const LOCK_MINUTES = 15;

export interface HubUser {
  id: string;
  email: string;
  name: string;
  /** False: their access has been removed */
  isActive: boolean;
  /** They can open Hub Access: add people, remove them, send links, and say who else is an admin */
  isAdmin: boolean;
  /** They have set a password, so they can sign in */
  hasPassword: boolean;
  /** When the set-password link that is out stops working; null with none out, or once it has lapsed */
  setupExpiresAt: string | null;
  lastLoginAt: string | null;
  createdAt: string;
}

interface Row {
  id: string;
  email: string;
  name: string;
  is_active: boolean;
  is_admin: boolean;
  password_hash: string | null;
  setup_token_hash: string | null;
  setup_expires_at: string | null;
  failed_logins: number;
  locked_until: string | null;
  last_login_at: string | null;
  created_at: string;
}

const COLUMNS =
  "id, email, name, is_active, is_admin, password_hash, setup_token_hash, setup_expires_at, failed_logins, locked_until, last_login_at, created_at";

const toUser = (r: Row, now = Date.now()): HubUser => ({
  id: r.id,
  email: r.email,
  name: r.name,
  isActive: r.is_active,
  isAdmin: r.is_admin === true,
  hasPassword: r.password_hash !== null,
  setupExpiresAt:
    r.setup_token_hash && r.setup_expires_at && Date.parse(r.setup_expires_at) > now ? r.setup_expires_at : null,
  lastLoginAt: r.last_login_at,
  createdAt: r.created_at,
});

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");

/** A fresh link token and what is stored of it. */
function newSetup(now = Date.now()) {
  const token = randomBytes(32).toString("base64url");
  return {
    token,
    columns: {
      setup_token_hash: tokenHash(token),
      setup_expires_at: new Date(now + SETUP_LINK_DAYS * 86_400_000).toISOString(),
    },
  };
}

export async function listUsers(): Promise<HubUser[]> {
  const { data, error } = await supabase.from("hub_users").select(COLUMNS).order("created_at");
  if (error) throw error;
  return ((data ?? []) as Row[]).map((r) => toUser(r));
}

/** Thrown for a mistake the person adding someone can fix; the message is for them. */
export class HubUserError extends Error {}

/** Add someone. `token` goes in their set-password link, and is not kept: only its hash is. */
export async function createUser(input: { name: string; email: string; admin?: boolean }): Promise<{ user: HubUser; token: string }> {
  const email = normalizeEmail(input.email);
  const { data: existing, error: lookupError } = await supabase.from("hub_users").select("id").eq("email", email).maybeSingle();
  if (lookupError) throw lookupError;
  if (existing) throw new HubUserError(`${email} already has a login`);
  const setup = newSetup();
  const { data, error } = await supabase
    .from("hub_users")
    .insert({ email, name: input.name.trim(), is_admin: input.admin === true, ...setup.columns })
    .select(COLUMNS)
    .single();
  if (error) throw error;
  return { user: toUser(data as Row), token: setup.token };
}

/**
 * A new set-password link for someone, for a link that lapsed or a
 * forgotten password. The link before it stops working; their present
 * password keeps working until they use the new link.
 */
export async function newSetupLink(id: string): Promise<{ user: HubUser; token: string } | null> {
  const setup = newSetup();
  const { data, error } = await supabase
    .from("hub_users")
    .update({ ...setup.columns, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("is_active", true)
    .select(COLUMNS)
    .maybeSingle();
  if (error) throw error;
  return data ? { user: toUser(data as Row), token: setup.token } : null;
}

/** Make someone an admin, or no longer one. Their login is otherwise untouched. */
export async function setUserAdmin(id: string, admin: boolean): Promise<HubUser | null> {
  const { data, error } = await supabase
    .from("hub_users")
    .update({ is_admin: admin, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select(COLUMNS)
    .maybeSingle();
  if (error) throw error;
  return data ? toUser(data as Row) : null;
}

/** Whether this person is an admin whose access still stands: read fresh each time, not from their session. */
export async function isActiveAdmin(id: string): Promise<boolean> {
  const { data, error } = await supabase.from("hub_users").select("is_active, is_admin").eq("id", id).maybeSingle();
  if (error) throw error;
  return data?.is_active === true && data?.is_admin === true;
}

/**
 * Remove someone's access, or give it back. Removing it ends the sessions
 * they have open and any link that is out. Whether they are an admin is
 * kept, and counts again only if access is given back.
 */
export async function setUserActive(id: string, active: boolean): Promise<HubUser | null> {
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("hub_users")
    .update(
      active
        ? { is_active: true, failed_logins: 0, locked_until: null, updated_at: now }
        : { is_active: false, sessions_valid_from: now, setup_token_hash: null, setup_expires_at: null, updated_at: now },
    )
    .eq("id", id)
    .select(COLUMNS)
    .maybeSingle();
  if (error) throw error;
  return data ? toUser(data as Row) : null;
}

async function findBySetupToken(token: string): Promise<Row | null> {
  if (typeof token !== "string" || token.length < 20 || token.length > 200) return null;
  const { data, error } = await supabase.from("hub_users").select(COLUMNS).eq("setup_token_hash", tokenHash(token)).maybeSingle();
  if (error) throw error;
  const row = data as Row | null;
  if (!row || !row.is_active || !row.setup_expires_at || Date.parse(row.setup_expires_at) <= Date.now()) return null;
  return row;
}

/** Whose set-password link this is; null for one that is wrong, used, lapsed, or for someone whose access is removed. */
export async function findSetup(token: string): Promise<{ name: string; email: string } | null> {
  const row = await findBySetupToken(token);
  return row ? { name: row.name, email: row.email } : null;
}

/**
 * Set the password a link was sent for. The link is used up, and any
 * session signed before now stops counting. `problem` is for the person
 * choosing the password.
 */
export async function completeSetup(
  token: string,
  password: string,
): Promise<{ ok: true; userId: string } | { ok: false; problem: string; gone?: boolean }> {
  const row = await findBySetupToken(token);
  if (!row) return { ok: false, gone: true, problem: "This link has been used or has run out. Ask for a new one." };
  const problem = passwordProblem(password, row.email);
  if (problem) return { ok: false, problem };
  const now = new Date();
  const { data, error } = await supabase
    .from("hub_users")
    .update({
      password_hash: await hashPassword(password),
      setup_token_hash: null,
      setup_expires_at: null,
      // To the second below: the session signed next must still count.
      sessions_valid_from: new Date(Math.floor(now.getTime() / 1000) * 1000).toISOString(),
      failed_logins: 0,
      locked_until: null,
      last_login_at: now.toISOString(),
      updated_at: now.toISOString(),
    })
    .eq("id", row.id)
    // Only while this same link is still the one out: two tries at once can't both win.
    .eq("setup_token_hash", tokenHash(token))
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data) return { ok: false, gone: true, problem: "This link has been used or has run out. Ask for a new one." };
  return { ok: true, userId: row.id };
}

/**
 * Whether this email and password sign someone in. `locked` after too many
 * wrong passwords in a row, for a while, whatever is typed. With no such
 * person a hash is still checked, so the answer takes as long either way.
 */
export async function checkLogin(
  emailTyped: string,
  password: string,
): Promise<{ ok: true; userId: string } | { ok: false; locked?: boolean }> {
  const email = normalizeEmail(emailTyped);
  const { data, error } = email
    ? await supabase.from("hub_users").select(COLUMNS).eq("email", email).maybeSingle()
    : { data: null, error: null };
  if (error) throw error;
  const row = data as Row | null;
  if (!row || !row.is_active || !row.password_hash) {
    await verifyPassword(password, await decoyHash());
    return { ok: false };
  }
  const now = Date.now();
  if (row.locked_until && Date.parse(row.locked_until) > now) return { ok: false, locked: true };
  const stamp = new Date(now).toISOString();
  if (!(await verifyPassword(password, row.password_hash))) {
    const failed = row.failed_logins + 1;
    const lock = failed >= MAX_FAILED_LOGINS;
    const { error: failError } = await supabase
      .from("hub_users")
      .update({
        failed_logins: lock ? 0 : failed,
        locked_until: lock ? new Date(now + LOCK_MINUTES * 60_000).toISOString() : null,
        updated_at: stamp,
      })
      .eq("id", row.id);
    if (failError) throw failError;
    return { ok: false, locked: lock };
  }
  const { error: okError } = await supabase
    .from("hub_users")
    .update({ failed_logins: 0, locked_until: null, last_login_at: stamp, updated_at: stamp })
    .eq("id", row.id);
  if (okError) throw okError;
  return { ok: true, userId: row.id };
}
