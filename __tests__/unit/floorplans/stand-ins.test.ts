import { describe, it, expect } from "vitest";
import { homesOfPlan, keptForTheirHomes, standInPlan, unreadFolders, withFormerPictures, withStandIns, type StandInRule } from "@/lib/floorplans/stand-ins";
import { linkQuickMoveIns } from "@/lib/floorplans/quick-move-ins";
import type { NormalizedPlan } from "@/lib/floorplans/types";

const plan = (over: Partial<NormalizedPlan>): NormalizedPlan => ({
  planKey: "lori",
  name: "Lori",
  price: 1_000_000,
  priceDisplay: "$1,000,000",
  beds: "3",
  baths: "3",
  sqft: 2598,
  garages: "3 car",
  homeType: "Single Family Home",
  quickMoveIn: false,
  comingSoon: false,
  sourceUrl: null,
  galleryImages: [],
  blueprintImages: [],
  ...over,
});

const home = (over: Partial<NormalizedPlan>): NormalizedPlan =>
  plan({ quickMoveIn: true, relatedPlanKey: null, relatedPlanMatch: "unmatched", ...over });

const rule: StandInRule = { planKey: "kingsdale-elite", planName: "Kingsdale Elite", sourcePlanKey: "17645-palmiste-dr" };

const palmiste = home({
  planKey: "17645-palmiste-dr",
  name: "17645 Palmiste Dr",
  price: 1_293_000,
  priceDisplay: "$1,293,000",
  relatedPlanName: "Kingsdale Elite",
  sourceUrl: "https://www.tollbrothers.com/luxury-homes-for-sale/Florida/The-Isles/17645-Palmiste-Dr",
  galleryImages: ["https://img/p1.jpg"],
  blueprintImages: ["https://img/plan-a.svg"],
  description: "A home.",
  virtualTourUrl: "https://my.matterport.com/show/?m=abc",
  raw: { masterPlanID: 500, commPlanID: 9001 },
});
const other = home({
  planKey: "17800-palmiste-dr",
  name: "17800 Palmiste Dr",
  price: 1_199_000,
  priceDisplay: "$1,199,000",
  beds: "4",
  relatedPlanName: "Kingsdale Elite",
  galleryImages: ["https://img/q1.jpg", "https://img/q2.jpg", "https://img/q3.jpg"],
  blueprintImages: ["https://img/plan-a.svg", "https://img/plan-b.svg"],
  description: null,
  raw: { masterPlanID: 500, commPlanID: 9002 },
});

describe("homesOfPlan", () => {
  it("finds the quick move-ins named for the plan, and the one the rule was made from whatever it is named", () => {
    const unnamed = home({ planKey: "17645-palmiste-dr", name: "17645 Palmiste Dr", relatedPlanName: null });
    const stranger = home({ planKey: "1-elsewhere-ln", name: "1 Elsewhere Ln", relatedPlanName: "Bianca" });
    const base = plan({ planKey: "kingsdale-elite", name: "Kingsdale Elite" });
    expect(homesOfPlan(rule, [unnamed, other, stranger, base]).map((h) => h.name)).toEqual(["17645 Palmiste Dr", "17800 Palmiste Dr"]);
  });

  it("finds a home that gives the plan's code with its name (David Weekley's \"F008 - The Truman\")", () => {
    const truman: StandInRule = { planKey: "the-truman", planName: "The Truman", sourcePlanKey: "10732-oak-bend-drive" };
    const coded = home({ planKey: "10776-oak-bend-drive", name: "10776 Oak Bend Drive", relatedPlanName: "F008 - The Truman" });
    const bingley = home({ planKey: "10728-oak-bend-drive", name: "10728 Oak Bend Drive", relatedPlanName: "F019 - The Bingley II" });
    expect(homesOfPlan(truman, [coded, bingley]).map((h) => h.name)).toEqual(["10776 Oak Bend Drive"]);
  });
});

