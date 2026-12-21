import { describe, expect, it } from "vitest";
import { classifyListing, implausibleGarageSpaces, isFractionalOwnership, matchVillage, notAHome, type ClassifyListing } from "@/lib/listings/classify";
import type { VillageWithTerms } from "@/lib/listings/types";

const village = (name: string, terms: Array<[string, string | null] | [string, string | null, string | null]>): VillageWithTerms => ({
  id: name.toLowerCase().replace(/\W+/g, "-"),
  site_id: "site",
  name,
  wix_slug: null,
  wix_item_id: null,
  page_url: null,
  display: {},
  active: true,
  active_listing_count: 0,
  zero_since: null,
  terms: terms.map(([term, street_term, exclude_term]) => ({ term, street_term, exclude_term: exclude_term ?? null })),
});

const villages = [
  village("Bay Isles - Harbor Section", [["bay isles", null]]),
  village("The Bayou", [["bay isles", "bayou"]]),
  village("Longboat Key Club", [["longboat key club", null], ["lbk club", null]]),
  village("Club Longboat", [["club longboat", null]]),
];

const active: ClassifyListing = {
  listing_id: "MFRA1",
  standard_status: "Active",
  property_type: "Residential",
  property_sub_type: "Condominium",
  city: "Longboat Key",
  postal_city: null,
  subdivision: "BAY ISLES HARBOR SECTION",
  street_text: "3040 grand bay boulevard",
  mlg_can_view: true,
  new_construction: false,
};

const ctx = { marketCities: ["Longboat Key"], villages, known: true, mode: "incremental" as const };

describe("matchVillage", () => {
  it("matches a subdivision containing the term, case-insensitively", () => {
    expect(matchVillage("BAY ISLES HARBOR SECTION", "3040 grand bay boulevard", villages)?.name).toBe(
      "Bay Isles - Harbor Section"
    );
  });

  it("prefers the street-qualified term when the street matches it", () => {
    expect(matchVillage("BAY ISLES", "500 bayou road", villages)?.name).toBe("The Bayou");
    expect(matchVillage("BAY ISLES", "500 harbor drive", villages)?.name).toBe("Bay Isles - Harbor Section");
  });

  it("lets the longest matching term win", () => {
    expect(matchVillage("LONGBOAT KEY CLUB TOWERS", null, villages)?.name).toBe("Longboat Key Club");
    expect(matchVillage("CLUB LONGBOAT", null, villages)?.name).toBe("Club Longboat");
  });

  it("returns null for no match, a blank subdivision, or an inactive village", () => {
    expect(matchVillage("SOME OTHER PLACE", null, villages)).toBeNull();
    expect(matchVillage("", null, villages)).toBeNull();
    const inactive = [{ ...villages[0], active: false }];
    expect(matchVillage("BAY ISLES", null, inactive)).toBeNull();
  });
});

