import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { forgetUserStandings, sessionStillAllowed } from "@/lib/auth/user-check";

const ADA = "11111111-1111-4111-8111-111111111111";
const T0 = Date.parse("2026-12-19T15:00:00Z");
const at = (iso: string) => Math.floor(Date.parse(iso) / 1000);

describe("sessionStillAllowed", () => {
  let rows: { is_active: boolean; sessions_valid_from: string }[] | "down";
  let asked: string[];

  beforeEach(() => {
    forgetUserStandings();
    rows = [{ is_active: true, sessions_valid_from: "2026-12-19T10:00:00Z" }];
    asked = [];
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://db.example.test");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-key");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        asked.push(url);
        expect((init.headers as Record<string, string>).apikey).toBe("service-key");
        if (rows === "down") return new Response("no", { status: 503 });
        return new Response(JSON.stringify(rows), { status: 200 });
      }),
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("never asks about the shared login", async () => {
    expect(await sessionStillAllowed({ userId: null, issuedAt: null }, T0)).toBe(true);
    expect(asked).toEqual([]);
  });

  it("lets an active person's session through, asking once a minute", async () => {
    const session = { userId: ADA, issuedAt: at("2026-12-19T12:00:00Z") };
    expect(await sessionStillAllowed(session, T0)).toBe(true);
    expect(asked).toEqual([`https://db.example.test/rest/v1/hub_users?id=eq.${ADA}&select=is_active,sessions_valid_from`]);
    expect(await sessionStillAllowed(session, T0 + 59_000)).toBe(true);
    expect(asked).toHaveLength(1);
    expect(await sessionStillAllowed(session, T0 + 61_000)).toBe(true);
    expect(asked).toHaveLength(2);
  });

  it("refuses once access is removed, a session from before the password was set anew, and someone who is gone", async () => {
    const session = { userId: ADA, issuedAt: at("2026-12-19T12:00:00Z") };
    expect(await sessionStillAllowed(session, T0)).toBe(true);
    rows = [{ is_active: false, sessions_valid_from: "2026-12-19T15:00:30Z" }];
    // Within the minute the old answer still stands; after it, no.
    expect(await sessionStillAllowed(session, T0 + 30_000)).toBe(true);
    expect(await sessionStillAllowed(session, T0 + 61_000)).toBe(false);

    forgetUserStandings();
    rows = [{ is_active: true, sessions_valid_from: "2026-12-19T13:00:00Z" }];
    expect(await sessionStillAllowed(session, T0)).toBe(false);
    expect(await sessionStillAllowed({ userId: ADA, issuedAt: at("2026-12-19T13:00:00Z") }, T0)).toBe(true);

    forgetUserStandings();
    rows = [];
    expect(await sessionStillAllowed(session, T0)).toBe(false);
  });

  it("refuses a session that names no real id or carries no signing time, without asking", async () => {
    expect(await sessionStillAllowed({ userId: "1 or 1=1", issuedAt: at("2026-12-19T12:00:00Z") }, T0)).toBe(false);
    expect(await sessionStillAllowed({ userId: ADA, issuedAt: null }, T0)).toBe(false);
    expect(asked).toEqual([]);
  });

  it("with Supabase down, keeps the last answer and lets no one in on a guess", async () => {
    const session = { userId: ADA, issuedAt: at("2026-12-19T12:00:00Z") };
    rows = "down";
    expect(await sessionStillAllowed(session, T0)).toBe(false);
    rows = [{ is_active: true, sessions_valid_from: "2026-12-19T10:00:00Z" }];
    expect(await sessionStillAllowed(session, T0)).toBe(true);
    rows = "down";
    expect(await sessionStillAllowed(session, T0 + 5 * 60_000)).toBe(true);
  });
});
