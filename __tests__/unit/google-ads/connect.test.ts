import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({
  saved: [] as string[],
  pulls: 0,
  pull: { connected: true, synced: [{ site: "Life At Lakewood", accounts: ["Life At Lakewood"], months: 24 }], unmatched: [], failed: [], error: null } as {
    connected: boolean;
    synced: { site: string; accounts: string[]; months: number }[];
    unmatched: string[];
    failed: { account: string; error: string }[];
    error: string | null;
  },
  exchange: "refresh-1" as string | Error,
}));

vi.mock("@/lib/war-room/store", () => ({
  saveGoogleAdsRefreshToken: vi.fn(async (token: string) => {
    state.saved.push(token);
  }),
}));

vi.mock("@/lib/google-ads/pull", () => ({
  pullGoogleAdsSpend: vi.fn(async () => {
    state.pulls++;
    return state.pull;
  }),
}));

vi.mock("@/lib/google-ads/client", async (original) => {
  const real = await original<typeof import("@/lib/google-ads/client")>();
  return {
    ...real,
    exchangeCode: vi.fn(async () => {
      if (state.exchange instanceof Error) throw state.exchange;
      return state.exchange;
    }),
  };
});

import { GET as connect } from "@/app/api/internal/war-room/google-ads/connect/route";
import { GET as callback } from "@/app/api/internal/email-hub/gmail/callback/route";
import { connectedNote, isGoogleAdsState } from "@/lib/google-ads/connect";

const HUB = "https://hub.example";

/** The trip out: Google's address, and the state left in the cookie. */
function start() {
  const res = connect(new NextRequest(`${HUB}/api/internal/war-room/google-ads/connect`));
  const google = new URL(res.headers.get("location")!);
  return { res, google, state: google.searchParams.get("state")!, cookie: res.cookies.get("wr_google_ads_state") };
}

/** The trip back, through the Gmail sign-in's address. */
function back(query: Record<string, string>, cookie?: string) {
  const url = new URL(`${HUB}/api/internal/email-hub/gmail/callback`);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  return callback(new NextRequest(url, { headers: cookie ? { cookie: `wr_google_ads_state=${cookie}` } : {} }));
}

const landed = (res: Response) => new URL(res.headers.get("location")!);

beforeEach(() => {
  process.env.GMAIL_CLIENT_ID = "client-id";
  process.env.GMAIL_CLIENT_SECRET = "client-secret";
  delete process.env.GMAIL_OAUTH_REDIRECT_URI;
  state.saved = [];
  state.pulls = 0;
  state.exchange = "refresh-1";
  state.pull = { connected: true, synced: [{ site: "Life At Lakewood", accounts: ["Life At Lakewood"], months: 24 }], unmatched: [], failed: [], error: null };
});

describe("connecting Google Ads", () => {
  it("sends the browser to Google with a state of its own, kept in a cookie only the hub reads", () => {
    const { res, google, state: sent, cookie } = start();
    expect(res.status).toBe(307);
    expect(google.host).toBe("accounts.google.com");
    expect(google.searchParams.get("redirect_uri")).toBe(`${HUB}/api/internal/email-hub/gmail/callback`);
    expect(isGoogleAdsState(sent)).toBe(true);
    expect(sent.length).toBeGreaterThan(40);
    expect(cookie).toMatchObject({ value: sent, httpOnly: true, secure: true, sameSite: "lax" });
    expect(start().state).not.toBe(sent);
  });

  it("keeps the sign-in, pulls the spend at once and lands on the War Room saying what it read", async () => {
    const { state: sent } = start();
    const res = await back({ state: sent, code: "good-code" }, sent);
    expect(state.saved).toEqual(["refresh-1"]);
    expect(state.pulls).toBe(1);
    const at = landed(res);
    expect(at.pathname).toBe("/dashboard/war-room");
    expect(at.searchParams.get("google_ads")).toBe("connected");
    expect(at.searchParams.get("detail")).toBe("Spend read for Life At Lakewood.");
    // The state is spent.
    expect(res.headers.get("set-cookie")).toContain("wr_google_ads_state=;");
  });

  it("refuses a return that didn't start in this browser", async () => {
    const { state: sent } = start();
    for (const res of [await back({ state: sent, code: "good-code" }), await back({ state: sent, code: "good-code" }, "google-ads.someone-elses")]) {
      expect(landed(res).searchParams.get("google_ads")).toBe("error");
    }
    expect(state.saved).toEqual([]);
    expect(state.pulls).toBe(0);
  });

  it("says the sign-in was cancelled, and keeps nothing", async () => {
    const { state: sent } = start();
    const res = await back({ state: sent, error: "access_denied" }, sent);
    expect(landed(res).searchParams.get("google_ads")).toBe("denied");
    expect(state.saved).toEqual([]);
  });

  it("says why when Google refuses the code", async () => {
    state.exchange = new Error("Google refused the sign-in: Bad Request (400)");
    const { state: sent } = start();
    const at = landed(await back({ state: sent, code: "bad" }, sent));
    expect(at.searchParams.get("google_ads")).toBe("error");
    expect(at.searchParams.get("detail")).toBe("Google refused the sign-in: Bad Request (400)");
    expect(state.saved).toEqual([]);
  });

  it("signed in but nothing readable is an error that says so", async () => {
    state.pull = { connected: true, synced: [], unmatched: [], failed: [], error: "This sign-in can't see any Google Ads account" };
    const { state: sent } = start();
    const at = landed(await back({ state: sent, code: "good-code" }, sent));
    expect(at.searchParams.get("google_ads")).toBe("error");
    expect(at.searchParams.get("detail")).toBe("Signed in, but the spend couldn't be read: This sign-in can't see any Google Ads account");
    expect(state.saved).toEqual(["refresh-1"]);
  });

  it("names what was left out and what couldn't be read", () => {
    expect(
      connectedNote({
        connected: true,
        synced: [
          { site: "Life At Lakewood", accounts: ["Life At Lakewood"], months: 24 },
          { site: "Life At Parrish", accounts: ["Life At Parrish"], months: 24 },
        ],
        unmatched: ["Some Other Business"],
        failed: [{ account: "Life in Longboat Key", error: "deactivated" }],
        error: null,
      }),
    ).toBe(
      "Spend read for Life At Lakewood, Life At Parrish. Not named for a site, so left out: Some Other Business. Couldn't be read: Life in Longboat Key.",
    );
  });

  it("leaves a Gmail sign-in's return to the Gmail sign-in", async () => {
    expect(isGoogleAdsState("3f0c1a2e-account-id")).toBe(false);
    expect(isGoogleAdsState(null)).toBe(false);
    const res = await back({ error: "access_denied", state: "3f0c1a2e-account-id" });
    expect(landed(res).pathname).toBe("/dashboard/email-hub/settings");
  });
});