describe("classifyListing", () => {
  it("accepts an active, allowed, in-market listing with a village", () => {
    const out = classifyListing(active, ctx);
    expect(out.kind).toBe("eligible");
    if (out.kind === "eligible") expect(out.village.name).toBe("Bay Isles - Harbor Section");
  });

  it("revoked display rights win over everything else", () => {
    const out = classifyListing({ ...active, mlg_can_view: false, standard_status: "Sold" }, ctx);
    expect(out).toMatchObject({ kind: "ineligible", reason: "mls_revoked" });
  });

  it("routes a status change, a disallowed property type, and a missing village to removal", () => {
    expect(classifyListing({ ...active, standard_status: "Pending" }, ctx)).toMatchObject({
      kind: "ineligible",
      reason: "status_change",
    });
    expect(classifyListing({ ...active, property_type: "Residential Lease" }, ctx)).toMatchObject({
      kind: "ineligible",
      reason: "property_type",
    });
    expect(classifyListing({ ...active, subdivision: "NOWHERE" }, ctx)).toMatchObject({
      kind: "ineligible",
      reason: "no_village",
    });
  });

  it("treats land as allowed and matches the city case-insensitively", () => {
    const out = classifyListing({ ...active, property_type: "Land", property_sub_type: null, city: "LONGBOAT KEY" }, ctx);
    expect(out.kind).toBe("eligible");
  });

  it("a listing outside the market is a city change", () => {
    expect(classifyListing({ ...active, city: "Sarasota" }, ctx)).toMatchObject({
      kind: "ineligible",
      reason: "city_change",
      detail: 'City is "Sarasota", outside the site\'s market',
    });
    expect(classifyListing({ ...active, city: null, postal_city: "Bradenton" }, ctx)).toMatchObject({
      kind: "ineligible",
      reason: "city_change",
    });
  });

  it("holds a known listing with a blank city on an hourly run, removes it on a full run", () => {
    const blank = { ...active, city: null, postal_city: null };
    expect(classifyListing(blank, ctx)).toMatchObject({ kind: "hold" });
    expect(classifyListing(blank, { ...ctx, mode: "full" })).toMatchObject({ kind: "ineligible", reason: "city_change" });
    expect(classifyListing(blank, { ...ctx, known: false })).toMatchObject({ kind: "ineligible", reason: "city_change" });
  });

  it("shows only the property types the site names: land on Longboat Key, not on a Residential-only site", () => {
    const land = { ...active, property_type: "Land", property_sub_type: null, city: "LONGBOAT KEY" };
    expect(classifyListing(land, { ...ctx, propertyTypes: ["Residential", "Land"] })).toMatchObject({ kind: "eligible" });
    const out = classifyListing(land, { ...ctx, propertyTypes: ["Residential"] });
    expect(out).toMatchObject({ kind: "ineligible", reason: "property_type" });
    expect((out as { detail: string }).detail).toContain("the site shows residential");
    // Case does not matter, and an empty list falls back to the default set.
    expect(classifyListing(land, { ...ctx, propertyTypes: ["residential", "LAND"] })).toMatchObject({ kind: "eligible" });
    expect(classifyListing(land, { ...ctx, propertyTypes: [] })).toMatchObject({ kind: "eligible" });
  });

  it("rules out new construction unless the site shows it (Jeff, 2026-09-16: off everywhere)", () => {
    const builder = { ...active, new_construction: true };
    const out = classifyListing(builder, ctx);
    expect(out).toMatchObject({ kind: "ineligible", reason: "new_construction" });
    expect((out as { detail: string }).detail).toContain("resale listings only");
    expect(classifyListing(builder, { ...ctx, showNewConstruction: true })).toMatchObject({ kind: "eligible" });
    // A record that does not say, or says false, is a resale listing.
    expect(classifyListing({ ...active, new_construction: null }, ctx)).toMatchObject({ kind: "eligible" });
    expect(classifyListing({ ...active, new_construction: undefined }, ctx)).toMatchObject({ kind: "eligible" });
    // Status and property type are decided first, so their reasons still win.
    expect(classifyListing({ ...builder, standard_status: "Pending" }, ctx)).toMatchObject({ reason: "status_change" });
  });
});

// Jeff, 2026-12-21: strange MLS data on Life At Sarasota. The figures below
// are the listings as the MLS had them that day.
describe("fractional ownership is not shown", () => {
  it("rules out a share of a home by the MLS's Ownership field, given or in the raw record", () => {
    // 915 Seaside Drive 312, weeks 16-17: a sixteenth of a Siesta Key condo at $48,000.
    const share = { ...active, bedrooms: 3, living_area: 1750, raw: { Ownership: "Fractional", GarageSpaces: 1 } };
    const out = classifyListing(share, ctx);
    expect(out).toMatchObject({ kind: "ineligible", reason: "fractional_ownership" });
    expect((out as { detail: string }).detail).toContain("a share of a home");
    expect(classifyListing({ ...active, ownership: "Fractional" }, ctx)).toMatchObject({ reason: "fractional_ownership" });
    expect(isFractionalOwnership("fractional")).toBe(true);
    expect(isFractionalOwnership("Timeshare")).toBe(true);
    expect(isFractionalOwnership("Time Share")).toBe(true);
  });

  it("keeps every other kind of ownership, and a record that names none", () => {
    for (const ownership of ["Fee Simple", "Condominium", "Co-op", "Leasehold", "", null, undefined]) {
      expect(isFractionalOwnership(ownership)).toBe(false);
      expect(classifyListing({ ...active, ownership }, ctx)).toMatchObject({ kind: "eligible" });
    }
    // The remarks are not read: "a fraction of the cost" is an ordinary condo.
    expect(classifyListing({ ...active, raw: { Ownership: "Condominium", PublicRemarks: "a sleek urban lifestyle at a fraction of the cost" } }, ctx)).toMatchObject({ kind: "eligible" });
  });
});

