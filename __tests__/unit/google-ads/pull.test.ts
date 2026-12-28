import { describe, it, expect, vi, beforeEach } from "vitest";
import { fakeGoogle, type FakeGoogle } from "./fake-google";

const state = vi.hoisted(() => ({
  refreshToken: null as string | null,
  replaced: [] as { source: string; account: string; rows: { month: string; cost: number }[] }[],
  successes: [] as { feed: string; rows: number }[],
  errors: [] as { feed: string; message: string }[],
}));

vi.mock("@/lib/war-room/store", () => ({
  GOOGLE_ADS_FEED: "google_ads_pull",
  adSpendFeed: (source: string, account: string) => `ad_spend:${source}:${account}`,
  getGoogleAdsRefreshToken: vi.fn(async () => state.refreshToken),
  replaceAdSpend: vi.fn(async (source: string, account: string, rows: { month: string; cost: number }[]) => {
    state.replaced.push({ source, account, rows });
  }),
  recordSyncSuccess: vi.fn(async (feed: string, rows: number) => {
    state.successes.push({ feed, rows });
  }),
  recordSyncError: vi.fn(async (feed: string, message: string) => {
    state.errors.push({ feed, message });
  }),
}));

import { pullGoogleAdsSpend, pullMonths, siteForAccount } from "@/lib/google-ads/pull";

let google: FakeGoogle;
const NOW = new Date("2026-12-28T18:00:00Z");
const pull = () => pullGoogleAdsSpend({ now: NOW, fetchImpl: fakeGoogle(google) });

beforeEach(() => {
  process.env.GMAIL_CLIENT_ID = "client-id";
  process.env.GMAIL_CLIENT_SECRET = "client-secret";
  delete process.env.GOOGLE_ADS_API_VERSION;
  Object.assign(state, { refreshToken: "refresh-1", replaced: [], successes: [], errors: [] });
  google = {
    calls: [],
    roots: {
      "1000000000": [
        { id: "1000000000", name: "Frontlines Manager", manager: true },
        { id: "2000000001", name: "Life At Lakewood", spend: { "2025-03": 100, "2026-11": 19630.45, "2026-12": 17011.204 } },
        { id: "2000000004", name: "Life in Longboat Key", spend: { "2026-12": 902.1 } },
        { id: "2000000005", name: "Life at Sarasota", spend: { "2026-12": 310 } },
        { id: "2000000009", name: "Some Other Business" },
      ],
    },
  };
});

describe("which site an ad account is named for", () => {
  it("goes by the name, whatever its capitals and punctuation", () => {
    expect(siteForAccount("Life At Lakewood")).toBe("Life At Lakewood");
    expect(siteForAccount("life at sarasota")).toBe("Life At Sarasota");
    expect(siteForAccount("Life in Longboat-Key")).toBe("Life in Longboat Key");
  });

  it("takes a longer or shorter name when only one site fits it", () => {
    expect(siteForAccount("Life At Lakewood - Search")).toBe("Life At Lakewood");
    expect(siteForAccount("Wellen Park")).toBe("Life in Wellen Park");
  });

  it("matches nothing rather than guess", () => {
    expect(siteForAccount("Some Other Business")).toBeNull();
    expect(siteForAccount("Life")).toBeNull();
    expect(siteForAccount("Life At")).toBeNull();
    expect(siteForAccount("")).toBeNull();
  });
});

describe("the months pulled", () => {
  it("runs from January of last year to the month in progress", () => {
    const months = pullMonths("2026-12-28");
    expect(months).toHaveLength(24);
    expect(months[0]).toBe("2025-01");
    expect(months[23]).toBe("2026-12");
    expect(pullMonths("2027-01-01")).toHaveLength(13);
  });
});

