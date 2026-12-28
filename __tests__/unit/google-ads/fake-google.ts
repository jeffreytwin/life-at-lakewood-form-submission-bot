/**
 * A stand-in for Google: the token endpoint and the Google Ads API, answering
 * from a small description of what a sign-in can see.
 */
export interface FakeAccount {
  id: string;
  name: string;
  manager?: boolean;
  /** Dollars by month, "2026-12" → 408.59 */
  spend?: Record<string, number>;
  /** Google refuses the spend report with this */
  refuse?: string;
}

export interface FakeGoogle {
  /** Accounts the sign-in reaches directly, each with the accounts under it (itself included) */
  roots: Record<string, FakeAccount[] | { refuse: string }>;
  /** Google refuses the refresh token with this */
  tokenRefused?: string;
  /** Every Google Ads call made: its path, login-customer-id and query */
  calls: { path: string; login: string | null; query: string | null; developerToken: string | null }[];
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const refusal = (message: string, status = 403) =>
  json({ error: { code: status, message: "The caller does not have permission", status: "PERMISSION_DENIED", details: [{ errors: [{ message }] }] } }, status);

export function fakeGoogle(google: FakeGoogle): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.host === "oauth2.googleapis.com") {
      const body = new URLSearchParams(String(init?.body ?? ""));
      if (body.get("grant_type") === "authorization_code") {
        return body.get("code") === "good-code"
          ? json({ access_token: "access", refresh_token: "refresh-1", scope: "https://www.googleapis.com/auth/adwords", expires_in: 3600 })
          : json({ error: "invalid_grant", error_description: "Bad Request" }, 400);
      }
      return google.tokenRefused
        ? json({ error: "invalid_grant", error_description: google.tokenRefused }, 400)
        : json({ access_token: "access", expires_in: 3600 });
    }
    const headers = new Headers(init?.headers);
    const query = init?.body ? (JSON.parse(String(init.body)) as { query: string }).query : null;
    google.calls.push({ path: url.pathname, login: headers.get("login-customer-id"), query, developerToken: headers.get("developer-token") });
    if (headers.get("Authorization") !== "Bearer access") return json({ error: { code: 401, message: "Unauthenticated", status: "UNAUTHENTICATED" } }, 401);

    if (url.pathname.endsWith("/customers:listAccessibleCustomers")) {
      return json({ resourceNames: Object.keys(google.roots).map((id) => `customers/${id}`) });
    }
    const customer = url.pathname.match(/\/customers\/(\d+)\/googleAds:search$/)?.[1];
    if (!customer || !query) return json({ error: { code: 404, message: "Not found" } }, 404);

    if (query.includes("FROM customer_client")) {
      const under = google.roots[customer];
      if (!under) return refusal("The customer can't be found");
      if (!Array.isArray(under)) return refusal(under.refuse);
      return json({
        results: under.map((a) => ({ customerClient: { id: a.id, descriptiveName: a.name, manager: !!a.manager } })),
      });
    }
    const login = headers.get("login-customer-id") ?? "";
    const under = google.roots[login];
    const account = Array.isArray(under) ? under.find((a) => a.id === customer) : undefined;
    if (!account) return refusal("User doesn't have permission to access customer");
    if (account.refuse) return refusal(account.refuse);
    return json({
      results: Object.entries(account.spend ?? {}).map(([month, dollars]) => ({
        segments: { month: `${month}-01` },
        metrics: { costMicros: String(Math.round(dollars * 1_000_000)) },
      })),
    });
  }) as typeof fetch;
}