describe("a boat rack or a garage condo is not shown; a studio is", () => {
  const landCtx = { ...ctx, propertyTypes: ["Residential", "Land"] };

  it("rules out a boat rack and a garage condo by what the MLS calls them, whatever the count", () => {
    // 1780 Phillippi Shores Drive F1-44: a rack for a 28 ft boat at $169,000, bedrooms blank.
    const rack = classifyListing({ ...active, property_sub_type: "Dock-Rackominium", bedrooms: null, living_area: null }, ctx);
    expect(rack).toMatchObject({ kind: "ineligible", reason: "not_a_home" });
    expect((rack as { detail: string }).detail).toContain("files it as a Dock-Rackominium");
    // The Motor Enclave's unit 101: a garage condo the MLS files with 0 bedrooms and a bathroom.
    expect(classifyListing({ ...active, property_sub_type: "Garage Condo", bedrooms: 0, living_area: 1121 }, ctx)).toMatchObject({ reason: "not_a_home" });
    expect(classifyListing({ ...active, property_sub_type: "GARAGE CONDO", bedrooms: null }, ctx)).toMatchObject({ reason: "not_a_home" });
    expect(notAHome({ property_sub_type: " dock-rackominium ", bedrooms: 2 })).toContain("Not a home");
  });

  it("rules out anything else whose bedroom count the MLS leaves blank", () => {
    const blank = classifyListing({ ...active, bedrooms: null }, ctx);
    expect(blank).toMatchObject({ kind: "ineligible", reason: "not_a_home" });
    expect((blank as { detail: string }).detail).toContain("gives no bedroom count for this Condominium");
  });

  it("keeps a studio, which the MLS files as 0 bedrooms (Jeff, 2026-12-21: a rule that keeps studios)", () => {
    // 170 Roosevelt Drive 8 (294 sq ft, $325,000) and 5830 Midnight Pass Road 8 and 9 (392 sq ft).
    expect(classifyListing({ ...active, bedrooms: 0, living_area: 294 }, ctx)).toMatchObject({ kind: "eligible" });
    expect(classifyListing({ ...active, bedrooms: 0, living_area: 392 }, ctx)).toMatchObject({ kind: "eligible" });
    expect(notAHome({ property_sub_type: "Condominium", bedrooms: 0 })).toBeNull();
  });

  it("rules out a hotel room, and keeps a resort condo with bedrooms (Jeff, 2026-12-21: the hotel-condo rooms too)", () => {
    // A 348 sq ft room at the Ramada, $89,000: a Condo - Hotel with 0 bedrooms.
    const room = classifyListing({ ...active, property_sub_type: "Condo - Hotel", bedrooms: 0, living_area: 348 }, ctx);
    expect(room).toMatchObject({ kind: "ineligible", reason: "not_a_home" });
    expect((room as { detail: string }).detail).toContain("a hotel room");
    expect(notAHome({ property_sub_type: "Condo-Hotel", bedrooms: 0 })).toContain("a hotel room");
    // 4621 Gulf of Mexico Drive 11D at Casa del Mar (two bedrooms), The Resort at Longboat Key Club's 2601.
    expect(classifyListing({ ...active, property_sub_type: "Condo - Hotel", bedrooms: 2, living_area: 756 }, ctx)).toMatchObject({ kind: "eligible" });
    expect(classifyListing({ ...active, property_sub_type: "Condo - Hotel", bedrooms: 1, living_area: 744 }, ctx)).toMatchObject({ kind: "eligible" });
    // A studio in an ordinary condominium is still a studio.
    expect(notAHome({ property_sub_type: "Condominium", bedrooms: 0 })).toBeNull();
  });

  it("keeps land, which has no bedrooms to count", () => {
    const lot = { ...active, property_type: "Land", property_sub_type: null };
    expect(classifyListing({ ...lot, bedrooms: null }, landCtx)).toMatchObject({ kind: "eligible" });
    expect(classifyListing({ ...lot, bedrooms: 0 }, landCtx)).toMatchObject({ kind: "eligible" });
  });

  it("keeps a home with a bedroom, and does not judge a listing whose bedrooms were not loaded", () => {
    expect(classifyListing({ ...active, bedrooms: 1 }, ctx)).toMatchObject({ kind: "eligible" });
    expect(classifyListing({ ...active }, ctx)).toMatchObject({ kind: "eligible" });
    expect(notAHome({ property_sub_type: "Single Family Residence", bedrooms: undefined })).toBeNull();
  });
});

