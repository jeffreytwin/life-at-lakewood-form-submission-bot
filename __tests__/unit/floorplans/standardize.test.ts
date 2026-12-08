import { describe, it, expect } from "vitest";
import {
  HOME_TYPES,
  asTour,
  bathsOf,
  bathsStated,
  builderDefaults,
  largestInRange,
  readableName,
  showablePicture,
  standardGarages,
  standardHomeType,
  streetAlone,
  standardizePlan,
  weekleyCounts,
  withPlanNamePrefix,
  withFiledPlanKeys,
} from "@/lib/floorplans/standardize";
import type { NormalizedPlan } from "@/lib/floorplans/types";

describe("standardHomeType", () => {
  it("maps what builders call their homes onto the five standard types", () => {
    expect(standardHomeType("Single-Family Home")).toBe("Single Family Home");
    expect(standardHomeType("single family")).toBe("Single Family Home");
    expect(standardHomeType("Detached")).toBe("Single Family Home");
    expect(standardHomeType("Townhomes")).toBe("Townhome");
    expect(standardHomeType("Town House")).toBe("Townhome");
    expect(standardHomeType("Condo")).toBe("Condominium");
    expect(standardHomeType("Condominiums")).toBe("Condominium");
    expect(standardHomeType("Coach Homes")).toBe("Coach Home");
    expect(standardHomeType("Carriage Home")).toBe("Coach Home");
    expect(standardHomeType("Villa")).toBe("Attached Villa");
    expect(standardHomeType("Paired Villas")).toBe("Attached Villa");
    expect(standardHomeType("Duplex")).toBe("Attached Villa");
  });

  it("keeps a standard value as is, and gives nothing for nothing or for a label it cannot place", () => {
    for (const t of HOME_TYPES) expect(standardHomeType(t)).toBe(t);
    expect(standardHomeType(null)).toBeNull();
    expect(standardHomeType("  ")).toBeNull();
    expect(standardHomeType("Lot")).toBeNull();
  });

  it("reads no kind of home into a word that names none (2026-10-14: never guessed)", () => {
    for (const label of ["Homes", "Houses For Sale", "Estate Homes", "Single-Story", "Two-story", "Ranch", "Multi-Family", "SingleFamilyResidence"]) {
      expect(standardHomeType(label)).toBeNull();
    }
    expect(standardHomeType("Detached Villa Golf Collection")).toBe("Single Family Home");
  });
});

describe("largestInRange", () => {
  it("takes the larger end of a range and leaves a single value alone", () => {
    expect(largestInRange("3-4")).toBe("4");
    expect(largestInRange("3–4")).toBe("4");
    expect(largestInRange("2.5 - 3.5")).toBe("3.5");
    expect(largestInRange("3 to 4")).toBe("4");
    expect(largestInRange("4")).toBe("4");
    expect(largestInRange("3+")).toBe("3+");
    expect(largestInRange("")).toBe("");
    expect(largestInRange(null)).toBe("");
  });
});

