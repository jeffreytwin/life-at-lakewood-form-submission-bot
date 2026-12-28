import { describe, it, expect, beforeEach } from "vitest";
import { accessToken, buildConnectUrl, exchangeCode, listAccounts, monthlyCost, oauthRedirectUri } from "@/lib/google-ads/client";
import { fakeGoogle, type FakeGoogle } from "./fake-google";

let google: FakeGoogle;

beforeEach(() => {
  process.env.GMAIL_CLIENT_ID = "client-id";
  process.env.GMAIL_CLIENT_SECRET = "client-secret";
  delete process.env.GMAIL_OAUTH_REDIRECT_URI;
  delete process.env.GOOGLE_ADS_API_VERSION;
  google = { roots: {}, calls: [] };
});

describe("signing in to Google Ads", () => {
  it("asks Google for Google Ads, for a sign-in that lasts, at the Gmail sign-in's address", () => {
    const redirect = oauthRedirectUri("https://hub.example/api/internal/war-room/google-ads/connect");
    expect(redirect).toBe("https://hub.example/api/internal/email-hub/gmail/callback");
    const url = new URL(buildConnectUrl(redirect, "google-ads.abc"));
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("scope")).toBe("https://www.googleapis.com/auth/adwords");
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("state")).toBe("google-ads.abc");
    expect(url.searchParams.get("redirect_uri")).toBe(redirect);
    expect(url.searchParams.get("client_id")).toBe("client-id");
  });

  it("goes by the address set for the Gmail sign-in when there is one", () => {
    process.env.GMAIL_OAUTH_REDIRECT_URI = "https://set.example/callback";
    expect(oauthRedirectUri("https://hub.example/x")).toBe("https://set.example/callback");
  });

  it("trades the sign-in's code for a refresh token, and says why when Google refuses", async () => {
    expect(await exchangeCode("good-code", "https://hub.example/cb", fakeGoogle(google))).toBe("refresh-1");
    await expect(exchangeCode("bad-code", "https://hub.example/cb", fakeGoogle(google))).rejects.toThrow(/refused the sign-in: Bad Request \(400\)/);
  });

  it("says so when Google no longer accepts the sign-in kept", async () => {
    expect(await accessToken("refresh-1", fakeGoogle(google))).toBe("access");
    google.tokenRefused = "Token has been expired or revoked.";
    await expect(accessToken("refresh-1", fakeGoogle(google))).rejects.toThrow(/no longer accepts the hub's sign-in: Token has been expired or revoked/);
  });
});

describe("the accounts a sign-in can read", () => {
  it("finds the ad accounts under a manager account and those reached directly, once each, managers left out", async () => {
    google.roots = {
      "1000000000": [
        { id: "1000000000", name: "Frontlines Manager", manager: true },
        { id: "2000000001", name: "Life At Lakewood" },
        { id: "2000000002", name: "Life in Wellen Park" },
      ],
      // Also reached directly: not listed twice
      "2000000002": [{ id: "2000000002", name: "Life in Wellen Park" }],
    };
    const { accounts, failed } = await listAccounts("access", fakeGoogle(google));
    expect(failed).toEqual([]);
    expect(accounts).toEqual([
      { id: "2000000001", name: "Life At Lakewood", loginCustomerId: "1000000000" },
      { id: "2000000002", name: "Life in Wellen Park", loginCustomerId: "1000000000" },
    ]);
    // Since 2026-09-09 access belongs to the Cloud project: no developer token is sent.
    expect(google.calls.every((c) => c.developerToken === null)).toBe(true);
    expect(google.calls[0].path).toBe("/v27/customers:listAccessibleCustomers");
  });

  it("carries on past an account that can't be looked into, in Google's words", async () => {
    google.roots = {
      "3000000000": { refuse: "The customer account can't be accessed because it is not yet enabled or has been deactivated." },
      "2000000001": [{ id: "2000000001", name: "Life At Lakewood" }],
    };
    const { accounts, failed } = await listAccounts("access", fakeGoogle(google));
    expect(accounts.map((a) => a.name)).toEqual(["Life At Lakewood"]);
    expect(failed).toEqual([
      { account: "3000000000", error: "The customer account can't be accessed because it is not yet enabled or has been deactivated. (403 PERMISSION_DENIED)" },
    ]);
  });

  it("uses the version named in GOOGLE_ADS_API_VERSION", async () => {
    process.env.GOOGLE_ADS_API_VERSION = "v28";
    await listAccounts("access", fakeGoogle(google));
    expect(google.calls[0].path).toBe("/v28/customers:listAccessibleCustomers");
  });
});

describe("an account's spend by month", () => {
  it("asks through the account it was found under, for the dates given, and reads dollars from micros", async () => {
    google.roots = { "1000000000": [{ id: "2000000004", name: "Life in Longboat Key", spend: { "2026-11": 0, "2026-12": 408.59 } }] };
    const cost = await monthlyCost(
      "access",
      { id: "2000000004", name: "Life in Longboat Key", loginCustomerId: "1000000000" },
      "2025-01-01",
      "2026-12-28",
      fakeGoogle(google),
    );
    expect([...cost.entries()]).toEqual([
      ["2026-11", 0],
      ["2026-12", 408.59],
    ]);
    expect(google.calls[0]).toMatchObject({
      path: "/v27/customers/2000000004/googleAds:search",
      login: "1000000000",
      query: "SELECT segments.month, metrics.cost_micros FROM customer WHERE segments.date BETWEEN '2025-01-01' AND '2026-12-28'",
    });
  });
});