describe("standInPlan", () => {
  it("builds the plan from the richest home's pictures and the cheapest home's price, drawings from every home", () => {
    const built = standInPlan(rule, [palmiste, other])!;
    expect(built.planKey).toBe("kingsdale-elite");
    expect(built.name).toBe("Kingsdale Elite");
    expect(built.quickMoveIn).toBe(false);
    expect(built.galleryImages).toEqual(other.galleryImages);
    expect(built.blueprintImages).toEqual(["https://img/plan-a.svg", "https://img/plan-b.svg"]);
    expect(built.price).toBe(1_199_000);
    expect(built.priceDisplay).toBe("$1,199,000");
    expect(built.beds).toBe("4");
    // Anything the richest home lacks comes from another home.
    expect(built.description).toBe("A home.");
    expect(built.virtualTourUrl).toBe("https://my.matterport.com/show/?m=abc");
    expect(built.sourceUrl).toBeNull();
    expect(built.hasQuickMoveIns).toBe(true);
    expect(built.score).toBeNull();
    expect(built.standInFor).toEqual(["17645 Palmiste Dr", "17800 Palmiste Dr"]);
    expect(built.relatedPlanName).toBeUndefined();
    expect(built.raw?.commPlanID).toBe(9002);
  });

  it("keeps the one home's page, so the plan can be read from it in full", () => {
    const built = standInPlan(rule, [palmiste])!;
    expect(built.sourceUrl).toBe(palmiste.sourceUrl);
    expect(built.raw?.commPlanID).toBe(9001);
    expect(built.price).toBe(1_293_000);
  });

  it("is nothing without a home", () => {
    expect(standInPlan(rule, [])).toBeNull();
  });
});

describe("withStandIns", () => {
  it("adds the plan when the builder does not list it and ties its homes to it", () => {
    const { plans, standIns } = withStandIns([plan({}), palmiste, other], [rule]);
    expect(standIns.map((p) => p.name)).toEqual(["Kingsdale Elite"]);
    const linked = linkQuickMoveIns(plans);
    const byKey = Object.fromEntries(linked.map((p) => [p.planKey, p]));
    expect(byKey["17645-palmiste-dr"].relatedPlanKey).toBe("kingsdale-elite");
    // The plan keeps its richest home's builder ids, so the homes link by plan id, as with a listed plan.
    expect(byKey["17645-palmiste-dr"].relatedPlanMatch).toBe("plan-id");
    expect(byKey["17800-palmiste-dr"].relatedPlanKey).toBe("kingsdale-elite");
    expect(byKey["kingsdale-elite"].hasQuickMoveIns).toBe(true);
  });

  it("names the source home for the plan when the engine gave it none, or another name", () => {
    const unnamed = home({ planKey: "17645-palmiste-dr", name: "17645 Palmiste Dr", relatedPlanName: null });
    const { plans } = withStandIns([unnamed], [rule]);
    const linked = linkQuickMoveIns(plans);
    expect(linked.find((p) => p.planKey === "17645-palmiste-dr")?.relatedPlanName).toBe("Kingsdale Elite");
    expect(linked.find((p) => p.planKey === "17645-palmiste-dr")?.relatedPlanMatch).toBe("plan-name");
    const renamed = home({ planKey: "17645-palmiste-dr", name: "17645 Palmiste Dr", relatedPlanName: "Kingsdale", raw: { relatedPlan: "Kingsdale" } });
    const again = linkQuickMoveIns(withStandIns([renamed], [rule]).plans);
    expect(again.find((p) => p.planKey === "17645-palmiste-dr")?.relatedPlanKey).toBe("kingsdale-elite");
    expect(again.find((p) => p.planKey === "17645-palmiste-dr")?.relatedPlanName).toBe("Kingsdale Elite");
  });

  it("does nothing when the builder lists the plan again, or when every home has sold", () => {
    const real = plan({ planKey: "kingsdale-elite", name: "Kingsdale Elite" });
    const listed = withStandIns([real, palmiste], [rule]);
    expect(listed.standIns).toEqual([]);
    expect(listed.plans).toHaveLength(2);
    const sold = withStandIns([plan({})], [rule]);
    expect(sold.standIns).toEqual([]);
    expect(sold.plans.map((p) => p.planKey)).toEqual(["lori"]);
    expect(withStandIns([plan({})], []).plans).toHaveLength(1);
  });
});