describe("standardizePlan", () => {
  const plan: NormalizedPlan = {
    planKey: "lori",
    name: "Lori",
    price: 1_000_000,
    priceDisplay: "$1,000,000",
    beds: "3-4",
    baths: "3-4.5",
    sqft: 2598,
    garages: "3 car",
    homeType: "Single-Family Home",
    quickMoveIn: false,
    comingSoon: false,
    sourceUrl: null,
    galleryImages: [],
    blueprintImages: [],
    raw: { masterPlanID: 14510 },
  };

  it("standardizes the home type and takes the larger bed and bath counts, keeping the builder's label in raw", () => {
    const out = standardizePlan(plan);
    expect(out.homeType).toBe("Single Family Home");
    expect(out.beds).toBe("4");
    expect(out.baths).toBe("4.5");
    expect(out.raw).toEqual({ masterPlanID: 14510, homeTypeRaw: "Single-Family Home" });
  });

  it("records nothing in raw when the label was already standard", () => {
    expect(standardizePlan({ ...plan, homeType: "Townhome" }).raw).toEqual({ masterPlanID: 14510 });
  });

  it("drops a tour that is only an interactive floor plan, and keeps the address in raw", () => {
    // Perry's "3D Tour" button opens a drawing to click around, not a
    // walkthrough of the house (Jeff, 2026-09-22).
    const out = standardizePlan({
      ...plan,
      virtualTourUrl: "https://www.blu-plan.com/perryhomes/3024F/",
      virtualTourImage: "https://cdn/still.jpg",
    });
    expect(out.virtualTourUrl).toBeNull();
    expect(out.virtualTourImage).toBeNull();
    expect(out.raw).toMatchObject({ interactivePlanUrl: "https://www.blu-plan.com/perryhomes/3024F/" });
  });

  it("leaves a real tour, and a plan that never had one, alone", () => {
    const real = standardizePlan({
      ...plan,
      virtualTourUrl: "https://my.matterport.com/show/?m=abc123",
      virtualTourImage: "https://cdn/still.jpg",
    });
    expect(real.virtualTourUrl).toBe("https://my.matterport.com/show/?m=abc123");
    expect(real.virtualTourImage).toBe("https://cdn/still.jpg");
    expect(standardizePlan(plan).raw).not.toHaveProperty("interactivePlanUrl");
  });
});

describe("asTour: interactive floor plans and Lennar's own links (Jeff, 2026-09-25)", () => {
  const fixture = (): NormalizedPlan => ({
    planKey: "fresh-spring",
    name: "Fresh Spring",
    price: null,
    priceDisplay: null,
    beds: "3",
    baths: "2",
    sqft: 1800,
    garages: null,
    homeType: null,
    quickMoveIn: false,
    comingSoon: false,
    sourceUrl: null,
    galleryImages: [],
    blueprintImages: [],
  });

  it("is no tour for an interactive floor plan", () => {
    expect(asTour("https://ifp.thebdxinteractive.com/NealCommunities-Windward-Kiawah")).toBeNull();
    expect(asTour("https://rifp.ml3ds-iconstage.com/#/floorplan/514358?floorId=651218")).toBeNull();
    expect(asTour("https://planviewer.cpsusa.com/nealsh/floorplan/2056774")).toBeNull();
  });

  it("is no tour for Lennar's own tour link, which shows a broken tour", () => {
    expect(asTour("https://hd.lennar.com/tours/3914/")).toBeNull();
  });

  it("reads Lennar's viewer link as the modsy viewer it stands for, by the same number", () => {
    expect(asTour("https://hd.lennar.com/apps/home-viewer?vtid=24198")).toBe("https://hd.modsy.com/apps/home-viewer?vtid=24198");
  });

  it("keeps real tours as they are", () => {
    for (const tour of [
      "https://my.matterport.com/show/?m=15m2bU6rz8n",
      "https://www.modsy.com/apps/home-viewer?vtid=15489",
      "https://www.zillow.com/view-imx/04195163-6c68-47ae-bbd5-8465f26af991",
      "https://panoviewer.ml3ds-icon.com/mattamy-homes/tampa/greenway",
    ]) {
      expect(asTour(tour)).toBe(tour);
    }
  });

  it("keeps the link it dropped, as an interactive plan or a dropped tour", () => {
    const ifp = standardizePlan({ ...fixture(), virtualTourUrl: "https://ifp.thebdxinteractive.com/NealCommunities-BR-Fresh_Spring" });
    expect(ifp.virtualTourUrl).toBeNull();
    expect(ifp.raw?.interactivePlanUrl).toBe("https://ifp.thebdxinteractive.com/NealCommunities-BR-Fresh_Spring");
    const lennar = standardizePlan({ ...fixture(), virtualTourUrl: "https://hd.lennar.com/tours/3944/" });
    expect(lennar.virtualTourUrl).toBeNull();
    expect(lennar.raw?.droppedTourUrl).toBe("https://hd.lennar.com/tours/3944/");
  });
});

