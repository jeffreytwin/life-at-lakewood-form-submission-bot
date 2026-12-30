import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const store = vi.hoisted(() => ({
  startRun: vi.fn(),
  getBoard: vi.fn(),
  setRecommendationStatus: vi.fn(),
  weeklyRunDoneSince: vi.fn(),
  finishRun: vi.fn(),
  failRun: vi.fn(),
  earlierRecommendations: vi.fn(),
}));
const loadFacts = vi.hoisted(() => vi.fn());
const generate = vi.hoisted(() => vi.fn());
const later = vi.hoisted(() => [] as (() => unknown)[]);
vi.mock("@/lib/war-room/recommendations-store", () => store);
vi.mock("@/lib/war-room/recommendation-facts", () => ({ loadRecommendationFacts: loadFacts }));
vi.mock("@/lib/war-room/generate-recommendations", async (original) => ({
  ...(await original<typeof import("@/lib/war-room/generate-recommendations")>()),
  generateRecommendations: generate,
}));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (work: () => unknown) => later.push(work) }));

import { GET as weekly } from "@/app/api/cron/war-room-recommendations/route";
import { POST } from "@/app/api/internal/war-room/recommendations/route";
import { PATCH } from "@/app/api/internal/war-room/recommendations/[id]/route";
import { RecommendationsUnavailable } from "@/lib/war-room/generate-recommendations";

const ID = "7d1f3f0e-3a5c-4c0e-9a53-0d2f6a1b2c3d";
const RESULT = { briefing: "Listen up.", model: "m", recommendations: [{ headline: "One" }] };

beforeEach(() => {
  for (const f of [...Object.values(store), loadFacts, generate]) f.mockReset();
  later.length = 0;
  store.startRun.mockResolvedValue("run-1");
  store.failRun.mockResolvedValue(undefined);
  store.weeklyRunDoneSince.mockResolvedValue(false);
  store.earlierRecommendations.mockResolvedValue({ kept: [], removed: [], lastTime: [] });
  loadFacts.mockResolvedValue({ today: "2026-11-30" });
  generate.mockResolvedValue(RESULT);
});

describe("the New Briefing button", () => {
  it("answers at once and does the work after", async () => {
    const response = await POST();
    expect(response.status).toBe(202);
    expect(store.startRun).toHaveBeenCalledWith("manual");
    expect(generate).not.toHaveBeenCalled();
    await later[0]();
    expect(store.finishRun).toHaveBeenCalledWith("run-1", RESULT);
    expect(store.failRun).not.toHaveBeenCalled();
  });

  it("starts nothing while one is at work", async () => {
    store.startRun.mockResolvedValue(null);
    expect((await POST()).status).toBe(409);
    expect(later).toHaveLength(0);
  });

  it("keeps the reason on the run when it fails, without an unexpected error's detail", async () => {
    generate.mockRejectedValueOnce(new RecommendationsUnavailable("Claude is busy right now. Try again in a minute."));
    await POST();
    await later[0]();
    expect(store.failRun).toHaveBeenLastCalledWith("run-1", "Claude is busy right now. Try again in a minute.");

    generate.mockRejectedValueOnce(new Error("secret detail"));
    await later[0]();
    expect(store.failRun.mock.lastCall?.[1]).not.toContain("secret detail");

    // Sample figures: nothing real to advise on, and Claude isn't asked.
    generate.mockClear();
    loadFacts.mockResolvedValueOnce(null);
    await later[0]();
    expect(generate).not.toHaveBeenCalled();
    expect(store.failRun.mock.lastCall?.[1]).toContain("sample figures");
  });
});

describe("keeping and removing", () => {
  const patch = (id: string, body: unknown) =>
    PATCH(new NextRequest(`http://hub.test/api/internal/war-room/recommendations/${id}`, { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });

  it("saves the choice", async () => {
    store.setRecommendationStatus.mockResolvedValue(true);
    expect((await patch(ID, { status: "kept" })).status).toBe(200);
    expect(store.setRecommendationStatus).toHaveBeenCalledWith(ID, "kept");
  });

  it("refuses anything else, and says when a newer briefing has replaced it", async () => {
    expect((await patch(ID, { status: "retired" })).status).toBe(400);
    expect((await patch("nope", { status: "kept" })).status).toBe(400);
    expect(store.setRecommendationStatus).not.toHaveBeenCalled();
    store.setRecommendationStatus.mockResolvedValue(false);
    expect((await patch(ID, { status: "kept" })).status).toBe(404);
  });
});

describe("the Monday job", () => {
  const call = (secret: string) => weekly(new NextRequest("http://hub.test/api/cron/war-room-recommendations", { headers: { authorization: `Bearer ${secret}` } }));
  beforeEach(() => vi.stubEnv("CRON_SECRET", "made-up"));

  it("writes the week's briefing", async () => {
    const response = await call("made-up");
    expect(response.status).toBe(200);
    expect(store.startRun).toHaveBeenCalledWith("weekly");
    expect(store.finishRun).toHaveBeenCalledWith("run-1", RESULT);
  });

  it("does nothing without the secret, or once the week's is in", async () => {
    expect((await call("wrong")).status).toBe(401);
    store.weeklyRunDoneSince.mockResolvedValue(true);
    expect((await call("made-up")).status).toBe(200);
    expect(store.startRun).not.toHaveBeenCalled();
  });

  it("says so when it fails, so a later call that morning tries again", async () => {
    generate.mockRejectedValueOnce(new RecommendationsUnavailable("Claude is busy right now."));
    expect((await call("made-up")).status).toBe(500);
  });
});
