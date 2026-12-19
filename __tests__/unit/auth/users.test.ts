import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], next: 1 }));

// hub_users in memory: the few calls lib/auth/users.ts makes of the Supabase client.
vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    from: (table: string) => {
      if (table !== "hub_users") throw new Error(`unexpected table ${table}`);
      let op: "select" | "insert" | "update" = "select";
      let payload: Row = {};
      const filters: [string, unknown][] = [];
      const run = (): Row[] => {
        if (op === "insert") {
          const now = new Date().toISOString();
          const row: Row = {
            id: `00000000-0000-4000-8000-${String(db.next++).padStart(12, "0")}`,
            is_active: true,
            is_admin: false,
            password_hash: null,
            setup_token_hash: null,
            setup_expires_at: null,
            sessions_valid_from: now,
            failed_logins: 0,
            locked_until: null,
            last_login_at: null,
            created_at: now,
            ...payload,
          };
          db.rows.push(row);
          return [row];
        }
        const hit = db.rows.filter((r) => filters.every(([k, v]) => r[k] === v));
        if (op === "update") hit.forEach((r) => Object.assign(r, payload));
        return hit;
      };
      const b = {
        select: () => b,
        order: () => b,
        insert: (p: Row) => ((op = "insert"), (payload = p), b),
        update: (p: Row) => ((op = "update"), (payload = p), b),
        eq: (k: string, v: unknown) => (filters.push([k, v]), b),
        maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
        single: async () => ({ data: run()[0] ?? null, error: null }),
        then: (ok: (v: unknown) => unknown, no?: (e: unknown) => unknown) =>
          Promise.resolve({ data: run(), error: null }).then(ok, no),
      };
      return b;
    },
  },
}));

// The real hashing takes a fraction of a second a try (passwords.test.ts covers it).
vi.mock("@/lib/auth/passwords", async (real) => ({
  ...(await real<typeof import("@/lib/auth/passwords")>()),
  hashPassword: async (p: string) => `hashed:${p}`,
  verifyPassword: async (p: string, stored: string | null) => stored === `hashed:${p}`,
  decoyHash: async () => "hashed:nobody",
}));

import { checkLogin, completeSetup, createUser, findSetup, isActiveAdmin, listUsers, newSetupLink, setUserActive, setUserAdmin } from "@/lib/auth/users";

const PASSWORD = "a long enough password";

beforeEach(() => {
  db.rows = [];
  db.next = 1;
  vi.useFakeTimers({ now: new Date("2026-12-19T15:00:00Z") });
});
afterEach(() => vi.useRealTimers());