describe("asTour", () => {
  it("knows an interactive floor plan from a tour", () => {
    expect(asTour("https://blu-plan.com/x/")).toBeNull();
    expect(asTour("https://www.blu-plan.com/perryhomes/3024F/")).toBeNull();
    expect(asTour("http://BLU-PLAN.COM")).toBeNull();
    expect(asTour("https://my.matterport.com/show/?m=abc")).toBe("https://my.matterport.com/show/?m=abc");
    // Not a blanket ban on the word: another host that merely contains it.
    expect(asTour("https://tours.blu-planner.com/123")).toBe("https://tours.blu-planner.com/123");
    expect(asTour(null)).toBeNull();
    expect(asTour("  ")).toBeNull();
  });
});

describe("standardGarages", () => {
  it("keeps the builder's number of cars as it is, a half included, the larger end of a range", () => {
    expect(standardGarages("2.5 car")).toBe("2.5 car");
    expect(standardGarages("3 car")).toBe("3 car");
    expect(standardGarages("2-3")).toBe("3 car");
    expect(standardGarages("2-car garage")).toBe("2 car");
    expect(standardGarages("0")).toBe("0 car");
    expect(standardGarages("3.0")).toBe("3 car");
  });

  it("reads a bare number typed in the edit overlay as that many cars", () => {
    expect(standardGarages("2")).toBe("2 car");
    expect(standardGarages(" 3 ")).toBe("3 car");
    expect(standardGarages("2 cars")).toBe("2 car");
  });

  it("counts a number the builder spelled out", () => {
    expect(standardGarages("Three Car Garage")).toBe("3 car");
    expect(standardGarages("Two Car Garage")).toBe("2 car");
    expect(standardGarages("Double Garage")).toBe("2 car");
  });

  it("multiplies out a label that counts garages rather than cars", () => {
    // Stock writes this for the four bays its own icon row shows (Jeff, 2026-09-22).
    expect(standardGarages("Two 2-Car Garage")).toBe("4 car");
    expect(standardGarages("Three 2 car garages")).toBe("6 car");
    expect(standardGarages("Two 2.5-Car Garages")).toBe("5 car");
  });

  it("keeps a label with no number for a person to fix, and gives nothing for nothing", () => {
    expect(standardGarages("Yes")).toBe("Yes");
    expect(standardGarages(null)).toBeNull();
    expect(standardGarages("  ")).toBeNull();
  });

  it("is applied by standardizePlan, the builder's label kept in raw", () => {
    const plan: NormalizedPlan = {
      planKey: "lori", name: "Lori", price: null, priceDisplay: null, beds: "3", baths: "3", sqft: null,
      garages: "2.5 car", homeType: null, quickMoveIn: false, comingSoon: false, sourceUrl: null, galleryImages: [], blueprintImages: [],
    };
    const out = standardizePlan({ ...plan, garages: "2.5-car garage" });
    expect(out.garages).toBe("2.5 car");
    expect(out.raw?.garagesRaw).toBe("2.5-car garage");
    expect(standardizePlan(plan).garages).toBe("2.5 car");
    expect(standardizePlan(plan).raw?.garagesRaw).toBeUndefined();
  });
});

