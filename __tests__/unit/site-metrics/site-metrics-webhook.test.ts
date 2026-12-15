import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

// What the stores were asked to do, and how many months (and days) they say are held.
const state = vi.hoisted(() => ({
  held: 0,
  heldDays: 0,
  replaced: [] as { metric: string; site: string; window: string[]; months: string[] }[],
  replacedDays: [] as {
    metric: string;
    site: string;
    dayWindow: { from: string; to: string } | null;
    days: string[];
  }[],
  successes: [] as { feed: string; n: number }[],
  errors: [] as { feed: string; message: string }[],
  failSave: false,
}));

vi.mock("@/lib/site-metrics/store", () => ({
  feedKey: (metric: string, site: string) => `${metric}:${site}`,
  dayFeedKey: (metric: string, site: string) => `${metric}_days:${site}`,
  countStoredMonths: vi.fn(async () => state.held),
  countStoredDays: vi.fn(async () => state.heldDays),
  replaceDays: vi.fn(
    async (metric: string, site: string, dayWindow: { from: string; to: string } | null, days: { day: string }[]) => {
      if (state.failSave) throw new Error("database is down");
      state.replacedDays.push({ metric, site, dayWindow, days: days.map((d) => d.day) });
      return { removed: 0 };
    },
  ),
  replaceMonths: vi.fn(async (metric: string, site: string, window: string[], months: { month: string }[]) => {
    if (state.failSave) throw new Error("database is down");
    state.replaced.push({ metric, site, window, months: months.map((m) => m.month) });
    return { removed: 0 };
  }),
}));

vi.mock("@/lib/war-room/store", () => ({
  recordSyncSuccess: vi.fn(async (feed: string, n: number) => {
    state.successes.push({ feed, n });
  }),
  recordSyncError: vi.fn(async (feed: string, message: string) => {
    state.errors.push({ feed, message });
  }),
}));

import { POST } from "@/app/api/webhooks/site-metrics/route";
import { NextRequest } from "next/server";

const SECRET = "test-secret";
const fixture = (name: string) =>
  JSON.parse(readFileSync(path.resolve(__dirname, `../../fixtures/site-metrics/${name}`), "utf8"));
const joins = () => fixture("site-joins-report.json");
const raises = () => fixture("hand-raises-report.json");
const joinsByDay = () => fixture("site-joins-by-day-report.json");
const raisesByDay = () => fixture("hand-raises-by-day-report.json");

function emptyRaises() {
  const r = raises();
  r.groupingsDown.groupings = [];
  r.groupingsAcross.groupings = [];
  r.factMap = { "T!T": { aggregates: [{ label: "0", value: 0 }] } };
  return r;
}

function send(body: unknown) {
  return POST(
    new NextRequest("http://localhost/api/webhooks/site-metrics", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    }),
  );
}

beforeEach(() => {
  process.env.ZAPIER_UPCOMING_CLOSINGS_WEBHOOK_SECRET = ` ${SECRET} `;
  Object.assign(state, { held: 0, heldDays: 0, replaced: [], replacedDays: [], successes: [], errors: [], failSave: false });
});

