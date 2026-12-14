import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { authorizeEngineRequest } from "@/lib/listings/auth";
import { signSession } from "@/lib/auth/session";

// The listings and village-ranges routes' own check, behind the middleware.
function request(headers: Record<string, string>) {
  return new NextRequest("http://localhost/api/internal/listings/run", { method: "POST", headers });
}

describe("authorizeEngineRequest", () => {
  beforeEach(() => {
    vi.stubEnv("SESSION_SECRET", "f".repeat(40));
    vi.stubEnv("ADMIN_API_KEY", "test-admin-key");
    vi.stubEnv("CRON_SECRET", "test-cron-secret");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("takes a signed session, the admin key or the cron secret", async () => {
    const token = (await signSession())!;
    expect(await authorizeEngineRequest(request({ cookie: `session=${token}` }))).toBeNull();
    expect(await authorizeEngineRequest(request({ "x-api-key": "test-admin-key" }))).toBeNull();
    expect(await authorizeEngineRequest(request({ authorization: "Bearer test-cron-secret" }))).toBeNull();
  });

  it("no longer takes the old fixed cookie, or nothing at all", async () => {
    expect((await authorizeEngineRequest(request({ cookie: "session=authenticated" })))?.status).toBe(401);
    expect((await authorizeEngineRequest(request({})))?.status).toBe(401);
    expect((await authorizeEngineRequest(request({ "x-api-key": "wrong" })))?.status).toBe(401);
  });
});