describe("builderDefaults", () => {
  it("reads a home type the builder always builds, and ignores anything else", () => {
    expect(builderDefaults({ homeType: "Single Family Home" })).toEqual({ homeType: "Single Family Home" });
    expect(builderDefaults({ homeType: "Mansion" })).toEqual({ homeType: null });
    expect(builderDefaults({ candidateUrls: ["https://x.test"] })).toEqual({ homeType: null });
    expect(builderDefaults(null)).toEqual({ homeType: null });
  });

  it("takes the community's setting before the builder's", () => {
    expect(builderDefaults({ homeType: "Single Family Home" }, "Townhome")).toEqual({ homeType: "Townhome" });
    expect(builderDefaults({ homeType: "Single Family Home" }, null)).toEqual({ homeType: "Single Family Home" });
    expect(builderDefaults(null, "Mansion")).toEqual({ homeType: null });
  });

  it("fills in a floor plan's type only where the page names none, and leaves a home's for its plan", () => {
    // Stock builds single-family homes and its pages name no type at all (Jeff, 2026-09-22).
    const plan = {
      planKey: "wyndam-iv",
      name: "Wyndam IV",
      price: null,
      priceDisplay: null,
      beds: "4",
      baths: "4",
      sqft: null,
      garages: null,
      homeType: null as string | null,
      quickMoveIn: false,
      comingSoon: false,
      sourceUrl: null,
      galleryImages: [],
      blueprintImages: [],
    };
    const sfh = { homeType: "Single Family Home" as const };
    expect(standardizePlan(plan, sfh).homeType).toBe("Single Family Home");
    // What the builder's page says comes first (2026-10-14).
    expect(standardizePlan({ ...plan, homeType: "Townhome" }, sfh).homeType).toBe("Townhome");
    // A label that names no kind of home is no type, and the setting fills in.
    const said = standardizePlan({ ...plan, homeType: "Homes" }, sfh);
    expect(said.homeType).toBe("Single Family Home");
    expect(said.raw?.homeTypeRaw).toBe("Homes");
    // With no setting nothing is guessed.
    expect(standardizePlan({ ...plan, homeType: "Homes" }).homeType).toBeNull();
    // A home waits for its plan's type (quick-move-ins.ts, withPlanTypesOnHomes).
    expect(standardizePlan({ ...plan, quickMoveIn: true }, sfh).homeType).toBeNull();
  });
});

describe("bathsOf: .5 for any half baths, as the whole site writes them", () => {
  it("adds .5 for one half bath or several (Jeff, 2026-09-24)", () => {
    expect(bathsOf(4, 1)).toBe("4.5");
    expect(bathsOf(5, 3)).toBe("5.5");
    expect(bathsOf(6, 4)).toBe("6.5");
  });

  it("gives the full baths alone where there are no half baths", () => {
    expect(bathsOf(2, 0)).toBe("2");
    expect(bathsOf(2, null)).toBe("2");
    expect(bathsOf(null, 1)).toBeNull();
  });
});

describe("bathsStated: the two counts a page gives", () => {
  it("reads Perry's plan page", () => {
    expect(bathsStated("2,016 Sq. Ft. 3 Beds 1 Stories 2 Baths 2 Cars 0 Half Baths Request More Information")).toBe("2");
    expect(bathsStated("5,239 Sq. Ft. 5 Beds 2 Stories 5 Baths 3 Cars 3 Half Baths Request More Information")).toBe("5.5");
    expect(bathsStated("2,844 Sq. Ft. 4 Beds 1 Stories 3 Baths 3 Cars 1 Half Baths")).toBe("3.5");
  });

  it("says nothing for other builders' layouts, which a reading of Perry's would pair wrongly", () => {
    expect(bathsStated("Sq. Ft: 1746 Stories 2 Bedrooms 3 Full Baths 2 Half Bath 1 Car Garage 2")).toBeNull(); // David Weekley
    expect(bathsStated("3 Bed 1,674 Sq.Ft. 2 Bathroom 1 Half Bath 1 Car Garage")).toBeNull(); // Ryan
    expect(bathsStated("Flex Room, 3 Full and 1 Half Bath, Great Room, 2-Car Garage")).toBeNull(); // Kolter
  });

  it("says nothing for a page that states no half baths", () => {
    expect(bathsStated("3 Beds 2.5 Baths 2 Cars")).toBeNull();
    expect(bathsStated("A half bath off the foyer")).toBeNull();
  });
});

