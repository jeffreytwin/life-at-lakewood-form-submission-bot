/**
 * Google Ads, read by the hub itself (Jeff, 2026-12-28). The spend the War
 * Room shows had been loaded once and never again, so the hub signs in to
 * Google Ads and asks for it: in the daily update and on the War Room's
 * Refresh button (pull.ts).
 *
 * Signing in goes through the Google app the hub already has for Gmail
 * (GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET) and comes back to the address
 * that app already allows, so nothing new is set up there; what the sign-in
 * asks for is Google Ads (`GOOGLE_ADS_SCOPE`), which Google only offers as
 * one permission for reading and changing. The hub only ever reads: the
 * two calls below are a list of accounts and a spend report.
 *
 * Since 2026-09-09 Google gives access to the Google Ads API to the Google
 * Cloud project, not to a developer token, so no token is sent: the
 * project has to have the Google Ads API turned on and Explorer access (or
 * higher) granted, or Google refuses the calls and says so.
 *
 * Raw fetch, as the Gmail client is; nothing here touches the database.
 */

export const GOOGLE_ADS_SCOPE = "https://www.googleapis.com/auth/adwords";

const TOKEN_URL = "https://oauth2.googleapis.com/token";

/** The newest version Google serves as of 2026-12-28; GOOGLE_ADS_API_VERSION names another when this one is retired. */
const DEFAULT_API_VERSION = "v27";

const api = () => `https://googleads.googleapis.com/${(process.env.GOOGLE_ADS_API_VERSION || DEFAULT_API_VERSION).trim()}`;

type Fetch = typeof fetch;

function oauthApp(): { clientId: string; clientSecret: string } {
  const clientId = (process.env.GMAIL_CLIENT_ID || "").trim();
  const clientSecret = (process.env.GMAIL_CLIENT_SECRET || "").trim();
  if (!clientId || !clientSecret) throw new Error("GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET are not set");
  return { clientId, clientSecret };
}

/**
 * Where Google sends the browser back: the Gmail sign-in's own address
 * (email-hub/gmail/callback, which hands a Google Ads sign-in on to
 * connect.ts), because that is the one the Google app allows.
 */
export function oauthRedirectUri(requestUrl: string): string {
  const override = (process.env.GMAIL_OAUTH_REDIRECT_URI || "").trim();
  if (override) return override;
  return `${new URL(requestUrl).origin}/api/internal/email-hub/gmail/callback`;
}

/** Google's sign-in page, asking for Google Ads and for a sign-in that lasts. */
export function buildConnectUrl(redirectUri: string, state: string): string {
  const params = new URLSearchParams({
    client_id: oauthApp().clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: GOOGLE_ADS_SCOPE,
    access_type: "offline",
    prompt: "consent",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

/** What Google said was wrong, in its own words where it gave any. */
async function googleError(response: Response): Promise<string> {
  const text = await response.text().catch(() => "");
  try {
    const body = JSON.parse(text) as {
      error?: string | { message?: string; status?: string; details?: { errors?: { message?: string }[] }[] };
      error_description?: string;
    };
    if (typeof body.error === "string") return `${body.error_description || body.error} (${response.status})`;
    const specific = (body.error?.details ?? []).flatMap((d) => d.errors ?? []).map((e) => e.message).filter(Boolean);
    const said = specific.length > 0 ? specific.join("; ") : body.error?.message;
    if (said) return `${said} (${response.status}${body.error?.status ? ` ${body.error.status}` : ""})`;
  } catch {
    /* not JSON: fall through to the status */
  }
  return `Google answered ${response.status}${text ? `: ${text.slice(0, 200)}` : ""}`;
}

/** The sign-in's code for a refresh token, which is what the hub keeps. */
export async function exchangeCode(code: string, redirectUri: string, fetchImpl: Fetch = fetch): Promise<string> {
  const { clientId, clientSecret } = oauthApp();
  const response = await fetchImpl(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: "authorization_code" }),
  });
  if (!response.ok) throw new Error(`Google refused the sign-in: ${await googleError(response)}`);
  const data = (await response.json()) as { refresh_token?: string; scope?: string };
  if (!data.refresh_token) throw new Error("Google gave no lasting sign-in (no refresh token)");
  if (data.scope && !data.scope.split(" ").includes(GOOGLE_ADS_SCOPE)) {
    throw new Error("The Google Ads permission was not granted at sign-in");
  }
  return data.refresh_token;
}