describe("a garage count the home could not hold is not shown", () => {
  it("rules out the mistakes", () => {
    // 770 Palm Avenue 1603: 33 spaces for a 1,284 sq ft condo.
    const palm = classifyListing({ ...active, bedrooms: 2, living_area: 1284, raw: { GarageSpaces: 33, Ownership: "Condominium" } }, ctx);
    expect(palm).toMatchObject({ kind: "ineligible", reason: "garage_count" });
    expect((palm as { detail: string }).detail).toContain("33 spaces for 1,284 sq ft of home");
    expect(implausibleGarageSpaces(2319, 1316)).toBe(true);
    expect(implausibleGarageSpaces(30, 2112)).toBe(true);
    expect(implausibleGarageSpaces(25, 2165)).toBe(true);
    // A count the record gives as text is read the same way.
    expect(implausibleGarageSpaces("33", 1284)).toBe(true);
  });

  it("keeps the big garages that are real", () => {
    // 4205 Higel Avenue: twelve spaces, 7,003 sq ft. Longboat Club Road: fifteen, 11,257.
    expect(classifyListing({ ...active, bedrooms: 4, living_area: 7003, garage_spaces: 12 }, ctx)).toMatchObject({ kind: "eligible" });
    expect(classifyListing({ ...active, bedrooms: 5, living_area: 11257, garage_spaces: 15 }, ctx)).toMatchObject({ kind: "eligible" });
    // Ten in a 60x40 garage beside a 2,144 sq ft house, eight beside a 1,541 sq ft one.
    expect(implausibleGarageSpaces(10, 2144)).toBe(false);
    expect(implausibleGarageSpaces(8, 1541)).toBe(false);
    expect(implausibleGarageSpaces(30, 12789)).toBe(false);
  });

  it("never questions an ordinary count, or a record with none", () => {
    for (const spaces of [0, 1, 2, 3, 4, null, undefined, "", "n/a"]) expect(implausibleGarageSpaces(spaces, 600)).toBe(false);
    expect(classifyListing({ ...active, bedrooms: 1, living_area: 450, garage_spaces: 4 }, ctx)).toMatchObject({ kind: "eligible" });
  });

  it("with no living area to weigh it against, believes a count up to twenty", () => {
    expect(implausibleGarageSpaces(12, null)).toBe(false);
    expect(implausibleGarageSpaces(20, 0)).toBe(false);
    expect(implausibleGarageSpaces(21, null)).toBe(true);
  });
});

describe("the three checks among the others", () => {
  it("come after status and property type, whose reasons still win, and before the neighborhood", () => {
    const share = { ...active, ownership: "Fractional" };
    expect(classifyListing({ ...share, standard_status: "Pending" }, ctx)).toMatchObject({ reason: "status_change" });
    expect(classifyListing({ ...share, property_type: "Residential Lease" }, ctx)).toMatchObject({ reason: "property_type" });
    expect(classifyListing({ ...share, subdivision: "NOWHERE" }, ctx)).toMatchObject({ reason: "fractional_ownership" });
    expect(classifyListing({ ...active, bedrooms: null, subdivision: "NOWHERE" }, ctx)).toMatchObject({ reason: "not_a_home" });
    // A studio with no neighborhood is missing a neighborhood, like any other home.
    expect(classifyListing({ ...active, bedrooms: 0, subdivision: "NOWHERE" }, ctx)).toMatchObject({ reason: "no_village" });
  });

  it("a listing the site never held is simply not added; one it holds is removed", () => {
    const share = { ...active, ownership: "Fractional" };
    expect(classifyListing(share, { ...ctx, known: false })).toMatchObject({ kind: "ineligible", reason: "fractional_ownership" });
    expect(classifyListing(share, { ...ctx, known: true, mode: "full" })).toMatchObject({ kind: "ineligible", reason: "fractional_ownership" });
  });
});