describe("a stand-in's description is the home it was made from, whichever home has the most photos (Adams' 2200, 2026-09-28)", () => {
  it("takes the source home's text over the richest home's, and holds it from run to run", () => {
    const own = { ...other, description: "Pre-Construction. To be built." };
    const source = { ...palmiste, description: "Don't miss this rare opportunity to own the current Adams Homes model home." };
    expect(standInPlan(rule, [source, own])!.description).toBe(source.description);
    expect(standInPlan(rule, [own, source])!.description).toBe(source.description);
    // The source home has none: the richest home's.
    expect(standInPlan(rule, [{ ...source, description: null }, own])!.description).toBe(own.description);
  });
});

describe("a plan the builder stopped listing, kept for its homes (Windward's White Star, Jeff 2026-12-08)", () => {
  const whiteStar: Partial<NormalizedPlan> = {
    planKey: "white-star",
    name: "White Star",
    price: 600_000,
    priceDisplay: "$600,000",
    beds: "3",
    baths: "2",
    sqft: 2064,
    quickMoveIn: false,
    sourceUrl: "https://nealcommunities.com/new-homes/windward/white-star-8/",
    galleryImages: ["https://img/ws-1.jpg", "https://img/ws-2.jpg"],
    blueprintImages: ["https://img/ws-plan.jpg"],
    description: "The White Star.",
    userEditedFields: ["description"],
  };
  const anthirium = home({
    planKey: "8035-anthirium-loop",
    name: "8035 Anthirium Loop",
    price: 657_990,
    priceDisplay: "$657,990",
    relatedPlanName: "White Star",
    galleryImages: ["https://img/home.jpg"],
  });
  const dearer = home({ planKey: "8039-anthirium-loop", name: "8039 Anthirium Loop", price: 699_000, priceDisplay: "$699,000", relatedPlanName: "White Star" });
  const summit = plan({ planKey: "summit", name: "Summit" });
  const known = new Map<string, Partial<NormalizedPlan> | null>([
    ["white-star", whiteStar],
    ["summit", summit],
    ["8035-anthirium-loop", anthirium],
  ]);

  it("keeps the plan as the site has it, at its cheapest home's price", () => {
    const kept = keptForTheirHomes(linkQuickMoveIns([summit, dearer, anthirium]), known);
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({
      planKey: "white-star",
      name: "White Star",
      quickMoveIn: false,
      price: 657_990,
      priceDisplay: "$657,990",
      galleryImages: ["https://img/ws-1.jpg", "https://img/ws-2.jpg"],
      blueprintImages: ["https://img/ws-plan.jpg"],
      description: "The White Star.",
      userEditedFields: ["description"],
      hasQuickMoveIns: true,
    });
  });

  it("has its homes tied to it once it is among the run's plans", () => {
    const run = linkQuickMoveIns([summit, anthirium]);
    const linked = linkQuickMoveIns([...run, ...keptForTheirHomes(run, known)]);
    expect(linked.find((p) => p.planKey === "8035-anthirium-loop")).toMatchObject({ relatedPlanKey: "white-star", relatedPlanName: "White Star" });
    expect(linked.find((p) => p.planKey === "white-star")?.hasQuickMoveIns).toBe(true);
  });

  it("keeps nothing once the last home is gone, so the plan comes up for removal", () => {
    expect(keptForTheirHomes(linkQuickMoveIns([summit]), known)).toEqual([]);
  });

  it("keeps nothing of a plan the builder lists", () => {
    const run = linkQuickMoveIns([summit, plan({ planKey: "white-star", name: "White Star" }), anthirium]);
    expect(keptForTheirHomes(run, known)).toEqual([]);
  });

  it("lets a home follow a plan the builder renamed (Bright Star is Bright Star 2)", () => {
    const records = new Map<string, Partial<NormalizedPlan> | null>([["bright-star", { planKey: "bright-star", name: "Bright Star", quickMoveIn: false }]]);
    const run = linkQuickMoveIns([
      plan({ planKey: "bright-star-2", name: "Bright Star 2" }),
      home({ planKey: "8361-anthirium-loop", name: "8361 Anthirium Loop", relatedPlanName: "Bright Star" }),
    ]);
    expect(run[1].relatedPlanKey).toBe("bright-star-2");
    expect(keptForTheirHomes(run, records)).toEqual([]);
  });

  it("finds the plan a home names without its \"Plan\" (Adams' 1970)", () => {
    const records = new Map<string, Partial<NormalizedPlan> | null>([["plan-1970", { planKey: "plan-1970", name: "Plan 1970", quickMoveIn: false }]]);
    const run = linkQuickMoveIns([summit, home({ planKey: "7009-166th-place-e", name: "7009 166TH Place E", relatedPlanName: "1970", sqft: 1970 })]);
    expect(keptForTheirHomes(run, records).map((p) => p.planKey)).toEqual(["plan-1970"]);
  });

  it("leaves a plan a person asked to build from its homes to its rule", () => {
    const run = linkQuickMoveIns([summit, anthirium]);
    expect(keptForTheirHomes(run, known, [{ planKey: "white-star", planName: "White Star", sourcePlanKey: "8035-anthirium-loop" }])).toEqual([]);
  });

  it("makes no plan of one the site never had, nor of a home's own record", () => {
    const run = linkQuickMoveIns([summit, home({ planKey: "1-elm", name: "1 Elm St", relatedPlanName: "Aria" }), home({ planKey: "2-elm", name: "2 Elm St", relatedPlanName: "8035 Anthirium Loop" })]);
    expect(keptForTheirHomes(run, known)).toEqual([]);
    expect(keptForTheirHomes(run, undefined)).toEqual([]);
  });
});