describe("a login of one's own", () => {
  it("starts with a one-time link, and no way in until a password is chosen", async () => {
    const { user, token } = await createUser({ name: " Ada Park ", email: " Ada@Example.Test " });
    expect(user).toMatchObject({ name: "Ada Park", email: "ada@example.test", isActive: true, hasPassword: false });
    expect(user.setupExpiresAt).toBe("2026-12-26T15:00:00.000Z");
    // Only a fingerprint of the link is kept.
    expect(JSON.stringify(db.rows)).not.toContain(token);
    expect(await findSetup(token)).toEqual({ name: "Ada Park", email: "ada@example.test" });
    expect(await checkLogin("ada@example.test", PASSWORD)).toEqual({ ok: false });

    // Too short a password leaves the link standing.
    expect(await completeSetup(token, "short")).toMatchObject({ ok: false, problem: expect.stringMatching(/at least 10/) });
    expect(await completeSetup(token, PASSWORD)).toEqual({ ok: true, userId: user.id });
    expect(db.rows[0].password_hash).toBe(`hashed:${PASSWORD}`);

    // The link is used up; the email signs in whatever its case.
    expect(await findSetup(token)).toBeNull();
    expect(await completeSetup(token, "another long password")).toMatchObject({ ok: false, gone: true });
    expect(await checkLogin("ADA@example.test ", PASSWORD)).toEqual({ ok: true, userId: user.id });
    expect((await listUsers())[0]).toMatchObject({ hasPassword: true, setupExpiresAt: null, lastLoginAt: "2026-12-19T15:00:00.000Z" });
  });

  it("won't add the same email twice", async () => {
    await createUser({ name: "Ada Park", email: "ada@example.test" });
    await expect(createUser({ name: "Ada P.", email: "ADA@example.test" })).rejects.toThrow("ada@example.test already has a login");
    expect(db.rows).toHaveLength(1);
  });

  it("lets a link run out after seven days, and a new one replace it", async () => {
    const { user, token } = await createUser({ name: "Ada Park", email: "ada@example.test" });
    vi.setSystemTime(new Date("2026-12-26T15:00:01Z"));
    expect(await findSetup(token)).toBeNull();
    expect(await completeSetup(token, PASSWORD)).toMatchObject({ ok: false, gone: true });
    expect((await listUsers())[0].setupExpiresAt).toBeNull();

    const again = await newSetupLink(user.id);
    expect(again!.token).not.toBe(token);
    expect(await findSetup(again!.token)).not.toBeNull();
    expect(await findSetup("not-a-link")).toBeNull();
  });

  it("keeps the present password working until a reset link is used, then ends older sessions", async () => {
    const { user, token } = await createUser({ name: "Ada Park", email: "ada@example.test" });
    await completeSetup(token, PASSWORD);
    const firstValidFrom = db.rows[0].sessions_valid_from;
    vi.setSystemTime(new Date("2026-12-20T15:00:00Z"));
    const reset = await newSetupLink(user.id);
    expect(await checkLogin("ada@example.test", PASSWORD)).toMatchObject({ ok: true });
    await completeSetup(reset!.token, "a brand new password");
    expect(await checkLogin("ada@example.test", PASSWORD)).toMatchObject({ ok: false });
    expect(await checkLogin("ada@example.test", "a brand new password")).toMatchObject({ ok: true });
    expect(db.rows[0].sessions_valid_from).toBe("2026-12-20T15:00:00.000Z");
    expect(db.rows[0].sessions_valid_from).not.toBe(firstValidFrom);
  });

  it("refuses sign-in for fifteen minutes after eight wrong passwords in a row", async () => {
    const { token } = await createUser({ name: "Ada Park", email: "ada@example.test" });
    await completeSetup(token, PASSWORD);
    for (let i = 0; i < 7; i++) expect(await checkLogin("ada@example.test", "wrong")).toEqual({ ok: false, locked: false });
    expect(await checkLogin("ada@example.test", "wrong")).toEqual({ ok: false, locked: true });
    // Locked: even the right password waits.
    expect(await checkLogin("ada@example.test", PASSWORD)).toEqual({ ok: false, locked: true });
    vi.setSystemTime(new Date("2026-12-19T15:15:01Z"));
    expect(await checkLogin("ada@example.test", PASSWORD)).toMatchObject({ ok: true });
    // A right password in between starts the count again.
    for (let i = 0; i < 7; i++) await checkLogin("ada@example.test", "wrong");
    await checkLogin("ada@example.test", PASSWORD);
    expect(await checkLogin("ada@example.test", "wrong")).toEqual({ ok: false, locked: false });
  });

  it("removes access: no sign-in, no link, older sessions ended; and gives it back", async () => {
    const { user, token } = await createUser({ name: "Ada Park", email: "ada@example.test" });
    await completeSetup(token, PASSWORD);
    const link = await newSetupLink(user.id);
    vi.setSystemTime(new Date("2026-12-21T09:00:00Z"));
    expect(await setUserActive(user.id, false)).toMatchObject({ isActive: false });
    expect(db.rows[0].sessions_valid_from).toBe("2026-12-21T09:00:00.000Z");
    expect(await checkLogin("ada@example.test", PASSWORD)).toEqual({ ok: false });
    expect(await findSetup(link!.token)).toBeNull();
    expect(await newSetupLink(user.id)).toBeNull();

    expect(await setUserActive(user.id, true)).toMatchObject({ isActive: true, hasPassword: true });
    expect(await checkLogin("ada@example.test", PASSWORD)).toMatchObject({ ok: true });
    expect(await setUserActive("00000000-0000-4000-8000-999999999999", false)).toBeNull();
  });

  it("is an admin only when made one, and only while their access stands", async () => {
    const { user: ada } = await createUser({ name: "Ada Park", email: "ada@example.test" });
    const { user: ben } = await createUser({ name: "Ben Ortiz", email: "ben@example.test", admin: true });
    expect(ada.isAdmin).toBe(false);
    expect(ben.isAdmin).toBe(true);
    expect(await isActiveAdmin(ada.id)).toBe(false);
    expect(await isActiveAdmin(ben.id)).toBe(true);
    expect(await isActiveAdmin("00000000-0000-4000-8000-999999999999")).toBe(false);

    expect(await setUserAdmin(ada.id, true)).toMatchObject({ isAdmin: true, isActive: true });
    expect(await isActiveAdmin(ada.id)).toBe(true);
    expect((await listUsers()).map((u) => u.isAdmin)).toEqual([true, true]);
    expect(await setUserAdmin(ada.id, false)).toMatchObject({ isAdmin: false });
    expect(await isActiveAdmin(ada.id)).toBe(false);
    expect(await setUserAdmin("00000000-0000-4000-8000-999999999999", true)).toBeNull();

    // Access removed: no longer an admin in effect. Given back: an admin again.
    await setUserActive(ben.id, false);
    expect(await isActiveAdmin(ben.id)).toBe(false);
    expect(await setUserActive(ben.id, true)).toMatchObject({ isAdmin: true });
    expect(await isActiveAdmin(ben.id)).toBe(true);
  });

  it("gives no sign of whether an email has a login", async () => {
    expect(await checkLogin("nobody@example.test", PASSWORD)).toEqual({ ok: false });
    expect(await checkLogin("", PASSWORD)).toEqual({ ok: false });
  });
});