describe("POST /api/webhooks/site-metrics", () => {
  it("refuses a wrong secret", async () => {
    const res = await send({ webhook_secret: "nope", report: joins() });
    expect(res.status).toBe(401);
    expect(state.replaced).toEqual([]);
  });

  it("asks for a report when none is sent", async () => {
    expect((await send({ webhook_secret: SECRET })).status).toBe(400);
  });

  it("stores one report's months over its window and records the sync", async () => {
    const res = await send({ webhook_secret: SECRET, report: joins() });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      results: [
        { metric: "site_joins", site: "Life At Lakewood", granularity: "month", months: 4, days: 0, total: 1050, error: null },
      ],
    });
    expect(state.replaced).toHaveLength(1);
    expect(state.replaced[0].window).toHaveLength(14);
    expect(state.replaced[0].months).toEqual(["2025-11", "2026-01", "2026-11", "2026-12"]);
    expect(state.successes).toEqual([{ feed: "site_joins:Life At Lakewood", n: 4 }]);
    expect(state.errors).toEqual([]);
    expect(state.replacedDays).toEqual([]);
  });

  it("takes a list of reports, as JSON or as text", async () => {
    for (const reports of [[joins(), raises()], JSON.stringify([joins(), raises()])]) {
      state.successes = [];
      const res = await send({ webhook_secret: SECRET, reports });
      expect(res.status).toBe(200);
      expect(state.successes.map((s) => s.feed)).toEqual(["site_joins:Life At Lakewood", "hand_raises:Life At Parrish"]);
    }
  });

  it("takes Salesforce's batch response, a failed run noted and the rest stored", async () => {
    const batch = {
      hasErrors: true,
      results: [
        { statusCode: 200, result: joins() },
        { statusCode: 500, result: [{ errorCode: "UNKNOWN_EXCEPTION", message: "Something broke" }] },
        { statusCode: 200, result: raises() },
      ],
    };
    const res = await send({ webhook_secret: SECRET, report: JSON.stringify(batch) });
    expect(res.status).toBe(200);
    const { results } = await res.json();
    expect(results.map((r: { error: string | null }) => r.error)).toEqual([
      null,
      "Salesforce couldn't run a report in the batch (status 500): UNKNOWN_EXCEPTION: Something broke",
      null,
    ]);
    expect(state.successes).toHaveLength(2);
    // Which report failed isn't known, so no feed's error is set.
    expect(state.errors).toEqual([]);
  });

  it("keeps a bad report from stopping the others, its error kept for its feed", async () => {
    const weekly = raises();
    weekly.reportMetadata.groupingsDown[0].dateGranularity = "Week";
    const res = await send({ webhook_secret: SECRET, reports: [weekly, joins()] });
    expect(res.status).toBe(200);
    const { results } = await res.json();
    expect(results[0]).toMatchObject({
      metric: "hand_raises",
      site: "Life At Parrish",
      granularity: null,
      months: 0,
      days: 0,
      total: 0,
    });
    expect(results[0].error).toMatch(/by Week: group it by calendar month or day/);
    expect(results[1].error).toBeNull();
    expect(state.errors).toEqual([{ feed: "hand_raises:Life At Parrish", message: results[0].error }]);
    expect(state.replaced.map((r) => r.site)).toEqual(["Life At Lakewood"]);
  });

  it("answers 422 when no report could be stored", async () => {
    const res = await send({ webhook_secret: SECRET, reports: [{ hello: "there" }] });
    expect(res.status).toBe(422);
    expect((await res.json()).results).toEqual([
      {
        metric: null,
        site: null,
        granularity: null,
        months: 0,
        days: 0,
        total: 0,
        error: "Something was sent with no Salesforce report in it",
      },
    ]);
  });

  it("won't let an empty report wipe a site's months", async () => {
    state.held = 12;
    const res = await send({ webhook_secret: SECRET, report: emptyRaises() });
    expect(res.status).toBe(422);
    expect(state.replaced).toEqual([]);
    expect(state.errors).toEqual([
      { feed: "hand_raises:Life At Parrish", message: "The report has no months, but 12 are held for Life At Parrish; kept them" },
    ]);
  });

  it("takes an empty report for a site with nothing held yet", async () => {
    const res = await send({ webhook_secret: SECRET, report: emptyRaises() });
    expect(res.status).toBe(200);
    expect(state.replaced).toEqual([{ metric: "hand_raises", site: "Life At Parrish", window: [], months: [] }]);
    expect(state.successes).toEqual([{ feed: "hand_raises:Life At Parrish", n: 0 }]);
  });

  it("notes a failed save for the report's feed", async () => {
    state.failSave = true;
    const res = await send({ webhook_secret: SECRET, report: joins() });
    expect(res.status).toBe(422);
    expect(state.errors).toEqual([{ feed: "site_joins:Life At Lakewood", message: "Saving the report failed: database is down" }]);
  });

  describe("a report grouped by day", () => {
    it("is stored day by day under its own feed, the months untouched", async () => {
      const res = await send({ webhook_secret: SECRET, report: joinsByDay() });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        results: [
          { metric: "site_joins", site: "Life At Lakewood", granularity: "day", months: 0, days: 4, total: 14, error: null },
        ],
      });
      expect(state.replacedDays).toEqual([
        {
          metric: "site_joins",
          site: "Life At Lakewood",
          dayWindow: { from: "2026-11-30", to: "2026-12-14" },
          days: ["2026-11-30", "2026-12-01", "2026-12-13", "2026-12-14"],
        },
      ]);
      expect(state.replaced).toEqual([]);
      expect(state.successes).toEqual([{ feed: "site_joins_days:Life At Lakewood", n: 4 }]);
    });

    it("goes alongside the monthly reports in one send", async () => {
      const res = await send({ webhook_secret: SECRET, reports: [joins(), raisesByDay()] });
      expect(res.status).toBe(200);
      const { results } = await res.json();
      expect(results.map((r: { granularity: string }) => r.granularity)).toEqual(["month", "day"]);
      expect(state.successes.map((s) => s.feed)).toEqual(["site_joins:Life At Lakewood", "hand_raises_days:Life At Parrish"]);
    });

    it("won't let an empty report wipe a site's days", async () => {
      // Months held don't count: it's the days that would be lost.
      state.held = 12;
      state.heldDays = 40;
      const r = raisesByDay();
      r.groupingsDown.groupings = [];
      r.groupingsAcross.groupings = [];
      r.factMap = { "T!T": { aggregates: [{ label: "0", value: 0 }] } };
      const res = await send({ webhook_secret: SECRET, report: r });
      expect(res.status).toBe(422);
      expect(state.replacedDays).toEqual([]);
      expect(state.errors).toEqual([
        { feed: "hand_raises_days:Life At Parrish", message: "The report has no days, but 40 are held for Life At Parrish; kept them" },
      ]);
    });

    it("takes an empty report for a site with no days held yet", async () => {
      state.held = 12;
      const r = raisesByDay();
      r.groupingsDown.groupings = [];
      r.factMap = { "T!T": { aggregates: [{ label: "0", value: 0 }] } };
      const res = await send({ webhook_secret: SECRET, report: r });
      expect(res.status).toBe(200);
      expect(state.replacedDays).toEqual([{ metric: "hand_raises", site: "Life At Parrish", dayWindow: null, days: [] }]);
      expect(state.successes).toEqual([{ feed: "hand_raises_days:Life At Parrish", n: 0 }]);
    });

    it("keeps a refused daily report's error on the daily feed", async () => {
      const r = joinsByDay();
      r.reportMetadata.groupingsDown[0].dateGranularity = "Week";
      const res = await send({ webhook_secret: SECRET, report: r });
      expect(res.status).toBe(422);
      expect(state.errors).toEqual([
        { feed: "site_joins_days:Life At Lakewood", message: expect.stringMatching(/by Week/) },
      ]);
    });

    it("notes a failed save for the daily feed", async () => {
      state.failSave = true;
      const res = await send({ webhook_secret: SECRET, report: joinsByDay() });
      expect(res.status).toBe(422);
      expect(state.errors).toEqual([
        { feed: "site_joins_days:Life At Lakewood", message: "Saving the report failed: database is down" },
      ]);
    });
  });
});