describe("weekleyCounts: David Weekley's own strip, number before label", () => {
  it("reads the home's own strip, not the cards after it (Magbee II, 10780 Oak Bend Drive, 2026-10-05)", () => {
    const page =
      "REQUEST A BROCHURE BROCHURE 2 Stories 3 Bedrooms 2 Full Baths 1 Half Baths 2 Car Garage 10780 Oak Bend Drive, Parrish, FL 34219 Ready 1/28/2027 " +
      "The Peppermill Call For Information | Sq. Ft: 1791 Stories 2 Bedrooms 3 Full Baths 2 Half Bath 1 Car Garage 2 Share";
    expect(weekleyCounts(page)).toEqual({ beds: "3", baths: "2.5", garages: "2" });
  });

  it("gives the full baths alone where the strip has no half baths", () => {
    expect(weekleyCounts("1 Story 4 Bedrooms 3 Full Baths 3 Car Garage")).toEqual({ beds: "4", baths: "3", garages: "3" });
  });

  it("says nothing for a community page's cards, which put each number after its label", () => {
    expect(weekleyCounts("$339,990 | Sq. Ft: 1864 Stories 2 Bedrooms 3 Full Baths 2 Half Bath 1 Car Garage 2 Share")).toBeNull();
    expect(weekleyCounts("$374,990 | Sq. Ft: 2145 Stories 2 Bedrooms 4 Full Baths 3 Car Garage 2 Share")).toBeNull();
  });

  it("reads the strip as the pages drawn since 2026-12-08 write it, the stories after the baths", () => {
    // 10732 Oak Bend Drive, a Truman, and the cards for the other homes after it.
    const home =
      "The Truman 10732 Oak Bend Drive, Parrish, FL 34219 $339,990 1980 Sq Ft 3 bedrooms 2 full baths 1 half bath 2 stories 2 car garage Share Plan " +
      "Ready 1/12/2027 Sq Ft 2145 Stories 2 Bedrooms 4 Full Baths 3 Car Garage 2 Share Schedule Tour";
    expect(weekleyCounts(home)).toEqual({ beds: "3", baths: "2.5", garages: "2" });
    expect(weekleyCounts("$439,990 1555 Sq Ft 2 bedrooms 2 full baths 1 story 2 car garage Share")).toEqual({ beds: "2", baths: "2", garages: "2" });
    // A plan's page: The Peppermill, and The Crab Creek's range of baths.
    expect(weekleyCounts("Sq Ft 1791 3 Bedrooms 2 Bathrooms 1 Half Baths 2 Stories 2 Car Garage Share")).toEqual({ beds: "3", baths: "2.5", garages: "2" });
    expect(weekleyCounts("Sq Ft 3327 4 Bedrooms 3 - 4 Bathrooms 1 Half Baths 1 Stories 3 Car Garage")).toEqual({ beds: "4", baths: "4.5", garages: "3" });
    expect(weekleyCounts("Sq Ft 2131-2132 3 Bedrooms 2 Bathrooms 1 Stories 2 - 3 Car Garage")).toEqual({ beds: "3", baths: "2", garages: "2 - 3" });
  });

  it("says nothing for other builders' layouts", () => {
    expect(weekleyCounts("5,239 Sq. Ft. 5 Beds 2 Stories 5 Baths 3 Cars 3 Half Baths")).toBeNull(); // Perry
    expect(weekleyCounts("Flex Room, 3 Full and 1 Half Bath, Great Room, 2-Car Garage")).toBeNull(); // Kolter
  });
});

