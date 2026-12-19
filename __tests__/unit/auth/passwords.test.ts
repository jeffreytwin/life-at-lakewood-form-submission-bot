import { describe, it, expect } from "vitest";
import { hashPassword, passwordProblem, verifyPassword } from "@/lib/auth/passwords";

describe("passwords", () => {
  it("keeps a salted hash that only the same password matches", async () => {
    const hash = await hashPassword("correct horse battery");
    expect(hash).toMatch(/^scrypt\$131072\$8\$1\$[^$]+\$[^$]+$/);
    expect(hash).not.toContain("correct horse");
    expect(await verifyPassword("correct horse battery", hash)).toBe(true);
    expect(await verifyPassword("correct horse batterY", hash)).toBe(false);
    // Salted: the same password hashes differently each time.
    expect(await hashPassword("correct horse battery")).not.toBe(hash);
  }, 20_000);

  it("matches nothing against a hash that can't be read, without throwing", async () => {
    for (const stored of [null, undefined, "", "plain-text", "scrypt$abc$8$1$c2FsdA==$aGFzaA==", "bcrypt$1$2$3$c2FsdA==$aGFzaGhhc2hoYXNoaGFzaA==", "scrypt$1099511627776$8$1$c2FsdA==$aGFzaGhhc2hoYXNoaGFzaA=="]) {
      expect(await verifyPassword("anything at all", stored)).toBe(false);
    }
  });

  it("asks for ten characters, and not the email address itself", () => {
    expect(passwordProblem("short")).toMatch(/at least 10/);
    expect(passwordProblem("x".repeat(201))).toMatch(/at most 200/);
    expect(passwordProblem("Ada@Example.Test", "ada@example.test")).toMatch(/email address/);
    expect(passwordProblem("ten chars!")).toBeNull();
  });
});
