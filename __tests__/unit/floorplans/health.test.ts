import { describe, it, expect } from "vitest";
import { countAfterRemoval, countAfterShortfall, countKept, countToMeet, describeCoverage, shortSinceAfter } from "@/lib/floorplans/coverage";
import { attentionDismissed, CUT_OFF_STATUS, mendsItself, troubledConnections } from "@/lib/floorplans/health";

describe("attentionDismissed", () => {
  it("holds while the dismissal is newer than the last run, and lapses when a newer run fails", () => {
    expect(attentionDismissed({ attention_dismissed_at: null, last_run_at: "2026-09-21T18:00:00Z" })).toBe(false);
    expect(attentionDismissed({ attention_dismissed_at: "2026-09-21T18:05:00Z", last_run_at: "2026-09-21T18:00:00Z" })).toBe(true);
    expect(attentionDismissed({ attention_dismissed_at: "2026-09-21T18:05:00Z", last_run_at: "2026-09-21T19:00:00Z" })).toBe(false);
    expect(attentionDismissed({ attention_dismissed_at: "2026-09-21T18:05:00Z", last_run_at: null })).toBe(true);
  });
});

describe("describeCoverage", () => {
  it("accepts a first run, a steady count, and a modest drop", () => {
    expect(describeCoverage(16, null).ok).toBe(true);
    expect(describeCoverage(16, 16).ok).toBe(true);
    expect(describeCoverage(10, 16).ok).toBe(true);
  });

  it("flags a run that found far fewer plans than last time, and says so in the status", () => {
    const c = describeCoverage(3, 16);
    expect(c.ok).toBe(false);
    expect(c.detail).toMatch(/^partial: 3 of the 16 plans/);
    expect(c.detail).toMatch(/removals held/);
  });
});

describe("troubledConnections", () => {
  const builders = [
    {
      name: "Toll Brothers",
      active: true,
      fp_builder_communities: [
        { id: "a", active: true, last_run_at: "2026-09-19T18:10:00Z", last_run_status: "zero results (treated as failure)", consecutive_failures: 3, fp_communities: { name: "The Isles", fp_sites: { domain: "lifeatlakewood.com" } } },
        { id: "b", active: true, last_run_at: "2026-09-19T18:10:00Z", last_run_status: "ok: 12 plans, 0 changes queued", consecutive_failures: 0, fp_communities: { name: "Monterey", fp_sites: { domain: "lifeatlakewood.com" } } },
        { id: "e", active: true, last_run_at: "2026-09-19T18:10:00Z", last_run_status: "error: 500", consecutive_failures: 2, attention_dismissed_at: "2026-09-19T18:30:00Z", fp_communities: { name: "Dismissed Place", fp_sites: { domain: "lifeatlakewood.com" } } },
        { id: "c", active: false, last_run_at: null, last_run_status: "error: 403", consecutive_failures: 5, fp_communities: { name: "Paused Place", fp_sites: { domain: "lifeatlakewood.com" } } },
      ],
    },
    {
      name: "Lennar",
      active: true,
      fp_builder_communities: [
        { id: "d", active: true, last_run_at: "2026-09-19T18:12:00Z", last_run_status: "partial: 3 of the 16 plans found last time (removals held; check the builder's page); 1 changes queued", consecutive_failures: 1, fp_communities: { name: "Lorraine Lakes", fp_sites: { domain: "lifeatlakewood.com" } } },
      ],
    },
    {
      name: "Paused Builder",
      active: false,
      fp_builder_communities: [
        { id: "e", active: true, last_run_at: null, last_run_status: "error: boom", consecutive_failures: 9, fp_communities: null },
      ],
    },
  ];

  it("lists active connections of active builders whose last run failed, worst first", () => {
    const t = troubledConnections(builders);
    expect(t.map((x) => x.id)).toEqual(["a", "d"]);
    expect(t[0]).toMatchObject({ builder: "Toll Brothers", community: "The Isles", domain: "lifeatlakewood.com", failures: 3 });
    expect(t[1].status).toMatch(/^partial/);
  });

  it("links the community's page on the builder's site, or the builder's site without one", () => {
    const one = (extractor_params: { url?: string } | null, base_url: string | null) =>
      troubledConnections([
        {
          name: "Toll Brothers",
          active: true,
          base_url,
          fp_builder_communities: [
            { id: "a", active: true, last_run_at: null, last_run_status: "error: 500", consecutive_failures: 1, run_started_at: "2026-11-19T15:00:00Z", extractor_params },
          ],
        },
      ])[0];
    expect(one({ url: "https://www.tollbrothers.com/isles" }, "https://www.tollbrothers.com")).toMatchObject({
      url: "https://www.tollbrothers.com/isles",
      runStartedAt: "2026-11-19T15:00:00Z",
    });
    expect(one(null, "https://www.tollbrothers.com").url).toBe("https://www.tollbrothers.com");
    expect(one({}, null).url).toBeNull();
  });

  it("is empty when every run succeeded", () => {
    expect(troubledConnections([{ name: "X", active: true, fp_builder_communities: [] }])).toEqual([]);
  });
});