describe("showablePicture: only pictures the site can show (Lennar's Coming Soon, 2026-09-24)", () => {
  it("refuses an address on no host", () => {
    expect(showablePicture("/images/com/images/version10/default/qmi/ComingSoon.jpg")).toBe(false);
    expect(showablePicture("images/front.jpg")).toBe(false);
    expect(showablePicture("")).toBe(false);
    expect(showablePicture(null)).toBe(false);
  });

  it("refuses a builder's stand-in for a photo it does not have", () => {
    expect(showablePicture("https://www.lennar.com/images/com/images/version10/default/qmi/ComingSoon.jpg")).toBe(false);
    expect(showablePicture("https://prodmh.b-cdn.net/-/media/misc/Image-Coming-Soon.png")).toBe(false);
    expect(showablePicture("https://x.com/assets/no-image.png?w=400")).toBe(false);
    expect(showablePicture("https://x.com/assets/placeholder.jpg")).toBe(false);
  });

  it("keeps a real photo, whatever words its folders or name hold", () => {
    expect(showablePicture("https://cdn.lennar.com/api/images/contentassets/b32/leh_3283_manor_ryeranch_rend_sorrento_ds.jpg?d=20250220")).toBe(true);
    expect(showablePicture("https://x.com/coming-soon/elevation-a.jpg")).toBe(true);
    expect(showablePicture("https://x.com/sooner-lakes-front.jpg")).toBe(true);
  });

  it("takes stand-ins and addresses on no host out of a plan's pictures and their captions", () => {
    const soon = "/images/com/images/version10/default/qmi/ComingSoon.jpg";
    const front = "https://cdn.lennar.com/front.jpg";
    const got = standardizePlan({
      planKey: "2805", name: "2805 Sweet Pepper Way", price: null, priceDisplay: null, beds: "", baths: "", sqft: null,
      garages: null, homeType: null, quickMoveIn: true, comingSoon: false, sourceUrl: null,
      galleryImages: [soon, front], blueprintImages: ["https://x.com/placeholder.png", "https://x.com/fp.svg"],
      galleryMeta: { [soon]: { kind: "primary" }, [front]: { kind: "exterior" } },
    });
    expect(got.galleryImages).toEqual([front]);
    expect(Object.keys(got.galleryMeta ?? {})).toEqual([front]);
    expect(got.blueprintImages).toEqual(["https://x.com/fp.svg"]);
  });
});

describe("readableName: no name in capitals (Jeff, 2026-09-24)", () => {
  it("title-cases a home's address given in capitals, whole or in part", () => {
    expect(readableName("18355 ARBOR VISTA DR")).toBe("18355 Arbor Vista Dr");
    expect(readableName("12785 JADE EMPRESS LOOP, Unit 202")).toBe("12785 Jade Empress Loop, Unit 202");
    expect(readableName("7910 Lake Powell PL")).toBe("7910 Lake Powell Pl");
    expect(readableName("11316 CLAY AVENUE")).toBe("11316 Clay Avenue");
  });

  it("keeps small words small but for the first, and capitals after a hyphen or an O'", () => {
    expect(readableName("THE RED ROCK")).toBe("The Red Rock");
    expect(readableName("VILLAS AT THE PARK")).toBe("Villas at the Park");
    expect(readableName("SEA-VIEW")).toBe("Sea-View");
    expect(readableName("O'NEIL POINT")).toBe("O'Neil Point");
    expect(readableName("BUILDER'S CHOICE")).toBe("Builder's Choice");
  });

  it("leaves Roman numerals, compass points, single letters and anything with a digit as they are", () => {
    expect(readableName("GATEWAY II")).toBe("Gateway II");
    expect(readableName("MAYFIELD GRANDE III")).toBe("Mayfield Grande III");
    expect(readableName("123 NE MAIN ST")).toBe("123 NE Main St");
    expect(readableName("PLAN A")).toBe("Plan A");
    expect(readableName("2546F")).toBe("2546F");
    expect(readableName("17660 Opal Sand Dr #303")).toBe("17660 Opal Sand Dr #303");
  });

  it("leaves a name already in title case alone", () => {
    for (const name of ["The Hampton", "Birchwood III", "Carmel II", "Isles of Bayview"]) expect(readableName(name)).toBe(name);
  });

  it("is applied to a plan's name and its base plan's", () => {
    const got = standardizePlan({
      planKey: "18355-arbor-vista-dr", name: "18355 ARBOR VISTA DR", price: null, priceDisplay: null, beds: "", baths: "",
      sqft: null, garages: null, homeType: null, quickMoveIn: true, comingSoon: false, sourceUrl: null,
      galleryImages: [], blueprintImages: [], relatedPlanName: "HAMPTON II",
    });
    expect(got.name).toBe("18355 Arbor Vista Dr");
    expect(got.relatedPlanName).toBe("Hampton II");
    expect(got.planKey).toBe("18355-arbor-vista-dr");
  });
});

