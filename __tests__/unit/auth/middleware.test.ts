import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { middleware, config } from "@/middleware";
import { signSession } from "@/lib/auth/session";

const SECRET = "d".repeat(40);
const ADMIN_KEY = "test-admin-key";
const CRON = "test-cron-secret";

function request(path: string, opts: { cookie?: string; headers?: Record<string, string>; method?: string } = {}) {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.cookie !== undefined) headers.cookie = `session=${opts.cookie}`;
  return new NextRequest(`http://localhost${path}`, { method: opts.method ?? "GET", headers });
}

const passedThrough = (res: Response) => res.headers.get("x-middleware-next") === "1";

async function expectUnauthorized(res: Response) {
  expect(res.status).toBe(401);
  expect(await res.json()).toEqual({ error: "Unauthorized" });
}

describe("middleware", () => {
  let token: string;

  beforeEach(async () => {
    vi.stubEnv("SESSION_SECRET", SECRET);
    vi.stubEnv("ADMIN_API_KEY", ADMIN_KEY);
    vi.stubEnv("CRON_SECRET", CRON);
    token = (await signSession())!;
  });
  afterEach(() => vi.unstubAllEnvs());

  it("runs on the dashboard and the whole internal API", () => {
    expect(config.matcher).toEqual(["/dashboard/:path*", "/api/internal/:path*"]);
  });

  describe("dashboard pages", () => {
    it("let a signed-in browser through", async () => {
      expect(passedThrough(await middleware(request("/dashboard", { cookie: token })))).toBe(true);
      expect(passedThrough(await middleware(request("/dashboard/leads", { cookie: token })))).toBe(true);
    });

    it("send everyone else to the login page", async () => {
      for (const cookie of [undefined, "authenticated", "garbage", `${token}x`]) {
        const res = await middleware(request("/dashboard/war-room", { cookie }));
        expect(res.status).toBe(307);
        expect(res.headers.get("location")).toBe("http://localhost/login");
      }
    });

    it("do not take the admin key or cron secret", async () => {
      const res = await middleware(request("/dashboard", { headers: { "x-api-key": ADMIN_KEY } }));
      expect(res.status).toBe(307);
    });
  });

  describe("internal API", () => {
    const routes = [
      "/api/internal/leads",
      "/api/internal/leads/123/retry",
      "/api/internal/email-hub/drafts",
      "/api/internal/reviews",
      "/api/internal/settings",
      "/api/internal/stats",
      "/api/internal/war-room",
      "/api/internal/war-room/expenses",
      "/api/internal/site-metrics",
      "/api/internal/email-hub/gmail/callback",
      "/api/internal",
    ];

    it("answers a signed-in browser", async () => {
      for (const path of routes) {
        expect(passedThrough(await middleware(request(path, { cookie: token })))).toBe(true);
      }
    });

    it("refuses everyone else with 401 JSON", async () => {
      for (const path of routes) {
        await expectUnauthorized(await middleware(request(path)));
        await expectUnauthorized(await middleware(request(path, { cookie: "garbage", method: "POST" })));
      }
    });

    it("rejects the old fixed session=authenticated cookie", async () => {
      await expectUnauthorized(await middleware(request("/api/internal/leads", { cookie: "authenticated" })));
      expect((await middleware(request("/dashboard", { cookie: "authenticated" }))).status).toBe(307);
    });

    it("rejects a session signed with another secret", async () => {
      const other = (await signSession({ secret: "e".repeat(40) }))!;
      await expectUnauthorized(await middleware(request("/api/internal/leads", { cookie: other })));
    });

    it("rejects every session when the secret is missing", async () => {
      vi.stubEnv("SESSION_SECRET", "");
      await expectUnauthorized(await middleware(request("/api/internal/leads", { cookie: token })));
    });

    it("always lets the login and logout routes through", async () => {
      for (const path of ["/api/internal/login", "/api/internal/logout"]) {
        for (const cookie of [undefined, "authenticated", token]) {
          expect(passedThrough(await middleware(request(path, { cookie, method: "POST" })))).toBe(true);
        }
      }
    });

    it("does not stretch the login exception to other paths", async () => {
      await expectUnauthorized(await middleware(request("/api/internal/login/extra", { method: "POST" })));
      await expectUnauthorized(await middleware(request("/api/internal/loginx", { method: "POST" })));
    });
  });

  describe("machine credentials (listings engine and village ranges)", () => {
    const machineRoutes = ["/api/internal/listings/run", "/api/internal/listings/status", "/api/internal/villages/ranges"];

    it("let the admin key or the cron secret through on those routes", async () => {
      for (const path of machineRoutes) {
        expect(passedThrough(await middleware(request(path, { headers: { "x-api-key": ADMIN_KEY } })))).toBe(true);
        expect(passedThrough(await middleware(request(path, { headers: { authorization: `Bearer ${CRON}` } })))).toBe(
          true
        );
      }
    });

    it("refuse wrong keys there", async () => {
      for (const path of machineRoutes) {
        await expectUnauthorized(await middleware(request(path, { headers: { "x-api-key": "wrong" } })));
        await expectUnauthorized(await middleware(request(path, { headers: { authorization: "Bearer wrong" } })));
        await expectUnauthorized(await middleware(request(path, { headers: { authorization: CRON } })));
      }
    });

    it("refuse an empty key when the env var is unset", async () => {
      vi.stubEnv("ADMIN_API_KEY", "");
      vi.stubEnv("CRON_SECRET", "");
      await expectUnauthorized(
        await middleware(request("/api/internal/listings/run", { headers: { "x-api-key": "" } }))
      );
      await expectUnauthorized(
        await middleware(request("/api/internal/listings/run", { headers: { authorization: "Bearer " } }))
      );
      await expectUnauthorized(
        await middleware(request("/api/internal/listings/run", { headers: { authorization: "Bearer undefined" } }))
      );
    });

    it("do not open any other internal route", async () => {
      for (const path of ["/api/internal/leads", "/api/internal/war-room", "/api/internal/settings"]) {
        await expectUnauthorized(await middleware(request(path, { headers: { "x-api-key": ADMIN_KEY } })));
        await expectUnauthorized(await middleware(request(path, { headers: { authorization: `Bearer ${CRON}` } })));
      }
    });
  });

  it("leaves other paths alone", async () => {
    expect(passedThrough(await middleware(request("/login")))).toBe(true);
  });

  describe("a person's own login", () => {
    const ADA = "11111111-1111-4111-8111-111111111111";
    let standing: { is_active: boolean; sessions_valid_from: string }[];
    let own: string;

    beforeEach(async () => {
      const { forgetUserStandings } = await import("@/lib/auth/user-check");
      forgetUserStandings();
      standing = [{ is_active: true, sessions_valid_from: "2020-01-01T00:00:00Z" }];
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://db.example.test");
      vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-key");
      vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(standing), { status: 200 })));
      own = (await signSession({ userId: ADA }))!;
    });
    afterEach(() => vi.unstubAllGlobals());

    it("gets into the dashboard and the internal API while it stands", async () => {
      expect(passedThrough(await middleware(request("/dashboard/war-room", { cookie: own })))).toBe(true);
      expect(passedThrough(await middleware(request("/api/internal/leads", { cookie: own })))).toBe(true);
    });

    it("is turned away once their access is removed, though the cookie is still signed", async () => {
      standing = [{ is_active: false, sessions_valid_from: "2020-01-01T00:00:00Z" }];
      const page = await middleware(request("/dashboard/war-room", { cookie: own }));
      expect(page.status).toBe(307);
      expect(page.headers.get("location")).toBe("http://localhost/login");
      await expectUnauthorized(await middleware(request("/api/internal/leads", { cookie: own })));
    });

    it("leaves the set-password link's route open to a browser with no session", async () => {
      expect(passedThrough(await middleware(request("/api/internal/set-password?token=abc")))).toBe(true);
      expect(passedThrough(await middleware(request("/api/internal/set-password", { method: "POST" })))).toBe(true);
      await expectUnauthorized(await middleware(request("/api/internal/users")));
    });
  });
});
