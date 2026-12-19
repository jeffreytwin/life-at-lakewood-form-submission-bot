import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readSession, signSession, verifySession, sessionConfigured, constantTimeEqual } from "@/lib/auth/session";

const SECRET = "a".repeat(32) + "-test-session-secret";
const OTHER = "b".repeat(32) + "-other-session-secret";

function b64url(text: string): string {
  return Buffer.from(text).toString("base64url");
}

describe("session tokens", () => {
  beforeEach(() => vi.stubEnv("SESSION_SECRET", SECRET));
  afterEach(() => vi.unstubAllEnvs());

  it("says whose session it is: no one's for the shared login, the person's for their own", async () => {
    const shared = await signSession({ now: 1_000 });
    expect(await readSession(shared, { now: 1_001 })).toEqual({ userId: null, issuedAt: 1_000 });
    const own = await signSession({ now: 1_000, userId: "11111111-1111-4111-8111-111111111111" });
    expect(await readSession(own, { now: 1_001 })).toEqual({ userId: "11111111-1111-4111-8111-111111111111", issuedAt: 1_000 });
    // The name is under the signature: it can't be written in afterwards.
    const [body, sig] = shared!.split(".");
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url").toString()), uid: "someone" })).toString("base64url");
    expect(await readSession(`${forged}.${sig}`, { now: 1_001 })).toBeNull();
    expect(await readSession("garbage")).toBeNull();
  });

  it("verifies a token it signed", async () => {
    const token = await signSession();
    expect(token).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(await verifySession(token)).toBe(true);
  });

  it("puts an expiry a week out and a random nonce in the payload", async () => {
    const now = 1_800_000_000;
    const a = (await signSession({ now }))!;
    const b = (await signSession({ now }))!;
    const payload = JSON.parse(Buffer.from(a.split(".")[0], "base64url").toString());
    expect(payload.exp).toBe(now + 7 * 24 * 60 * 60);
    expect(typeof payload.nonce).toBe("string");
    expect(a).not.toBe(b);
  });

  it("rejects an expired token", async () => {
    const token = await signSession({ now: 1_000, maxAge: 60 });
    expect(await verifySession(token, { now: 1_059 })).toBe(true);
    expect(await verifySession(token, { now: 1_060 })).toBe(false);
    expect(await verifySession(token)).toBe(false);
  });

  it("rejects a token whose payload was changed", async () => {
    const token = (await signSession({ now: 1_000, maxAge: 60 }))!;
    const [, sig] = token.split(".");
    const forged = `${b64url(JSON.stringify({ exp: 9_999_999_999, nonce: "x" }))}.${sig}`;
    expect(await verifySession(forged, { now: 1_000 })).toBe(false);
  });

  it("rejects a token whose signature was changed", async () => {
    const token = (await signSession())!;
    const [body, sig] = token.split(".");
    const flipped = (sig[0] === "A" ? "B" : "A") + sig.slice(1);
    expect(await verifySession(`${body}.${flipped}`)).toBe(false);
    expect(await verifySession(`${body}.${sig.slice(0, -2)}`)).toBe(false);
    expect(await verifySession(`${body}.`)).toBe(false);
  });

  it("rejects a token signed with another secret", async () => {
    const token = await signSession({ secret: OTHER });
    expect(token).not.toBeNull();
    expect(await verifySession(token)).toBe(false);
  });

  it("fails closed with no secret or a short one", async () => {
    const token = await signSession();
    for (const bad of [undefined, "", "short", "x".repeat(31)]) {
      vi.stubEnv("SESSION_SECRET", bad as string);
      expect(sessionConfigured()).toBe(false);
      expect(await signSession()).toBeNull();
      expect(await verifySession(token)).toBe(false);
    }
    vi.stubEnv("SESSION_SECRET", "x".repeat(32));
    expect(sessionConfigured()).toBe(true);
  });

  it("rejects garbage without throwing, the old fixed cookie value included", async () => {
    const signedBody = (await signSession())!.split(".")[0];
    const inputs = [
      undefined,
      null,
      "",
      "authenticated",
      ".",
      "..",
      "a.b.c",
      "not base64!.sig",
      `${signedBody}.%%%`,
      `${b64url("not json")}.AAAA`,
      `${b64url("null")}.AAAA`,
    ];
    for (const input of inputs) {
      await expect(verifySession(input)).resolves.toBe(false);
    }
  });

  it("rejects a correctly signed payload that lacks exp or nonce", async () => {
    // Sign by hand to prove the shape check, not just the signature.
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(SECRET),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    for (const payload of [{ nonce: "n" }, { exp: 9_999_999_999 }, { exp: "9999999999", nonce: "n" }]) {
      const body = b64url(JSON.stringify(payload));
      const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
      expect(await verifySession(`${body}.${Buffer.from(sig).toString("base64url")}`)).toBe(false);
    }
  });
});

describe("constantTimeEqual", () => {
  it("is true only for equal strings", async () => {
    expect(await constantTimeEqual("same", "same")).toBe(true);
    expect(await constantTimeEqual("same", "Same")).toBe(false);
    expect(await constantTimeEqual("same", "same ")).toBe(false);
    expect(await constantTimeEqual("", "")).toBe(true);
    expect(await constantTimeEqual("", "x")).toBe(false);
  });
});