describe("withPlanNamePrefix", () => {
  const p = (over: Partial<NormalizedPlan>): NormalizedPlan => ({
    planKey: "x", name: "x", price: null, priceDisplay: null, beds: "", baths: "", sqft: null, garages: null,
    homeType: null, quickMoveIn: false, comingSoon: false, sourceUrl: null, galleryImages: [], blueprintImages: [], ...over,
  });

  it("names every Adams plan 'Plan …', and each home's base plan the same (Jeff, 2026-10-02)", () => {
    const [stood, listed, home, other] = withPlanNamePrefix(
      [
        p({ planKey: "1970", name: "1970" }),
        p({ planKey: "plan-1820", name: "Plan 1820" }),
        p({ planKey: "7009-166th-place-e", name: "7009 166TH Place E", quickMoveIn: true, relatedPlanName: "1970" }),
        p({ planKey: "7005-166th-place-e", name: "7005 166TH Place E", quickMoveIn: true, relatedPlanName: "Plan 1820" }),
      ],
      "Adams Homes"
    );
    expect(stood).toMatchObject({ planKey: "1970", name: "Plan 1970" });
    expect(listed.name).toBe("Plan 1820");
    // A home keeps its address; its base plan reads as the plan does.
    expect(home).toMatchObject({ name: "7009 166TH Place E", relatedPlanName: "Plan 1970" });
    expect(other.relatedPlanName).toBe("Plan 1820");
  });

  it("leaves other builders' plans as they are", () => {
    const plans = [p({ name: "1970" })];
    expect(withPlanNamePrefix(plans, "Lennar")).toBe(plans);
  });
});

describe("withFiledPlanKeys (Aviary at Rutland Ranch, 2026-11-02)", () => {
  const p = (over: Partial<NormalizedPlan>): NormalizedPlan => ({
    planKey: "x", name: "x", price: null, priceDisplay: null, beds: "", baths: "", sqft: null, garages: null,
    homeType: null, quickMoveIn: false, comingSoon: false, sourceUrl: null, galleryImages: [], blueprintImages: [], ...over,
  });
  const keys = (plans: NormalizedPlan[], taken: string[]) => withFiledPlanKeys(plans, "Adams Homes", new Set(taken)).map((x) => x.planKey);

  it("files a plan read by its number alone under the key it already has with the word", () => {
    expect(keys([p({ planKey: "1512", name: "1512" }), p({ planKey: "1635-b", name: "1635-B" })], ["plan-1512", "plan-1635-b"])).toEqual(["plan-1512", "plan-1635-b"]);
  });

  it("keeps a stand-in's bare key, even when the page names it with the word", () => {
    expect(keys([p({ planKey: "plan-1970", name: "Plan 1970" })], ["1970"])).toEqual(["1970"]);
  });

  it("takes the key with the word where both are filed, so the extra row comes up for removal", () => {
    expect(keys([p({ planKey: "1820", name: "1820" })], ["1820", "plan-1820"])).toEqual(["plan-1820"]);
  });

  it("gives a new plan the key with the word, whichever way it was read", () => {
    expect(keys([p({ planKey: "2400", name: "2400" })], [])).toEqual(["plan-2400"]);
  });

  it("never takes a key another plan of the run was read under", () => {
    expect(keys([p({ planKey: "1512", name: "1512" }), p({ planKey: "plan-1512", name: "Plan 1512" })], ["plan-1512"])).toEqual(["1512", "plan-1512"]);
  });

  it("leaves homes, named plans and other builders alone", () => {
    const plans = [p({ planKey: "7005-166th-place-e", name: "7005 166TH Place E", quickMoveIn: true }), p({ planKey: "the-palm", name: "The Palm" })];
    expect(keys(plans, ["7005"])).toEqual(["7005-166th-place-e", "the-palm"]);
    const other = [p({ planKey: "1512", name: "1512" })];
    expect(withFiledPlanKeys(other, "Lennar", new Set(["plan-1512"]))).toBe(other);
  });
});

