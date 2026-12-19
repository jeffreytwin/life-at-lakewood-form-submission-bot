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
  setUserAdmin: vi.fn(),
  isActiveAdmin: vi.fn(),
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
  const BEN = "22222222-2222-4222-8222-222222222222";
  let owner: string;
  let admin: string;
  let person: string;
  beforeEach(async () => {
    owner = (await signSession())!;
    admin = (await signSession({ userId: ADA }))!;
    person = (await signSession({ userId: BEN }))!;
    // Ada is an admin; Ben has a login and is not.
    users.isActiveAdmin.mockImplementation(async (id: string) => id === ADA);
  });
  const patch = (cookie: string | undefined, body: unknown, id = BEN) =>
    change(req(`/api/internal/users/${id}`, { method: "PATCH", cookie, body }), { params: Promise.resolve({ id }) });

  it("is for the owner's login and admins: a login that isn't an admin, and no session, are refused", async () => {
    for (const cookie of [person, undefined]) {
      const listed = await list(req("/api/internal/users", { cookie }));
      expect(listed.status).toBe(403);
      expect(await listed.json()).toEqual({ error: "Only an admin can manage who has access" });
      expect((await add(req("/api/internal/users", { method: "POST", cookie, body: { name: "Cy Lane", email: "cy@example.test" } }))).status).toBe(403);
      for (const body of [{ active: false }, { admin: true }, { newLink: true }]) expect((await patch(cookie, body, ADA)).status).toBe(403);
    }
    expect(users.listUsers).not.toHaveBeenCalled();
    expect(users.createUser).not.toHaveBeenCalled();
    expect(users.setUserActive).not.toHaveBeenCalled();
    expect(users.setUserAdmin).not.toHaveBeenCalled();
    expect(users.newSetupLink).not.toHaveBeenCalled();
  });

  it("can't be had by making oneself an admin", async () => {
    expect((await patch(person, { admin: true }, BEN)).status).toBe(403);
    expect(users.setUserAdmin).not.toHaveBeenCalled();
  });

  it("refuses an admin whose standing can't be read, rather than letting them in on a guess", async () => {
    users.isActiveAdmin.mockRejectedValue(new Error("column hub_users.is_admin does not exist"));
    expect((await list(req("/api/internal/users", { cookie: admin }))).status).toBe(403);
    // The owner's login never depends on that read.
    users.listUsers.mockResolvedValue([]);
    expect((await list(req("/api/internal/users", { cookie: owner }))).status).toBe(200);
  });

  it("lists people, and says who is asking", async () => {
    users.listUsers.mockResolvedValue([{ id: ADA, name: "Ada Park", isAdmin: true }]);
    expect(await (await list(req("/api/internal/users", { cookie: owner }))).json()).toEqual({
      users: [{ id: ADA, name: "Ada Park", isAdmin: true }],
      owner: true,
      you: null,
    });
    expect(await (await list(req("/api/internal/users", { cookie: admin }))).json()).toMatchObject({ owner: false, you: ADA });
    // Asked of the table each time, not taken from the session.
    expect(users.isActiveAdmin).toHaveBeenCalledWith(ADA);
  });

  it("adds someone with their link's token, as an admin when asked, from the owner or an admin", async () => {
    users.createUser.mockResolvedValue({ user: { id: BEN, isAdmin: false }, token: "link-token" });
    const res = await add(req("/api/internal/users", { method: "POST", cookie: owner, body: { name: " Ben Ortiz ", email: " Ben@Example.Test " } }));
    expect(await res.json()).toEqual({ user: { id: BEN, isAdmin: false }, token: "link-token" });
    expect(users.createUser).toHaveBeenLastCalledWith({ name: "Ben Ortiz", email: "Ben@Example.Test" });
    users.createUser.mockResolvedValue({ user: { id: BEN, isAdmin: true }, token: "link-token" });
    expect((await add(req("/api/internal/users", { method: "POST", cookie: admin, body: { name: "Cy Lane", email: "cy@example.test", admin: true } }))).status).toBe(200);
    expect(users.createUser).toHaveBeenLastCalledWith({ name: "Cy Lane", email: "cy@example.test", admin: true });
  });

  it("refuses no name, something that isn't an email address, and an email that already has a login", async () => {
    for (const body of [{ name: "", email: "ada@example.test" }, { name: "Ada Park", email: "ada" }, { name: "Ada Park" }, { name: "Ada Park", email: "ada@example.test", admin: "yes" }, null]) {
      expect((await add(req("/api/internal/users", { method: "POST", cookie: owner, body }))).status).toBe(400);
    }
    expect(users.createUser).not.toHaveBeenCalled();
    users.createUser.mockRejectedValue(new HubUserError("ada@example.test already has a login"));
    const res = await add(req("/api/internal/users", { method: "POST", cookie: owner, body: { name: "Ada Park", email: "ada@example.test" } }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "ada@example.test already has a login" });
  });

  it("removes access, gives it back, makes a new link, and makes an admin or takes it away", async () => {
    for (const cookie of [owner, admin]) {
      users.setUserActive.mockResolvedValue({ id: BEN, isActive: false });
      expect(await (await patch(cookie, { active: false })).json()).toEqual({ user: { id: BEN, isActive: false } });
      expect(users.setUserActive).toHaveBeenLastCalledWith(BEN, false);
      users.newSetupLink.mockResolvedValue({ user: { id: BEN }, token: "new-token" });
      expect(await (await patch(cookie, { newLink: true })).json()).toEqual({ user: { id: BEN }, token: "new-token" });
      users.setUserAdmin.mockResolvedValue({ id: BEN, isAdmin: true });
      expect(await (await patch(cookie, { admin: true })).json()).toEqual({ user: { id: BEN, isAdmin: true } });
      expect(users.setUserAdmin).toHaveBeenLastCalledWith(BEN, true);
      expect((await patch(cookie, { admin: false })).status).toBe(200);
      expect(users.setUserAdmin).toHaveBeenLastCalledWith(BEN, false);
    }
    users.newSetupLink.mockResolvedValue(null);
    expect((await patch(owner, { newLink: true })).status).toBe(404);
    users.setUserAdmin.mockResolvedValue(null);
    expect((await patch(owner, { admin: true })).status).toBe(404);
    for (const body of [{}, { active: "no" }, { active: true, newLink: true }, { admin: true, active: true }, { admin: "yes" }, { newLink: false }]) {
      expect((await patch(owner, body)).status).toBe(400);
    }
    expect((await patch(owner, { active: false }, "not-an-id")).status).toBe(400);
  });

  it("won't let an admin take away their own access or admin status, though the owner can take either", async () => {
    users.setUserActive.mockResolvedValue({ id: ADA });
    users.setUserAdmin.mockResolvedValue({ id: ADA });
    users.newSetupLink.mockResolvedValue({ user: { id: ADA }, token: "t" });
    for (const body of [{ active: false }, { admin: false }]) {
      const res = await patch(admin, body, ADA);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "You can't remove your own access or admin status. Another admin can do it for you." });
    }
    expect(users.setUserActive).not.toHaveBeenCalled();
    expect(users.setUserAdmin).not.toHaveBeenCalled();
    // What can't lock them out is theirs to do: a new password link for themselves.
    expect((await patch(admin, { newLink: true }, ADA)).status).toBe(200);
    expect((await patch(owner, { admin: false }, ADA)).status).toBe(200);
    expect((await patch(owner, { active: false }, ADA)).status).toBe(200);
  });
});