/** An hour's access, from the sign-in kept. */
export async function accessToken(refreshToken: string, fetchImpl: Fetch = fetch): Promise<string> {
  const { clientId, clientSecret } = oauthApp();
  const response = await fetchImpl(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: "refresh_token" }),
  });
  if (!response.ok) throw new Error(`Google no longer accepts the hub's sign-in: ${await googleError(response)}`);
  const data = (await response.json()) as { access_token?: string };
  if (!data.access_token) throw new Error("Google gave no access token");
  return data.access_token;
}

const digits = (id: unknown) => String(id ?? "").replace(/\D/g, "");

/** A report's rows, every page of it. */
async function search(
  token: string,
  customerId: string,
  loginCustomerId: string,
  query: string,
  fetchImpl: Fetch,
): Promise<Record<string, Record<string, unknown>>[]> {
  const rows: Record<string, Record<string, unknown>>[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 50; page++) {
    const response = await fetchImpl(`${api()}/customers/${customerId}/googleAds:search`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        // The account the sign-in reaches this one through (itself, or a manager account above it)
        "login-customer-id": loginCustomerId,
      },
      body: JSON.stringify({ query, ...(pageToken ? { pageToken } : {}) }),
    });
    if (!response.ok) throw new Error(await googleError(response));
    const data = (await response.json()) as { results?: Record<string, Record<string, unknown>>[]; nextPageToken?: string };
    rows.push(...(data.results ?? []));
    pageToken = data.nextPageToken || undefined;
    if (!pageToken) break;
  }
  return rows;
}

/** An ad account the sign-in can read. */
export interface AdsAccount {
  /** Ten digits, no dashes */
  id: string;
  /** As Google Ads names it ("Life At Lakewood") */
  name: string;
  /** The account the sign-in reaches it through: itself, or a manager account above it */
  loginCustomerId: string;
}

/**
 * Every ad account the sign-in reaches, directly or under a manager
 * account, once each; manager accounts themselves are left out (they spend
 * nothing). An account that can't be looked into (closed, say) is in
 * `failed` and doesn't stop the rest.
 */
export async function listAccounts(
  token: string,
  fetchImpl: Fetch = fetch,
): Promise<{ accounts: AdsAccount[]; failed: { account: string; error: string }[] }> {
  const response = await fetchImpl(`${api()}/customers:listAccessibleCustomers`, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error(await googleError(response));
  const data = (await response.json()) as { resourceNames?: string[] };
  const roots = (data.resourceNames ?? []).map((name) => digits(name.split("/")[1])).filter(Boolean);

  const found = await Promise.all(
    roots.map(async (root) => {
      try {
        const rows = await search(
          token,
          root,
          root,
          "SELECT customer_client.id, customer_client.descriptive_name, customer_client.manager " +
            "FROM customer_client WHERE customer_client.status = 'ENABLED'",
          fetchImpl,
        );
        return { root, rows, error: null as string | null };
      } catch (error) {
        return { root, rows: [], error: error instanceof Error ? error.message : String(error) };
      }
    }),
  );

  const accounts = new Map<string, AdsAccount>();
  const failed: { account: string; error: string }[] = [];
  for (const { root, rows, error } of found) {
    if (error) {
      failed.push({ account: root, error });
      continue;
    }
    for (const row of rows) {
      const client = row.customerClient ?? {};
      const id = digits(client.id);
      if (!id || client.manager === true || accounts.has(id)) continue;
      accounts.set(id, { id, name: String(client.descriptiveName ?? "").trim() || id, loginCustomerId: root });
    }
  }
  return { accounts: [...accounts.values()], failed };
}

/** An account's spend by month ("2026-10" → dollars) from `from` to `to`, both "2026-12-28"; a month with nothing spent is absent. */
export async function monthlyCost(
  token: string,
  account: AdsAccount,
  from: string,
  to: string,
  fetchImpl: Fetch = fetch,
): Promise<Map<string, number>> {
  const rows = await search(
    token,
    account.id,
    account.loginCustomerId,
    `SELECT segments.month, metrics.cost_micros FROM customer WHERE segments.date BETWEEN '${from}' AND '${to}'`,
    fetchImpl,
  );
  const cost = new Map<string, number>();
  for (const row of rows) {
    const month = String(row.segments?.month ?? "").slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) continue;
    cost.set(month, (cost.get(month) ?? 0) + Number(row.metrics?.costMicros ?? 0) / 1_000_000);
  }
  return cost;
}