describe("a stand-in coming back to the site comes back with what the site last showed of it (Richmond's Fraser, Jeff 2026-12-08)", () => {
  const ra = (n: number) => `https://www.richmondamerican.com/content/plans/media-${n}.webp`;
  const rendering = "https://www.richmondamerican.com/content/plans/media-61019.jpg";
  const fraser = plan({ planKey: "fraser", name: "Fraser", price: 339999, priceDisplay: "$339,999", galleryImages: [rendering], blueprintImages: [], virtualTourUrl: null });
  const removed: Partial<NormalizedPlan> = {
    name: "Fraser",
    price: 310000,
    description: "The words the site had in October.",
    galleryImages: [rendering, ra(133098), ra(133099), ra(133101)],
    galleryMeta: { [ra(133098)]: { kind: "photo", room: "kitchen", caption: "Kitchen of the Fraser floor plan" } },
    blueprintImages: [],
    virtualTourUrl: "https://www.youtube.com/watch?v=8R3T-tDhhII",
  };

  it("takes the removed record's pictures, what was known of them, and its tour", () => {
    const back = withFormerPictures(fraser, removed);
    expect(back.galleryImages).toEqual(removed.galleryImages);
    expect(back.galleryMeta).toEqual(removed.galleryMeta);
    expect(back.virtualTourUrl).toBe("https://www.youtube.com/watch?v=8R3T-tDhhII");
  });

  it("keeps the run's price, name and words", () => {
    const back = withFormerPictures(fraser, removed);
    expect(back.price).toBe(339999);
    expect(back.priceDisplay).toBe("$339,999");
    expect(back.description).toBe(fraser.description);
  });

  it("leaves a plan the run found as much of as it was: Palm's one rendering", () => {
    const palm = plan({ planKey: "palm", name: "Palm", galleryImages: [ra(1)], virtualTourUrl: null });
    expect(withFormerPictures(palm, { galleryImages: [ra(2)], blueprintImages: [], virtualTourUrl: null })).toEqual({ ...palm, blueprintImages: [] });
  });

  it("keeps the run's pictures and tour where it found more than the site had", () => {
    const read = { ...fraser, galleryImages: [rendering, ra(1), ra(2), ra(3), ra(4)], virtualTourUrl: "https://www.youtube.com/watch?v=new" };
    const back = withFormerPictures(read, removed);
    expect(back.galleryImages).toEqual(read.galleryImages);
    expect(back.virtualTourUrl).toBe("https://www.youtube.com/watch?v=new");
  });

  it("takes the site's drawings only where the run has none", () => {
    const print = "https://www.richmondamerican.com/content/plans/print.png";
    expect(withFormerPictures(fraser, { ...removed, blueprintImages: [print] }).blueprintImages).toEqual([print]);
    expect(withFormerPictures({ ...fraser, blueprintImages: ["https://x.example/own.png"] }, { ...removed, blueprintImages: [print] }).blueprintImages).toEqual(["https://x.example/own.png"]);
  });

  it("is the plan as read where the site never had it", () => {
    expect(withFormerPictures(fraser, undefined)).toBe(fraser);
  });
});

