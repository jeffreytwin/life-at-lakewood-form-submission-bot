/**
 * The Hub's sign-in session (2026-12-14). The team shares one login; a
 * successful sign-in gets a `session` cookie holding a signed token, and
 * the middleware and route handlers check the signature, so the cookie can
 * no longer be written by hand. The token is
 *
 *   base64url(JSON { exp, nonce, iat, uid? }) + "." + base64url(HMAC-SHA-256 signature)
 *
 * signed with SESSION_SECRET. Since 2026-12-19 a person can also have a
 * login of their own (lib/auth/users.ts): their token carries `uid`, their
 * hub_users id, and `iat`, when it was signed. A token from the shared
 * login has no `uid`.
 *
 * Web Crypto only, so the same code runs in the
 * middleware (edge runtime) and in route handlers.
 *
 * Fails closed: with SESSION_SECRET missing or shorter than 32 characters
 * nothing can be signed and nothing verifies, so no one is signed in.
 */

export const SESSION_COOKIE = "session";

/** How long a sign-in lasts, in seconds: a week, as before. */
export const SESSION_MAX_AGE = 60 * 60 * 24 * 7;

const MIN_SECRET_LENGTH = 32;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

interface SessionPayload {
  exp: number;
  nonce: string;
  /** When it was signed, in seconds; absent on tokens from before 2026-12-19 */
  iat?: number;
  /** The hub_users id of the person signed in; absent for the shared login */
  uid?: string;
}

/** Who a verified session belongs to. */
export interface Session {
  /** Their hub_users id; null for the shared login */
  userId: string | null;
  /** When the token was signed, in seconds; null on an older token */
  issuedAt: number | null;
}

/** The signing secret, or null when the server is not set up to sign anyone in. */
function sessionSecret(secret = process.env.SESSION_SECRET): string | null {
  return secret && secret.length >= MIN_SECRET_LENGTH ? secret : null;
}

export function sessionConfigured(secret = process.env.SESSION_SECRET): boolean {
  return sessionSecret(secret) !== null;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Null for anything that is not base64url, rather than a throw. */
function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  try {
    const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}

/**
 * A fresh signed token good for `maxAge` seconds, or null when the secret
 * is missing or too short.
 */
export async function signSession(
  options: { secret?: string; maxAge?: number; now?: number; userId?: string } = {}
): Promise<string | null> {
  const secret = sessionSecret("secret" in options ? options.secret : process.env.SESSION_SECRET);
  if (!secret) return null;
  const now = options.now ?? Math.floor(Date.now() / 1000);
  const payload: SessionPayload = {
    exp: now + (options.maxAge ?? SESSION_MAX_AGE),
    nonce: toBase64Url(crypto.getRandomValues(new Uint8Array(16))),
    iat: now,
    ...(options.userId ? { uid: options.userId } : {}),
  };
  const body = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(secret), encoder.encode(body));
  return `${body}.${toBase64Url(new Uint8Array(signature))}`;
}

/**
 * Whose session a token is, for a token this server signed that has not
 * expired. Anything else (no token, the old fixed cookie value, a changed
 * payload or signature, the wrong secret, no secret) is null; it never
 * throws. Whether that person may still use the Hub is a separate check
 * (lib/auth/user-check.ts).
 */
export async function readSession(
  token: string | null | undefined,
  options: { secret?: string; now?: number } = {}
): Promise<Session | null> {
  try {
    const secret = sessionSecret("secret" in options ? options.secret : process.env.SESSION_SECRET);
    if (!secret || !token) return null;
    const parts = token.split(".");
    if (parts.length !== 2) return null;
    const [body, sig] = parts;
    const signature = fromBase64Url(sig);
    if (!body || !signature || signature.length === 0) return null;
    // crypto.subtle.verify compares in constant time.
    const valid = await crypto.subtle.verify("HMAC", await hmacKey(secret), signature, encoder.encode(body));
    if (!valid) return null;
    const bytes = fromBase64Url(body);
    if (!bytes) return null;
    const payload = JSON.parse(decoder.decode(bytes)) as Partial<SessionPayload> | null;
    if (!payload || typeof payload.exp !== "number" || typeof payload.nonce !== "string") return null;
    const now = options.now ?? Math.floor(Date.now() / 1000);
    if (payload.exp <= now) return null;
    return {
      userId: typeof payload.uid === "string" && payload.uid !== "" ? payload.uid : null,
      issuedAt: typeof payload.iat === "number" ? payload.iat : null,
    };
  } catch {
    return null;
  }
}

/** True only for a token this server signed that has not expired; it never throws. */
export async function verifySession(
  token: string | null | undefined,
  options: { secret?: string; now?: number } = {}
): Promise<boolean> {
  return (await readSession(token, options)) !== null;
}

/**
 * Whether two strings are equal, taking the same time wherever they differ:
 * both are hashed to the same length first, then every byte is compared.
 * For the login's username and password.
 */
export async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const [da, db] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const x = new Uint8Array(da);
  const y = new Uint8Array(db);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

/**
 * The machine credentials some internal routes have always taken besides
 * the session: `x-api-key: ADMIN_API_KEY` or `Authorization: Bearer
 * CRON_SECRET` (the listings engine and village ranges, documented in
 * docs/LISTINGS_ENGINE_PLAN.md and docs/VILLAGE_RANGES.md). An unset key
 * never matches.
 */
export async function hasMachineCredential(headers: Headers): Promise<boolean> {
  const adminKey = process.env.ADMIN_API_KEY;
  const apiKey = headers.get("x-api-key");
  if (adminKey && apiKey && (await constantTimeEqual(apiKey, adminKey))) return true;
  const cronSecret = process.env.CRON_SECRET;
  const bearer = headers.get("authorization");
  if (cronSecret && bearer && (await constantTimeEqual(bearer, `Bearer ${cronSecret}`))) return true;
  return false;
}