describe("a run cut off by the time limit (Boca Royale, 2026-09-29)", () => {
  const neal = (failures: number, status: string) => [
    {
      name: "Neal Communities",
      active: true,
      fp_builder_communities: [
        { id: "boca", active: true, last_run_at: "2026-09-29T16:00:00Z", last_run_status: status, consecutive_failures: failures, fp_communities: { name: "Boca Royale", fp_sites: { domain: "lifeatlakewood.com" } } },
      ],
    },
  ];

  it("once, mends itself: the sync runs it again, so nobody is alerted", () => {
    expect(mendsItself({ consecutive_failures: 1, last_run_status: CUT_OFF_STATUS })).toBe(true);
    expect(troubledConnections(neal(1, CUT_OFF_STATUS))).toEqual([]);
  });

  it("twice in a row, needs attention", () => {
    expect(troubledConnections(neal(2, CUT_OFF_STATUS)).map((t) => t.id)).toEqual(["boca"]);
  });

  it("any other failure needs attention the first time", () => {
    expect(mendsItself({ consecutive_failures: 1, last_run_status: "zero results (treated as failure)" })).toBe(false);
    expect(troubledConnections(neal(1, "error: fetch https://nealcommunities.com: 500")).map((t) => t.id)).toEqual(["boca"]);
  });
});

// Emerald Landing at Waterside (David Weekley, Jeff 2026-10-03): set up
// with the old site's 21, its first run found the 8 homes for sale.
describe("countToMeet", () => {
  it("is nothing before the connection's first good run, so the count it was set up with fails nothing", () => {
    expect(countToMeet(21, null)).toBeNull();
    expect(describeCoverage(8, countToMeet(21, null)).ok).toBe(true);
  });

  it("is the last run's count once there has been one", () => {
    expect(countToMeet(21, "2026-10-03T21:00:23.309Z")).toBe(21);
    expect(describeCoverage(8, countToMeet(21, "2026-10-03T21:00:23.309Z")).ok).toBe(false);
    expect(countToMeet(null, "2026-10-03T21:00:23.309Z")).toBeNull();
  });
});

// Richmond American's Estates at Rivers Edge (2026-10-18): the night's run
// read 5 of its 15, a Run an hour later read the same 5, was held to them,
// passed as "ok", and queued all ten homes for removal. Ashton Woods at
// Oakfield (2026-11-04): the builder dropped its Traditional plans, every
// run read the 11 it lists now, and seven runs in a day kept the bar at 28.
describe("countAfterShortfall", () => {
  const now = Date.parse("2026-10-18T07:22:00Z");

  it("leaves the count where it was when the connection was not short before", () => {
    expect(countAfterShortfall(5, null, now)).toBeNull();
    expect(describeCoverage(5, 15).ok).toBe(false);
  });

  it("leaves it after a second short run the same night", () => {
    expect(countAfterShortfall(5, "2026-10-18T06:24:00Z", now)).toBeNull();
  });

  it("takes what was found once the connection has been short from one night to the next", () => {
    expect(countAfterShortfall(5, "2026-10-17T07:02:00Z", now)).toBe(5);
  });

  it("counts the night from the first short run, however many runs came between", () => {
    // Short since 07:33 on 11-04, last run at 15:06: the next night's run takes what it finds.
    expect(countAfterShortfall(11, "2026-11-04T07:33:00Z", Date.parse("2026-11-05T07:30:00Z"))).toBe(11);
  });

  it("leaves it where short_since cannot be read", () => {
    expect(countAfterShortfall(5, "", now)).toBeNull();
    expect(countAfterShortfall(5, "not a date", now)).toBeNull();
  });
});

describe("shortSinceAfter", () => {
  const now = Date.parse("2026-11-04T07:33:00Z");

  it("is set by the first short run", () => {
    expect(shortSinceAfter(false, null, now)).toBe("2026-11-04T07:33:00.000Z");
  });

  it("is kept by a later short run", () => {
    expect(shortSinceAfter(false, "2026-11-03T07:50:00Z", now)).toBe("2026-11-03T07:50:00Z");
  });

  it("is cleared by a run that meets its count", () => {
    expect(shortSinceAfter(true, "2026-11-03T07:50:00Z", now)).toBeNull();
  });
});


// Lennar at Stillwater (2026-11-07): the Manor Homes were dropped, their 13
// plans and homes removed by hand, and the runs after it read the 9 left.
describe("countAfterRemoval", () => {
  it("lowers the count on file by what a person took off the site", () => {
    expect(countAfterRemoval(22, 13)).toBe(9);
    expect(describeCoverage(9, countToMeet(countAfterRemoval(22, 13), "2026-09-24T20:21:45.068Z")).ok).toBe(true);
  });

  it("never goes below nothing", () => {
    expect(countAfterRemoval(3, 5)).toBe(0);
    expect(countAfterRemoval(3, -1)).toBe(3);
  });

  it("leaves no count where there was none", () => {
    expect(countAfterRemoval(null, 4)).toBeNull();
    expect(countAfterRemoval(undefined, 4)).toBeNull();
  });
});

// ICI Homes at Palmera (2026-12-17): Wellen Park's old copy of its listings
// gave the 2 am run ICI's eight plans and seven of Oakbend's, refused in
// October, and the live list's eight were failed against 15 that morning.
describe("countKept", () => {
  it("leaves a rise made of refused plans out of the count", () => {
    expect(countKept(15, 7, 8)).toBe(8);
    expect(describeCoverage(8, countKept(15, 7, 8)).ok).toBe(true);
    expect(describeCoverage(8, 15).ok).toBe(false);
  });

  it("keeps a refused plan that is read every night in the count, as it was", () => {
    expect(countKept(10, 4, 10)).toBe(10);
    expect(countKept(9, 4, 10)).toBe(9);
  });

  it("takes a rise made of new plans, and only the refused part of a mixed one out", () => {
    expect(countKept(12, 0, 10)).toBe(12);
    expect(countKept(15, 3, 10)).toBe(12);
  });

  it("takes the run's own count where there was none before", () => {
    expect(countKept(15, 7, null)).toBe(15);
    expect(countKept(15, 7, undefined)).toBe(15);
  });
});