describe("weekleyCounts with a range in the strip (David Weekley's Palmera, 2026-10-07)", () => {
  it("takes the larger end of a range of full baths, with the half bath", () => {
    expect(weekleyCounts("BROCHURE 1 Stories 4 Bedrooms 3 - 4 Full Baths 1 Half Baths 3 Car Garage Overview")).toEqual({ beds: "4", baths: "4.5", garages: "3" });
  });

  it("takes the larger end of a range of bedrooms", () => {
    expect(weekleyCounts("2 Stories 3 - 4 Bedrooms 3 Full Baths 3 Car Garage")).toEqual({ beds: "4", baths: "3", garages: "3" });
  });

  it("reads a strip with no range as before", () => {
    expect(weekleyCounts("2 Stories 3 Bedrooms 2 Full Baths 1 Half Baths 2 Car Garage")).toEqual({ beds: "3", baths: "2.5", garages: "2" });
  });
});

describe("weekleyCounts with a range of garages (The Boundary, Vistera of Venice, 2026-12-03)", () => {
  const page =
    "REQUEST A BROCHURE BROCHURE 1 Stories 3 Bedrooms 2 Full Baths 2 - 3 Car Garage Overview The Boundary by David Weekley " +
    "The Boundary 348 Vistera Blvd., Nokomis, FL 34275 $449,990 | Sq. Ft: 2131 Story 1 Bedrooms 3 Full Baths 2 Car Garage 2 Share";

  it("reads the strip, whose baths are its own and whose garage is the range", () => {
    expect(weekleyCounts(page)).toEqual({ beds: "3", baths: "2", garages: "2 - 3" });
  });

  it("shows the larger end of the garage's range", () => {
    expect(standardGarages(weekleyCounts(page)!.garages)).toBe("3 car");
  });

  it("still says nothing for a card whose garage is a range", () => {
    expect(weekleyCounts("Call For Information | Sq. Ft: 2004 - 2030 Story 1 Bedrooms 3 Full Baths 2 Car Garage 2 - 3 Share")).toBeNull();
  });
});

describe("a home's address is its street alone", () => {
  it("drops the city, state and zip after the street", () => {
    expect(streetAlone("6812 Chloe Court, Sarasota, Fl 34241")).toBe("6812 Chloe Court");
    expect(streetAlone("17793 Blue Hespher Dr., Venice, FL 34293")).toBe("17793 Blue Hespher Dr.");
    expect(streetAlone("2131 Sylvester Palm Lane, Lakewood Ranch, FL 34212")).toBe("2131 Sylvester Palm Lane");
    expect(streetAlone("10672 Crescent Creek Crossing, Parrish, Florida")).toBe("10672 Crescent Creek Crossing");
    expect(streetAlone("10709 Wading River Ave Parrish, FL 34219")).toBe("10709 Wading River Ave");
    expect(streetAlone("11808 Full Moon Loop, Parrish FL 34219-1234")).toBe("11808 Full Moon Loop");
    expect(streetAlone("7249 Meadowshade Court, FL 34241")).toBe("7249 Meadowshade Court");
  });

  it("keeps a unit, and leaves a bare address or a name that is no address as it is", () => {
    expect(streetAlone("12785 Jade Empress Loop, Unit 202, Sarasota, FL 34240")).toBe("12785 Jade Empress Loop, Unit 202");
    expect(streetAlone("12785 Jade Empress Loop, Unit 202")).toBe("12785 Jade Empress Loop, Unit 202");
    expect(streetAlone("6812 Chloe Court")).toBe("6812 Chloe Court");
    expect(streetAlone("123 Florida Ave")).toBe("123 Florida Ave");
    expect(streetAlone("17602 Meandering Palms Crossing - Ready Feb 2027")).toBe("17602 Meandering Palms Crossing - Ready Feb 2027");
    expect(streetAlone("The Radke")).toBe("The Radke");
    expect(streetAlone("Casey - Move-In Ready")).toBe("Casey - Move-In Ready");
  });
});
