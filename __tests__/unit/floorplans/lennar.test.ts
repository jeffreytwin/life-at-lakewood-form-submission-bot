import { describe, it, expect } from "vitest";
import { communityHomeType, isSeriesPage, planDrawings, planGallery, planOnOwnPage, planPrice, plansFromPage, preferredPlan, seriesAbove, seriesLinks, withPlanPictures } from "@/lib/floorplans/extractors/lennar";
import { filedAsBefore } from "@/lib/floorplans/home-identity";
import { unaddressedHomesNamed } from "@/lib/floorplans/standardize";
import { normKey, type NormalizedPlan } from "@/lib/floorplans/types";

// Shaped like Prosperity Lakes' Apollo state (2026-09-23): a community page
// caches a plan's first elevation under `elevationImages({"first":1})`; a
// plan's own page carries every elevation, the walkthrough and the floors.
const cdn = (n: string) => `https://cdn.lennar.com/api/images/contentassets/x/${n}?d=1`;
const dover = {
  __typename: "PlanType",
  name: "Dover",
  id: "p_61238",
  url: "/new-homes/florida/tampa-manatee/parrish/prosperity-lakes/the-estates/dover",
  community: { __ref: "CommunityType:c_7239" },
  startingPrice: 330400,
  sqft: 1555,
  beds: 3,
  baths: 2,
  halfBaths: 0,
  garages: 2,
  overview: "This single-story home optimizes space and prioritizes ease of living.",
  virtualTourUrl: "https://www.modsy.com/homejourney/embed/lennar/community/457/modelhome/2611/virtualtour/2616",
  heroImage: { alt: "living room", url: cdn("tpu_1551_rend_dover_living_2of2_f1_base4.jpg") },
  elevationImages: [
    { title: "Exterior K", image: { alt: "Dover elevation K", url: cdn("tpu_1551_rend_dover_group2_k.jpg") } },
    { title: "Exterior L", image: { alt: "Exterior L", url: cdn("tpu_1551_rend_dover_group2_l.jpg") } },
  ],
  walkthrough: {
    allRooms: [
      { name: "Owner’s Suite", content: { hero: { image: { url: cdn("tpu_1551_rend_dover_ownerssuite.jpg") } }, roomImageGallery: [] } },
      { name: "Kitchen", content: { hero: { image: { url: cdn("tpu_1551_rend_dover_kitchen.jpg") } }, roomImageGallery: [{ image: { url: cdn("tpu_1551_rend_dover_kitchen_2.jpg") } }] } },
      { name: "Laundry Room", content: { hero: { image: { url: cdn("tpu_1551_rend_dover_laundry.jpg") } }, roomImageGallery: [] } },
    ],
  },
  floorplans: [
    {
      name: "1st Floor",
      default: { image: { url: cdn("tpu_1551_fp_dover_mod1_ow.svg") } },
      reversed: { image: { url: cdn("tpu_1551_fp_dover_mod1_ow_revl.svg") } },
    },
  ],
};

describe("Lennar: a plan's own page, whole", () => {
  it("leads with the front, then the rooms by their names, the hero, and the other elevations last", () => {
    const g = planGallery(dover);
    expect(g.urls).toEqual([
      cdn("tpu_1551_rend_dover_group2_k.jpg"),
      cdn("tpu_1551_rend_dover_kitchen.jpg"),
      cdn("tpu_1551_rend_dover_kitchen_2.jpg"),
      cdn("tpu_1551_rend_dover_living_2of2_f1_base4.jpg"),
      cdn("tpu_1551_rend_dover_ownerssuite.jpg"),
      cdn("tpu_1551_rend_dover_laundry.jpg"),
      cdn("tpu_1551_rend_dover_group2_l.jpg"),
    ]);
    expect(g.meta[cdn("tpu_1551_rend_dover_ownerssuite.jpg")].room).toBe("bedroom");
  });

  it("takes each floor's drawing and its reverse", () => {
    expect(planDrawings(dover)).toEqual([cdn("tpu_1551_fp_dover_mod1_ow.svg"), cdn("tpu_1551_fp_dover_mod1_ow_revl.svg")]);
  });

  it("reads a field cached under arguments, as the community page caches the first elevation", () => {
    const brief = { ...dover, walkthrough: null, elevationImages: undefined, 'elevationImages({"first":1})': [dover.elevationImages[0]] };
    expect(planGallery(brief).urls[0]).toBe(cdn("tpu_1551_rend_dover_group2_k.jpg"));
  });
});

