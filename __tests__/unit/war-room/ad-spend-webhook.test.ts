import { describe, it, expect, vi, beforeEach } from "vitest";

const state = vi.hoisted(() => ({
  replaced: null as { source: string; account: string; rows: { month: string; cost: number }[] } | null,
  successes: [] as string[],
}));

vi.mock("@/lib/war-room/store", () => ({
  AD_SOURCES: ["google_ads", "meta_ads", "microsoft_ads"],
  adSpendFeed: (source: string, account: string) => `ad_spend:${source}:${account}`,
  replaceAdSpend: vi.fn(async (source: string, account: string, rows: { month: string; cost: number }[]) => {
    state.replaced = { source, account, rows };
  }),
  recordSyncSuccess: vi.fn(async (feed: string) => {
    state.successes.push(feed);
  }),
  recordSyncError: vi.fn(async () => {}),
}));

import { POST } from "@/app/api/webhooks/war-room/ad-spend/route";
import { NextRequest } from "next/server";

const KEY = "test-ad-spend-key";

function send(body: unknown) {
  return POST(
    new NextRequest("http://localhost/api/webhooks/war-room/ad-spend", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    }),
  );
}

const months = [
  { month: "2026-10", cost: 1200.456 },
  { month: "2026-11", cost: 0 },
];

beforeEach(() => {
  process.env.AD_SPEND_WEBHOOK_KEY = ` ${KEY} `;
  Object.assign(state, { replaced: null, successes: [] });
});

describe("POST /api/webhooks/war-room/ad-spend", () => {
  it("refuses a wrong or missing key", async () => {
    expect((await send({ key: "nope", account: "Life At Lakewood", months })).status).toBe(401);
    expect((await send({ account: "Life At Lakewood", months })).status).toBe(401);
    expect(state.replaced).toBeNull();
  });

  it("refuses an empty key, and a made-up one when the hub has no key of its own set", async () => {
    delete process.env.AD_SPEND_WEBHOOK_KEY;
    expect((await send({ key: "", account: "Life At Lakewood", months })).status).toBe(401);
    expect((await send({ key: KEY, account: "Life At Lakewood", months })).status).toBe(401);
    expect(state.replaced).toBeNull();
  });

  it("stores an account's months, zeros included, to the cent", async () => {
    const res = await send({ key: KEY, account: " Life At Lakewood ", months });
    expect(res.status).toBe(200);
    expect(state.replaced).toEqual({
      source: "google_ads",
      account: "Life At Lakewood",
      rows: [
        { month: "2026-10", cost: 1200.46 },
        { month: "2026-11", cost: 0 },
      ],
    });
    expect(state.successes).toEqual(["ad_spend:google_ads:Life At Lakewood"]);
  });

  it("takes Meta and Microsoft spend under their own source, and no other", async () => {
    expect((await send({ key: KEY, source: "microsoft_ads", account: "Life in Wellen Park", months })).status).toBe(200);
    expect(state.replaced?.source).toBe("microsoft_ads");
    expect((await send({ key: KEY, source: "tiktok", account: "Life in Wellen Park", months })).status).toBe(400);
  });

  it("refuses a month it can't read, or a negative cost", async () => {
    expect((await send({ key: KEY, account: "Life At Lakewood", months: [{ month: "Oct 2026", cost: 5 }] })).status).toBe(400);
    expect((await send({ key: KEY, account: "Life At Lakewood", months: [{ month: "2026-10", cost: -5 }] })).status).toBe(400);
    expect((await send({ key: KEY, account: "Life At Lakewood", months: [] })).status).toBe(400);
    expect(state.replaced).toBeNull();
  });
});
