import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

/**
 * Passwords for a person's own Hub login (2026-12-19). Only a salted
 * scrypt hash is kept, as
 *
 *   scrypt$N$r$p$base64(salt)$base64(hash)
 *
 * with the cost written into it, so the cost can be raised later and older
 * hashes still check. Node's crypto, so this runs in route handlers and not
 * in the middleware.
 */

/** OWASP's scrypt setting: about 128 MB and a fraction of a second a try. */
const COST = { N: 2 ** 17, r: 8, p: 1 };
const KEY_LENGTH = 32;
/** Room for the cost above, and no more than a hash may ask for. */
const MAX_MEMORY = 256 * 1024 * 1024;

export const MIN_PASSWORD_LENGTH = 10;
const MAX_PASSWORD_LENGTH = 200;

/** Why a password can't be used, in words for the person choosing it; null when it can. */
export function passwordProblem(password: string, email?: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters`;
  if (password.length > MAX_PASSWORD_LENGTH) return `Use at most ${MAX_PASSWORD_LENGTH} characters`;
  if (email && password.toLowerCase() === email.toLowerCase()) return "Your password can't be your email address";
  return null;
}

function derive(password: string, salt: Buffer, cost: { N: number; r: number; p: number }, length: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password.normalize("NFKC"), salt, length, { ...cost, maxmem: MAX_MEMORY }, (error, key) =>
      error ? reject(error) : resolve(key),
    ),
  );
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, COST, KEY_LENGTH);
  return `scrypt$${COST.N}$${COST.r}$${COST.p}$${salt.toString("base64")}$${key.toString("base64")}`;
}

/** Whether `password` is the one `stored` was made from. False, never a throw, for a hash that can't be read. */
export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  try {
    const [scheme, n, r, p, salt, hash] = (stored ?? "").split("$");
    const cost = { N: Number(n), r: Number(r), p: Number(p) };
    const expected = Buffer.from(hash ?? "", "base64");
    if (scheme !== "scrypt" || !salt || expected.length < 16) return false;
    if (![cost.N, cost.r, cost.p].every((x) => Number.isInteger(x) && x > 0) || 128 * cost.N * cost.r > MAX_MEMORY) return false;
    const key = await derive(password, Buffer.from(salt, "base64"), cost, expected.length);
    return timingSafeEqual(key, expected);
  } catch {
    return false;
  }
}

/** A hash no password matches, checked when there is no such person so that answer takes as long. */
let decoy: Promise<string> | null = null;
export function decoyHash(): Promise<string> {
  decoy ??= hashPassword(randomBytes(24).toString("base64"));
  return decoy;
}