describe("Lennar: what a community builds", () => {
  it("reads the home type from the collection's name, then its types", () => {
    expect(communityHomeType({ name: "The Townhomes", types: ["MULTI_FAMILY"] })).toBe("Townhome");
    expect(communityHomeType({ name: "Coach Homes", types: ["MULTI_FAMILY"] })).toBe("Coach Home");
    expect(communityHomeType({ name: "The Estates", types: ["SINGLE_FAMILY"] })).toBe("Single Family Home");
    expect(communityHomeType({ name: "Veranda Condominiums" })).toBe("Condominium");
    // Calusa Country Club (2026-09-23): the buildings' names, and nothing else.
    expect(communityHomeType({ name: "Veranda Golf Collection", types: ["MULTI_FAMILY"] })).toBe("Condominium");
    expect(communityHomeType({ name: "Terrace Resort Collection", types: ["MULTI_FAMILY"] })).toBe("Condominium");
  });

  it("gives every plan and each home on it the plan's facts, drawings and type", () => {
    const apollo = {
      "PlanType:p_61238": dover,
      "CommunityType:c_7239": { name: "The Estates", types: ["SINGLE_FAMILY"] },
      "HomesiteType:h_1": { plan: { __ref: "PlanType:p_61238" }, address: "12715 Teal Topaz Lane", price: 304400, beds: 3, baths: 2, url: "/x/dover/15198575097", elevationImage: { url: cdn("dover_k.jpg") } },
    };
    const [plan, home] = plansFromPage(apollo, "/new-homes/florida/tampa-manatee/parrish/prosperity-lakes");
    expect(plan.homeType).toBe("Single Family Home");
    expect(plan.blueprintImages).toHaveLength(2);
    expect(plan.description).toMatch(/single-story/);
    expect(plan.garages).toBe("2 car");
    expect(home.quickMoveIn).toBe(true);
    expect(home.homeType).toBe("Single Family Home");
    expect(home.raw?.relatedPlan).toBe("Dover");
  });

  it("names a homesite with no address yet for its plan and its lot, under Lennar's number as its key (Jeff, 2026-11-18)", () => {
    const lot = (id: string, n: string, address: string | null, extra: Record<string, unknown> = {}) => ({
      id, number: n.slice(-4), plan: { __ref: "PlanType:p_61238" }, address, status: "COMING_SOON", price: 736999, formattedPrice: "Mid $700K", beds: 4, baths: 2, url: `/x/dover/${n}`, ...extra,
    });
    const page = "/new-homes/florida/tampa-manatee/parrish/prosperity-lakes";
    const apollo = {
      "PlanType:p_61238": dover,
      "CommunityType:c_7239": { name: "The Estates", types: ["SINGLE_FAMILY"] },
      "HomesiteType:h_987159": lot("h_987159", "23415600642", null, { formattedPrice: "Low $800K" }),
      "HomesiteType:h_947947": lot("h_947947", "23415600457", null),
      "HomesiteType:h_1": lot("h_1", "15198575097", "12715 Teal Topaz Lane", { status: "UNDER_CONSTRUCTION", price: 304400, formattedPrice: "" }),
    };
    const homes = plansFromPage(apollo, page).filter((p) => p.quickMoveIn);
    expect(homes.map((p) => [p.name, p.planKey, p.priceDisplay, p.price])).toEqual([
      // Lennar's words stand for the price: the number beside them is the plan's.
      ["Dover (Lot 0642 - Coming Soon)", normKey("Dover (Quick Move-In h_987159)"), "Low $800K", null],
      ["Dover (Lot 0457 - Coming Soon)", normKey("Dover (Quick Move-In h_947947)"), "Mid $700K", null],
      ["12715 Teal Topaz Lane", normKey("12715 Teal Topaz Lane"), "$304,400", 304400],
    ]);
    // A lot under way with no street yet is its lot alone.
    const underWay = plansFromPage({ ...apollo, "HomesiteType:h_947947": lot("h_947947", "23415600457", null, { status: "UNDER_CONSTRUCTION" }) }, page);
    expect(underWay.find((p) => p.raw?.lennarId === "h_947947")?.name).toBe("Dover (Lot 0457)");

    // A lot gets its street and its price: the row it was, renamed, and no second row.
    const filed = homes.map((p) => ({ plan_key: p.planKey, record: p }));
    const sold = lot("h_947947", "23415600457", "6031 Mound Key Run", { status: "UNDER_CONSTRUCTION", price: 761250, formattedPrice: "" });
    const later = filedAsBefore(plansFromPage({ ...apollo, "HomesiteType:h_947947": sold }, page).filter((p) => p.quickMoveIn), filed);
    expect(later.map((p) => [p.name, p.planKey, p.priceDisplay])).toEqual([
      ["Dover (Lot 0642 - Coming Soon)", normKey("Dover (Quick Move-In h_987159)"), "Low $800K"],
      ["6031 Mound Key Run", normKey("Dover (Quick Move-In h_947947)"), "$761,250"],
      ["12715 Teal Topaz Lane", normKey("12715 Teal Topaz Lane"), "$304,400"],
    ]);
  });

  it("counts the homes with neither an address nor a lot", () => {
    const home = (id: string): NormalizedPlan => ({
      planKey: normKey(`Lori (Quick Move-In ${id})`), name: `Lori (Quick Move-In ${id})`, price: null, priceDisplay: null, beds: "", baths: "", sqft: null,
      garages: null, homeType: null, quickMoveIn: true, comingSoon: false, sourceUrl: null, galleryImages: [], blueprintImages: [], raw: { relatedPlan: "Lori", unaddressed: id },
    });
    expect(unaddressedHomesNamed([home("288231"), home("286778")]).map((p) => p.name)).toEqual(["Lori (Quick Move-In 2)", "Lori (Quick Move-In 1)"]);
  });

  it("takes no front for a home whose picture is Lennar's Coming Soon stand-in (Jeff, 2026-09-24)", () => {
    const apollo = {
      "PlanType:p_61238": dover,
      "CommunityType:c_7239": { name: "The Estates", types: ["SINGLE_FAMILY"] },
      "HomesiteType:h_2": {
        plan: { __ref: "PlanType:p_61238" }, address: "2805 Sweet Pepper Way", price: 404990, beds: 4, baths: 3,
        url: "/x/sorrento/23414600478", elevationImage: { url: "/images/com/images/version10/default/qmi/ComingSoon.jpg" },
      },
    };
    const home = plansFromPage(apollo, "/new-homes/florida/tampa-manatee/parrish/prosperity-lakes").find((p) => p.quickMoveIn)!;
    expect(home.name).toBe("2805 Sweet Pepper Way");
    expect(home.galleryImages).toEqual([]);
  });
});

