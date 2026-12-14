import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST as login } from "@/app/api/internal/login/route";
import { POST as logout } from "@/app/api/internal/logout/route";
import { verifySession } from "@/lib/auth/session";

const SECRET = "c".repeat(40);
const USER = "team@example.test";
const PASS = "test-only-password";

function loginRequest(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/internal/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("POST /api/internal/login", () => {
  beforeEach(() => {
    vi.stubEnv("SESSION_SECRET", SECRET);
    vi.stubEnv("LOGIN_USERNAME", USER);
    vi.stubEnv("LOGIN_PASSWORD", PASS);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("signs in with the right username and password and sets a verifiable cookie", async () => {
    const res = await login(loginRequest({ username: USER, password: PASS }));
    expect(res.status).toBe(200);
    const cookie = res.cookies.get("session");
    expect(cookie).toBeDefined();
    expect(cookie!.value).not.toBe("authenticated");
    expect(await verifySession(cookie!.value)).toBe(true);
    expect(cookie!.httpOnly).toBe(true);
    expect(cookie!.sameSite).toBe("lax");
    expect(cookie!.path).toBe("/");
    expect(cookie!.maxAge).toBe(60 * 60 * 24 * 7);
    expect(cookie!.secure).toBeFalsy();
  });

  it("marks the cookie secure in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const res = await login(loginRequest({ username: USER, password: PASS }));
    expect(res.cookies.get("session")!.secure).toBe(true);
  });

  it("refuses wrong credentials and sets no cookie", async () => {
    for (const body of [
      { username: USER, password: "wrong" },
      { username: "someone@example.test", password: PASS },
      { username: USER },
      { username: USER, password: 12345 },
      {},
    ]) {
      const res = await login(loginRequest(body));
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "Invalid username or password" });
      expect(res.cookies.get("session")).toBeUndefined();
    }
  });

  it("refuses a body that is not JSON", async () => {
    const res = await login(loginRequest("not json"));
    expect(res.status).toBe(401);
  });

  it.each(["LOGIN_USERNAME", "LOGIN_PASSWORD", "SESSION_SECRET"])(
    "fails closed with %s unset",
    async (name) => {
      vi.stubEnv(name, "");
      const res = await login(loginRequest({ username: USER, password: PASS }));
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "Sign-in is not configured on the server" });
      expect(res.cookies.get("session")).toBeUndefined();
    }
  );

  it("fails closed with a session secret under 32 characters", async () => {
    vi.stubEnv("SESSION_SECRET", "too-short");
    const res = await login(loginRequest({ username: USER, password: PASS }));
    expect(res.status).toBe(500);
    expect(res.cookies.get("session")).toBeUndefined();
  });
});

describe("POST /api/internal/logout", () => {
  it("clears the session cookie", async () => {
    const res = await logout();
    expect(res.status).toBe(200);
    const cookie = res.cookies.get("session");
    expect(cookie!.value).toBe("");
    expect(cookie!.maxAge).toBe(0);
  });
});