describe("pulling Google Ads spend", () => {
  it("asks for nothing until Google Ads is connected", async () => {
    state.refreshToken = null;
    expect(await pull()).toEqual({ connected: false, synced: [], unmatched: [], failed: [], error: null });
    expect(google.calls).toEqual([]);
    expect(state.errors).toEqual([]);
  });

  it("writes each site's months under the site's name, zeros included, and leaves out an account named for no site", async () => {
    const result = await pull();
    expect(result).toEqual({
      connected: true,
      synced: [
        { site: "Life At Lakewood", accounts: ["Life At Lakewood"], months: 24 },
        { site: "Life At Sarasota", accounts: ["Life at Sarasota"], months: 24 },
        { site: "Life in Longboat Key", accounts: ["Life in Longboat Key"], months: 24 },
      ],
      unmatched: ["Some Other Business"],
      failed: [],
      error: null,
    });
    const lakewood = state.replaced.find((r) => r.account === "Life At Lakewood")!;
    expect(lakewood.source).toBe("google_ads");
    expect(lakewood.rows).toHaveLength(24);
    expect(lakewood.rows[0]).toEqual({ month: "2025-01", cost: 0 });
    expect(lakewood.rows.find((r) => r.month === "2025-03")).toEqual({ month: "2025-03", cost: 100 });
    expect(lakewood.rows[23]).toEqual({ month: "2026-12", cost: 17011.2 });
    // Stored as the site is spelled, so it takes the place of the rows held for it.
    expect(state.replaced.map((r) => r.account).sort()).toEqual(["Life At Lakewood", "Life At Sarasota", "Life in Longboat Key"]);
    expect(state.successes).toContainEqual({ feed: "ad_spend:google_ads:Life At Sarasota", rows: 24 });
    expect(state.successes).toContainEqual({ feed: "google_ads_pull", rows: 3 });
    expect(state.errors).toEqual([]);
    // The spend is asked for from January of last year to today, Eastern time.
    expect(google.calls.some((c) => c.query?.includes("BETWEEN '2025-01-01' AND '2026-12-28'"))).toBe(true);
    expect(google.calls.some((c) => c.path.includes("2000000009") && c.query?.includes("FROM customer WHERE"))).toBe(false);
  });

  it("adds up two accounts named for the same site", async () => {
    google.roots["1000000000"] = [
      { id: "2000000001", name: "Life At Lakewood", spend: { "2026-12": 100.1 } },
      { id: "2000000011", name: "Life At Lakewood - Display", spend: { "2026-12": 50.2, "2026-11": 5 } },
    ];
    const result = await pull();
    expect(result.synced).toEqual([{ site: "Life At Lakewood", accounts: ["Life At Lakewood", "Life At Lakewood - Display"], months: 24 }]);
    expect(state.replaced).toHaveLength(1);
    expect(state.replaced[0].rows.slice(-2)).toEqual([
      { month: "2026-11", cost: 5 },
      { month: "2026-12", cost: 150.3 },
    ]);
  });

  it("writes nothing for a site one of whose accounts couldn't be read, and still writes the others", async () => {
    const accounts = google.roots["1000000000"] as { name: string; refuse?: string }[];
    accounts.find((a) => a.name === "Life in Longboat Key")!.refuse = "The customer account can't be accessed because it is not yet enabled or has been deactivated.";
    const result = await pull();
    expect(result.error).toBeNull();
    expect(result.synced.map((s) => s.site)).toEqual(["Life At Lakewood", "Life At Sarasota"]);
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0].account).toBe("Life in Longboat Key");
    expect(state.replaced.some((r) => r.account === "Life in Longboat Key")).toBe(false);
    expect(state.errors.map((e) => e.feed)).toEqual(["ad_spend:google_ads:Life in Longboat Key", "google_ads_pull"]);
    expect(state.errors[1].message).toContain("Not read: Life in Longboat Key");
  });

  it("says why when Google no longer accepts the sign-in, and writes nothing", async () => {
    google.tokenRefused = "Token has been expired or revoked.";
    const result = await pull();
    expect(result.connected).toBe(true);
    expect(result.error).toContain("no longer accepts the hub's sign-in");
    expect(state.replaced).toEqual([]);
    expect(state.errors).toEqual([{ feed: "google_ads_pull", message: result.error }]);
  });

  it("says which accounts it saw when none is named for a site", async () => {
    google.roots = { "2000000009": [{ id: "2000000009", name: "Some Other Business" }] };
    const result = await pull();
    expect(result.error).toBe("None of the Google Ads accounts this sign-in can see is named for a site: Some Other Business");
    expect(result.unmatched).toEqual(["Some Other Business"]);
    expect(state.replaced).toEqual([]);
  });

  it("passes on Google's reason when the project isn't allowed to read real accounts", async () => {
    google.roots = { "1000000000": { refuse: "The Google Cloud project is only approved for use with test accounts." } };
    const result = await pull();
    expect(result.error).toBe(
      "No Google Ads account could be read: The Google Cloud project is only approved for use with test accounts. (403 PERMISSION_DENIED)",
    );
  });
});