describe("planPrice", () => {
  it("takes the starting price of a plan Lennar prices", () => {
    expect(planPrice(dover)).toBe(330400);
    // The Princeton at Calusa Country Club: coming soon, and priced.
    expect(planPrice({ startingPrice: 670999, status: "COMING_SOON", customPrice: null })).toBe(670999);
  });

  it("takes none for a plan Lennar shows as Coming Soon in place of a price (2026-10-02)", () => {
    // Prosperity Lakes and Seaire: every plan at $999,999.
    expect(planPrice({ startingPrice: 999999, status: "COMING_SOON", customPrice: "Coming Soon" })).toBeNull();
    // Calusa Country Club: $51,000.
    expect(planPrice({ startingPrice: 51000, status: "COMING_SOON", customPrice: "Coming Soon" })).toBeNull();
    expect(planPrice({ startingPrice: 999999 })).toBeNull();
    expect(planPrice({ startingPrice: 0 })).toBeNull();
  });

  it("leaves a Coming Soon plan with no price on the page it is read from", () => {
    const apollo = {
      "PlanType:p_1": { ...dover, name: "Steely", startingPrice: 999999, status: "COMING_SOON", customPrice: "Coming Soon" },
    };
    const [plan] = plansFromPage(apollo, "/new-homes/florida/tampa-manatee/parrish/prosperity-lakes");
    expect(plan.comingSoon).toBe(true);
    expect(plan.price).toBeNull();
    expect(plan.priceDisplay).toBeNull();
  });
});

describe("seriesLinks", () => {
  const aurora = "/new-homes/florida/sarasota-manatee/lakewood-ranch/aurora-at-lakewood-ranch";

  it("finds the series one level beneath a community, and not their plans", () => {
    const html = String.raw`{"url":"${aurora}/townhomes","x":1}<a href="${aurora}/patio-homes?tab=plans">` +
      String.raw`{\"url\":\"${aurora}/townhomes/avery\"}<a href='${aurora}/patio-homes'>`;
    expect(seriesLinks(html, aurora + "/")).toEqual([
      `https://www.lennar.com${aurora}/townhomes`,
      `https://www.lennar.com${aurora}/patio-homes`,
    ]);
  });

  it("does not take a neighbouring community whose name begins the same", () => {
    expect(seriesLinks(`"${aurora}-west/townhomes"`, aurora)).toEqual([]);
  });
});