describe("a tour the plan's page said it does not have is not brought back with the pictures (Richmond's videos, Jeff 2026-12-08)", () => {
  it("leaves the tour off", () => {
    const read = plan({ planKey: "fraser", name: "Fraser", galleryImages: [], virtualTourUrl: null, tourStated: true });
    const back = withFormerPictures(read, { galleryImages: ["https://x.example/a.jpg"], blueprintImages: [], virtualTourUrl: "https://www.youtube.com/watch?v=8R3T-tDhhII" });
    expect(back.virtualTourUrl).toBeNull();
    expect(back.galleryImages).toEqual(["https://x.example/a.jpg"]);
  });
});

// Perry at Star Farms (Jeff, 2026-12-17: "3638F from Perry Homes is incorrect
// on price"): the 60' page drew without its cards, and the 3638F it lists at
// $1,142,900 was proposed at the $1,534,900 of its one home on the 75' page.
describe("a plan whose own page of the builder's site went unread keeps the site's price", () => {
  const perry = "https://www.perryhomes.com/new-homes/florida/southwest-florida/star-farms-at-lakewood-ranch";
  const sixty = `${perry}/star-farms-at-lakewood-ranch-60`;
  const seventyFive = `${perry}/star-farms-at-lakewood-ranch-75`;
  const design = plan({ planKey: "3638f", name: "3638F", price: 1_142_900, priceDisplay: "$1,142,900", sourceUrl: `${sixty}/3638f` });
  const thoroughbred = home({
    planKey: "3712-thoroughbred-court",
    name: "3712 Thoroughbred Court",
    price: 1_534_900,
    priceDisplay: "$1,534,900",
    relatedPlanName: "3638F",
    sourceUrl: `${seventyFive}/3712-thoroughbred-court`,
  });
  const other75 = plan({ planKey: "3368f", name: "3368F", sourceUrl: `${seventyFive}/3368f` });
  const another75 = plan({ planKey: "3155f", name: "3155F", sourceUrl: `${seventyFive}/3155f` });
  const known = new Map<string, Partial<NormalizedPlan> | null>([
    ["3638f", design],
    ["2546f", plan({ planKey: "2546f", name: "2546F", sourceUrl: `${sixty}/2546f` })],
    ["3510-pinto-lane", home({ planKey: "3510-pinto-lane", name: "3510 Pinto Lane", relatedPlanName: "3638F", sourceUrl: `${sixty}/3510-pinto-lane/` })],
    ["3368f", other75],
    ["3712-thoroughbred-court", thoroughbred],
  ]);

  it("knows the folder none of the site's records were read from", () => {
    expect([...unreadFolders([other75, thoroughbred], known)]).toEqual([sixty]);
    // Read in part, the page was read.
    expect([...unreadFolders([other75, thoroughbred, plan({ planKey: "2546f", name: "2546F", sourceUrl: `${sixty}/2546f?tab=plan` })], known)]).toEqual([]);
    // One record of its own in a folder says nothing of a page.
    const alone = new Map<string, Partial<NormalizedPlan> | null>([["3638f", design], ["3368f", other75]]);
    expect([...unreadFolders([other75, thoroughbred], alone)]).toEqual([]);
  });

  it("keeps the plan for its home at the site's price, not the home's", () => {
    const kept = keptForTheirHomes(linkQuickMoveIns([other75, another75, thoroughbred]), known);
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ planKey: "3638f", price: 1_142_900, priceDisplay: "$1,142,900", hasQuickMoveIns: true });
  });

  it("still takes its cheapest home's price once the rest of its page is read without it", () => {
    const run = linkQuickMoveIns([other75, another75, thoroughbred, plan({ planKey: "2546f", name: "2546F", sourceUrl: `${sixty}/2546f` })]);
    expect(keptForTheirHomes(run, known)[0]).toMatchObject({ planKey: "3638f", price: 1_534_900, priceDisplay: "$1,534,900" });
  });
});
