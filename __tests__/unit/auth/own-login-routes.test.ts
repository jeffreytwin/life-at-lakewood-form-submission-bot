import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

const ADA = "11111111-1111-4111-8111-111111111111";
const users = vi.hoisted(() => ({
  checkLogin: vi.fn(),
  completeSetup: vi.fn(),
  findSetup: vi.fn(),
  createUser: vi.fn(),
  listUsers: vi.fn(),
  newSetupLink: vi.fn(),
  setUserActive: vi.fn(),
}));
vi.mock("@/lib/auth/users", () => ({ ...users, HubUserError: class HubUserError extends Error {} }));

import { POST as login } from "@/app/api/internal/login/route";
import { GET as readLink, POST as setPassword } from "@/app/api/internal/set-password/route";
import { GET as list, POST as add } from "@/app/api/internal/users/route";
import { PATCH as change } from "@/app/api/internal/users/[id]/route";
import { HubUserError } from "@/lib/auth/users";
import { readSession, signSession } from "@/lib/auth/session";

const SECRET = "e".repeat(40);

const req = (path: string, opts: { method?: string; body?: unknown; cookie?: string } = {}) =>
  new NextRequest(`http://localhost${path}`, {
    method: opts.method ?? "GET",
    headers: { "content-type": "application/json", ...(opts.cookie ? { cookie: `session=${opts.cookie}` } : {}) },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });

beforeEach(() => {
  vi.stubEnv("SESSION_SECRET", SECRET);
  vi.stubEnv("LOGIN_USERNAME", "team@example.test");
  vi.stubEnv("LOGIN_PASSWORD", "shared-test-password");
  Object.values(users).forEach((f) => f.mockReset());
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("signing in with a login of one's own", () => {
  it("signs the person in with a session that names them", async () => {
    users.checkLogin.mockResolvedValue({ ok: true, userId: ADA });
    const res = await login(req("/api/internal/login", { method: "POST", body: { username: "ada@example.test", password: "her password" } }));
    expect(res.status).toBe(200);
    expect(users.checkLogin).toHaveBeenCalledWith("ada@example.test", "her password");
    expect(await readSession(res.cookies.get("session")!.value)).toMatchObject({ userId: ADA });
  });

  it("never asks about a person when the shared login matches, and that session names no one", async () => {
    const res = await login(req("/api/internal/login", { method: "POST", body: { username: "team@example.test", password: "shared-test-password" } }));
    expect(res.status).toBe(200);
    expect(users.checkLogin).not.toHaveBeenCalled();
    expect(await readSession(res.cookies.get("session")!.value)).toMatchObject({ userId: null });
  });

  it("answers a wrong password as it always has, 429 once locked, and 401 if the read fails", async () => {
    const body = { username: "ada@example.test", password: "wrong" };
    users.checkLogin.mockResolvedValue({ ok: false });
    let res = await login(req("/api/internal/login", { method: "POST", body }));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Invalid username or password" });
    users.checkLogin.mockResolvedValue({ ok: false, locked: true });
    res = await login(req("/api/internal/login", { method: "POST", body }));
    expect(res.status).toBe(429);
    expect(res.cookies.get("session")).toBeUndefined();
    users.checkLogin.mockRejectedValue(new Error("relation hub_users does not exist"));
    res = await login(req("/api/internal/login", { method: "POST", body }));
    expect(res.status).toBe(401);
    expect(res.cookies.get("session")).toBeUndefined();
  });
});

describe("/api/internal/set-password", () => {
  it("says whose link it is, or that it can't be used", async () => {
    users.findSetup.mockResolvedValue({ name: "Ada Park", email: "ada@example.test" });
    const ok = await readLink(req("/api/internal/set-password?token=abc"));
    expect(await ok.json()).toEqual({ name: "Ada Park", email: "ada@example.test" });
    expect(users.findSetup).toHaveBeenCalledWith("abc");
    users.findSetup.mockResolvedValue(null);
    expect((await readLink(req("/api/internal/set-password"))).status).toBe(410);
  });

  it("sets the password and signs the person in", async () => {
    users.completeSetup.mockResolvedValue({ ok: true, userId: ADA });
    const res = await setPassword(req("/api/internal/set-password", { method: "POST", body: { token: "abc", password: "a long enough password" } }));
    expect(res.status).toBe(200);
    expect(users.completeSetup).toHaveBeenCalledWith("abc", "a long enough password");
    const cookie = res.cookies.get("session")!;
    expect(cookie.httpOnly).toBe(true);
    expect(await readSession(cookie.value)).toMatchObject({ userId: ADA });
  });

  it("passes on what is wrong with the password or the link, and signs no one in", async () => {
    users.completeSetup.mockResolvedValue({ ok: false, problem: "Use at least 10 characters" });
    let res = await setPassword(req("/api/internal/set-password", { method: "POST", body: { token: "abc", password: "short" } }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Use at least 10 characters" });
    users.completeSetup.mockResolvedValue({ ok: false, gone: true, problem: "This link has been used or has run out. Ask for a new one." });
    res = await setPassword(req("/api/internal/set-password", { method: "POST", body: { token: "abc", password: "a long enough password" } }));
    expect(res.status).toBe(410);
    expect(res.cookies.get("session")).toBeUndefined();
    expect((await setPassword(req("/api/internal/set-password", { method: "POST", body: { token: "abc" } }))).status).toBe(400);
  });
});

describe("managing who has access", () => {
  let owner: string;
  let person: string;
  beforeEach(async () => {
    owner = (await signSession())!;
    person = (await signSession({ userId: ADA }))!;
  });

  it("is for the shared login only: a person's own session, and no session, are refused", async () => {
    for (const cookie of [person, undefined]) {
      expect((await list(req("/api/internal/users", { cookie }))).status).toBe(403);
      expect((await add(req("/api/internal/users", { method: "POST", cookie, body: { name: "Ben Ortiz", email: "ben@example.test" } }))).status).toBe(403);
      expect(
        (await change(req(`/api/internal/users/${ADA}`, { method: "PATCH", cookie, body: { active: false } }), { params: Promise.resolve({ id: ADA }) })).status,
      ).toBe(403);
    }
    expect(users.listUsers).not.toHaveBeenCalled();
    expect(users.createUser).not.toHaveBeenCalled();
    expect(users.setUserActive).not.toHaveBeenCalled();
  });

  it("lists people, and adds one with their link's token", async () => {
    users.listUsers.mockResolvedValue([{ id: ADA, name: "Ada Park" }]);
    expect(await (await list(req("/api/internal/users", { cookie: owner }))).json()).toEqual({ users: [{ id: ADA, name: "Ada Park" }] });
    users.createUser.mockResolvedValue({ user: { id: ADA }, token: "link-token" });
    const res = await add(req("/api/internal/users", { method: "POST", cookie: owner, body: { name: " Ada Park ", email: " Ada@Example.Test " } }));
    expect(await res.json()).toEqual({ user: { id: ADA }, token: "link-token" });
    expect(users.createUser).toHaveBeenCalledWith({ name: "Ada Park", email: "Ada@Example.Test" });
  });

  it("refuses no name, something that isn't an email address, and an email that already has a login", async () => {
    for (const body of [{ name: "", email: "ada@example.test" }, { name: "Ada Park", email: "ada" }, { name: "Ada Park" }, null]) {
      expect((await add(req("/api/internal/users", { method: "POST", cookie: owner, body }))).status).toBe(400);
    }
    expect(users.createUser).not.toHaveBeenCalled();
    users.createUser.mockRejectedValue(new HubUserError("ada@example.test already has a login"));
    const res = await add(req("/api/internal/users", { method: "POST", cookie: owner, body: { name: "Ada Park", email: "ada@example.test" } }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "ada@example.test already has a login" });
  });

  it("removes access, gives it back, and makes a new link", async () => {
    const patch = (body: unknown, id = ADA) =>
      change(req(`/api/internal/users/${id}`, { method: "PATCH", cookie: owner, body }), { params: Promise.resolve({ id }) });
    users.setUserActive.mockResolvedValue({ id: ADA, isActive: false });
    expect(await (await patch({ active: false })).json()).toEqual({ user: { id: ADA, isActive: false } });
    expect(users.setUserActive).toHaveBeenCalledWith(ADA, false);
    users.newSetupLink.mockResolvedValue({ user: { id: ADA }, token: "new-token" });
    expect(await (await patch({ newLink: true })).json()).toEqual({ user: { id: ADA }, token: "new-token" });
    users.newSetupLink.mockResolvedValue(null);
    expect((await patch({ newLink: true })).status).toBe(404);
    for (const body of [{}, { active: "no" }, { active: true, newLink: true }, { newLink: false }]) {
      expect((await patch(body)).status).toBe(400);
    }
    expect((await patch({ active: false }, "not-an-id")).status).toBe(400);
  });
});