describe("seriesAbove", () => {
  const stillwater = "/new-homes/florida/sarasota-manatee/lakewood-ranch/stillwater-at-lakewood-ranch";

  it("finds the series a home's address sits in, where nothing links to the series itself", () => {
    const html = String.raw`{\"url\":\"${stillwater}/executive-homes/maria/23403600099\"}{"url":"${stillwater}/executive-homes/angelina/23403600098"}` +
      `"${stillwater}/richmond/23404600089" <a href="${stillwater}/schedule-tour">`;
    expect(seriesAbove(html, stillwater + "/")).toEqual([
      `https://www.lennar.com${stillwater}/executive-homes`,
      `https://www.lennar.com${stillwater}/richmond`,
    ]);
  });

  it("does not take a neighbouring community whose name begins the same", () => {
    expect(seriesAbove(`"${stillwater}-west/executive-homes/maria"`, stillwater)).toEqual([]);
  });
});

// Stillwater (2026-11-21): the community's page took the Richmond onto
// itself and left the Executive Homes on a page of their own.
describe("isSeriesPage", () => {
  const stillwater = "/new-homes/florida/sarasota-manatee/lakewood-ranch/stillwater-at-lakewood-ranch";

  it("is a series where the page is a collection at its own address", () => {
    const apollo = { "CommunityType:c_9235": { name: "Executive Homes", url: `${stillwater}/executive-homes` } };
    expect(isSeriesPage(apollo, `${stillwater}/executive-homes`)).toBe(true);
    expect(isSeriesPage(apollo, `${stillwater}/executive-homes/`)).toBe(true);
  });

  it("is not one for a plan's page, which carries its community at the community's address", () => {
    const apollo = {
      "CommunityType:c_9237": { name: "Stillwater at Lakewood Ranch", url: stillwater },
      "PlanType:p_79270": { name: "Richmond", url: `${stillwater}/richmond` },
    };
    expect(isSeriesPage(apollo, `${stillwater}/richmond`)).toBe(false);
  });

  it("is not one for a page with no community on it", () => {
    expect(isSeriesPage({}, `${stillwater}/schedule-tour`)).toBe(false);
  });
});

describe("withPlanPictures", () => {
  const base = (over: Partial<NormalizedPlan>): NormalizedPlan => ({
    planKey: "x", name: "x", price: null, priceDisplay: null, beds: "", baths: "", sqft: null, garages: null,
    homeType: null, quickMoveIn: false, comingSoon: false, sourceUrl: null, galleryImages: [], blueprintImages: [], ...over,
  });
  // 6028 Mound Key Run, whose page shows its own front and then The Princeton's twelve.
  const princeton = base({
    planKey: "the princeton", name: "The Princeton", raw: { planId: "PlanType:p_71321" },
    galleryImages: ["princeton-f.jpg", "kitchen.jpg"],
    galleryMeta: { "princeton-f.jpg": { kind: "primary", room: "primary" }, "kitchen.jpg": { room: "kitchen", caption: "Kitchen" } },
    blueprintImages: ["fp.svg"], virtualTourUrl: "https://my.matterport.com/show/?m=x", description: "Single-story.",
  });
  const home = base({ planKey: "6028 mound key run", name: "6028 Mound Key Run", quickMoveIn: true, galleryImages: ["lot-front.jpg"], raw: { planId: "PlanType:p_71321" } });

  it("gives a home its plan's gallery, drawings and tour after its own front", () => {
    const [, got] = withPlanPictures([princeton, home]);
    expect(got.galleryImages).toEqual(["lot-front.jpg", "princeton-f.jpg", "kitchen.jpg"]);
    expect(got.galleryMeta?.["lot-front.jpg"]?.kind).toBe("primary");
    expect(got.galleryMeta?.["princeton-f.jpg"]?.kind).toBe("exterior");
    expect(got.blueprintImages).toEqual(["fp.svg"]);
    expect(got.virtualTourUrl).toBe("https://my.matterport.com/show/?m=x");
    expect(got.description).toBe("Single-story.");
  });

  it("leads a home with no front of its own with its plan's front", () => {
    const [, got] = withPlanPictures([princeton, { ...home, galleryImages: [] }]);
    expect(got.galleryImages).toEqual(["princeton-f.jpg", "kitchen.jpg"]);
    expect(got.galleryMeta?.["princeton-f.jpg"]?.kind).toBe("primary");
  });

  it("leaves a home whose plan did not come back as it was", () => {
    const [got] = withPlanPictures([{ ...home, raw: { planId: "PlanType:elsewhere" } }]);
    expect(got.galleryImages).toEqual(["lot-front.jpg"]);
  });

  it("marks a home unread with its plan, whose brief is not the home's pictures changed (2026-12-16)", () => {
    const [, got] = withPlanPictures([{ ...princeton, pageUnread: true }, home]);
    expect(got.pageUnread).toBe(true);
    const [, bare] = withPlanPictures([{ ...princeton, pageUnread: true, galleryImages: [] }, home]);
    expect(bare.pageUnread).toBe(true);
    expect(bare.galleryImages).toEqual(["lot-front.jpg"]);
    const [, read] = withPlanPictures([princeton, home]);
    expect(read.pageUnread).toBeUndefined();
  });
});

// Calusa Country Club the day Lennar took its Sarasota / Manatee market off
// its site (2026-12-16): the community's page was still served, and each
// plan's address led up to its series and back to the community.
describe("planOnOwnPage", () => {
  const community = "/new-homes/florida/tampa-manatee/parrish/prosperity-lakes";
  const brief = {
    ...dover,
    elevationImages: undefined,
    garages: undefined,
    overview: undefined,
    'elevationImages({"first":1})': dover.elevationImages.slice(0, 1),
    floorplans: [{ name: "1st Floor", default: dover.floorplans[0].default }],
  };
  const listed = plansFromPage({ "PlanType:p_61238": brief }, community)[0];

  it("finds the plan on its own page, whole", () => {
    const whole = planOnOwnPage(plansFromPage({ "PlanType:p_61238": dover }, dover.url), listed, dover.url);
    expect(whole?.garages).toBe("2 car");
    expect(whole?.blueprintImages).toHaveLength(2);
    expect(planOnOwnPage(plansFromPage({ "PlanType:p_61238": dover }, dover.url), listed, `${dover.url}/`)?.name).toBe("Dover");
  });

  it("finds none on the community's page, which a plan's address taken down leads back to", () => {
    const onPage = plansFromPage({ "PlanType:p_61238": brief }, community);
    expect(onPage[0].garages).toBeNull();
    expect(onPage[0].blueprintImages).toHaveLength(1);
    expect(planOnOwnPage(onPage, listed, community)).toBeUndefined();
  });

  it("takes the plan by Lennar's id where its page names it another way, and never a home", () => {
    const renamed = plansFromPage({ "PlanType:p_61238": { ...dover, name: "Dover II" } }, dover.url);
    expect(planOnOwnPage(renamed, listed, dover.url)?.name).toBe("Dover II");
    const other = plansFromPage({ "PlanType:p_9": { ...dover, id: "p_9", name: "Camden" } }, dover.url);
    expect(planOnOwnPage(other, listed, dover.url)).toBeUndefined();
    const withHome = plansFromPage(
      { "PlanType:p_61238": dover, "HomesiteType:h_1": { plan: { __ref: "PlanType:p_61238" }, address: "12715 Teal Topaz Lane", url: dover.url } },
      dover.url
    );
    expect(planOnOwnPage(withHome, listed, dover.url)?.quickMoveIn).toBe(false);
  });
});

describe("preferredPlan: two plans of one name in a community (Jeff, 2026-10-03)", () => {
  // Prosperity Lakes: the Estates' Columbia is MODEL ONLY, the Manors' sells from $358,490 with two homes.
  const apollo = {
    "PlanType:p_62037": { ...dover, name: "Columbia", id: "p_62037", url: "/new-homes/florida/tampa-manatee/parrish/prosperity-lakes/the-estates/columbia",
      startingPrice: 369990, customPrice: "MODEL ONLY", availableHomesitesCount: 0 },
    "PlanType:p_61248": { ...dover, name: "Columbia", id: "p_61248", url: "/new-homes/florida/tampa-manatee/parrish/prosperity-lakes/the-manors/columbia",
      startingPrice: 358490, customPrice: null, availableHomesitesCount: 2 },
  };
  const [estates, manors] = plansFromPage(apollo, "/new-homes/florida/tampa-manatee/parrish/prosperity-lakes");

  it("keeps the plan that is for sale, whichever was read first", () => {
    expect(estates.price).toBeNull();
    expect(preferredPlan(estates, manors)).toBe(manors);
    expect(preferredPlan(manors, estates)).toBe(manors);
    expect(manors.priceDisplay).toBe("$358,490");
  });

  it("between two priced plans, keeps the one with more homes on offer, else the first", () => {
    const more = { ...estates, price: 369990, raw: { ...estates.raw, homesOnOffer: 3 } };
    expect(preferredPlan(manors, more)).toBe(more);
    expect(preferredPlan(manors, { ...more, raw: { ...more.raw, homesOnOffer: 2 } })).toBe(manors);
  });
});
